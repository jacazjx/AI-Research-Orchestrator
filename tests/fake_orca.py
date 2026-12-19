"""Fake Orca CLI used by tests/test_orca_adapter.py.

It logs every invocation to FAKE_ORCA_LOG and implements just enough of the
Orca commands used by scientist_two.adapters.orca.OrcaAdapter.
"""

from __future__ import annotations

import json
import os
import re
import sys
from pathlib import Path


def emit(payload: dict, code: int = 0) -> None:
    print(json.dumps(payload, ensure_ascii=False))
    raise SystemExit(code)


def flag(argv: list[str], name: str, default: str | None = None) -> str | None:
    if name in argv:
        idx = argv.index(name)
        if idx + 1 < len(argv):
            return argv[idx + 1]
    return default


def main() -> None:
    argv = sys.argv[1:]
    log_path = os.environ.get("FAKE_ORCA_LOG")
    if log_path:
        with open(log_path, "a", encoding="utf-8") as fh:
            fh.write(json.dumps({"argv": argv, "cwd": os.getcwd()}, ensure_ascii=False) + "\n")
    mode = os.environ.get("FAKE_ORCA_MODE", "")

    if not argv:
        emit({"ok": False, "error": {"message": "no args"}}, 1)

    if argv[:1] == ["status"]:
        emit({"ok": True, "result": {"app": {"running": True}}})
    if argv[:2] == ["agent", "installed"]:
        emit({"ok": True, "result": {"agents": [{"id": "claude", "default": False}, {"id": "codex", "default": True}]}})

    if argv[:2] == ["worktree", "create"]:
        name = flag(argv, "--name", "wt")
        base = Path(os.environ.get("FAKE_ORCA_WORKTREES", Path.cwd() / "fake-worktrees"))
        dest = base / str(name)
        dest.mkdir(parents=True, exist_ok=True)
        emit({"ok": True, "result": {"worktree": {"id": f"repo1::{dest}", "path": str(dest), "branch": f"b-{name}"}}})

    if argv[:2] == ["agent", "launch"]:
        prompt = flag(argv, "--prompt", "") or ""
        launch_result = {
            "ok": True,
            "result": {
                "sessionId": "sess-1",
                "launch": {
                    "outcome": {"kind": "structured", "handle": "term-1"},
                    "receipt": {"detail": "chat supported"},
                },
            },
        }
        m = re.search(r"JSON result to `([^`]+)`", prompt)
        if m and mode != "noresult":
            result_path = Path(m.group(1))
            result_path.parent.mkdir(parents=True, exist_ok=True)
            result_path.write_text(
                json.dumps(
                    {
                        "status": "ok",
                        "summary": "fake agent completed",
                        "data": {"fake": True, "result_file": str(result_path), "worktree": flag(argv, "--worktree")},
                    }
                ),
                encoding="utf-8",
            )
        emit(launch_result)

    if argv[:2] == ["agent", "list"]:
        emit(
            {
                "ok": True,
                "result": {
                    "agents": [
                        {
                            "orcaSessionId": "sess-1",
                            "state": os.environ.get("FAKE_ORCA_AGENT_STATE", "done"),
                            "lastAssistantMessage": "I finished without writing a result file.",
                        }
                    ]
                },
            }
        )

    if argv[:2] == ["agent", "read"]:
        emit({"ok": True, "result": {"entries": [{"role": "assistant", "text": "fake transcript log line"}]}})
    if argv[:2] == ["terminal", "read"]:
        emit({"ok": True, "result": {"lines": ["fake terminal log line"]}})
    if argv[:2] == ["terminal", "close"]:
        emit({"ok": True, "result": {"closed": True}})

    if argv[:2] == ["orchestration", "run-create"]:
        if os.environ.get("FAKE_ORCA_FAIL_RUNCREATE") == "1":
            emit({"ok": False, "error": {"message": "no caller bound"}}, 1)
        emit({"ok": True, "result": {"runId": "orun-1"}})

    if argv[:2] == ["orchestration", "worker-start"]:
        emit({"ok": True, "result": {"dispatch": {"id": "disp-1"}, "handle": "term-orch"}})

    if argv[:2] == ["orchestration", "worker-show"]:
        emit({"ok": True, "result": {"dispatch": {"id": "disp-1", "status": os.environ.get("FAKE_ORCA_WORKER_STATE", "running")}}})

    if argv[:2] == ["orchestration", "worker-read"]:
        emit({"ok": True, "result": {"text": "fake worker log line"}})

    if argv[:2] == ["orchestration", "worker-stop"]:
        emit({"ok": True, "result": {"stopped": True}})

    emit({"ok": False, "error": {"message": f"unsupported fake command: {argv}"}}, 1)


if __name__ == "__main__":
    main()
