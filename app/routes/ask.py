"""
routes/ask.py — All API endpoints

/ask, /ask/stream              default site (body.provider or PROVIDER)
/{site}/ask, /{site}/ask/stream  that site; sites run in parallel
/usage, /{site}/usage          account quota read from the sites themselves
/sessions                      named sessions (one remembered chat per site)
/health                        connection status; ?check_login=true opens each site
"""

import json
import logging
import os
import re

from fastapi import APIRouter, Request
from fastapi.responses import StreamingResponse

from app.config import HEADLESS, PROVIDER, SESSION_FILE
from app.models import AskRequest, AskResponse, Provider

logger = logging.getLogger("routes.ask")

router = APIRouter()

NAME_RE = re.compile(r"^[A-Za-z0-9_][\w.-]{0,63}$")   # same rule as AskRequest.session

API_SYSTEM_PROMPT = (
    "[API Mode]\n"
    "Respond as a direct, stateless LLM API endpoint, not an interactive chat.\n"
    "- Answer directly with no conversational filler, greetings, or sign-offs.\n"
    "- Ignore any prior chat persona, user memories, or style preferences unless requested.\n"
    "- Use built-in tools (such as web search) whenever current or external facts are needed."
)


def _site(body: AskRequest, path_site: Provider | None = None) -> str:
    return (path_site or body.provider or Provider(PROVIDER)).value


def _format_prompt(body: AskRequest) -> str:
    if body.raw:
        return body.prompt
    if body.system:
        return f"[System Instructions]\n{body.system.strip()}\n\n[User Request]\n{body.prompt}"
    return f"{API_SYSTEM_PROMPT}\n\n[User Request]\n{body.prompt}"


# ── SSE helpers ────────────────────────────────────────────────────────────────

def sse_event(data: dict, event: str = "message") -> str:
    """Format a single SSE event (JSON data has no raw newlines)."""
    return f"event: {event}\ndata: {json.dumps(data)}\n\n"


async def _answer(app, site: str, body: AskRequest, info: dict):
    """The answer's chunks.
    - With session: continue its chat on this site, else start one.
    - With chat_id: continue that specific chat.
    - Otherwise: start a new chat by default (when new_chat is None or True).
    """
    chat_id = body.chat_id
    new_chat = bool(body.new_chat) if body.new_chat is not None else (chat_id is None and not body.session)
    remembered = None
    if body.session and not chat_id and not body.new_chat:
        remembered = app.state.sessions.get(body.session)["chats"].get(site)
        chat_id, new_chat = remembered, remembered is None

    prompt_text = _format_prompt(body)

    try:
        async for chunk in app.state.browser.ask_stream(site, prompt_text, new_chat, chat_id, info):
            yield chunk
    except RuntimeError as exc:
        # The remembered chat was deleted on the site: start the session's chat afresh.
        # Raised while navigating, before any text went out, so nothing is sent twice.
        if not (remembered and "not found" in str(exc)):
            raise
        logger.warning("Session %s: %s chat %s is gone, starting a new one", body.session, site, remembered)
        async for chunk in app.state.browser.ask_stream(site, prompt_text, True, None, info):
            yield chunk

    if body.session and info.get("chat_id"):
        app.state.sessions.set_chat(body.session, site, info["chat_id"])


async def _stream_sse(app, site: str, body: AskRequest):
    """Events: start → message (chunks) → done | error"""
    try:
        yield sse_event({"status": "started", "provider": site, "session": body.session}, event="start")

        info: dict = {}
        full_response: list[str] = []
        async for chunk in _answer(app, site, body, info):
            full_response.append(chunk)
            yield sse_event({"delta": chunk})

        yield sse_event(
            {"full_response": "".join(full_response), "provider": site,
             "session": body.session, "chat_id": info.get("chat_id")},
            event="done",
        )

    except Exception as exc:
        logger.exception("Error during streaming: %s", exc)
        yield sse_event({"error": str(exc)}, event="error")


async def _ask(request: Request, body: AskRequest, site: str) -> AskResponse:
    try:
        info: dict = {}
        chunks = [c async for c in _answer(request.app, site, body, info)]
        return AskResponse(status="ok", provider=site, session=body.session,
                           chat_id=info.get("chat_id"), response="".join(chunks))
    except Exception as exc:
        logger.exception("Error in /ask (%s): %s", site, exc)
        return AskResponse(status="error", provider=site, session=body.session, error=str(exc))


def _stream(request: Request, body: AskRequest, site: str) -> StreamingResponse:
    return StreamingResponse(
        _stream_sse(request.app, site, body),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )


# ── Endpoints ──────────────────────────────────────────────────────────────────

@router.post("/ask", response_model=AskResponse, summary="Prompt the default site, JSON answer")
async def ask(body: AskRequest, request: Request):
    return await _ask(request, body, _site(body))


@router.post("/ask/stream", summary="Prompt the default site, SSE stream")
async def ask_stream(body: AskRequest, request: Request):
    return _stream(request, body, _site(body))


@router.post("/{site}/ask", response_model=AskResponse, summary="Prompt one site, JSON answer")
async def site_ask(site: Provider, body: AskRequest, request: Request):
    return await _ask(request, body, _site(body, site))


@router.post("/{site}/ask/stream", summary="Prompt one site, SSE stream")
async def site_ask_stream(site: Provider, body: AskRequest, request: Request):
    return _stream(request, body, _site(body, site))


@router.get("/usage", summary="Account quota for both sites")
async def usage(request: Request, refresh: bool = False):
    browser = request.app.state.browser
    out = {}
    for site in Provider:
        try:
            out[site.value] = await browser.refresh_usage(site.value) if refresh else browser.usage.get(site.value)
        except Exception as exc:
            out[site.value] = {**browser.usage.get(site.value), "error": str(exc)}
    return out


@router.get("/{site}/usage", summary="Account quota for one site")
async def site_usage(site: Provider, request: Request, refresh: bool = False):
    browser = request.app.state.browser
    try:
        return await browser.refresh_usage(site.value) if refresh else browser.usage.get(site.value)
    except Exception as exc:
        return {**browser.usage.get(site.value), "error": str(exc)}


@router.get("/sessions", summary="Named sessions and the chat each one remembers per site")
async def sessions(request: Request):
    return request.app.state.sessions.all()


@router.delete("/sessions/{name}", summary="Forget a session (its chats stay in your accounts)")
async def forget_session(name: str, request: Request):
    return {"deleted": request.app.state.sessions.delete(name) if NAME_RE.match(name) else False}


@router.get("/health", summary="Health check")
async def health(request: Request, check_login: bool = False):
    browser = request.app.state.browser
    connected = browser.is_connected()
    out = {
        "status": "ok" if connected else "degraded",
        "browser_alive": connected,
        "default_provider": PROVIDER,
        "headless": HEADLESS,
        "session_exists": os.path.exists(SESSION_FILE),
        "sites": {k: {"tab_open": bool(s.page and not s.page.is_closed())} for k, s in browser.sites.items()},
    }
    if check_login:
        for k, v in (await browser.login_status()).items():
            out["sites"][k].update(v)
    return out


@router.get("/api", summary="API contract summary and usage examples")
async def api_guide(request: Request):
    base = str(request.base_url).rstrip("/")
    return {
        "base_url": base,
        "docs_url": f"{base}/docs",
        "behavior": {
            "new_chat_default": "Requests without chat_id or session automatically open a new chat and return chat_id.",
            "api_mode_default": "Requests use a direct API-LLM system prompt by default. Pass system='...' to customize, or raw=true to disable.",
        },
        "endpoints": {
            "POST /ask": "Prompt default provider (JSON). Body: {prompt, provider?, system?, raw?, chat_id?, new_chat?, session?}",
            "POST /ask/stream": "Prompt default provider (SSE stream: start -> message -> done | error)",
            "POST /{site}/ask": "Prompt chatgpt or claude specifically (JSON)",
            "POST /{site}/ask/stream": "Prompt chatgpt or claude specifically (SSE stream)",
            "GET /{site}/chats": "List live account chats (?limit=50&q=search)",
            "GET /{site}/chats/{chat_id}": "Read a chat's title and message history",
            "PATCH /{site}/chats/{chat_id}": "Rename a chat ({title})",
            "DELETE /{site}/chats/{chat_id}": "Delete a chat",
            "GET /usage": "Account quota for both sites (?refresh=true)",
            "GET /sessions": "List named sessions",
            "DELETE /sessions/{name}": "Forget a named session",
            "GET /health": "Server & browser status (?check_login=true)",
        },
        "examples": {
            "new_api_call": f'curl -s {base}/claude/ask -H "Content-Type: application/json" -d \'{{"prompt":"Return 3 JSON tags for TypeScript"}}\'',
            "continue_chat": f'curl -s {base}/claude/ask -H "Content-Type: application/json" -d \'{{"prompt":"Make them lowercase","chat_id":"<id>"}}\'',
            "custom_system": f'curl -s {base}/chatgpt/ask -H "Content-Type: application/json" -d \'{{"system":"Reply only in SQL","prompt":"Top 5 users by orders"}}\'',
            "sse_stream": f'curl -N {base}/claude/ask/stream -H "Content-Type: application/json" -d \'{{"prompt":"Explain Raft in 4 bullets"}}\'',
        },
    }
