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
    ResearchCopilot run, ``worker-start --spec-file`` per task, and
    ``worker-show`` / ``worker-read`` / ``worker-stop`` for lifecycle.  This is
    the right backend when the coordinator runs inside an Orca agent session
    that has a bound Run, or on a connected Orca server.

Workers always write their structured result to the absolute ``result_file``
path in the task specification.  The adapter reads that file; Orca state is
used for liveness, logs, and cancellation.
"""

from __future__ import annotations

import hashlib
import json
import os
import re
import shutil
import subprocess
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from ..environment import setting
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
        handoff_grace = opts.get("handoff_grace_seconds")
        if handoff_grace is None:
            handoff_grace = setting("RESEARCH_COPILOT_HANDOFF_GRACE_SECONDS") or 180.0
        self.handoff_grace_seconds = max(0.0, float(handoff_grace))
        self.continuation_probe_seconds = max(0.0, float(opts.get("continuation_probe_seconds", 4.0)))
        self.orca_run_id: str | None = opts.get("orca_run_id")
        self.workspace_selector = opts.get("workspace_selector") or "current"
        # Optional explicit launch surface (chat | terminal). Empty means follow
        # the user's Orca Chat | CLI setting.
        self.surface = str(opts.get("surface") or setting("RESEARCH_COPILOT_ORCA_SURFACE") or "").strip().lower()
        if self.surface not in {"", "chat", "terminal"}:
            raise ValueError(f"unknown orca surface: {self.surface}")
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
        task_id = str(task.get("id") or "task")
        run_id = str(task.get("run_id") or "")
        attempt = int(task.get("attempts") or 1)
        scope = hashlib.sha256(f"{run_id}:{task_id}:{attempt}".encode()).hexdigest()[:10]
        label = self._SAFE_NAME.sub("-", task_id).strip("-")[:38] or "task"
        return f"sw-{label}-{scope}-a{attempt}"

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

    def retry(self, task: dict[str, Any], run: dict[str, Any], prompt_text: str) -> dict[str, Any]:
        """Explicit recovery may reuse; validator-rejected attempts start clean."""
        if self.backend == "orchestration":
            try:
                return self._start_orchestration(task, run, prompt_text)
            except OrcaCliError as exc:
                self._warnings.append(f"orchestration retry unavailable, falling back to agent backend: {exc}")
                self.backend = "agent"
        return self._start_agent(task, run, prompt_text, reuse_workspace=not task.get("retry_clean_workspace"))

    def _short_brief(self, task: dict[str, Any]) -> str:
        return prompts.compact_task_brief(task, task["prompt_file"], task["result_file"])

    # ------------------------------------------------------------------ agent backend
    def _start_agent(
        self,
        task: dict[str, Any],
        run: dict[str, Any],
        prompt_text: str,
        *,
        reuse_workspace: bool = False,
    ) -> dict[str, Any]:
        meta: dict[str, Any] = {"backend": "agent", "started_at": utcnow()}
        worktree_info: dict[str, Any] | None = None
        workspace = {"kind": "current", "path": str(self.project_root)}
        selector = self.workspace_selector
        if task.get("isolated"):
            existing = task.get("workspace") if isinstance(task.get("workspace"), dict) else {}
            existing_path = existing.get("path")
            if reuse_workspace and existing_path and Path(str(existing_path)).is_dir():
                workspace = dict(existing)
                selector = f"path:{existing_path}"
                meta["reused_workspace"] = True
                meta["worktree"] = {
                    "id": existing.get("id"),
                    "path": str(existing_path),
                    "name": existing.get("name"),
                }
            else:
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
        ]
        if self.surface:
            args += ["--surface", self.surface]
        args += [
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
        inputs = self._sync_working_tree(dest)
        seeded_from, prior_inputs = self._seed_worktree_from_source(dest, task)
        inputs.update(prior_inputs)
        if inputs:
            manifest = dest / self._HANDOFF_FILE
            if manifest.is_symlink() or (manifest.exists() and not manifest.is_file()):
                raise ValueError(f"invalid handoff destination: {manifest}")
            manifest.write_text(json.dumps({"schema_version": 1, "files": sorted(inputs)}, indent=2) + "\n", encoding="utf-8")
        info = {
            "id": wt_id,
            "path": str(dest),
            "name": name,
            "branch": find_key(res, ["branch"]),
            "seeded_from": seeded_from,
            "source_policy": "tracked-plus-explicit",
            "explicit_input_files": sorted(inputs),
            "_command": args,
        }
        workspace = {"kind": "worktree", "path": str(dest), "id": wt_id, "name": name}
        selector = f"path:{dest}" if "::" not in str(wt_id or "") else f"id:{wt_id}"
        return info, workspace, selector

    _HANDOFF_FILE = ".research-copilot-handoff.json"
    _LEGACY_HANDOFF_FILE = ".scientist-two-handoff.json"
    _GENERATED_DIRS = {".git", ".research", ".research_copilot", "__pycache__", "node_modules", ".venv", ".pytest_cache"}

    @classmethod
    def _safe_workspace_path(cls, rel: str) -> bool:
        return bool(rel) and not any(ch in rel for ch in ("\\", ":", "\0")) and all(
            part and part not in {".", ".."} and part.casefold() not in cls._GENERATED_DIRS
            for part in rel.split("/")
        ) and rel not in {cls._HANDOFF_FILE, cls._LEGACY_HANDOFF_FILE}

    @classmethod
    def _copy_workspace_inputs(cls, src: Path, dst: Path) -> tuple[int, set[str]]:
        """Plan the whole copy before writing; never fall back to scanning old drafts."""
        src, dst = src.resolve(), dst.resolve()
        if not src.is_dir() or src == dst or dst in src.parents:
            raise ValueError(f"invalid workspace input source: {src}")
        manifest = src / cls._HANDOFF_FILE
        if not manifest.exists() and not manifest.is_symlink():
            manifest = src / cls._LEGACY_HANDOFF_FILE
        if manifest.is_symlink() or (manifest.exists() and not manifest.is_file()):
            raise ValueError(f"invalid handoff manifest: {manifest}")
        declared = manifest.is_file()
        explicit = set()
        if declared:
            doc = json.loads(manifest.read_text(encoding="utf-8"))
            files = doc.get("files") if isinstance(doc, dict) and doc.get("schema_version") == 1 else None
            if not isinstance(files, list) or any(not isinstance(rel, str) or not cls._safe_workspace_path(rel) for rel in files):
                raise ValueError(f"invalid handoff file list in {manifest}; use exact relative files outside run storage")
            explicit = set(files)
        try:
            proc = subprocess.run(
                ["git", "-C", str(src), "ls-files", "--cached", "-z"],
                capture_output=True, timeout=60,
            )
        except (OSError, subprocess.TimeoutExpired):
            proc = None
        if (proc is None or proc.returncode) and not declared:
            raise ValueError(f"workspace inputs need a Git index or {cls._HANDOFF_FILE}: {src}")
        tracked = {os.fsdecode(raw) for raw in proc.stdout.split(b"\0") if raw} if proc is not None and proc.returncode == 0 else set()
        planned: list[tuple[Path, Path]] = []
        for rel in sorted(tracked | explicit):
            if not cls._safe_workspace_path(rel):
                continue
            source, target = src / rel, dst / rel
            if source.resolve() != source or not source.is_file() or dst in source.parents:
                if rel in explicit:
                    raise ValueError(f"handoff file is missing, not regular, or crosses a symlink: {source}")
                continue
            if target.resolve() != target or (target.exists() and not target.is_file()):
                raise ValueError(f"invalid worktree copy destination: {target}")
            planned.append((source, target))
        for source, target in planned:
            target.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(source, target)
        return len(planned), explicit

    def _seed_worktree_from_source(self, dest: Path, task: dict[str, Any]) -> tuple[str | None, set[str]]:
        source_raw = (task.get("context") or {}).get("source_codebase_path")
        if not source_raw:
            return None, set()
        src = Path(str(source_raw)).expanduser().resolve()
        if src == self.project_root.resolve():
            return None, set()
        copied, explicit = self._copy_workspace_inputs(src, dest)
        if not copied:
            raise ValueError(f"no source files available for handoff: {src}")
        return str(src), explicit

    def _sync_working_tree(self, dest: Path) -> set[str]:
        if not self.sync_working_tree:
            return set()
        _, explicit = self._copy_workspace_inputs(self.project_root, dest)
        return explicit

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
        pane_key = (
            outcome.get("paneKey")
            or launch.get("paneKey")
            or (root.get("paneKey") if isinstance(root, dict) else None)
            or find_key(root, ["paneKey"])
        )
        tab_id = (
            outcome.get("tabId")
            or launch.get("tabId")
            or (root.get("tabId") if isinstance(root, dict) else None)
            or find_key(root, ["tabId"])
        )
        session_id = (
            outcome.get("sessionId")
            or outcome.get("orcaSessionId")
            or launch.get("sessionId")
            or launch.get("orcaSessionId")
            or (root.get("sessionId") if isinstance(root, dict) else None)
            or (root.get("orcaSessionId") if isinstance(root, dict) else None)
        )
        if not session_id and handle and str(handle).startswith("structured-agent-session-"):
            # Current Orca chat launches report the session handle as
            # ``structured-agent-session-<uuid>`` without a separate sessionId.
            session_id = str(handle)[len("structured-agent-session-"):]
        if session_id and not str(session_id).startswith("orca_session_id:"):
            session_id = f"orca_session_id:{session_id}"
        if kind is None:
            kind = "structured" if session_id else ("terminal" if handle else None)
        return {
            "outcome_kind": kind or ("structured" if session_id else "terminal"),
            "handle": handle,
            "session_id": session_id,
            "pane_key": str(pane_key) if pane_key else None,
            "tab_id": str(tab_id) if tab_id else None,
            "launch_detail": (launch.get("receipt") or {}).get("detail") if isinstance(launch.get("receipt"), dict) else None,
            "prompt_outcome": (root.get("prompt") or {}).get("outcome") if isinstance(root, dict) and isinstance(root.get("prompt"), dict) else None,
        }

    # ------------------------------------------------------------------ orchestration backend
    def _ensure_orchestration_run(self, run: dict[str, Any]) -> str:
        if self.orca_run_id:
            return self.orca_run_id
        objective = f"ResearchCopilot: {run.get('title') or run.get('problem_id')} [{run.get('run_id')}]"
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
        if meta.get("continuation_session_id"):
            try:
                return self._poll_continuation(task, run, meta)
            except OrcaCliError as exc:
                return PollResult(state="running", raw={"continuation_session_id": meta.get("continuation_session_id"), "query_error": str(exc)})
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
        handle = meta.get("handle")
        if not session_id and handle and str(handle).startswith("structured-agent-session-"):
            session_id = f"orca_session_id:{str(handle)[len('structured-agent-session-'):]}"
        if not session_id:
            if handle:
                return self._poll_terminal(task, run, meta)
            return PollResult(state="running", raw={"note": "no session id or terminal handle; waiting for result file"})
        res = self._run_json(["agent", "list", "--environment", self.environment, "--json"], timeout=60.0)
        agents = find_key(res, ["agents"]) or []
        wanted = str(session_id)
        if wanted.startswith("orca_session_id:"):
            wanted = wanted[len("orca_session_id:"):]
        match = None
        for row in agents:
            if not isinstance(row, dict):
                continue
            row_id = str(row.get("orcaSessionId") or "")
            if row_id == wanted or row_id == session_id or f"orca_session_id:{row_id}" == session_id:
                match = row
                break
        if match is None:
            # Agent may have closed after finishing; give the result file a grace period.
            return self._settled_missing_result(task, run, meta, "agent no longer listed")
        state = str(match.get("state") or "").lower()
        if state == "done":
            return self._settled_missing_result(task, run, meta, match.get("lastAssistantMessage") or "agent finished")
        return PollResult(state="running", raw={"agent_state": state})

    def _poll_terminal(self, task: dict[str, Any], run: dict[str, Any], meta: dict[str, Any]) -> PollResult:
        handle = meta.get("handle")
        if not handle:
            return PollResult(state="running", raw={"note": "no terminal handle; waiting for result file"})
        try:
            res = self._run_json(
                ["terminal", "read", "--environment", self.environment, "--terminal", str(handle), "--limit", "60", "--json"],
                timeout=60.0,
            )
        except OrcaCliError as exc:
            text = str(exc).lower()
            if any(word in text for word in ("not found", "no such", "closed", "exited", "unknown terminal")):
                return self._settled_missing_result(task, run, meta, f"terminal unavailable: {exc}")
            raise
        root = res.get("result") if isinstance(res, dict) and isinstance(res.get("result"), dict) else res
        terminal = root.get("terminal") if isinstance(root, dict) and isinstance(root.get("terminal"), dict) else root
        status = str(terminal.get("status") or "").lower() if isinstance(terminal, dict) else ""
        if status in {"exited", "closed", "stopped", "terminated"}:
            return self._settled_missing_result(task, run, meta, "terminal exited without writing result file")
        return PollResult(state="running", raw={"terminal_status": status or "unknown"})

    @staticmethod
    def _parse_iso_epoch(value: Any) -> float | None:
        if not value:
            return None
        text = str(value).strip()
        if text.endswith("Z"):
            text = text[:-1] + "+00:00"
        try:
            dt = datetime.fromisoformat(text)
            if dt.tzinfo is None:
                dt = dt.replace(tzinfo=timezone.utc)
            return dt.timestamp()
        except Exception:
            return None

    @staticmethod
    def _norm_path(value: Any) -> str:
        try:
            return os.path.normcase(os.path.normpath(str(value))).replace("\\", "/").rstrip("/")
        except Exception:
            return str(value or "").replace("\\", "/").rstrip("/").lower()

    def _workspace_roots(self, task: dict[str, Any], meta: dict[str, Any]) -> list[str]:
        roots: list[str] = [self._norm_path(self.project_root)]
        for source in (meta.get("workspace"), task.get("workspace")):
            if isinstance(source, dict):
                path = source.get("path")
                if path:
                    roots.append(self._norm_path(path))
        seen: set[str] = set()
        out: list[str] = []
        for root in roots:
            if root and root not in seen:
                seen.add(root)
                out.append(root)
        return out

    def _hit_in_workspace(self, hit: dict[str, Any], task: dict[str, Any], meta: dict[str, Any]) -> bool:
        roots = self._workspace_roots(task, meta)
        cwd = hit.get("cwd")
        cwd_norm = self._norm_path(cwd) if cwd else ""
        if cwd_norm and any(cwd_norm == root or cwd_norm.startswith(root + "/") for root in roots):
            return True
        structured = hit.get("structuredSession")
        workspace_id = structured.get("workspaceId") if isinstance(structured, dict) else ""
        if workspace_id:
            workspace_norm = str(workspace_id).replace("\\", "/").lower()
            if any(root.lower() in workspace_norm for root in roots):
                return True
        return False

    def _hit_recent(self, hit: dict[str, Any], started_epoch: float | None) -> bool:
        if started_epoch is None:
            return True
        evidence = hit.get("evidence") if isinstance(hit.get("evidence"), dict) else {}
        times = [
            self._parse_iso_epoch(hit.get("updatedAt")),
            self._parse_iso_epoch(evidence.get("timestamp")),
        ]
        known = [value for value in times if value is not None]
        if not known:
            return True
        return max(known) >= started_epoch - 120.0

    def _resolve_continuation_orca_session_id(self, hit: dict[str, Any]) -> str | None:
        structured = hit.get("structuredSession")
        if isinstance(structured, dict):
            sid = structured.get("sessionId") or structured.get("orcaSessionId")
            if sid:
                return str(sid)
        candidate = str(hit.get("sessionId") or "").strip()
        if not candidate:
            return None
        # Search hits for terminal agents expose the provider transcript id.
        # Ask Orca which Orca session id it belongs to.
        try:
            res = self._run_json(["agent", "show", candidate, "--environment", self.environment, "--json"], timeout=30.0)
            root = res.get("result") if isinstance(res, dict) and isinstance(res.get("result"), dict) else res
            if isinstance(root, dict):
                sid = root.get("orcaSessionId") or root.get("sessionId")
                if sid:
                    return str(sid)
        except OrcaCliError as exc:
            match = re.search(r"orca_session_id:([0-9a-fA-F-]{8,})", str(exc))
            if match:
                return match.group(1)
        return candidate

    def _search_continuation_hits(self, query: str) -> list[dict[str, Any]]:
        try:
            res = self._run_json(
                [
                    "search",
                    query,
                    "--environment",
                    self.environment,
                    "--scope",
                    "conversation",
                    "--fresh",
                    "--limit",
                    "20",
                    "--json",
                ],
                timeout=30.0,
            )
        except OrcaCliError:
            return []
        root = res.get("result") if isinstance(res, dict) and isinstance(res.get("result"), dict) else res
        hits = root.get("hits") if isinstance(root, dict) else None
        return [hit for hit in hits if isinstance(hit, dict)] if isinstance(hits, list) else []

    def _pick_continuation_hit(
        self,
        hits: list[dict[str, Any]],
        task: dict[str, Any],
        meta: dict[str, Any],
        seen_ids: set[str],
    ) -> dict[str, Any] | None:
        started_epoch = self._parse_iso_epoch(task.get("started_at"))
        candidates: list[tuple[str, dict[str, Any]]] = []
        for hit in hits:
            title = str(hit.get("title") or "")
            evidence = hit.get("evidence") if isinstance(hit.get("evidence"), dict) else {}
            snippet = str(evidence.get("snippet") or "")
            marker = "continue work from the prior orca session"
            if marker not in title.lower() and marker not in snippet.lower():
                continue
            if not self._hit_in_workspace(hit, task, meta):
                continue
            if not self._hit_recent(hit, started_epoch):
                continue
            orca_sid = self._resolve_continuation_orca_session_id(hit)
            if not orca_sid or orca_sid in seen_ids:
                continue
            updated = str(hit.get("updatedAt") or "")
            candidates.append(
                (
                    updated,
                    {
                        "session_id": orca_sid,
                        "provider_session_id": hit.get("sessionId"),
                        "agent": hit.get("agent"),
                        "title": title,
                        "cwd": hit.get("cwd"),
                        "updated_at": updated,
                        "source": "search",
                    },
                )
            )
        if not candidates:
            return None
        candidates.sort(key=lambda item: item[0], reverse=True)
        return candidates[0][1]

    def _agent_row_in_workspace(self, row: dict[str, Any], task: dict[str, Any], meta: dict[str, Any]) -> bool:
        roots = self._workspace_roots(task, meta)
        joined = " ".join(str(row.get(key) or "") for key in ("worktreeId", "worktreePath", "cwd", "workspace")).replace("\\", "/").lower()
        return any(root.lower() in joined for root in roots)

    def _agent_row_recent(self, row: dict[str, Any], task: dict[str, Any]) -> bool:
        started_epoch = self._parse_iso_epoch(task.get("started_at"))
        if started_epoch is None:
            return True
        updated_ms = row.get("updatedAt")
        try:
            updated = float(updated_ms) / 1000.0 if updated_ms is not None else None
        except (TypeError, ValueError):
            updated = None
        if updated is None:
            return True
        return updated >= started_epoch - 120.0

    def _continuation_row_matches_task(self, row: dict[str, Any], task: dict[str, Any], meta: dict[str, Any]) -> bool:
        sid = str(row.get("orcaSessionId") or "").strip()
        if not sid:
            return False
        try:
            res = self._run_json(
                ["agent", "read", sid, "--environment", self.environment, "--limit", "100", "--json"],
                timeout=30.0,
            )
        except OrcaCliError:
            return False
        root = res.get("result") if isinstance(res, dict) and isinstance(res.get("result"), dict) else res
        entries = root.get("entries") if isinstance(root, dict) else None
        if not isinstance(entries, list) or not entries:
            return False
        text = json.dumps(entries, ensure_ascii=False)
        markers = [
            str(meta.get("pane_key") or ""),
            str(meta.get("tab_id") or ""),
            str(meta.get("continuation_pane_key") or ""),
            Path(str(task.get("result_file") or "")).name,
        ]
        return any(marker and marker in text for marker in markers)

    def _find_continuation_session(self, task: dict[str, Any], meta: dict[str, Any]) -> dict[str, Any] | None:
        now = time.time()
        last_probe = meta.get("_handoff_probe_at")
        if last_probe is not None and now - float(last_probe) < self.continuation_probe_seconds:
            return None
        meta["_handoff_probe_at"] = now
        task.setdefault("orca", meta)
        seen_ids: set[str] = set()
        for sid in meta.get("continuation_history") or []:
            if sid:
                seen_ids.add(str(sid))
        if meta.get("continuation_session_id"):
            seen_ids.add(str(meta.get("continuation_session_id")))

        queries: list[str] = []
        for key in ("pane_key", "tab_id", "continuation_pane_key"):
            value = meta.get(key)
            if value:
                queries.append(str(value))
        result_name = Path(str(task.get("result_file") or "")).name
        if result_name:
            queries.append(result_name)
        seen_queries: set[str] = set()
        ordered_queries: list[str] = []
        for query in queries:
            if query and query not in seen_queries:
                seen_queries.add(query)
                ordered_queries.append(query)

        for query in ordered_queries:
            hits = self._search_continuation_hits(query)
            found = self._pick_continuation_hit(hits, task, meta, seen_ids)
            if found:
                return found

        # Fallback for Orca builds without `orca search` (or an unavailable
        # search index): inspect recently active sessions in this workspace.
        try:
            res = self._run_json(
                ["agent", "list", "--environment", self.environment, "--json"],
                timeout=30.0,
            )
        except OrcaCliError:
            return None
        root = res.get("result") if isinstance(res, dict) and isinstance(res.get("result"), dict) else res
        agents = find_key(res, ["agents"]) or []
        if not isinstance(agents, list):
            return None
        rows: list[dict[str, Any]] = []
        for row in agents:
            if not isinstance(row, dict):
                continue
            title = str(row.get("title") or "").strip().lower()
            if not title.startswith("continue work from the prior orca session"):
                continue
            sid = str(row.get("orcaSessionId") or "").strip()
            if not sid or sid in seen_ids:
                continue
            if not self._agent_row_in_workspace(row, task, meta):
                continue
            if not self._agent_row_recent(row, task):
                continue
            rows.append(row)
        rows.sort(key=lambda row: float(row.get("updatedAt") or 0), reverse=True)
        for row in rows:
            if not self._continuation_row_matches_task(row, task, meta):
                continue
            sid = str(row.get("orcaSessionId") or "").strip()
            return {
                "session_id": sid,
                "provider_session_id": None,
                "agent": row.get("agent"),
                "title": row.get("title"),
                "cwd": row.get("worktreePath") or row.get("cwd"),
                "updated_at": row.get("updatedAt"),
                "pane_key": row.get("paneKey"),
                "source": "agent_list",
            }
        return None

    def _attach_continuation(self, task: dict[str, Any], meta: dict[str, Any], found: dict[str, Any]) -> None:
        sid = str(found.get("session_id") or "")
        meta["continuation_session_id"] = sid
        meta["continuation_session"] = found
        history = [str(item) for item in (meta.get("continuation_history") or []) if item]
        if sid and sid not in history:
            history.append(sid)
        meta["continuation_history"] = history
        meta["handoff_detected_at"] = utcnow()
        if found.get("pane_key"):
            meta["continuation_pane_key"] = str(found.get("pane_key"))
        meta.pop("_settled_at", None)
        meta.pop("_continuation_missing_since", None)
        meta.pop("_handoff_probe_at", None)
        task.setdefault("orca", meta)

    def _poll_continuation(self, task: dict[str, Any], run: dict[str, Any], meta: dict[str, Any]) -> PollResult:
        cont = meta.get("continuation_session") if isinstance(meta.get("continuation_session"), dict) else {}
        native_id = str(meta.get("continuation_session_id") or cont.get("session_id") or "")
        if native_id.startswith("orca_session_id:"):
            native_id = native_id[len("orca_session_id:") :]
        if not native_id:
            return self._settled_missing_result(task, run, meta, "continuation session id missing")
        res = self._run_json(["agent", "list", "--environment", self.environment, "--json"], timeout=60.0)
        root = res.get("result") if isinstance(res, dict) and isinstance(res.get("result"), dict) else res
        agents = find_key(res, ["agents"]) or []
        match = None
        if isinstance(agents, list):
            for row in agents:
                if not isinstance(row, dict):
                    continue
                row_id = str(row.get("orcaSessionId") or "")
                if row_id == native_id or row_id == str(meta.get("continuation_session_id") or ""):
                    match = row
                    break
        if match is None:
            now = time.time()
            missing_since = meta.get("_continuation_missing_since")
            if not missing_since:
                meta["_continuation_missing_since"] = now
                task.setdefault("orca", meta)
                return PollResult(state="running", raw={"continuation_session_id": native_id, "continuation_missing": True})
            if now - float(missing_since) < max(self.settled_grace_seconds, self.handoff_grace_seconds):
                return PollResult(state="running", raw={"continuation_session_id": native_id, "continuation_missing": True})
            return self._settled_missing_result(task, run, meta, "continuation agent session is no longer listed")
        meta.pop("_continuation_missing_since", None)
        state = str(match.get("state") or "").lower()
        meta["continuation_state"] = state
        if match.get("paneKey"):
            meta["continuation_pane_key"] = str(match.get("paneKey"))
        last_message = str(match.get("lastAssistantMessage") or "")
        if last_message:
            meta["continuation_last_message"] = last_message[:800]
        task.setdefault("orca", meta)
        if state == "done":
            reason = "continuation agent finished"
            if last_message:
                reason += f": {last_message[:300]}"
            return self._settled_missing_result(task, run, meta, reason)
        return PollResult(
            state="running",
            raw={
                "continuation_session_id": native_id,
                "continuation_state": state or "unknown",
                "continuation_agent": match.get("agent"),
            },
        )

    def _settled_missing_result(self, task: dict[str, Any], run: dict[str, Any], meta: dict[str, Any], reason: str) -> PollResult:
        now = time.time()
        # Orca's "continue with another agent" handoff starts a new agent
        # session that references the previous session's pane and continues the
        # same task. Detect and follow that session instead of failing the task.
        if self.handoff_grace_seconds > 0:
            found = self._find_continuation_session(task, meta)
            if found:
                self._attach_continuation(task, meta, found)
                return PollResult(state="running", raw={"handoff": found, "reason": reason})
        settled = meta.get("_settled_at")
        if not settled:
            meta["_settled_at"] = now
            task.setdefault("orca", meta)
            return PollResult(state="running", raw={"settled": True, "reason": reason})
        elapsed = now - float(settled)
        grace = max(self.settled_grace_seconds, self.handoff_grace_seconds)
        if elapsed < grace:
            raw: dict[str, Any] = {"settled": True}
            if self.handoff_grace_seconds > self.settled_grace_seconds:
                raw["waiting_for_handoff"] = True
            return PollResult(state="running", raw=raw)
        log = self._tail_log(task, run)
        if meta.get("continuation_session_id"):
            agent = (meta.get("continuation_session") or {}).get("agent") or "continuation"
            return PollResult(
                state="failed",
                error=f"worker finished without result file: {reason} (continuation agent: {agent})",
                log=log,
            )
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
        if meta.get("continuation_session_id"):
            try:
                res = self._run_json(
                    ["agent", "read", str(meta["continuation_session_id"]), "--environment", self.environment, "--limit", "12", "--json"],
                    timeout=60.0,
                )
                root = res.get("result") if isinstance(res, dict) and isinstance(res.get("result"), dict) else res
                entries = root.get("entries") if isinstance(root, dict) else None
                if isinstance(entries, list):
                    lines = []
                    for entry in entries:
                        if isinstance(entry, dict) and entry.get("text"):
                            lines.append(str(entry.get("text")))
                        else:
                            lines.append(json.dumps(entry, ensure_ascii=False))
                    if lines:
                        return "\n".join(lines)[:12000]
                return json.dumps(res, ensure_ascii=False)[:12000]
            except Exception:
                pass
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
                res = self._run_json(
                    ["terminal", "read", "--environment", self.environment, "--terminal", handle, "--limit", "200", "--json"],
                    timeout=60.0,
                )
                root = res.get("result") if isinstance(res, dict) and isinstance(res.get("result"), dict) else res
                terminal = root.get("terminal") if isinstance(root, dict) and isinstance(root.get("terminal"), dict) else root
                tail = terminal.get("tail") if isinstance(terminal, dict) else None
                if isinstance(tail, list):
                    return "\n".join(str(line) for line in tail)[:12000]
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
