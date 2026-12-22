"""
models.py — Pydantic request / response schemas
"""

from enum import Enum
from typing import Optional

from pydantic import BaseModel, Field


class Provider(str, Enum):
    chatgpt = "chatgpt"
    claude  = "claude"


class AskRequest(BaseModel):
    prompt: str = Field(
        ..., min_length=1, max_length=100000,
        description="The prompt to send",
    )
    system: Optional[str] = Field(
        None, max_length=20000,
        description="Optional system instructions; overrides the default API-mode prompt",
    )
    raw: bool = Field(
        False,
        description="If true, send prompt as-is without the API-LLM system prompt (used by interactive chat)",
    )
    new_chat: Optional[bool] = Field(
        None,
        description="Start a new chat. Defaults to true when neither chat_id nor session is provided",
    )
    chat_id: Optional[str] = Field(
        None, pattern=r"^[\w-]{1,100}$",
        description="Continue this chat (the chat_id from an earlier answer); wins over new_chat",
    )
    provider: Optional[Provider] = Field(
        None, description="Site for /ask and /ask/stream; default is PROVIDER in ~/.templlm/.env",
    )
    session: Optional[str] = Field(
        None, pattern=r"^[A-Za-z0-9_][\w.-]{0,63}$",
        description="Named session: continue this session's chat on the site (new_chat=true restarts it)",
    )


class RenameChatRequest(BaseModel):
    title: str = Field(..., min_length=1, max_length=200, description="New title for the chat")


class AskResponse(BaseModel):
    status: str = Field(
        ..., description="'ok' on success, 'error' on failure",
    )
    provider: Optional[Provider] = Field(None, description="Site that answered")
    session: Optional[str] = Field(None, description="Session the chat is remembered under")
    chat_id: Optional[str] = Field(
        None, description="Chat the answer is in; send it back to continue that chat",
    )
    response: Optional[str] = Field(
        None, description="The full response text",
    )
    error: Optional[str] = Field(
        None, description="Error message (only present when status='error')",
    )
