"""
main.py — FastAPI app; the browser lives on app.state for the app's lifetime
"""

import logging
from contextlib import asynccontextmanager

from fastapi import FastAPI

from app.config import (
    HOME,
    SESSION_FILE,
    HEADLESS,
    RESPONSE_TIMEOUT,
    CDP_URL,
    PROVIDER,
)
from app.browser import ChatBrowser, PROVIDERS
from app.sessions import Sessions
from app.routes.ask import router as ask_router
from app.routes.chats import router as chats_router

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] %(name)s — %(message)s",
)
logger = logging.getLogger("main")


@asynccontextmanager
async def lifespan(app: FastAPI):
    if PROVIDER not in PROVIDERS:
        raise ValueError(f"Unknown PROVIDER {PROVIDER!r}; use one of {', '.join(PROVIDERS)}")
    logger.info("Launching browser — default site=%s headless=%s home=%s", PROVIDER, HEADLESS, HOME)

    browser = ChatBrowser(
        home=HOME,
        session_file=SESSION_FILE,
        headless=HEADLESS,
        response_timeout=RESPONSE_TIMEOUT,
        cdp_url=CDP_URL,
    )
    await browser.start()
    app.state.browser  = browser
    app.state.sessions = Sessions(HOME / "sessions")
    logger.info("Browser ready")
    yield
    logger.info("Shutting down browser")
    await browser.stop()


app = FastAPI(
    title="templlm",
    description=(
        "Local REST & SSE API driving logged-in ChatGPT and Claude tabs via Playwright.\n\n"
        "- **Stateless API mode by default**: prompts are framed for direct API responses (no chat filler), "
        "overridable via `system` or `raw: true`.\n"
        "- **Auto new-chat**: first hit without `chat_id` or `session` opens a fresh chat and returns `chat_id`.\n"
        "- **Live chat CRUD**: list, inspect, rename, and delete chats via `/{site}/chats`."
    ),
    version="1.2.0",
    lifespan=lifespan,
)

app.include_router(ask_router)
app.include_router(chats_router)