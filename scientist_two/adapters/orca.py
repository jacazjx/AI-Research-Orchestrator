"""Orca platform adapter.

Two execution backends are supported:

``agent`` (default)
    Each task becomes an Orca agent launch.  Isolated coding tasks get a fresh
    Orca worktree (``orca worktree create``), then the current working tree files
    are synced into it (so uncommitted local changes are visible), and the
    assigned Orca agent (``claude``, ``codex``, ``antigravity``, ...) is started
    there with ``orca agent launch``.  Analysis tasks launch in the current
    workspace.

``orchestration``
    Uses Orca's supervised worker orchestration: one ``run-create`` per
    ScientistTwo run, ``worker-start --spec-file`` per task, and
    ``worker-show`` / ``worker-read`` / ``worker-stop`` for lifecycle.  This is
    the right backend when the coordinator runs inside an Orca agent session
    that has a bound Run, or on a connected Orca server.

Workers always write their structured result to the absolute ``result_file``
path in the task specification.  The adapter reads that file; Orca state is
used for liveness, logs, and cancellation.
"""

from __future__ import annotations

import json
import os
import re
import shutil
import subprocess
import time
from pathlib import Path
from typing import Any

from .. import prompts
from ..models import find_key, slugify, utcnow
from ..store import RunStore
from .base import PollResult, WorkerAdapter

_TERMINAL_OK = {"completed", "complete", "done", "succeeded", "success"}
_TERMINAL_FAIL = {"failed", "error", "cancelled", "canceled", "exited", "stopped", "killed", "abandoned"}


class OrcaCliError(RuntimeError):
    def __init__(self, args: list[str], returncode: int, stdout: str, stderr: str):
        self.args_list = args
        self.returncode = returncode
        self.stdout = stdout
        self.stderr = stderr
        snippet = (stderr or stdout or "").strip()[:600]
        super().__init__(f"orca {' '.join(args[:3])} failed (exit {returncode}): {snippet}")


class OrcaAdapter(WorkerAdapter):
    name = "orca"
    synchronous = False

    def __init__(
        self,
        store: RunStore,
        project_root: str | Path,
        problem: dict[str, Any],
        run_config: dict[str, Any],
        options: dict[str, Any] | None = None,
    ):
        super().__init__(store, project_root, problem, run_config, options)
        opts = self.options
        self.orca_bin = (
            opts.get("orca_bin")
            or os.environ.get("ORCA_CLI_COMMAND")
            or "orca"
        )
        self.backend = opts.get("backend") or "agent"
        if self.backend not in {"agent", "orchestration"}:
            raise ValueError(f"unknown orca backend: {self.backend}")
        self.environment = opts.get("environment") or "local"
        self.sync_working_tree = bool(opts.get("sync_working_tree", True))
        self.settled_grace_seconds = float(opts.get("settled_grace_seconds", 5.0))
        self.orca_run_id: str | None = opts.get("orca_run_id")
        self.workspace_selector = opts.get("workspace_selector") or "current"
        self._warnings: list[str] = []

    # ================================================================== process helpers
    def _command(self, args: list[str]) -> list[str]:
        if isinstance(self.orca_bin, (list, tuple)):
            return [str(part) for part in self.orca_bin] + list(args)
        return [str(self.orca_bin), *args]

    def _run(self, args: list[str], timeout: float = 120.0) -> subprocess.CompletedProcess[str]:
        try:
            return subprocess.run(
                self._command(args),
                cwd=str(self.project_root),
                capture_output=True,
                text=True,
                encoding="utf-8",
                errors="replace",
                timeout=timeout,
                env=os.environ.copy(),
            )
        except FileNotFoundError as exc:
            raise OrcaCliError(args, 127, "", f"Orca CLI not found: {self.orca_bin} ({exc})") from exc
        except subprocess.TimeoutExpired as exc:
            raise OrcaCliError(args, 124, str(exc.stdout or ""), f"command timed out after {timeout}s") from exc

    def _parse_json_output(self, stdout: str) -> Any:
        text = (stdout or "").strip()
        if not text:
            raise ValueError("empty output")
        try:
            return json.loads(text)
        except json.JSONDecodeError:
            start = min([i for i in (text.find("{"), text.find("[")) if i >= 0], default=-1)
            if start < 0:
                raise
            end = max(text.rfind("}"), text.rfind("]"))
            return json.loads(text[start : end + 1])

    def _run_json(self, args: list[str], timeout: float = 120.0) -> Any:
        proc = self._run(args, timeout=timeout)
        if proc.returncode != 0:
            raise OrcaCliError(args, proc.returncode, proc.stdout, proc.stderr)
        try:
            data = self._parse_json_output(proc.stdout)
        except Exception as exc:
            raise OrcaCliError(args, proc.returncode, proc.stdout, f"invalid JSON output: {exc}") from exc
        if isinstance(data, dict) and data.get("ok") is False:
            err = data.get("error") or data.get("message") or data
            raise OrcaCliError(args, proc.returncode, proc.stdout, json.dumps(err, ensure_ascii=False))
        return data

    _SAFE_NAME = re.compile(r"[^a-zA-Z0-9._-]+")

    def _task_name(self, task: dict[str, Any]) -> str:
        raw = f"sw-{task.get('id', 'task')}"
        name = self._SAFE_NAME.sub("-", raw).strip("-")
        return name[:60] or "sw-task"

    # ================================================================== start
    def start(self, task: dict[str, Any], run: dict[str, Any], prompt_text: str) -> dict[str, Any]:
        if self.backend == "orchestration":
            try:
                return self._start_orchestration(task, run, prompt_text)
            except OrcaCliError as exc:
                # If we are not running inside a bound Orca coordinator, run-create
                # can fail.  Fall back to the direct agent/worktree backend.
                self._warnings.append(f"orchestration backend unavailable, falling back to agent backend: {exc}")
                self.backend = "agent"
        return self._start_agent(task, run, prompt_text)

    def _short_brief(self, task: dict[str, Any]) -> str:
        return prompts.compact_task_brief(task, task["prompt_file"], task["result_file"])

    # ------------------------------------------------------------------ agent backend
    def _start_agent(self, task: dict[str, Any], run: dict[str, Any], prompt_text: str) -> dict[str, Any]:
        meta: dict[str, Any] = {"backend": "agent", "started_at": utcnow()}
        worktree_info: dict[str, Any] | None = None
        workspace = {"kind": "current", "path": str(self.project_root)}
        selector = self.workspace_selector
        if task.get("isolated"):
            worktree_info, workspace, selector = self._create_worktree(task)
            meta["worktree"] = worktree_info
        brief = self._short_brief(task)
        args = [
            "agent",
            "launch",
            "--environment",
            self.environment,
            "--agent",
            str(task.get("agent") or "claude"),
            "--worktree",
            selector,
            "--prompt",
            brief,
            "--json",
        ]
        if task.get("model"):
            args += ["--model", str(task["model"])]
        if task.get("effort"):
            args += ["--effort", str(task["effort"])]
        try:
            res = self._run_json(args, timeout=120.0)
        except OrcaCliError:
            # Fallback: older Orca may not accept --environment on agent launch.
            fallback = [a for i, a in enumerate(args) if not (a == "--environment" or (i > 0 and args[i - 1] == "--environment"))]
            res = self._run_json(fallback, timeout=120.0)
            args = fallback
        parsed = self._parse_launch(res)
        meta.update(parsed)
        meta["workspace"] = workspace
        meta["commands"] = {"launch": args}
        if worktree_info:
            meta["commands"]["worktree_create"] = worktree_info.get("_command")
            worktree_info.pop("_command", None)
            meta["worktree"] = worktree_info
        return meta

    def _create_worktree(self, task: dict[str, Any]) -> tuple[dict[str, Any], dict[str, Any], str]:
        name = self._task_name(task)
        args = ["worktree", "create", "--environment", self.environment, "--name", name, "--json"]
        res = self._run_json(args, timeout=180.0)
        root = res.get("result") if isinstance(res, dict) and isinstance(res.get("result"), dict) else res
        wt = None
        if isinstance(root, dict):
            wt = root.get("worktree") if isinstance(root.get("worktree"), dict) else root
        path = None
        wt_id = None
        if isinstance(wt, dict):
            path = wt.get("path") or wt.get("worktreePath")
            wt_id = wt.get("id") or wt.get("worktreeId")
        if not path:
            path = find_key(res, ["worktreePath", "path"])
        if not wt_id:
            wt_id = find_key(res, ["worktreeId", "id"])
        if not path:
            raise OrcaCliError(args, 0, json.dumps(res), "could not determine created worktree path from Orca output")
        dest = Path(str(path))
        self._sync_working_tree(dest, task)
        info = {
            "id": wt_id,
            "path": str(dest),
            "name": name,
            "branch": find_key(res, ["branch"]),
            "_command": args,
        }
        workspace = {"kind": "worktree", "path": str(dest), "id": wt_id, "name": name}
        selector = f"path:{dest}" if "::" not in str(wt_id or "") else f"id:{wt_id}"
        return info, workspace, selector

    def _sync_working_tree(self, dest: Path, task: dict[str, Any]) -> None:
        """Copy the current working tree (tracked + untracked, non-ignored) into a new worktree.

        Orca worktrees branch from the repository base commit; copying here makes
        uncommitted edits in the coordinator workspace visible to the worker.
        Failures are non-fatal and recorded in the task prompt-side metadata.
        """
        if not self.sync_working_tree:
            return
        try:
            proc = subprocess.run(
                ["git", "-C", str(self.project_root), "ls-files", "-co", "--exclude-standard"],
                capture_output=True,
                text=True,
                encoding="utf-8",
                errors="replace",
                timeout=60,
            )
        except Exception:
            return
        if proc.returncode != 0:
            return
        dest_resolved = dest.resolve()
        src_root = self.project_root.resolve()
        for rel in proc.stdout.splitlines():
            rel = rel.strip()
            if not rel:
                continue
            src = (src_root / rel).resolve()
            try:
                src.relative_to(src_root)
            except ValueError:
                continue
            if not src.is_file():
                continue
            try:
                dpath = (dest_resolved / rel).resolve()
                dpath.relative_to(dest_resolved)
            except ValueError:
                continue
            try:
                if dest_resolved in src.parents:
                    continue
                dpath.parent.mkdir(parents=True, exist_ok=True)
                shutil.copy2(src, dpath)
            except OSError:
                continue

    def _parse_launch(self, res: Any) -> dict[str, Any]:
        root = res.get("result") if isinstance(res, dict) and isinstance(res.get("result"), dict) else res
        launch: dict[str, Any] = {}
        if isinstance(root, dict) and isinstance(root.get("launch"), dict):
            launch = root["launch"]
        outcome = launch.get("outcome") if isinstance(launch.get("outcome"), dict) else {}
        root_outcome = root.get("outcome") if isinstance(root, dict) and isinstance(root.get("outcome"), dict) else {}
        kind = outcome.get("kind") or launch.get("kind") or root_outcome.get("kind")
        handle = (
            outcome.get("handle")
            or launch.get("handle")
            or (root.get("agentTerminalHandle") if isinstance(root, dict) else None)
            or find_key(root, ["terminalHandle", "handle"])
        )
        session_id = (
            outcome.get("sessionId")
            or outcome.get("orcaSessionId")
            or launch.get("sessionId")
            or launch.get("orcaSessionId")
            or (root.get("sessionId") if isinstance(root, dict) else None)
            or (root.get("orcaSessionId") if isinstance(root, dict) else None)
        )
        if session_id and not str(session_id).startswith("orca_session_id:"):
            session_id = f"orca_session_id:{session_id}"
        return {
            "outcome_kind": kind or ("structured" if session_id else "terminal"),
            "handle": handle,
            "session_id": session_id,
            "launch_detail": (launch.get("receipt") or {}).get("detail") if isinstance(launch.get("receipt"), dict) else None,
        }

    # ------------------------------------------------------------------ orchestration backend
    def _ensure_orchestration_run(self, run: dict[str, Any]) -> str:
        if self.orca_run_id:
            return self.orca_run_id
        objective = f"ScientistTwo: {run.get('title') or run.get('problem_id')} [{run.get('run_id')}]"
        res = self._run_json(
            ["orchestration", "run-create", "--environment", self.environment, "--objective", objective, "--json"],
            timeout=60.0,
        )
        root = res.get("result") if isinstance(res, dict) and isinstance(res.get("result"), dict) else res
        run_id = None
        if isinstance(root, dict):
            run_id = root.get("runId") or root.get("run_id") or root.get("id")
            if run_id is None and isinstance(root.get("run"), dict):
                run_id = root["run"].get("id") or root["run"].get("runId")
        if run_id is None:
            run_id = find_key(res, ["runId", "run_id"])
        if not run_id:
            raise OrcaCliError([], 0, json.dumps(res), "could not parse orchestration run id")
        self.orca_run_id = str(run_id)
        return self.orca_run_id

    def _start_orchestration(self, task: dict[str, Any], run: dict[str, Any], prompt_text: str) -> dict[str, Any]:
        orca_run_id = self._ensure_orchestration_run(run)
        worktree = "new-child" if task.get("isolated") else "current"
        args = [
            "orchestration",
            "worker-start",
            "--environment",
            self.environment,
            "--spec-file",
            task["prompt_file"],
            "--agent",
            str(task.get("agent") or "claude"),
            "--task-title",
            str(task.get("title") or task["role"]),
            "--worktree",
            worktree,
            "--run",
            orca_run_id,
            "--json",
        ]
        if task.get("isolated"):
            args += ["--name", self._task_name(task)]
        if task.get("model"):
            args += ["--model", str(task["model"])]
        if task.get("effort"):
            args += ["--effort", str(task["effort"])]
        res = self._run_json(args, timeout=180.0)
        root = res.get("result") if isinstance(res, dict) and isinstance(res.get("result"), dict) else res
        dispatch_id = None
        if isinstance(root, dict):
            dispatch = root.get("dispatch")
            if isinstance(dispatch, dict):
                dispatch_id = dispatch.get("id") or dispatch.get("dispatchId") or dispatch.get("dispatch_id")
            dispatch_id = dispatch_id or root.get("dispatchId") or root.get("dispatch_id")
            if dispatch_id is None and isinstance(root.get("worker"), dict):
                dispatch_id = root["worker"].get("dispatchId") or root["worker"].get("id")
        if dispatch_id is None:
            dispatch_id = find_key(res, ["dispatchId", "dispatch_id"])
        if not dispatch_id:
            raise OrcaCliError(args, 0, json.dumps(res), "could not parse dispatch id from worker-start output")
        handle = find_key(root, ["handle", "terminalHandle"])
        workspace = {"kind": "worktree" if task.get("isolated") else "current", "path": None}
        if task.get("isolated"):
            path = find_key(root, ["worktreePath", "path"])
            if path:
                workspace["path"] = path
        return {
            "backend": "orchestration",
            "orca_run_id": orca_run_id,
            "dispatch_id": str(dispatch_id),
            "handle": handle,
            "workspace": workspace,
            "started_at": utcnow(),
            "commands": {"worker_start": args},
        }

    # ================================================================== poll
    def poll(self, task: dict[str, Any], run: dict[str, Any]) -> PollResult:
        # 1) structured result file is the primary completion signal
        result_path = Path(task["result_file"])
        raw_from_file = self._read_result_file(result_path)
        if raw_from_file is not None:
            return PollResult(state="completed", result=raw_from_file, raw={"source": "result_file"})

        # 2) timeout
        if self._timed_out(task):
            return PollResult(state="failed", error="task timed out", log=self._tail_log(task, run))

        meta = task.get("orca") or {}
        backend = meta.get("backend") or self.backend
        try:
            if backend == "orchestration" and meta.get("dispatch_id"):
                return self._poll_orchestration(task, run, meta)
            return self._poll_agent(task, run, meta)
        except OrcaCliError as exc:
            # Orca runtime may be briefly busy; keep running until timeout.
            return PollResult(state="running", raw={"query_error": str(exc)})

    def _read_result_file(self, path: Path) -> dict[str, Any] | None:
        if not path.exists():
            return None
        try:
            text = path.read_text(encoding="utf-8")
            data = json.loads(text)
            if isinstance(data, dict):
                return data
        except (OSError, json.JSONDecodeError):
            return None
        return None

    def _timed_out(self, task: dict[str, Any]) -> bool:
        started = task.get("started_at")
        timeout = int(task.get("timeout_seconds") or 3600)
        if not started:
            return False
        try:
            from datetime import datetime, timezone

            start_dt = datetime.strptime(started, "%Y-%m-%dT%H:%M:%SZ").replace(tzinfo=timezone.utc)
            return (datetime.now(timezone.utc) - start_dt).total_seconds() > timeout
        except Exception:
            return False

    def _poll_agent(self, task: dict[str, Any], run: dict[str, Any], meta: dict[str, Any]) -> PollResult:
        session_id = meta.get("session_id")
        if not session_id:
            return PollResult(state="running", raw={"note": "no session id; waiting for result file"})
        res = self._run_json(["agent", "list", "--environment", self.environment, "--json"], timeout=60.0)
        agents = find_key(res, ["agents"]) or []
        match = None
        for row in agents:
            if not isinstance(row, dict):
                continue
            if row.get("orcaSessionId") == session_id or f"orca_session_id:{row.get('orcaSessionId')}" == session_id:
                match = row
                break
        if match is None:
            # Agent may have closed after finishing; give the result file a grace period.
            return self._settled_missing_result(task, run, meta, "agent no longer listed")
        state = str(match.get("state") or "").lower()
        if state == "done":
            return self._settled_missing_result(task, run, meta, match.get("lastAssistantMessage") or "agent finished")
        return PollResult(state="running", raw={"agent_state": state})

    def _settled_missing_result(self, task: dict[str, Any], run: dict[str, Any], meta: dict[str, Any], reason: str) -> PollResult:
        now = time.time()
        settled = meta.get("_settled_at")
        if not settled:
            meta["_settled_at"] = now
            task.setdefault("orca", meta)
            return PollResult(state="running", raw={"settled": True, "reason": reason})
        if now - float(settled) < self.settled_grace_seconds:
            return PollResult(state="running", raw={"settled": True})
        log = self._tail_log(task, run)
        return PollResult(state="failed", error=f"worker finished without result file: {reason}", log=log)

    def _poll_orchestration(self, task: dict[str, Any], run: dict[str, Any], meta: dict[str, Any]) -> PollResult:
        dispatch_id = meta["dispatch_id"]
        res = self._run_json(["orchestration", "worker-show", "--environment", self.environment, "--dispatch", dispatch_id, "--json"], timeout=60.0)
        root = res.get("result") if isinstance(res, dict) and isinstance(res.get("result"), dict) else res
        status = None
        if isinstance(root, dict):
            dispatch = root.get("dispatch") if isinstance(root.get("dispatch"), dict) else {}
            status = dispatch.get("status") or root.get("status") or root.get("state")
            if status is None and isinstance(root.get("task"), dict):
                status = root["task"].get("status")
        if status is None:
            status = find_key(res, ["status", "state"])
        status_str = str(status or "").lower()
        if status_str in _TERMINAL_OK:
            return self._settled_missing_result(task, run, meta, f"worker status={status_str}")
        if status_str in _TERMINAL_FAIL:
            return PollResult(state="failed", error=f"worker status={status_str}", log=self._tail_log(task, run))
        return PollResult(state="running", raw={"worker_status": status_str})

    def _tail_log(self, task: dict[str, Any], run: dict[str, Any]) -> str:
        meta = task.get("orca") or {}
        backend = meta.get("backend") or self.backend
        try:
            if backend == "orchestration" and meta.get("dispatch_id"):
                res = self._run_json(
                    ["orchestration", "worker-read", "--environment", self.environment, "--dispatch", meta["dispatch_id"], "--limit", "80", "--json"],
                    timeout=60.0,
                )
                return json.dumps(res, ensure_ascii=False)[:12000]
            session_id = meta.get("session_id")
            if session_id:
                res = self._run_json(["agent", "read", session_id, "--limit", "12", "--json"], timeout=60.0)
                return json.dumps(res, ensure_ascii=False)[:12000]
            handle = meta.get("handle")
            if handle:
                res = self._run_json(["terminal", "read", "--terminal", handle, "--limit", "200", "--json"], timeout=60.0)
                return json.dumps(res, ensure_ascii=False)[:12000]
        except Exception as exc:
            return f"could not read worker log: {exc}"
        return ""

    # ================================================================== stop
    def stop(self, task: dict[str, Any], run: dict[str, Any], reason: str = "") -> None:
        meta = task.get("orca") or {}
        backend = meta.get("backend") or self.backend
        try:
            if backend == "orchestration" and meta.get("dispatch_id"):
                self._run_json(
                    ["orchestration", "worker-stop", "--environment", self.environment, "--dispatch", meta["dispatch_id"], "--json"],
                    timeout=60.0,
                )
                return
            if meta.get("outcome_kind") == "terminal" and meta.get("handle"):
                self._run(["terminal", "close", "--terminal", meta["handle"], "--json"], timeout=30.0)
        except Exception:
            return

    def describe(self) -> dict[str, Any]:
        return {
            "name": self.name,
            "backend": self.backend,
            "orca_bin": str(self.orca_bin),
            "environment": self.environment,
            "orca_run_id": self.orca_run_id,
            "project_root": str(self.project_root),
            "warnings": list(self._warnings),
        }
