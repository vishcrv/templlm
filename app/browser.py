"""
browser.py — Playwright automation for chat sites (ChatGPT, Claude).

Mode A: connect over CDP to a running, logged-in Chrome (CDP_URL).
Mode B: launch Chromium and restore session.json. Never attempts a login.
"""

import asyncio
import logging
import platform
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

logger = logging.getLogger("browser")

# ── Providers: URLs + selectors per site ─────────────────────────────────────
# pending = assistant turn still streaming (matches nothing once the answer is final)
PROVIDERS = {
    "chatgpt": {
        "name":     "ChatGPT",
        "host":     "chatgpt.com",
        "url":      "https://chatgpt.com",
        "new":      "https://chatgpt.com/?model=auto",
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

class ChatBrowser:
    """Single persistent Playwright session; asyncio.Lock serialises requests."""

    def __init__(
        self,
        session_file: str = "./session.json",
        headless: bool = True,
        response_timeout: int = 120,
        cdp_url: str = "",
        provider: str = "chatgpt",
    ):
        if provider not in PROVIDERS:
            raise ValueError(f"Unknown PROVIDER {provider!r}; use one of {', '.join(PROVIDERS)}")
        self.p                = PROVIDERS[provider]
        self.session_file     = Path(session_file)
        self.headless         = headless
        self.response_timeout = response_timeout
        self.cdp_url          = cdp_url

        self._playwright: Playwright | None  = None
        self._browser: Browser | None        = None
        self._context: BrowserContext | None = None
        self._page: Page | None              = None
        self._lock = asyncio.Lock()
        self._mode = "pending"

    # ── Lifecycle ──────────────────────────────────────────────────────────────

    async def start(self) -> None:
        self._playwright = await async_playwright().start()

        if self.cdp_url:
            if await _cdp_is_reachable(self.cdp_url):
                try:
                    await self._start_cdp()
                    self._mode = "A-CDP"
                    logger.info("Browser ready — mode A (CDP at %s)", self.cdp_url)
                    return
                except Exception as exc:
                    logger.warning(
                        "Mode A: Chrome reachable but connection failed (%s) "
                        "— falling back to Mode B",
                        exc,
                    )
                    await self._cleanup_browser()
            else:
                logger.info(
                    "Mode A: Chrome not reachable at %s — skipping straight to Mode B",
                    self.cdp_url,
                )

        self._mode = "B-Fallback"
        await self._start_fallback()
        logger.info(
            "Browser ready — mode B (Chromium, headless=%s, platform=%s)",
            self.headless,
            platform.system(),
        )

    # ── Shared cleanup ─────────────────────────────────────────────────────────

    async def _cleanup_browser(self) -> None:
        """Close page + context + browser without touching _playwright."""
        for obj, name in [(self._page, "page"), (self._context, "context"), (self._browser, "browser")]:
            if obj is not None:
                try:
                    await obj.close()
                except Exception as exc:
                    logger.debug("cleanup %s: %s", name, exc)
        self._context = None
        self._browser = None
        self._page    = None

    # ── Mode A — CDP ───────────────────────────────────────────────────────────

    async def _start_cdp(self) -> None:
        logger.info("MODE A — connecting via CDP at %s", self.cdp_url)
        self._browser = await self._playwright.chromium.connect_over_cdp(self.cdp_url)

        contexts = self._browser.contexts
        if contexts:
            self._context = contexts[0]
            logger.info("Reusing existing browser context")
        else:
            self._context = await self._browser.new_context()
            logger.warning("No existing context — created fresh one; login may be required")

        # Own tab, freshly loaded: never hijack the user's tabs or trust a stale one
        self._page = await self._context.new_page()
        await self._page.goto(self.p["url"], wait_until="domcontentloaded")
        try:
            await self._page.wait_for_load_state("networkidle", timeout=60_000)
        except PlaywrightTimeout:
            logger.warning("CDP networkidle timed out — continuing anyway")

        if not await self._is_logged_in():
            raise RuntimeError(
                f"CDP-connected Chrome is NOT logged in to {self.p['name']}.\n"
                f"Open that Chrome window, navigate to {self.p['host']}, log in manually, "
                "then restart this server."
            )

        logger.info("CDP connection confirmed — %s session active", self.p["name"])

    # ── Mode B — Fallback ──────────────────────────────────────────────────────

    async def _start_fallback(self) -> None:
        logger.info(
            "MODE B — launching Chromium (headless=%s, platform=%s)",
            self.headless,
            platform.system(),
        )

        self._browser = await self._playwright.chromium.launch(
            headless=self.headless,
            args=_chromium_args(),
        )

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
            logger.info("No session.json found — proceeding without stored cookies")

        self._context = await self._browser.new_context(**context_kwargs)
        await self._context.route("**/*", _block_heavy_resources)

        self._page = await self._context.new_page()
        await self._page.add_init_script(
            "Object.defineProperty(navigator, 'webdriver', {get: () => undefined})"
        )

        await self._page.goto(self.p["url"], wait_until="domcontentloaded")
        try:
            await self._page.wait_for_load_state("networkidle", timeout=60_000)
        except PlaywrightTimeout:
            logger.warning("Fallback networkidle timed out — continuing anyway")

        if not await self._is_logged_in():
            screenshot = "./session-required.png"
            await self._page.screenshot(path=screenshot, full_page=True)
            raise RuntimeError(
                f"{self.p['name']} is not authenticated in fallback mode.\n"
                "Options:\n"
                f"  1. Set CDP_URL in .env and log in to {self.p['name']} in that Chrome window (Mode A).\n"
                "  2. Place a valid session.json next to this project (Mode B with cookies).\n"
                f"Screenshot saved → {screenshot}"
            )

        logger.info("Fallback mode — %s session verified", self.p["name"])

    # ── Teardown ───────────────────────────────────────────────────────────────

    async def stop(self) -> None:
        try:
            await self._cleanup_browser()
        finally:
            if self._playwright:
                await self._playwright.stop()
            logger.info("Browser closed cleanly (mode %s)", self._mode)

    # ── Session check ──────────────────────────────────────────────────────────

    async def _is_logged_in(self) -> bool:
        try:
            await self._page.wait_for_selector(
                self.p["input"], state="visible", timeout=6_000
            )
            return True
        except PlaywrightTimeout:
            return False

    # ── Browser health & recovery ────────────────────────────────────────────

    async def _is_browser_alive(self) -> bool:
        """Return False if page/context/browser has been closed or crashed."""
        try:
            if self._page is None or self._page.is_closed():
                return False
            await self._page.evaluate("() => true")
            return True
        except Exception:
            return False

    async def _recover(self) -> None:
        """Full teardown + restart when the browser is dead."""
        logger.warning("Browser/page is dead — recovering (was mode %s)", self._mode)
        await self.stop()
        await self.start()
        logger.info("Recovery complete (mode=%s)", self._mode)

    # ── Prompt & streaming ─────────────────────────────────────────────────────

    async def ask_stream(self, prompt: str, new_chat: bool = False) -> AsyncGenerator[str, None]:
        async with self._lock:
            if not await self._is_browser_alive():
                await self._recover()
            try:
                async for chunk in self._do_ask_stream(prompt, new_chat):
                    yield chunk
            except Exception as exc:
                err = str(exc).lower()
                if "has been closed" in err or "target closed" in err:
                    logger.warning("Browser died mid-stream — recovering and retrying")
                    await self._recover()
                    async for chunk in self._do_ask_stream(prompt, new_chat):
                        yield chunk
                else:
                    raise

    async def _do_ask_stream(self, prompt: str, new_chat: bool = False) -> AsyncGenerator[str, None]:
        page, p = self._page, self.p

        if new_chat or p["host"] not in page.url.lower():
            await page.goto(p["new"], wait_until="domcontentloaded")
            await page.wait_for_selector(p["input"], state="visible", timeout=30_000)
            try:
                await page.wait_for_load_state("networkidle", timeout=30_000)
            except PlaywrightTimeout:
                logger.debug("networkidle timed out on prompt page — continuing")
        else:
            # Ensure chat input is visible even if we didn't explicitly navigate
            await page.wait_for_selector(p["input"], state="visible", timeout=10_000)

        prior_count = await page.locator(p["response"]).count()

        chat_input = page.locator(p["input"]).first
        await chat_input.fill(prompt)

        try:
            await page.locator(p["send"]).first.click(timeout=5_000)
        except Exception:
            logger.debug("Send button not clickable — using Enter key")
            await chat_input.press("Enter")

        logger.info("Prompt submitted (%d chars)", len(prompt))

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
                done = bool(text) and await self._is_generation_done(page)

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
                    logger.info("Response complete (%d chars)", len(text))
                    return

                await asyncio.sleep(0.2)

        except PlaywrightTimeout as exc:
            logger.error("Timeout in stream loop: %s", exc)
            screenshot = "./stream-timeout.png"
            await page.screenshot(path=screenshot, full_page=True)
            yield f"\n\n[Error: Playwright timed out — screenshot saved to {screenshot}]"
            return

        except Exception as exc:
            logger.exception("Unexpected error in stream loop: %s", exc)
            yield f"\n\n[Error: {exc}]"
            return

        logger.warning("Hard deadline (%ds) reached; returning partial response", self.response_timeout)
        yield "\n\n[Response timed out — increase RESPONSE_TIMEOUT in .env if needed]"

    async def _is_generation_done(self, page: Page) -> bool:
        try:
            if await page.locator(self.p["stop"]).first.is_visible():
                return False
            return await page.locator(self.p["pending"]).count() == 0
        except Exception:
            return False
