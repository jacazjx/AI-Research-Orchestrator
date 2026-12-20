"""Snapshot skill entries and their declared resources without executing package code."""

from __future__ import annotations

import hashlib
import json
import os
import re
import shutil
from pathlib import Path
from typing import Any

POOL_ENV = "RESEARCH_COPILOT_SKILL_POOL"
_DEFAULT_POOL = Path(__file__).resolve().parent.parent / "orca-plugin" / "research-copilot" / "skills"
_SKILL_ID = re.compile(r"[a-z0-9]+(?:-[a-z0-9]+)*")
_METADATA = ("id", "title", "description", "version", "path", "source", "license")
_MAX_INDEX = 64 * 1024
_MAX_SKILL = 48 * 1024
_MAX_COUNT = 100


def _digest(body: bytes) -> str:
    return hashlib.sha256(body).hexdigest()


def _read_member(root: Path, rel: str, limit: int) -> bytes:
    path = root / rel
    if path.resolve() != path or not path.is_file():
        raise ValueError(f"skill pool entry must be a regular in-pool file: {rel}")
    with path.open("rb") as stream:
        body = stream.read(limit + 1)
    if len(body) > limit or not body.strip():
        raise ValueError(f"empty or oversized skill pool file: {rel}")
    body.decode("utf-8")
    return body


def load_pool(root: Path | None = None) -> list[tuple[dict[str, Any], bytes]]:
    """Load only the indexed SKILL.md files; never scan or execute pool contents."""
    explicit = os.environ.get(POOL_ENV)
    if root is None and not explicit and not _DEFAULT_POOL.is_dir():
        return []  # standalone engine or old checkout, no implicit skill source
    root = (root or (Path(explicit) if explicit else _DEFAULT_POOL)).expanduser().resolve()
    index = json.loads(_read_member(root, "index.json", _MAX_INDEX))
    rows = index.get("skills") if isinstance(index, dict) and index.get("schema_version") == 1 else None
    if not isinstance(rows, list) or len(rows) > _MAX_COUNT:
        raise ValueError("invalid skills/index.json; expected schema_version 1 and a bounded skills list")

    entries = []
    seen = set()
    for row in rows:
        if not isinstance(row, dict) or any(
            not isinstance(row.get(key), str) or not row[key].strip() or len(row[key]) > 600
            for key in _METADATA
        ):
            raise ValueError("skill index rows require id, title, description, version, path, source and license")
        slug = row["id"]
        if len(slug) > 70 or not _SKILL_ID.fullmatch(slug) or slug in seen:
            raise ValueError(f"invalid or duplicate skill id: {slug}")
        seen.add(slug)
        rel = f"{slug}/SKILL.md"
        if row["path"] != rel:
            raise ValueError(f"skill {slug} must reference {rel}")
        body = _read_member(root, rel, _MAX_SKILL)
        entry = {key: row[key] for key in _METADATA}
        if row.get("resources"):
            for file in row["resources"]:
                if (not re.fullmatch(r"[\w./-]+", file) or file == "SKILL.md"
                        or any(part in {"", ".", ".."} for part in file.split("/"))):
                    raise ValueError(f"invalid resource path for {slug}: {file}")
                item = root / slug / file
                if item.resolve() != item or not item.is_file():
                    raise ValueError(f"missing or linked skill resource: {item}")
            entry["resources"] = row["resources"]
        entry["sha256"] = _digest(body)
        entries.append((entry, body))
    return entries


def snapshot_pool(dest: Path, entries: list[tuple[dict[str, Any], bytes]]) -> dict[str, Any] | None:
    if not entries:
        return None
    source = Path(os.environ.get(POOL_ENV) or _DEFAULT_POOL).expanduser().resolve()
    for entry, body in entries:
        target = dest / entry["path"]
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(body)
        for file in entry.get("resources", []):
            member = target.parent / file
            member.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(source / entry["id"] / file, member)
    index = {"schema_version": 1, "skills": [entry for entry, _ in entries]}
    payload = (json.dumps(index, indent=2, ensure_ascii=False) + "\n").encode("utf-8")
    (dest / "index.json").write_bytes(payload)
    return {"index_sha256": _digest(payload), "skills": [entry["id"] for entry, _ in entries]}


def verify_snapshot(dest: Path, descriptor: dict[str, Any]) -> None:
    """Fail closed if the selected run's index or versioned Markdown changes."""
    dest = dest.resolve()
    index_body = _read_member(dest, "index.json", 2 * 1024 * 1024 + _MAX_INDEX)
    if _digest(index_body) != descriptor.get("index_sha256"):
        raise ValueError("the run's skill index has changed; restore its snapshot or create a new run")
    index = json.loads(index_body)
    for entry in index["skills"]:
        body = _read_member(dest, entry["path"], _MAX_SKILL)
        if _digest(body) != entry["sha256"]:
            raise ValueError(f"skill {entry['id']} changed within this run; restore the snapshot or create a new run")
