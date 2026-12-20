"""Small shared data helpers for ResearchCopilot runs."""

from __future__ import annotations

import datetime as _dt
import json
import secrets
from typing import Any

PHASES = [
    "limitations",
    "ideas",
    "baseline",
    "experimentation",
    "ablation",
    "drafting",
    "integrity",
    "completed",
]

PHASE_LABELS = {
    "limitations": "提取局限",
    "ideas": "生成与查新",
    "baseline": "复现基线",
    "experimentation": "假设实验 / 演化",
    "ablation": "消融分析",
    "drafting": "写作与评审",
    "integrity": "完整性审计",
    "completed": "完成",
}

TERMINAL_STATUSES = {"completed", "failed", "cancelled"}


def utcnow() -> str:
    return _dt.datetime.now(_dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def new_id(prefix: str, length: int = 6) -> str:
    return f"{prefix}-{secrets.token_hex(length // 2 + length % 2)[:length]}"


def slugify(text: str, max_len: int = 40) -> str:
    out = []
    for ch in str(text).lower():
        if ch.isalnum():
            out.append(ch)
        elif ch in " -_/":
            out.append("-")
    slug = "".join(out)
    while "--" in slug:
        slug = slug.replace("--", "-")
    return slug.strip("-")[:max_len] or "task"


def find_key(obj: Any, keys: tuple[str, ...] | list[str]) -> Any:
    """Return the first value found under any of ``keys`` in a nested structure."""
    if isinstance(obj, dict):
        for key in keys:
            if key in obj and obj[key] is not None:
                return obj[key]
        for value in obj.values():
            found = find_key(value, keys)
            if found is not None:
                return found
    elif isinstance(obj, list):
        for value in obj:
            found = find_key(value, keys)
            if found is not None:
                return found
    return None


def deep_get(obj: Any, dotted: str, default: Any = None) -> Any:
    cur = obj
    for part in dotted.split("."):
        if isinstance(cur, dict) and part in cur:
            cur = cur[part]
        elif isinstance(cur, list) and part.isdigit() and int(part) < len(cur):
            cur = cur[int(part)]
        else:
            return default
    return cur


def compact_json(obj: Any, limit: int | None = None) -> str:
    text = json.dumps(obj, ensure_ascii=False, indent=2, sort_keys=False)
    if limit is not None and len(text) > limit:
        return text[:limit] + "\n... (truncated)"
    return text


def metric_value(metrics: dict[str, Any], *names: str, default: float | None = None) -> float | None:
    """Find a numeric metric by trying several names, including dotted paths."""
    for name in names:
        val = deep_get(metrics, name)
        if isinstance(val, (int, float)) and not isinstance(val, bool):
            return float(val)
    return default
