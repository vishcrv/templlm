"""
config.py — centralised environment configuration

Everything user-specific lives in TEMPLLM_HOME (default ~/.templlm): .env,
session.json, usage.json, logs and screenshots. The CLI creates it.
"""

import os
from pathlib import Path

from dotenv import load_dotenv

HOME = Path(os.getenv("TEMPLLM_HOME") or Path.home() / ".templlm")
HOME.mkdir(parents=True, exist_ok=True)
load_dotenv(HOME / ".env")

# ── Connection mode ────────────────────────────────────────────────────────────
#
#  MODE A — CDP (recommended)
#           Connect to templlm's running Chrome via Chrome DevTools Protocol.
#           Set CDP_URL=http://127.0.0.1:9222
#
#  MODE B — Fallback (no login)
#           Playwright launches fresh Chromium, restores session.json if it
#           exists, and goes straight to the chat site. No login flow — ever.
#           If not authenticated, requests to that site fail with a clear error.
#
CDP_URL: str = os.getenv("CDP_URL", "")

# ── Default chat site for /ask (each site also has its own /<site>/ask) ──────
PROVIDER: str = os.getenv("PROVIDER", "chatgpt").strip().lower()

# ── Browser / Playwright ──────────────────────────────────────────────────────
SESSION_FILE: str     = os.getenv("SESSION_FILE", str(HOME / "session.json"))
HEADLESS: bool        = os.getenv("HEADLESS", "false").lower() == "true"
RESPONSE_TIMEOUT: int = int(os.getenv("RESPONSE_TIMEOUT", "120"))

# ── Server ────────────────────────────────────────────────────────────────────
HOST: str = os.getenv("HOST", "127.0.0.1")
PORT: int = int(os.getenv("PORT", "8000"))
