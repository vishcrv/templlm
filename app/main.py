"""
main.py — FastAPI app; the browser lives on app.state for the app's lifetime
"""

import logging
from contextlib import asynccontextmanager

from fastapi import FastAPI

from app.config import (
    SESSION_FILE,
    HEADLESS,
    RESPONSE_TIMEOUT,
    CDP_URL,
    PROVIDER,
)
from app.browser import ChatBrowser
from app.routes.ask import router as ask_router

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] %(name)s — %(message)s",
)
logger = logging.getLogger("main")


@asynccontextmanager
async def lifespan(app: FastAPI):
    logger.info("Launching %s browser — headless=%s", PROVIDER, HEADLESS)

    browser = ChatBrowser(
        session_file=SESSION_FILE,
        headless=HEADLESS,
        response_timeout=RESPONSE_TIMEOUT,
        cdp_url=CDP_URL,
        provider=PROVIDER,
    )
    await browser.start()
    app.state.browser = browser
    logger.info("Browser ready")
    yield
    logger.info("Shutting down browser")
    await browser.stop()


app = FastAPI(
    title="templlm",
    description=(
        "JSON + SSE-streaming endpoints that drive ChatGPT or Claude via Playwright. "
        "Mode A: CDP (recommended). Mode B: fresh Chromium, no login."
    ),
    version="1.0.1",
    lifespan=lifespan,
)

app.include_router(ask_router)