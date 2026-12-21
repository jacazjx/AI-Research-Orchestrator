"""Local, reversible skill-catalog overrides shared by the Dashboard and run creation."""

from __future__ import annotations

import json
import os
import tempfile
import time
from contextlib import contextmanager
from pathlib import Path
from typing import Any, Iterator

from .skills import _MAX_COUNT, _MAX_SKILL, _SKILL_ID, _digest, load_pool

LIBRARY_ENV = "RESEARCH_COPILOT_SKILL_LIBRARY"
_MAX_LIBRARY = 2 * 1024 * 1024
_MAX_REQUEST = 128 * 1024
_FIELDS = ("id", "title", "description", "version", "source", "license", "body")


def library_path() -> Path:
    path = os.environ.get(LIBRARY_ENV)
    return Path(path).expanduser() if path else Path.home() / ".researchcopilot" / "skills-library.json"


def _read_json(path: Path, limit: int) -> Any:
    with path.open("rb") as stream:
        raw = stream.read(limit + 1)
    if len(raw) > limit:
        raise ValueError("技能库或表单内容过大")
    return json.loads(raw)


def _clean_skill(data: dict[str, Any]) -> dict[str, str]:
    fields: dict[str, str] = {}
    for name in _FIELDS:
        value = data.get(name)
        if not isinstance(value, str) or not value.strip():
            raise ValueError(f"请填写 {name}")
        if len(value.encode("utf-8")) > (_MAX_SKILL if name == "body" else 600):
            raise ValueError(f"{name} 太长")
        fields[name] = value if name == "body" else value.strip()
    slug = fields["id"]
    if len(slug) > 70 or not _SKILL_ID.fullmatch(slug):
        raise ValueError("技能 ID 只允许小写字母、数字与连字符")
    return fields


def _read_overrides(path: Path) -> dict[str, dict[str, Any]]:
    try:
        data = _read_json(path, _MAX_LIBRARY)
    except FileNotFoundError:
        return {}
    rows = data.get("overrides") if isinstance(data, dict) and data.get("schema_version") == 1 else None
    if not isinstance(rows, dict) or len(rows) > _MAX_COUNT:
        raise ValueError("技能库格式不正确")
    for slug, row in rows.items():
        if len(slug) > 70 or not _SKILL_ID.fullmatch(slug) or not isinstance(row, dict):
            raise ValueError("技能库包含无效 ID 或记录")
        for key in ("enabled", "deleted"):
            if key in row and not isinstance(row[key], bool):
                raise ValueError("技能状态格式不正确")
        if "definition" in row:
            if not isinstance(row["definition"], dict) or _clean_skill(row["definition"])["id"] != slug:
                raise ValueError("技能定义与 ID 不匹配")
    return rows


def _catalog(overrides: dict[str, dict[str, Any]]) -> list[dict[str, Any]]:
    base = {entry["id"]: {**entry, "body": body.decode("utf-8")}
            for entry, body in load_pool()}
    rows = []
    for slug in list(base) + sorted(overrides.keys() - base.keys()):
        patch = overrides.get(slug, {})
        definition = patch.get("definition") or base.get(slug)
        if definition:
            rows.append({
                **_clean_skill(definition),
                "resources": base.get(slug, {}).get("resources", []),
                "builtin": slug in base,
                "enabled": patch.get("enabled", True),
                "deleted": patch.get("deleted", False),
            })
    if len(rows) > _MAX_COUNT:
        raise ValueError(f"技能库上限为 {_MAX_COUNT} 项（含已移除技能）")
    return rows


def active_pool() -> list[tuple[dict[str, Any], bytes]]:
    """Resolve once at run creation. No live run reads the mutable catalog."""
    entries = []
    for row in _catalog(_read_overrides(library_path())):
        # Only the initial Orca launch can receive the private intake prompt.
        if row["id"] != "grill-me" and row["enabled"] and not row["deleted"]:
            body = row["body"].encode("utf-8")
            entry = {key: row[key] for key in _FIELDS if key != "body"}
            entry.update(path=f"{entry['id']}/SKILL.md", sha256=_digest(body))
            if row["resources"]:
                entry["resources"] = row["resources"]
            entries.append((entry, body))
    return entries


@contextmanager
def _catalog_lock(path: Path) -> Iterator[None]:
    """Serialize updates across plugin windows; OS releases the lock on exit."""
    path.parent.mkdir(parents=True, exist_ok=True)
    lock = path.with_suffix(path.suffix + ".lock")
    with lock.open("a+b") as handle:
        if handle.seek(0, os.SEEK_END) == 0:
            handle.write(b"\0")
            handle.flush()
        handle.seek(0)
        if os.name == "nt":
            import msvcrt
            acquire = lambda: msvcrt.locking(handle.fileno(), msvcrt.LK_NBLCK, 1)
            release = lambda: msvcrt.locking(handle.fileno(), msvcrt.LK_UNLCK, 1)
        else:
            import fcntl
            acquire = lambda: fcntl.flock(handle, fcntl.LOCK_EX | fcntl.LOCK_NB)
            release = lambda: fcntl.flock(handle, fcntl.LOCK_UN)
        deadline = time.monotonic() + 4
        while True:
            try:
                acquire()
                break
            except OSError as exc:
                if time.monotonic() >= deadline:
                    raise ValueError("技能库正在保存，请稍后重试") from exc
                time.sleep(0.05)
        try:
            yield
        finally:
            handle.seek(0)
            release()


def _write_overrides(path: Path, rows: dict[str, dict[str, Any]]) -> None:
    raw = (json.dumps({"schema_version": 1, "overrides": rows}, ensure_ascii=False, indent=2) + "\n").encode("utf-8")
    if len(raw) > _MAX_LIBRARY:
        raise ValueError("技能库已达到容量上限")
    fd, name = tempfile.mkstemp(dir=path.parent, prefix=".skills-library-", suffix=".tmp")
    try:
        with os.fdopen(fd, "wb") as stream:
            stream.write(raw)
        os.replace(name, path)
    finally:
        Path(name).unlink(missing_ok=True)


def manage_library(action: str, request_file: Path | None = None) -> list[dict[str, Any]]:
    path = library_path()
    if action == "list":
        return _catalog(_read_overrides(path))
    request = _read_json(request_file, _MAX_REQUEST) if request_file is not None else None
    slug = request.get("id") if isinstance(request, dict) else None
    if not isinstance(slug, str) or not _SKILL_ID.fullmatch(slug) or len(slug) > 70:
        raise ValueError("技能 ID 无效")
    with _catalog_lock(path):
        rows = _read_overrides(path)
        current = next((row for row in _catalog(rows) if row["id"] == slug), None)
        existing = rows.get(slug, {})
        if action == "save":
            if current and current["deleted"]:
                raise ValueError("请先恢复已移除的技能")
            definition = _clean_skill(request)
            # A newly entered ID must never silently overwrite an existing skill.
            editing = request.get("editing") is True
            if editing != bool(current):
                raise ValueError("技能列表已变化或 ID 已存在，请刷新后重试")
            rows[slug] = {**existing, "definition": definition}
        else:
            if not current or (current["deleted"] and action != "restore"):
                raise ValueError("找不到可操作的技能，请刷新")
            if action == "set-enabled" and isinstance(request.get("enabled"), bool):
                rows[slug] = {**existing, "enabled": request["enabled"]}
            elif action in {"remove", "restore"}:
                rows[slug] = {**existing, "deleted": action == "remove"}
            else:
                raise ValueError("技能操作或状态无效")
        result = _catalog(rows)
        _write_overrides(path, rows)
        return result
