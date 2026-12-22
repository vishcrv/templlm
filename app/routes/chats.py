"""
routes/chats.py — Live account chat management (list, read, rename, delete)
"""

from fastapi import APIRouter, HTTPException, Request

from app.models import Provider, RenameChatRequest

router = APIRouter()


@router.get("/{site}/chats", summary="List recent chats from the logged-in account")
async def list_chats(site: Provider, request: Request, limit: int = 50, q: str | None = None):
    try:
        chats = await request.app.state.browser.list_chats(site.value, limit=max(1, min(limit, 100)))
        if q:
            needle = q.strip().lower()
            chats = [c for c in chats if needle in (c.get("title") or "").lower()]
        return {"provider": site.value, "chats": chats}
    except Exception as exc:
        raise HTTPException(status_code=502, detail=str(exc))


@router.get("/{site}/chats/{chat_id}", summary="Get a chat's title and message history")
async def get_chat(site: Provider, chat_id: str, request: Request):
    try:
        return await request.app.state.browser.get_chat(site.value, chat_id)
    except Exception as exc:
        raise HTTPException(status_code=502, detail=str(exc))


@router.patch("/{site}/chats/{chat_id}", summary="Rename a chat in the logged-in account")
async def rename_chat(site: Provider, chat_id: str, body: RenameChatRequest, request: Request):
    try:
        return await request.app.state.browser.rename_chat(site.value, chat_id, body.title.strip())
    except Exception as exc:
        raise HTTPException(status_code=502, detail=str(exc))


@router.delete("/{site}/chats/{chat_id}", summary="Delete a chat from the logged-in account")
async def delete_chat(site: Provider, chat_id: str, request: Request):
    try:
        return await request.app.state.browser.delete_chat(site.value, chat_id)
    except Exception as exc:
        raise HTTPException(status_code=502, detail=str(exc))
