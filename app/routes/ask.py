"""
routes/ask.py — All API endpoints
"""

import json
import logging
import os

from fastapi import APIRouter, Request
from fastapi.responses import StreamingResponse

from app.models import AskRequest, AskResponse

logger = logging.getLogger("routes.ask")

router = APIRouter()


# ── SSE helpers ────────────────────────────────────────────────────────────────

def sse_event(data: str, event: str = "message") -> str:
    """Format a single SSE event (data is JSON, so it has no raw newlines)."""
    return f"event: {event}\ndata: {data}\n\n"


async def _stream_sse(gpt_browser, prompt: str, new_chat: bool = False):
    """
    Async generator yielding SSE-formatted events.
    Events: start → message (chunks) → done | error
    """
    try:
        yield sse_event(json.dumps({"status": "started"}), event="start")

        full_response: list[str] = []
        async for chunk in gpt_browser.ask_stream(prompt, new_chat=new_chat):
            full_response.append(chunk)
            yield sse_event(json.dumps({"delta": chunk}), event="message")

        yield sse_event(
            json.dumps({"full_response": "".join(full_response)}),
            event="done",
        )

    except Exception as exc:
        logger.exception("Error during streaming: %s", exc)
        yield sse_event(json.dumps({"error": str(exc)}), event="error")


# ── Endpoints ──────────────────────────────────────────────────────────────────

@router.post(
    "/ask",
    response_model=AskResponse,
    summary="Send a prompt and receive a JSON response",
)
async def ask(body: AskRequest, request: Request):
    """
    Collects the full streamed response and returns it as a single JSON object.
    Ideal for Postman, curl, and any HTTP client that doesn't support SSE.
    """
    gpt_browser = request.app.state.browser

    try:
        chunks: list[str] = []
        async for chunk in gpt_browser.ask_stream(body.prompt, new_chat=body.new_chat):
            chunks.append(chunk)

        return AskResponse(status="ok", response="".join(chunks))

    except Exception as exc:
        logger.exception("Error in /ask: %s", exc)
        return AskResponse(status="error", error=str(exc))


@router.post(
    "/ask/stream",
    summary="Send a prompt and stream the response via SSE",
    response_description="Server-Sent Events stream",
)
async def ask_stream(body: AskRequest, request: Request):
    """SSE streaming endpoint — use this from frontends that consume EventSource."""
    return StreamingResponse(
        _stream_sse(request.app.state.browser, body.prompt, new_chat=body.new_chat),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "X-Accel-Buffering": "no",
        },
    )


@router.get("/health", summary="Health check")
async def health(request: Request):
    from app.config import SESSION_FILE, HEADLESS

    browser_alive = await request.app.state.browser._is_browser_alive()

    return {
        "status": "ok" if browser_alive else "degraded",
        "browser_alive": browser_alive,
        "headless": HEADLESS,
        "session_exists": os.path.exists(SESSION_FILE),
    }

