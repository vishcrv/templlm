"""
browser.py — Playwright automation for chat sites (ChatGPT, Claude).

One connection, one tab per site, so ChatGPT and Claude can answer in parallel.
Mode A: connect over CDP to templlm's logged-in Chrome (CDP_URL).
Mode B: launch Chromium and restore session.json. Never attempts a login.
"""

import asyncio
import logging
import platform
import re
import urllib.error
import urllib.request
from pathlib import Path
from typing import AsyncGenerator

from playwright.async_api import (
    async_playwright,
    Browser,
    BrowserContext,
    Page,
    Playwright,
    Route,
    TimeoutError as PlaywrightTimeout,
)

from app.usage import (
    UsageStore,
    from_chatgpt_init,
    from_chatgpt_wham,
    from_claude_org,
    from_claude_stream,
)

logger = logging.getLogger("browser")

# ── Providers: URLs + selectors per site ─────────────────────────────────────
# pending = assistant turn still streaming (matches nothing once the answer is final)
PROVIDERS = {
    "chatgpt": {
        "name":     "ChatGPT",
        "host":     "chatgpt.com",
        "url":      "https://chatgpt.com",
        "new":      "https://chatgpt.com/?model=auto",
        "chat":     "https://chatgpt.com/c/{id}",
        "input":    "div.ProseMirror[contenteditable='true'][aria-label='Ask ChatGPT'], #prompt-textarea",
        "send":     "form button[aria-label='Send'], button[data-testid='send-button']",
        "stop":     "form button[aria-label='Stop'], button[aria-label='Stop streaming'], button[data-testid='stop-button']",
        "response": "[data-markdown-text-style='assistant-message'], div[data-message-author-role='assistant']",
        "pending":  "[data-chatgpt-assistant-response]:not([data-final-response])",
    },
    "claude": {
        "name":     "Claude",
        "host":     "claude.ai",
        "url":      "https://claude.ai",
        "new":      "https://claude.ai/new",
        "chat":     "https://claude.ai/chat/{id}",
        "input":    "[data-testid='chat-input']",
        "send":     "button[data-testid='chat-input-send']",
        "stop":     "button[data-testid='chat-input-stop']",
        "response": "[data-testid='assistant-message'] .standard-markdown",
        "pending":  "[data-is-streaming='true']",
    },
}

BLOCKED_RESOURCE_TYPES = {"image", "media", "font", "stylesheet"}

# Answer element -> plain markdown. innerText alone drops list numbers (CSS
# markers) and leaks UI chrome (code-block labels, copy buttons), so render a
# cleaned clone off-screen and read that instead. Works for ChatGPT and Claude.
TO_MARKDOWN_JS = r"""
(el) => {
  const c = el.cloneNode(true);
  c.style.cssText = 'position:fixed;left:-100000px;top:0;width:' + el.clientWidth + 'px';
  document.body.append(c);
  try {
    c.querySelectorAll("button, svg, .sr-only, [data-markdown-copy='exclude'], [data-chrome]")
     .forEach(n => n.remove());
    const blocks = [...c.querySelectorAll('[data-code-block], pre')];
    blocks.filter(b => !blocks.some(o => o !== b && o.contains(b))).forEach(b => {
      const lang = b.dataset.language
        || (b.querySelector("code[class*='language-']")?.className.match(/language-([\w+#-]+)/) || [])[1]
        || (b.closest("[role='group'][aria-label$=' code']")?.getAttribute('aria-label') || '').slice(0, -5);
      const pre = document.createElement('pre');
      // CodeMirror (ChatGPT): one .cm-line per source line; innerText pads blank lines
      const lines = [...b.querySelectorAll('.cm-line')];
      const code  = lines.length ? lines.map(l => l.textContent).join('\n') : b.innerText;
      pre.textContent = '```' + lang + '\n' + code.replace(/\n+$/, '') + '\n```';
      b.replaceWith(pre);
    });
    c.querySelectorAll(':not(pre) > code').forEach(n => { n.textContent = '`' + n.textContent + '`'; });
    c.querySelectorAll('li').forEach(li => {
      const ol = li.parentElement?.tagName === 'OL' ? li.parentElement : null;
      const i  = [...li.parentElement.children].indexOf(li) + (ol ? ol.start || 1 : 0);
      const p  = [...li.querySelectorAll('p')].find(x => x.closest('li') === li) || li;
      p.prepend(ol ? i + '. ' : '- ');
    });
    c.querySelectorAll('h1,h2,h3,h4,h5,h6').forEach(h => h.prepend('#'.repeat(+h.tagName[1]) + ' '));
    return c.innerText.trim();
  } finally { c.remove(); }
}
"""


IS_WINDOWS = platform.system() == "Windows"


# ── HTTP pre-flight probe ──────────────────────────────────────────────────────

async def _cdp_is_reachable(cdp_url: str, timeout: float = 2.0) -> bool:
    """
    Probe Chrome's CDP /json/version endpoint with a plain HTTP GET.

    Completes in <5 ms when Chrome is not running (immediate connection
    refused) — no Playwright connection attempt, no long timeout.
    Returns True only when Chrome is up and answering on that port.
    """
    # Defensive fix: Avoid 2-second IPv6 DNS stall on 'localhost' for urllib
    probe = cdp_url.replace("localhost", "127.0.0.1").rstrip("/") + "/json/version"
    loop  = asyncio.get_event_loop()
    try:
        await asyncio.wait_for(
            loop.run_in_executor(
                None,
                lambda: urllib.request.urlopen(probe, timeout=timeout),
            ),
            timeout=timeout + 0.5,
        )
        logger.debug("CDP probe OK — Chrome reachable at %s", probe)
        return True
    except Exception as exc:
        logger.debug("CDP probe failed (%s): %s", probe, exc)
        return False


# ── Cross-platform Chromium launch args ───────────────────────────────────────

def _chromium_args() -> list[str]:
    """
    Return platform-appropriate Chromium flags.
    --no-sandbox / --disable-dev-shm-usage are Linux-only; on Windows they
    can prevent the browser window from appearing.
    """
    args = ["--disable-blink-features=AutomationControlled"]
    if not IS_WINDOWS:
        args += [
            "--no-sandbox",
            "--disable-dev-shm-usage",
            "--disable-gpu",
        ]
    return args


# ── Route handler ─────────────────────────────────────────────────────────────

async def _block_heavy_resources(route: Route) -> None:
    """Named handler — avoids async lambda closure surprises."""
    if route.request.resource_type in BLOCKED_RESOURCE_TYPES:
        await route.abort()
    else:
        await route.continue_()


# ── Main class ─────────────────────────────────────────────────────────────────

CHAT_ID_RE = re.compile(r"/(?:c|chat)/([\w-]+)")


class Site:
    """One chat site: its own tab and lock, so different sites run in parallel."""

    def __init__(self, key: str):
        self.key  = key
        self.p    = PROVIDERS[key]
        self.page: Page | None = None
        self.lock = asyncio.Lock()


class ChatBrowser:
    """One Playwright connection, one tab per site (opened on first use)."""

    def __init__(
        self,
        home: Path,
        session_file: str,
        headless: bool = True,
        response_timeout: int = 120,
        cdp_url: str = "",
    ):
        self.home             = home
        self.session_file     = Path(session_file)
        self.headless         = headless
        self.response_timeout = response_timeout
        self.cdp_url          = cdp_url
        self.sites            = {k: Site(k) for k in PROVIDERS}
        self.usage            = UsageStore(home / "usage.json")

        self._playwright: Playwright | None  = None
        self._browser: Browser | None        = None
        self._context: BrowserContext | None = None
        self._recover_lock = asyncio.Lock()
        self._new_page_lock = asyncio.Lock()
        self._mode = "pending"

    # ── Lifecycle ──────────────────────────────────────────────────────────────

    async def start(self) -> None:
        self._playwright = await async_playwright().start()

        if self.cdp_url and await _cdp_is_reachable(self.cdp_url):
            try:
                logger.info("MODE A — connecting via CDP at %s", self.cdp_url)
                self._browser = await self._playwright.chromium.connect_over_cdp(self.cdp_url)
                contexts      = self._browser.contexts
                self._context = contexts[0] if contexts else await self._browser.new_context()
                self._mode    = "A-CDP"
                logger.info("Browser ready — mode A (CDP at %s)", self.cdp_url)
                return
            except Exception as exc:
                logger.warning("Mode A: CDP connection failed (%s) — falling back to Mode B", exc)
                await self._close_all()
        elif self.cdp_url:
            logger.info("Mode A: Chrome not reachable at %s — using Mode B", self.cdp_url)

        logger.info("MODE B — launching Chromium (headless=%s, platform=%s)", self.headless, platform.system())
        self._browser = await self._playwright.chromium.launch(headless=self.headless, args=_chromium_args())
        context_kwargs: dict = dict(
            user_agent=(
                "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
                "AppleWebKit/537.36 (KHTML, like Gecko) "
                "Chrome/124.0.0.0 Safari/537.36"
            ),
            viewport={"width": 1280, "height": 800},
            locale="en-US",
            timezone_id="America/New_York",
        )
        if self.session_file.exists():
            logger.info("Restoring session from %s", self.session_file)
            context_kwargs["storage_state"] = str(self.session_file)
        else:
            logger.info("No %s — proceeding without stored cookies", self.session_file)
        self._context = await self._browser.new_context(**context_kwargs)
        await self._context.route("**/*", _block_heavy_resources)
        await self._context.add_init_script(
            "Object.defineProperty(navigator, 'webdriver', {get: () => undefined})"
        )
        self._mode = "B-Fallback"
        logger.info("Browser ready — mode B")

    async def _close_all(self) -> None:
        """Close our tabs, context and browser connection, keep _playwright."""
        objs = [s.page for s in self.sites.values()] + [self._context, self._browser]
        for obj in objs:
            if obj is not None:
                try:
                    await obj.close()
                except Exception as exc:
                    logger.debug("cleanup: %s", exc)
        for s in self.sites.values():
            s.page = None
        self._context = None
        self._browser = None

    async def stop(self) -> None:
        try:
            await self._close_all()
        finally:
            if self._playwright:
                await self._playwright.stop()
            logger.info("Browser closed cleanly (mode %s)", self._mode)

    # ── Health & recovery ──────────────────────────────────────────────────────

    def is_connected(self) -> bool:
        return self._browser is not None and self._browser.is_connected()

    async def _ensure_connected(self) -> None:
        async with self._recover_lock:
            if self.is_connected():
                return
            logger.warning("Browser connection lost — reconnecting (was mode %s)", self._mode)
            await self.stop()
            await self.start()

    # ── Tabs ───────────────────────────────────────────────────────────────────

    async def _new_page(self) -> Page:
        """A new tab. Over CDP it opens in the background, so templlm's Chrome never
        jumps in front of your windows (context.new_page() activates the tab)."""
        if self._mode != "A-CDP":
            return await self._context.new_page()
        async with self._new_page_lock:   # one at a time, so each caller gets its own tab
            cdp = await self._browser.new_browser_cdp_session()
            try:
                async with self._context.expect_page() as info:
                    await cdp.send("Target.createTarget", {"url": "about:blank", "background": True})
                return await info.value
            finally:
                await cdp.detach()

    async def _page_for(self, site: Site) -> Page:
        """The site's own tab; opened (and login-checked) on first use or after it closed."""
        await self._ensure_connected()
        if site.page and not site.page.is_closed():
            return site.page

        p    = site.p
        page = await self._new_page()
        self._watch_usage(site, page)
        try:
            await page.goto(p["url"], wait_until="domcontentloaded")
            try:
                await page.wait_for_load_state("networkidle", timeout=30_000)
            except PlaywrightTimeout:
                logger.debug("%s networkidle timed out — continuing", p["name"])
            await page.wait_for_selector(p["input"], state="visible", timeout=15_000)
        except PlaywrightTimeout:
            # Cloudflare bot check: only the user can pass it, so leave the tab up for them
            challenged = (any("challenges.cloudflare.com" in f.url for f in page.frames)
                          or "just a moment" in (await page.title()).lower())
            if challenged and self._mode == "A-CDP":
                await page.bring_to_front()
                raise RuntimeError(
                    f"{p['name']} is showing a Cloudflare 'verify you are human' check. "
                    "Complete it in templlm's Chrome window, then try again.")
            shot = self.home / f"{site.key}-login-required.png"
            try:
                await page.screenshot(path=str(shot), full_page=True)
            finally:
                await page.close()
            hint = (f"log in to {p['host']} in templlm's Chrome window (run `templlm init`)"
                    if self._mode == "A-CDP" else f"put a valid session file at {self.session_file}")
            raise RuntimeError(f"{p['name']} is not logged in — {hint}. Screenshot: {shot}")

        site.page = page
        logger.info("%s tab ready", p["name"])
        return page

    async def login_status(self) -> dict:
        """Open every site's tab and report which ones are logged in."""
        out = {}
        for key, site in self.sites.items():
            try:
                await self._page_for(site)
                out[key] = {"logged_in": True}
            except Exception as exc:
                out[key] = {"logged_in": False, "error": str(exc)}
        return out

    # ── Usage capture ──────────────────────────────────────────────────────────

    def _watch_usage(self, site: Site, page: Page) -> None:
        """Record quota data from the site's own API responses on this tab."""
        async def on_response(r) -> None:
            url = r.url.split("?")[0]
            try:
                if site.key == "chatgpt" and url.endswith("/backend-api/conversation/init"):
                    self.usage.update("chatgpt", from_chatgpt_init(await r.json()))
                elif site.key == "chatgpt" and url.endswith("/backend-api/wham/usage"):
                    self.usage.update("chatgpt", from_chatgpt_wham(await r.json()))
                elif site.key == "claude" and url.endswith("/completion"):
                    self.usage.update("claude", from_claude_stream(await r.text()))
                elif site.key == "claude" and url.endswith("/usage") and "/api/organizations/" in url:
                    self.usage.update("claude", from_claude_org(await r.json()))
            except Exception as exc:
                logger.debug("usage capture (%s): %s", url, exc)

        page.on("response", on_response)

    async def refresh_usage(self, key: str) -> dict:
        """Fetch fresh quota in a throwaway tab, so a running chat is never disturbed."""
        await self._ensure_connected()
        site = self.sites[key]
        page = await self._new_page()
        self._watch_usage(site, page)
        try:
            await page.goto(site.p["url"], wait_until="domcontentloaded")
            if key == "claude":
                part = await page.evaluate("""async () => {
                  const orgs = await (await fetch('/api/organizations')).json();
                  return await (await fetch(`/api/organizations/${orgs[0].uuid}/usage`)).json();
                }""")
                self.usage.update("claude", from_claude_org(part))
            else:
                # chatgpt.com calls conversation/init and wham/usage on load
                try:
                    await page.wait_for_load_state("networkidle", timeout=20_000)
                except PlaywrightTimeout:
                    pass
        finally:
            await page.close()
        return self.usage.get(key)

    # ── Prompt & streaming ─────────────────────────────────────────────────────

    async def ask_stream(
        self, key: str, prompt: str, new_chat: bool = False,
        chat_id: str | None = None, info: dict | None = None,
    ) -> AsyncGenerator[str, None]:
        """Stream the answer. `info` receives the chat_id the answer landed in."""
        site = self.sites[key]
        async with site.lock:
            for attempt in (1, 2):
                sent_any = False
                try:
                    page = await self._page_for(site)
                    async for chunk in self._do_ask_stream(site, page, prompt, new_chat, chat_id):
                        sent_any = True
                        yield chunk
                    break
                except Exception as exc:
                    err = str(exc).lower()
                    # Retry only before any text went out, or the client gets it twice
                    if attempt == 1 and not sent_any and ("has been closed" in err or "target closed" in err):
                        logger.warning("%s tab died — reopening and retrying", site.p["name"])
                        site.page = None
                        continue
                    raise
            if info is not None and site.page:
                m = CHAT_ID_RE.search(site.page.url)
                info["chat_id"] = m.group(1) if m else None

    async def _do_ask_stream(
        self, site: Site, page: Page, prompt: str, new_chat: bool, chat_id: str | None,
    ) -> AsyncGenerator[str, None]:
        p = site.p
        current = CHAT_ID_RE.search(page.url)

        if chat_id and not (current and current.group(1) == chat_id):
            await page.goto(p["chat"].format(id=chat_id), wait_until="domcontentloaded")
            await page.wait_for_selector(p["input"], state="visible", timeout=30_000)
            # An existing chat already has answers: wait for them, or prior_count is wrong
            try:
                await page.locator(p["response"]).first.wait_for(state="attached", timeout=15_000)
            except PlaywrightTimeout:
                raise RuntimeError(f"{p['name']} chat {chat_id} not found or has no answers")
        elif new_chat or p["host"] not in page.url.lower():
            await page.goto(p["new"], wait_until="domcontentloaded")
            await page.wait_for_selector(p["input"], state="visible", timeout=30_000)
            try:
                await page.wait_for_load_state("networkidle", timeout=30_000)
            except PlaywrightTimeout:
                logger.debug("networkidle timed out on prompt page — continuing")
        else:
            await page.wait_for_selector(p["input"], state="visible", timeout=10_000)

        prior_count = await page.locator(p["response"]).count()

        chat_input = page.locator(p["input"]).first
        await chat_input.fill(prompt)

        try:
            await page.locator(p["send"]).first.click(timeout=5_000)
        except Exception:
            logger.debug("Send button not clickable — using Enter key")
            await chat_input.press("Enter")

        logger.info("%s: prompt submitted (%d chars)", p["name"], len(prompt))

        await page.locator(p["response"]).nth(prior_count).wait_for(
            state="attached", timeout=15_000
        )

        sent     = ""
        deadline = asyncio.get_event_loop().time() + self.response_timeout

        try:
            while asyncio.get_event_loop().time() < deadline:
                blocks = page.locator(p["response"])
                count  = await blocks.count()

                if count == 0:
                    await asyncio.sleep(0.2)
                    continue

                text = await blocks.nth(count - 1).evaluate(TO_MARKDOWN_JS)
                done = bool(text) and await self._is_generation_done(site, page)

                # The last block may still re-render (markdown → list/code, open
                # code fences), so only finished blocks go out until the end.
                cut    = text.rfind("\n\n")
                stable = text if done else text[: cut + 2] if cut >= 0 else ""
                if stable.startswith(sent) and len(stable) > len(sent):
                    yield stable[len(sent):]
                    sent = stable

                if done:
                    if sent != text:
                        logger.warning("Streamed text diverged from the final answer; resending it")
                        yield "\n\n[re-rendered answer]\n" + text
                    logger.info("%s: response complete (%d chars)", p["name"], len(text))
                    return

                await asyncio.sleep(0.2)

        except PlaywrightTimeout as exc:
            logger.error("Timeout in stream loop: %s", exc)
            shot = self.home / "stream-timeout.png"
            await page.screenshot(path=str(shot), full_page=True)
            yield f"\n\n[Error: Playwright timed out — screenshot saved to {shot}]"
            return

        except Exception as exc:
            if "has been closed" in str(exc).lower() or "target closed" in str(exc).lower():
                raise
            logger.exception("Unexpected error in stream loop: %s", exc)
            yield f"\n\n[Error: {exc}]"
            return

        logger.warning("Hard deadline (%ds) reached; returning partial response", self.response_timeout)
        yield "\n\n[Response timed out — increase RESPONSE_TIMEOUT in ~/.templlm/.env if needed]"

    async def _is_generation_done(self, site: Site, page: Page) -> bool:
        try:
            if await page.locator(site.p["stop"]).first.is_visible():
                return False
            return await page.locator(site.p["pending"]).count() == 0
        except Exception:
            return False

    # ── Live account chat management ──────────────────────────────────────────

    async def _chatgpt_token(self, page: Page) -> str:
        token = await page.evaluate("""async () => {
          const r = await fetch('/api/auth/session');
          if (!r.ok) return '';
          const d = await r.json();
          return d.accessToken || '';
        }""")
        if not token:
            raise RuntimeError("ChatGPT session token unavailable — check login")
        return token

    async def _claude_org(self, page: Page) -> str:
        org = await page.evaluate("""async () => {
          const r = await fetch('/api/organizations');
          if (!r.ok) return '';
          const orgs = await r.json();
          return (orgs[0] && orgs[0].uuid) || '';
        }""")
        if not org:
            raise RuntimeError("Claude organization unavailable — check login")
        return org

    async def list_chats(self, key: str, limit: int = 50) -> list[dict]:
        """List recent chats directly from the logged-in site account."""
        site = self.sites[key]
        async with site.lock:
            page = await self._page_for(site)
            if key == "chatgpt":
                token = await self._chatgpt_token(page)
                return await page.evaluate("""async ({token, limit}) => {
                  const r = await fetch(`/backend-api/conversations?offset=0&limit=${limit}&order=updated`, {
                    headers: { 'Authorization': 'Bearer ' + token }
                  });
                  if (!r.ok) throw new Error('Failed to list ChatGPT chats: ' + r.status);
                  const d = await r.json();
                  return (d.items || []).map(c => ({
                    id: c.id,
                    title: c.title || 'Untitled',
                    updated_at: c.update_time || c.create_time || null,
                    provider: 'chatgpt',
                  }));
                }""", {"token": token, "limit": limit})
            else:
                org = await self._claude_org(page)
                return await page.evaluate("""async ({org, limit}) => {
                  const r = await fetch(`/api/organizations/${org}/chat_conversations?limit=${limit}`);
                  if (!r.ok) throw new Error('Failed to list Claude chats: ' + r.status);
                  const items = await r.json();
                  return (Array.isArray(items) ? items : []).slice(0, limit).map(c => ({
                    id: c.uuid,
                    title: c.name || 'Untitled',
                    updated_at: c.updated_at || c.created_at || null,
                    provider: 'claude',
                  }));
                }""", {"org": org, "limit": limit})

    async def get_chat(self, key: str, chat_id: str) -> dict:
        """Fetch title and message history for a specific chat on the site."""
        site = self.sites[key]
        async with site.lock:
            page = await self._page_for(site)
            if key == "chatgpt":
                token = await self._chatgpt_token(page)
                return await page.evaluate("""async ({token, chatId}) => {
                  const r = await fetch(`/backend-api/conversation/${chatId}`, {
                    headers: { 'Authorization': 'Bearer ' + token }
                  });
                  if (!r.ok) throw new Error('ChatGPT chat not found: ' + r.status);
                  const d = await r.json();
                  const mapping = d.mapping || {};
                  const thread = [];
                  let nodeId = d.current_node;
                  while (nodeId && mapping[nodeId]) {
                    const node = mapping[nodeId];
                    const msg = node.message;
                    if (msg && msg.author && (msg.author.role === 'user' || msg.author.role === 'assistant')) {
                      const parts = (msg.content && msg.content.parts) || [];
                      const text = parts.filter(p => typeof p === 'string').join('\\n').trim();
                      if (text) thread.push({ role: msg.author.role, content: text });
                    }
                    nodeId = node.parent;
                  }
                  thread.reverse();
                  return { id: chatId, provider: 'chatgpt', title: d.title || 'Untitled', messages: thread };
                }""", {"token": token, "chatId": chat_id})
            else:
                org = await self._claude_org(page)
                return await page.evaluate("""async ({org, chatId}) => {
                  const r = await fetch(`/api/organizations/${org}/chat_conversations/${chatId}?tree=True&rendering_mode=messages&render_all_tools=true`);
                  if (!r.ok) throw new Error('Claude chat not found: ' + r.status);
                  const d = await r.json();
                  const msgs = (d.chat_messages || []).map(m => {
                    let text = m.text || '';
                    if (!text && Array.isArray(m.content)) {
                      text = m.content.filter(b => b && b.type === 'text' && b.text).map(b => b.text).join('\\n');
                    }
                    return {
                      role: m.sender === 'human' ? 'user' : 'assistant',
                      content: text.trim(),
                    };
                  }).filter(m => m.content);
                  return { id: chatId, provider: 'claude', title: d.name || 'Untitled', messages: msgs };
                }""", {"org": org, "chatId": chat_id})

    async def rename_chat(self, key: str, chat_id: str, title: str) -> dict:
        """Rename a chat on the site."""
        site = self.sites[key]
        async with site.lock:
            page = await self._page_for(site)
            if key == "chatgpt":
                token = await self._chatgpt_token(page)
                await page.evaluate("""async ({token, chatId, title}) => {
                  const r = await fetch(`/backend-api/conversation/${chatId}`, {
                    method: 'PATCH',
                    headers: { 'Authorization': 'Bearer ' + token, 'Content-Type': 'application/json' },
                    body: JSON.stringify({ title })
                  });
                  if (!r.ok) throw new Error('Failed to rename ChatGPT chat: ' + r.status);
                }""", {"token": token, "chatId": chat_id, "title": title})
            else:
                org = await self._claude_org(page)
                await page.evaluate("""async ({org, chatId, title}) => {
                  const r = await fetch(`/api/organizations/${org}/chat_conversations/${chatId}`, {
                    method: 'PUT',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ name: title })
                  });
                  if (!r.ok) throw new Error('Failed to rename Claude chat: ' + r.status);
                }""", {"org": org, "chatId": chat_id, "title": title})
            return {"id": chat_id, "provider": key, "title": title, "renamed": True}

    async def delete_chat(self, key: str, chat_id: str) -> dict:
        """Delete a chat on the site and reset the tab if it was viewing that chat."""
        site = self.sites[key]
        async with site.lock:
            page = await self._page_for(site)
            if key == "chatgpt":
                token = await self._chatgpt_token(page)
                await page.evaluate("""async ({token, chatId}) => {
                  const r = await fetch(`/backend-api/conversation/${chatId}`, {
                    method: 'PATCH',
                    headers: { 'Authorization': 'Bearer ' + token, 'Content-Type': 'application/json' },
                    body: JSON.stringify({ is_visible: false })
                  });
                  if (!r.ok) throw new Error('Failed to delete ChatGPT chat: ' + r.status);
                }""", {"token": token, "chatId": chat_id})
            else:
                org = await self._claude_org(page)
                await page.evaluate("""async ({org, chatId}) => {
                  const r = await fetch(`/api/organizations/${org}/chat_conversations/${chatId}`, {
                    method: 'DELETE'
                  });
                  if (!r.ok) throw new Error('Failed to delete Claude chat: ' + r.status);
                }""", {"org": org, "chatId": chat_id})

            if chat_id in page.url:
                await page.goto(site.p["new"], wait_until="domcontentloaded")
            return {"id": chat_id, "provider": key, "deleted": True}
