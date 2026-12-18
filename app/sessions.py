"""
sessions.py — named sessions: one remembered chat per site, kept on disk.

A project asks with "session": "my-app" and keeps continuing the same ChatGPT
and Claude chats across server restarts, without tracking chat_ids itself.
Sites stay separate conversations. One small JSON file per session:

  {"chats": {"chatgpt": "<chat_id>", "claude": "<chat_id>"},
   "created_at": "...", "updated_at": "..."}
"""

import json
from datetime import datetime, timezone
from pathlib import Path


def _now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


class Sessions:
    def __init__(self, folder: Path):
        self.folder = folder
        folder.mkdir(parents=True, exist_ok=True)

    def _file(self, name: str) -> Path:
        return self.folder / f"{name}.json"   # name is pattern-checked by the API model

    def get(self, name: str) -> dict:
        try:
            return json.loads(self._file(name).read_text(encoding="utf-8"))
        except (OSError, ValueError):
            return {"chats": {}}

    def set_chat(self, name: str, site: str, chat_id: str) -> None:
        d = self.get(name)
        d["chats"][site] = chat_id
        d.setdefault("created_at", _now())
        d["updated_at"] = _now()
        self._file(name).write_text(json.dumps(d, indent=1), encoding="utf-8")

    def all(self) -> dict:
        out = {f.stem: self.get(f.stem) for f in self.folder.glob("*.json")}
        return dict(sorted(out.items(), key=lambda kv: kv[1].get("updated_at", ""), reverse=True))

    def delete(self, name: str) -> bool:
        try:
            self._file(name).unlink()
            return True
        except OSError:
            return False


if __name__ == "__main__":
    import tempfile
    s = Sessions(Path(tempfile.mkdtemp()))
    assert s.get("app") == {"chats": {}}
    s.set_chat("app", "claude", "c1")
    s.set_chat("app", "chatgpt", "g1")
    s.set_chat("app", "claude", "c2")
    assert s.get("app")["chats"] == {"claude": "c2", "chatgpt": "g1"}
    assert list(s.all()) == ["app"] and s.delete("app") and not s.delete("app")
    print("sessions ok")
