"""
usage.py — real account quota per site, read from the sites' own API responses.

ChatGPT: POST /backend-api/conversation/init (per-feature limits, model limits)
         GET  /backend-api/wham/usage          (plan + Codex quota window)
Claude:  completion stream `message_limit` event (5h / 7d windows, every plan)
         GET  /api/organizations/{org}/usage   (paid plans; all null on free)

Every parser returns {"plan"?, "status"?, "limits": {name: {...}}}; UsageStore
merges them per site and keeps the latest snapshot in usage.json.
"""

import json
import logging
from datetime import datetime, timezone
from pathlib import Path

logger = logging.getLogger("usage")


def _iso(epoch) -> str | None:
    return datetime.fromtimestamp(epoch, timezone.utc).isoformat() if epoch else None


def from_chatgpt_init(d: dict) -> dict:
    limits = {
        x["feature_name"]: {"remaining": x.get("remaining"), "resets_at": x.get("reset_after")}
        for x in d.get("limits_progress") or []
    }
    out = {"limits": limits}
    # Shape undocumented and empty until a model limit is near; passed through as-is
    if d.get("model_limits"):
        out["model_limits"] = d["model_limits"]
    if d.get("blocked_features"):
        out["blocked_features"] = d["blocked_features"]
    return out


def from_chatgpt_wham(d: dict) -> dict:
    rl = d.get("rate_limit") or {}
    limits = {}
    for key in ("primary_window", "secondary_window"):
        w = rl.get(key)
        if w:
            limits[f"codex_{key.split('_')[0]}"] = {
                "used_percent": w.get("used_percent"),
                "resets_at":    _iso(w.get("reset_at")),
                "status":       "limit_reached" if rl.get("limit_reached") else "ok",
            }
    return {"plan": d.get("plan_type"), "limits": limits}


def from_claude_stream(body: str) -> dict:
    msg = None
    for line in body.splitlines():
        if line.startswith("data:") and '"message_limit"' in line:
            msg = json.loads(line[5:]).get("message_limit")
    if not msg:
        return {}
    limits = {
        name: {
            # stream utilization is a 0–1 fraction
            "used_percent": round(w["utilization"] * 100, 1) if w.get("utilization") is not None else None,
            "resets_at":    _iso(w.get("resets_at")),
            "status":       w.get("status"),
        }
        for name, w in (msg.get("windows") or {}).items()
    }
    return {"status": msg.get("type"), "limits": limits}


def from_claude_org(d: dict) -> dict:
    names = {"five_hour": "5h", "seven_day": "7d"}
    limits = {
        names.get(k, k): {"used_percent": v.get("utilization"), "resets_at": v.get("resets_at")}
        for k, v in d.items()
        if isinstance(v, dict) and "utilization" in v
    }
    return {"limits": limits} if limits else {}


class UsageStore:
    def __init__(self, path: Path):
        self.path = path
        try:
            self.data: dict = json.loads(path.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            self.data = {}

    def update(self, site: str, part: dict) -> None:
        if not part:
            return
        cur = self.data.setdefault(site, {"limits": {}})
        for k, v in part.items():
            if k == "limits":
                cur["limits"].update(v)
            elif v is not None:
                cur[k] = v
        cur["updated_at"] = datetime.now(timezone.utc).isoformat(timespec="seconds")
        try:
            self.path.write_text(json.dumps(self.data, indent=1), encoding="utf-8")
        except OSError as exc:
            logger.warning("Could not save %s: %s", self.path, exc)

    def get(self, site: str | None = None) -> dict:
        return self.data.get(site, {}) if site else self.data


if __name__ == "__main__":
    # Self-check against response shapes captured live on 2026-12-18
    s = from_claude_stream('event: message_limit\ndata: {"type":"message_limit","message_limit":{"type":"within_limit",'
                           '"windows":{"5h":{"status":"within_limit","resets_at":1797574200,"utilization":0.05}}}}\n')
    assert s["status"] == "within_limit" and s["limits"]["5h"]["used_percent"] == 5.0, s
    g = from_chatgpt_init({"limits_progress": [{"feature_name": "reason", "remaining": 48, "reset_after": "x"}], "model_limits": []})
    assert g == {"limits": {"reason": {"remaining": 48, "resets_at": "x"}}}, g
    w = from_chatgpt_wham({"plan_type": "free", "rate_limit": {"limit_reached": False, "primary_window": {"used_percent": 0, "reset_at": 1800149921}}})
    assert w["plan"] == "free" and w["limits"]["codex_primary"]["status"] == "ok", w
    assert from_claude_org({"five_hour": None, "limits": []}) == {}
    assert from_claude_org({"five_hour": {"utilization": 12.0, "resets_at": "r"}})["limits"]["5h"]["used_percent"] == 12.0
    print("usage parsers ok")
