"""ResearchCopilot closed-loop research engine.

The engine is a resumable state machine persisted in ``run.json``.  Each call to
:meth:`Engine.step` polls running tasks, applies their structured results, and
either dispatches the next batch of Orca/agent tasks or stops at a gate, pause,
or terminal state.  No hidden state lives in the process, so the same run can be
advanced by the CLI, by a restarted process, or from the Orca panel.
"""

from __future__ import annotations

import math
import time
from pathlib import Path
from typing import Any

from . import prompts
from .config import load_global_agent_overrides, resolve_agent_entry
from .integrity import _check_passed as _integrity_check_passed
from .integrity import _comparable_metrics, compare_metric_dicts, evaluate_integrity_checks, write_integrity_report
from .models import compact_json, metric_value, new_id, slugify, utcnow
from .roles import ROLE_SPECS
from .skills import verify_snapshot
from .store import RunStore
from .validation import ResultValidationError, normalize_result


class Engine:
    def __init__(
        self,
        store: RunStore,
        problem: dict[str, Any],
        adapter: Any,
        run_id: str,
        *,
        poll_interval: float = 1.0,
    ):
        self.store = store
        self.problem = problem
        self.adapter = adapter
        self.run_id = run_id
        self.poll_interval = poll_interval
        self.run = store.load_run(run_id)
        self._verify_skill_snapshot()

    def _verify_skill_snapshot(self) -> None:
        descriptor = self.run.get("skill_pool")
        if descriptor:
            verify_snapshot(self.store.run_dir(self.run_id) / "skills", descriptor)

    # ================================================================== public
    def reload(self) -> dict[str, Any]:
        self.run = self.store.load_run(self.run_id)
        return self.run

    def step(self) -> str:
        """Advance by at most one dispatch/transition batch.

        Returns one of: ``running``, ``paused``, ``waiting_approval``,
        ``completed``, ``failed``, ``cancelled``.
        """
        self.reload()
        if self.run["status"] in {"completed", "failed", "cancelled"}:
            # reject / idle cancel controls mark the run terminal directly; ensure
            # the final report and summary are still written on the next step.
            if self.run["status"] == "cancelled" and not self.run.get("state", {}).get("final"):
                self._finalize_run(
                    "cancelled",
                    outcome=self.run.get("outcome") or "cancelled",
                    error=self.run.get("error") or (self.run.get("control") or {}).get("cancel_reason"),
                )
            return self.run["status"]

        control = self.run["control"]
        if self.run.get("status") == "initialized":
            self.run["status"] = "running"
            self.store.append_event(
                self.run_id,
                {"event": "run.started", "phase": self.run.get("phase"), "message": "run started"},
            )
            # Persist immediately so polls/UI/panels see running (and the event
            # is not appended again on every step while tasks are in flight).
            self.store.save_run(self.run)
        if control.get("cancel_requested"):
            self._cancel_active_tasks()
            self._finalize_run("cancelled", outcome="cancelled", error=control.get("cancel_reason"))
            return "cancelled"

        self._poll_active()
        self.reload()
        if self.run["status"] in {"completed", "failed", "cancelled"}:
            return self.run["status"]
        if self.run["control"].get("pending_gate"):
            return "waiting_approval"
        if self.run["control"].get("paused") or self.run["status"] == "paused":
            return "paused"
        if self.run.get("active_tasks"):
            return "running"

        result = self._advance()
        self.store.save_run(self.run)
        return result

    def run_until_stop(
        self,
        *,
        max_steps: int | None = None,
        poll_interval: float | None = None,
        on_step: Any = None,
    ) -> str:
        """Drive the state machine until terminal state, pause, gate, or max_steps."""
        interval = self.poll_interval if poll_interval is None else poll_interval
        steps = 0
        last_status = "running"
        while max_steps is None or steps < max_steps:
            last_status = self.step()
            steps += 1
            if on_step:
                on_step(self, steps, last_status)
            if last_status in {"completed", "failed", "cancelled", "paused", "waiting_approval"}:
                return last_status
            if last_status == "running" and self.run.get("active_tasks"):
                if not getattr(self.adapter, "synchronous", False):
                    time.sleep(max(0.0, interval))
            elif last_status == "running":
                # A dispatcher shouldn't return running without active tasks, but be safe.
                if not getattr(self.adapter, "synchronous", False):
                    time.sleep(min(interval, 0.2))
        return last_status

    def resume_after_stop(self) -> str:
        """Manually resume a failed or cancelled run from its persisted state.

        - Clears the terminal status/final snapshot and returns to ``running``.
        - Failed/cancelled tasks are put back in flight:
          * if a valid result file already exists (e.g. produced by an Orca
            continuation/handoff agent after the coordinator gave up), the task is
            polled again and its result is consumed;
          * otherwise the task is re-dispatched through ``adapter.retry`` (reusing
            an isolated worktree when the adapter supports it).
        - Other still-active tasks are left untouched and continue to be polled.
        """
        self.reload()
        previous_status = str(self.run.get("status") or "")
        if previous_status not in {"failed", "cancelled"}:
            raise ValueError(f"run is not resumable (status={previous_status})")
        previous_error = self.run.get("error")
        state = self.run.setdefault("state", {})
        state.pop("final", None)
        control = self.run.setdefault("control", {})
        control["paused"] = False
        control["cancel_requested"] = False
        control["cancel_reason"] = None
        self.run["status"] = "running"
        self.run["outcome"] = None
        self.run["error"] = None
        self.run["finished_at"] = None
        active = self.run.setdefault("active_tasks", [])
        recovered: list[str] = []
        resumed_events: list[dict[str, Any]] = []
        for task in self.store.list_tasks(self.run_id):
            task_status = str(task.get("status") or "")
            if task_status not in {"failed", "cancelled"}:
                continue
            task_id = str(task.get("id") or "")
            if not task_id:
                continue
            role = str(task.get("role") or "")
            previous_task_error = task.get("error")
            task.pop("result", None)
            task["error"] = None
            task["finished_at"] = None
            task["last_poll_at"] = None
            task["started_at"] = utcnow()
            task["resume_count"] = int(task.get("resume_count") or 0) + 1
            if self.store.read_result(self.run_id, task_id) is not None:
                # A result file appeared after the run stopped (for example an
                # Orca "continue with another agent" handoff finished later).
                task["status"] = "running"
                task["resumed_action"] = "result_pending"
            else:
                prompt_path = self.store.prompt_file(self.run_id, task_id)
                prompt_text = prompt_path.read_text(encoding="utf-8") if prompt_path.exists() else ""
                try:
                    meta = self.adapter.retry(task, self.run, prompt_text)
                except Exception as exc:
                    task["status"] = "failed"
                    task["error"] = f"manual resume failed to restart task: {exc}"
                    task["finished_at"] = utcnow()
                    self.store.save_task(self.run_id, task)
                    self.run["status"] = "failed"
                    self.run["outcome"] = "task_failed"
                    self.run["error"] = f"{role} ({task_id}): {task['error']}"
                    self.store.save_run(self.run)
                    raise ValueError(self.run["error"]) from exc
                task["orca"] = meta or {}
                if isinstance(meta, dict) and meta.get("workspace"):
                    task["workspace"] = meta["workspace"]
                task["status"] = "running"
                task["resumed_action"] = "redispatched"
            self.store.save_task(self.run_id, task)
            if task_id not in active:
                active.append(task_id)
            recovered.append(task_id)
            resumed_events.append(
                {
                    "event": "task.resumed",
                    "phase": self.run.get("phase"),
                    "task_id": task_id,
                    "role": role,
                    "message": f"resuming {role} ({task['resumed_action']})",
                    "data": {
                        "action": task["resumed_action"],
                        "previous_status": task_status,
                        "previous_error": previous_task_error,
                    },
                }
            )
        now = utcnow()
        control.setdefault("decisions", []).append(
            {
                "at": now,
                "action": "resume",
                "previous_status": previous_status,
                "recovered_tasks": recovered,
            }
        )
        self.store.save_run(self.run)
        for event in resumed_events:
            self.store.append_event(self.run_id, event)
        self.store.append_event(
            self.run_id,
            {
                "event": "run.resumed",
                "phase": self.run.get("phase"),
                "message": "run resumed manually",
                "data": {
                    "previous_status": previous_status,
                    "previous_error": previous_error,
                    "recovered_tasks": recovered,
                },
            },
        )
        return "running"

    # ================================================================== polling
    def _poll_active(self) -> None:
        active = list(self.run.get("active_tasks") or [])
        for task_id in active:
            task = self.store.load_task(self.run_id, task_id)
            if task.get("status") == "completed" and isinstance(task.get("result"), dict):
                # Task completion is persisted before its effect on run.json.
                # Membership in active_tasks means that effect was not committed.
                self._apply_completed_task(task, task["result"])
                self.reload()
                if self.run["status"] in {"completed", "failed", "cancelled"}:
                    return
                continue
            if task.get("status") not in {"running", "starting"}:
                continue
            try:
                poll = self.adapter.poll(task, self.run)
            except Exception as exc:  # adapter/CLI error
                self._handle_task_failure(task, f"adapter poll error: {exc}")
                continue

            if poll.log:
                self.store.write_log(self.run_id, task_id, poll.log[-20000:])
            if poll.state == "running":
                task["last_poll_at"] = utcnow()
                self.store.save_task(self.run_id, task)
                continue
            if poll.state == "failed":
                self._handle_task_failure(task, poll.error or "worker failed")
                continue
            # completed
            raw = poll.result
            if raw is None:
                raw = self.store.read_result(self.run_id, task_id)
            if raw is None:
                self._handle_task_failure(task, "worker finished without writing a result file")
                continue
            try:
                normalized = normalize_result(task["role"], raw)
                allowed = set((self.run.get("skill_pool") or {}).get("skills", []))
                if any(skill not in allowed for skill in normalized["skills_used"]):
                    raise ResultValidationError("skills_used contains an ID outside this run's skill catalog")
            except ResultValidationError as exc:
                self._handle_invalid_result(task, str(exc))
                continue
            if normalized["status"] == "failed":
                self._handle_task_failure(task, normalized.get("error") or "worker reported failed")
                continue
            self._complete_task(task, normalized)
            self.reload()
            if self.run["status"] in {"completed", "failed", "cancelled"}:
                return

    def _complete_task(self, task: dict[str, Any], normalized: dict[str, Any]) -> None:
        run_id = self.run_id
        task["status"] = "completed"
        task["finished_at"] = utcnow()
        task["result"] = normalized
        task["skills_used"] = normalized.get("skills_used", [])
        task["error"] = None
        if normalized.get("artifacts"):
            task["artifacts"] = normalized["artifacts"]
        if not self.store.result_file(run_id, task["id"]).exists():
            self.store.write_result(run_id, task["id"], normalized)
        self.store.save_task(run_id, task)
        self._apply_completed_task(task, normalized)

    def _apply_completed_task(self, task: dict[str, Any], normalized: dict[str, Any]) -> None:
        if task["id"] not in (self.run.get("active_tasks") or []):
            return
        self.run["active_tasks"].remove(task["id"])
        handler = getattr(self, f"_on_{task['role']}", None)
        if handler is not None:
            handler(task, normalized["data"])
        self.store.save_run(self.run)
        self.store.append_event(
            self.run_id,
            {
                "event": "task.completed",
                "phase": self.run.get("phase"),
                "task_id": task["id"],
                "role": task["role"],
                "message": normalized.get("summary") or f"{task['role']} completed",
                "data": {"agent": task.get("agent"), "title": task.get("title"), "skills_used": normalized.get("skills_used", [])},
            },
        )

    def _handle_invalid_result(self, task: dict[str, Any], error: str) -> None:
        attempts = int(task.get("attempts", 1))
        max_attempts = int(self.run["config"]["budgets"].get("max_worker_attempts", 2))
        task["last_error"] = error
        if attempts < max_attempts:
            task["attempts"] = attempts + 1
            # Archive the invalid result file so a poll does not re-read it.
            result_path = self.store.result_file(self.run_id, task["id"])
            if result_path.exists():
                archive = result_path.with_suffix(f".invalid-{attempts}.json")
                try:
                    result_path.replace(archive)
                except OSError:
                    pass
            clean_retry = bool(
                task.get("isolated") and self.run["config"].get("adapter") == "orca"
                and (task.get("orca") or {}).get("backend") == "agent"
            )
            if clean_retry:
                task["retry_clean_workspace"] = True
                task.setdefault("previous_workspaces", []).append(task.get("workspace"))
                task["workspace"] = {"kind": "worktree", "path": None}
                new_artifacts = self.store.artifacts_dir(self.run_id) / "tasks" / task["id"] / f"attempt-{attempts + 1}"
                new_artifacts.mkdir(parents=True, exist_ok=True)
                task["artifacts_dir"] = str(new_artifacts)
                task["context"]["artifacts_dir"] = str(new_artifacts)
            prompt_path = self.store.prompt_file(self.run_id, task["id"])
            base_prompt = prompts.build_prompt(self.problem, self.run, task, str(result_path)) if clean_retry else (
                prompt_path.read_text(encoding="utf-8") if prompt_path.exists() else ""
            )
            note = (
                f"\n\n## Retry Note (attempt {task['attempts']})\n\n"
                f"The previous result was rejected by the coordinator validator:\n\n`{error}`\n\n"
                "Fix the JSON contract and write the full result file again.\n"
                + ("This is a fresh worktree; previous-attempt files are not approved inputs.\n" if clean_retry else "")
            )
            self.store.write_prompt(self.run_id, task["id"], base_prompt.split("\n\n## Retry Note")[0] + note)
            self.store.append_event(
                self.run_id,
                {
                    "event": "task.retry",
                    "phase": self.run.get("phase"),
                    "task_id": task["id"],
                    "role": task["role"],
                    "message": f"retrying after validation error: {error}",
                },
            )
            try:
                result_path.unlink(missing_ok=True)
            except OSError:
                pass
            task["status"] = "running"
            task["attempts"] = attempts + 1
            task["started_at"] = utcnow()
            task["last_poll_at"] = None
            task["orca"] = None
            prompt_text = prompt_path.read_text(encoding="utf-8") if prompt_path.exists() else ""
            self.store.save_task(self.run_id, task)
            # Re-dispatch with the updated contract; default Orca coding retries
            # do not pick up files from the rejected attempt.
            try:
                self._verify_skill_snapshot()
                meta = self.adapter.retry(task, self.run, prompt_text)
                task["orca"] = meta or {}
                if isinstance(meta, dict) and meta.get("workspace"):
                    task["workspace"] = meta["workspace"]
                task["status"] = "running"
                self.store.save_task(self.run_id, task)
            except Exception as exc:
                self._handle_task_failure(task, f"failed to restart after validation error: {exc}")
        else:
            self._handle_task_failure(task, f"invalid result after {attempts} attempt(s): {error}")

    def _handle_task_failure(self, task: dict[str, Any], error: str) -> None:
        task["status"] = "failed"
        task["error"] = error
        task["finished_at"] = utcnow()
        self.store.save_task(self.run_id, task)
        if task["id"] in (self.run.get("active_tasks") or []):
            self.run["active_tasks"].remove(task["id"])
        self.store.append_event(
            self.run_id,
            {
                "event": "task.failed",
                "phase": self.run.get("phase"),
                "task_id": task["id"],
                "role": task["role"],
                "message": f"{task['role']} failed: {error}",
                "data": {"agent": task.get("agent")},
            },
        )
        self._finalize_run("failed", outcome="task_failed", error=f"{task['role']} ({task['id']}): {error}")

    def _cancel_active_tasks(self) -> None:
        for task_id in list(self.run.get("active_tasks") or []):
            try:
                task = self.store.load_task(self.run_id, task_id)
            except FileNotFoundError:
                continue
            try:
                self.adapter.stop(task, self.run, reason="run cancelled")
            except Exception:
                pass
            if task.get("status") in {"running", "starting"}:
                task["status"] = "cancelled"
                task["finished_at"] = utcnow()
                self.store.save_task(self.run_id, task)
            self.store.append_event(
                self.run_id,
                {"event": "task.cancelled", "phase": self.run.get("phase"), "task_id": task_id, "role": task.get("role"), "message": "task cancelled"},
            )
        self.run["active_tasks"] = []

    # ================================================================== dispatch
    def _dispatch_batch(self, defs: list[dict[str, Any]]) -> list[dict[str, Any]]:
        """Create task records, write prompts, and ask the adapter to start them."""
        created: list[dict[str, Any]] = []
        for definition in defs:
            created.append(self._dispatch_one(definition))
        return created

    def _new_task_id(self, role: str, short: str = "") -> str:
        seq = int(self.run["counters"].get("task_seq", 0)) + 1
        self.run["counters"]["task_seq"] = seq
        suffix = slugify(short or role.replace("_", "-"), 28)
        return f"t{seq:04d}-{suffix}"

    def _dispatch_one(self, definition: dict[str, Any]) -> dict[str, Any]:
        self._verify_skill_snapshot()
        role = definition["role"]
        spec = ROLE_SPECS[role]
        config = self.run["config"]
        base_cfg = (config.get("agents") or {}).get(role) or {}
        # Global Dashboard settings apply to every project, but an explicit
        # reassignment stored inside this run/project takes priority.
        global_cfg = load_global_agent_overrides().get(role) or {}
        project_cfg = (config.get("agent_overrides") or {}).get(role) or {}
        agent_cfg = resolve_agent_entry(base_cfg, global_cfg, project_cfg)
        agent = agent_cfg.get("agent") or self.problem.get("default_agent", "claude")
        model = agent_cfg.get("model")
        effort = agent_cfg.get("effort")
        isolated = bool(definition.get("isolated", spec.get("isolated", False)))
        task_id = self._new_task_id(role, definition.get("short") or definition.get("title", ""))
        artifacts_dir = self.store.run_dir(self.run_id) / "artifacts" / "tasks" / task_id
        artifacts_dir.mkdir(parents=True, exist_ok=True)
        context = dict(definition.get("context") or {})
        context.setdefault("run_dir", str(self.store.run_dir(self.run_id)))
        context.setdefault("artifacts_dir", str(artifacts_dir))
        context.setdefault("project_root", str(self.run["config"].get("project_root", "")))
        if not isolated:
            context.setdefault("workspace_path", self.run["config"].get("project_root"))
        task: dict[str, Any] = {
            "id": task_id,
            "run_id": self.run_id,
            "role": role,
            "title": definition.get("title") or spec["label"],
            "phase": self.run["phase"],
            "agent": agent,
            "model": model,
            "effort": effort,
            "isolated": isolated,
            "workspace": {"kind": "worktree" if isolated else "current", "path": None},
            "role_spec": {"label": spec["label"], "kind": spec["kind"], "description": spec["description"]},
            "inputs": list(definition.get("inputs") or []),
            "artifacts_dir": str(artifacts_dir),
            "prompt_file": str(self.store.prompt_file(self.run_id, task_id)),
            "result_file": str(self.store.result_file(self.run_id, task_id)),
            "context": context,
            "status": "starting",
            "attempts": 1,
            "created_at": utcnow(),
            "started_at": utcnow(),
            "finished_at": None,
            "result": None,
            "error": None,
            "artifacts": [],
            "orca": None,
        }
        prompt_text = prompts.build_prompt(self.problem, self.run, task, task["result_file"])
        self.store.write_prompt(self.run_id, task_id, prompt_text)
        # Set timeout on task for adapters that inspect it. A non-zero
        # active_task_timeout_seconds budget overrides the per-role default.
        timeout_seconds = int(spec.get("timeout", 3600))
        budget_timeout = int(self.run["config"]["budgets"].get("active_task_timeout_seconds", 0) or 0)
        if budget_timeout > 0:
            timeout_seconds = budget_timeout
        task["timeout_seconds"] = timeout_seconds
        self.store.save_task(self.run_id, task)
        self.run["task_ids"].append(task_id)
        self.run["active_tasks"].append(task_id)
        try:
            self.store.result_file(self.run_id, task_id).unlink(missing_ok=True)
        except OSError:
            pass
        try:
            meta = self.adapter.start(task, self.run, prompt_text)
            task["orca"] = meta or {}
            if isinstance(meta, dict) and meta.get("workspace"):
                task["workspace"] = meta["workspace"]
            task["status"] = "running"
        except Exception as exc:
            task["status"] = "failed"
            task["error"] = f"failed to start: {exc}"
            task["finished_at"] = utcnow()
            self.store.save_task(self.run_id, task)
            if task_id in self.run["active_tasks"]:
                self.run["active_tasks"].remove(task_id)
            self.store.append_event(
                self.run_id,
                {"event": "task.start_failed", "phase": self.run.get("phase"), "task_id": task_id, "role": role, "message": str(exc)},
            )
            self._finalize_run("failed", outcome="dispatch_failed", error=f"{role}: {exc}")
            return task
        self.store.save_task(self.run_id, task)
        self.store.append_event(
            self.run_id,
            {
                "event": "task.dispatched",
                "phase": self.run.get("phase"),
                "task_id": task_id,
                "role": role,
                "message": f"{spec['label']} -> {agent}",
                "data": {
                    "title": task["title"],
                    "agent": agent,
                    "isolated": isolated,
                    "worktree": task["workspace"],
                    "orca": task.get("orca"),
                },
            },
        )
        return task

    # ================================================================== state machine
    def _advance(self) -> str:
        for _ in range(60):
            phase = self.run.get("phase")
            if phase == "completed":
                return self.run["status"]
            if phase == "limitations":
                result = self._advance_limitations()
            elif phase == "ideas":
                result = self._advance_ideas()
            elif phase == "baseline":
                result = self._advance_baseline()
            elif phase == "experimentation":
                result = self._advance_experimentation()
            elif phase == "ablation":
                result = self._advance_ablation()
            elif phase == "drafting":
                result = self._advance_drafting()
            elif phase == "integrity":
                result = self._advance_integrity()
            else:
                self._finalize_run("failed", outcome="unknown_phase", error=f"unknown phase {phase}")
                return "failed"

            if result == "transition":
                continue
            return result
        self._finalize_run("failed", outcome="loop_guard", error="state machine exceeded transition guard")
        return "failed"

    def _set_phase(self, phase: str, message: str) -> str:
        old = self.run.get("phase")
        self.run["phase"] = phase
        self.store.append_event(self.run_id, {"event": "phase.changed", "phase": phase, "message": message, "data": {"from": old, "to": phase}})
        return "transition"

    def _check_gate(self, checkpoint: str, message: str, payload: dict[str, Any] | None = None) -> bool:
        gates = self.run["config"].get("gates") or []
        state = self.run["state"]
        seen = state.setdefault("gates_seen", [])
        if checkpoint not in gates or checkpoint in seen:
            return False
        seen.append(checkpoint)
        self.run["control"]["pending_gate"] = {
            "id": checkpoint,
            "phase": self.run.get("phase"),
            "message": message,
            "payload": payload or {},
            "created_at": utcnow(),
        }
        self.run["status"] = "waiting_approval"
        self.store.append_event(
            self.run_id,
            {"event": "gate.waiting", "phase": self.run.get("phase"), "message": f"waiting for approval: {message}", "data": {"gate": checkpoint}},
        )
        self.store.save_run(self.run)
        return True

    # ------------------------------------------------------------------ limitations
    def _advance_limitations(self) -> str:
        st = self.run["state"]
        if not st.get("limitation_extract_done"):
            cycle = int(self.run["counters"].get("limitation_cycles", 0)) + 1
            self.run["counters"]["limitation_cycles"] = cycle
            st["limitation_extract_done"] = False
            st["limitation_verify_done"] = False
            self._dispatch_batch(
                [
                    {
                        "role": "limitation_extractor",
                        "short": f"round-{cycle}",
                        "title": f"提取 SOTA 局限 (第 {cycle} 轮)",
                        "context": {
                            "round": cycle,
                            "feedback": st.get("limitation_feedback", []),
                            "existing_limitations": st.get("limitations", []),
                        },
                    }
                ]
            )
            return "running"
        if not st.get("limitation_verify_done"):
            self._dispatch_batch(
                [
                    {
                        "role": "limitation_verifier",
                        "short": "verify",
                        "title": "核验局限集合是否充分",
                        "context": {"limitations": st.get("limitations", [])},
                    }
                ]
            )
            return "running"
        max_rounds = int(self.run["config"]["budgets"].get("max_limitation_rounds", 16))
        cycles = int(self.run["counters"].get("limitation_cycles", 0))
        if st.get("limitations_sufficient") or cycles >= max_rounds:
            if self._check_gate("after_limitations", f"已提取 {len(st.get('limitations', []))} 条局限，批准后进入想法生成", {"limitations": st.get("limitations", [])}):
                return "waiting_approval"
            return self._set_phase("ideas", "limitations verified; moving to idea generation")
        st["limitation_extract_done"] = False
        st["limitation_verify_done"] = False
        return "transition"

    def _on_limitation_extractor(self, task: dict[str, Any], data: dict[str, Any]) -> None:
        st = self.run["state"]
        existing = st.setdefault("limitations", [])
        existing_ids = {str(l.get("id")) for l in existing if isinstance(l, dict)}
        round_no = task.get("context", {}).get("round", 1)
        added = 0
        for idx, lim in enumerate(data.get("limitations", [])):
            if not isinstance(lim, dict):
                lim = {"title": str(lim)}
            item = dict(lim)
            if not item.get("id") or str(item["id"]) in existing_ids:
                item["id"] = f"L{round_no}-{idx + 1}-{new_id('l', 3).split('-')[1]}"
            item["source_round"] = round_no
            existing.append(item)
            existing_ids.add(str(item["id"]))
            added += 1
        st["limitation_extract_done"] = True
        st["limitation_feedback"] = []
        self.store.append_event(
            self.run_id,
            {"event": "limitations.extracted", "phase": self.run["phase"], "task_id": task["id"], "message": f"added {added} limitations", "data": {"total": len(existing)}},
        )

    def _on_limitation_verifier(self, task: dict[str, Any], data: dict[str, Any]) -> None:
        st = self.run["state"]
        st["limitation_verify_done"] = True
        st["limitations_sufficient"] = bool(data.get("sufficient"))
        st["limitation_feedback"] = list(data.get("missing") or [])
        self.store.append_event(
            self.run_id,
            {
                "event": "limitations.verified",
                "phase": self.run["phase"],
                "task_id": task["id"],
                "message": "limitations sufficient" if st["limitations_sufficient"] else "limitations insufficient; extracting more",
                "data": {"missing": st["limitation_feedback"]},
            },
        )

    # ------------------------------------------------------------------ ideas
    def _seed_ideas(self) -> list[dict[str, Any]]:
        return [i for i in (self.run["state"].get("ideas") or []) if i.get("source") == "seed"]

    def _advance_ideas(self) -> str:
        st = self.run["state"]
        budgets = self.run["config"]["budgets"]
        target_pool = max(1, int(budgets.get("seed_pool_size", 6)))
        if not st.get("idea_generation_done"):
            # Reference workflow: score an initial idea, then expand the seed
            # pool using novelty feedback until N_seed ideas exist.
            self._dispatch_batch(
                [
                    {
                        "role": "idea_generator",
                        "short": "seed-initial",
                        "title": "生成初始种子想法",
                        "context": {
                            "stage": "initial",
                            "n": 1,
                            "n_seed": target_pool,
                            "limitations": st.get("limitations", []),
                            "existing_ideas": [],
                        },
                    }
                ]
            )
            return "running"
        if not st.get("novelty_checked"):
            self._dispatch_batch(
                [
                    {
                        "role": "novelty_checker",
                        "short": "novelty",
                        "title": "文献检索与新颖性评分",
                        "context": {
                            "stage": "initial" if not st.get("seed_expansion_rounds") else "expansion",
                            "ideas": st.get("ideas", []),
                            "existing_ideas": st.get("ideas", []),
                        },
                    }
                ]
            )
            return "running"
        if not st.get("seed_expansion_done"):
            seed_count = len(self._seed_ideas())
            expansions = int(st.get("seed_expansion_rounds", 0))
            if seed_count >= target_pool or expansions >= 2:
                st["seed_expansion_done"] = True
                return "transition"
            st["seed_expansion_rounds"] = expansions + 1
            seen = [
                {
                    "title": i.get("title"),
                    "hypothesis": i.get("hypothesis"),
                    "novelty_score": i.get("novelty_score"),
                    "novelty": i.get("novelty"),
                }
                for i in self._seed_ideas()
            ]
            self._dispatch_batch(
                [
                    {
                        "role": "idea_generator",
                        "short": f"seed-expand-{expansions + 1}",
                        "title": f"按新颖性反馈扩充种子想法池（第 {expansions + 1} 次扩充）",
                        "context": {
                            "stage": "expansion",
                            "n": max(1, target_pool - seed_count),
                            "n_seed": target_pool,
                            "limitations": st.get("limitations", []),
                            "existing_ideas": seen,
                            "novelty_feedback": [
                                {
                                    "title": row.get("title"),
                                    "novelty_score": row.get("novelty_score"),
                                    "closest_works": (row.get("novelty") or {}).get("closest_works", []),
                                    "rationale": (row.get("novelty") or {}).get("rationale", ""),
                                }
                                for row in seen
                            ],
                        },
                    }
                ]
            )
            return "running"
        if self._seed_ideas() and all((idea.get("novelty") or {}).get("status") == "unverified" for idea in self._seed_ideas()):
            self._finalize_run("failed", outcome="novelty_unverified",
                               error="No seed idea has verified novelty evidence; review the sources before dispatching experiments.")
            return "failed"
        experiment_inputs = [
            label for key, label in (("baseline", "基线"), ("benchmarks", "评测方案"), ("metrics", "评测指标"))
            if not self.problem.get(key)
        ]
        message = f"已生成 {len(self._seed_ideas())} 个种子想法并按新颖性排序。"
        if experiment_inputs:
            message += "仍需确认：" + "、".join(experiment_inputs) + "。请在批准前确认实验输入。"
        else:
            message += "请核对评测口径，批准后复现基线。"
        if self._check_gate("after_ideas", message, {
            "ideas": [{"title": i.get("title"), "novelty_score": i.get("novelty_score")} for i in st.get("ideas", [])],
            "unconfirmed_experiment_inputs": experiment_inputs,
        }):
            return "waiting_approval"
        return self._set_phase("baseline", "seed ideas ranked; reproducing baseline")

    def _add_idea(self, raw: dict[str, Any], *, source: str, round_no: int | None = None) -> dict[str, Any]:
        st = self.run["state"]
        st["counters"] = st.get("counters", {})
        seq = int(self.run["counters"].get("idea_seq", 0)) + 1
        self.run["counters"]["idea_seq"] = seq
        idea = dict(raw)
        idea["id"] = f"I{seq:03d}"
        idea["source"] = source
        idea["status"] = "pool"
        if round_no is not None:
            idea["source_round"] = round_no
        if not isinstance(idea.get("components"), list) or not idea.get("components"):
            idea["components"] = _infer_components(idea)
        idea["novelty_score"] = float(idea.get("novelty_score", 0.0) or 0.0)
        st.setdefault("ideas", []).append(idea)
        return idea

    def _on_idea_generator(self, task: dict[str, Any], data: dict[str, Any]) -> None:
        st = self.run["state"]
        ctx = task.get("context") or {}
        stage = ctx.get("stage") or "initial"
        existing_titles = {
            str(i.get("title", "")).strip().lower()
            for i in st.get("ideas", [])
            if isinstance(i, dict)
        }
        added = 0
        for raw in data.get("ideas", []):
            if not isinstance(raw, dict):
                continue
            title_key = str(raw.get("title", "")).strip().lower()
            if title_key and title_key in existing_titles:
                continue
            self._add_idea(raw, source="seed")
            if title_key:
                existing_titles.add(title_key)
            added += 1
        if stage == "expansion":
            st["seed_last_expansion_added"] = added
            if added == 0:
                st["seed_expansion_done"] = True
            else:
                # New ideas must pass through the novelty checker before the
                # next expansion decision / ranking gate.
                st["novelty_checked"] = False
        else:
            st["idea_generation_done"] = True
        self.store.append_event(
            self.run_id,
            {
                "event": "ideas.generated",
                "phase": self.run["phase"],
                "task_id": task["id"],
                "message": f"generated {added} seed ideas ({stage})",
                "data": {"stage": stage, "added": added, "total_seed": len(self._seed_ideas())},
            },
        )

    def _on_novelty_checker(self, task: dict[str, Any], data: dict[str, Any]) -> None:
        st = self.run["state"]
        scores = data.get("scores", [])
        by_id: dict[str, list[dict[str, Any]]] = {}
        for row in scores:
            if isinstance(row, dict) and isinstance(row.get("idea_id"), str):
                by_id.setdefault(row["idea_id"], []).append(row)
        offline_fixture = self.run["config"].get("adapter") in {"mock", "demo"}
        for idea in st.get("ideas", []):
            matches = by_id.get(idea.get("id"), [])
            row = matches[0] if len(matches) == 1 else {}
            score = row.get("novelty_score")
            works = row.get("closest_works") or []
            evidence = any(
                isinstance(w, dict) and str(w.get("doi_or_url") or "").startswith(("https://", "http://", "10."))
                and w.get("source_locator") and w.get("concrete_difference") for w in works
            )
            verified = (
                isinstance(score, (int, float)) and not isinstance(score, bool)
                and math.isfinite(score) and 0 <= score <= 10
                and (offline_fixture or (row.get("status") == "verified" and evidence))
            )
            idea["novelty_score"] = float(score) if verified else None
            idea.pop("seed_rank", None)
            idea["novelty"] = {
                "status": "fixture" if verified and offline_fixture else "verified" if verified else "unverified",
                "score": idea["novelty_score"],
                "closest_works": works,
                "rationale": row.get("novelty_rationale", "") or ("" if verified else "missing, duplicated, or unsupported evidence"),
            }
        st["ideas"].sort(key=lambda i: (i.get("novelty_score") is None, -float(i.get("novelty_score") or 0), i.get("id", "")))
        for rank, idea in enumerate(st["ideas"], start=1):
            if idea.get("source") == "seed" and idea.get("novelty_score") is not None:
                idea["seed_rank"] = rank
        st["novelty_checked"] = True
        self.store.append_event(
            self.run_id,
            {
                "event": "ideas.ranked",
                "phase": self.run["phase"],
                "task_id": task["id"],
                "message": "novelty scores applied",
                "data": [{"title": i.get("title"), "score": i.get("novelty_score")} for i in st["ideas"][:6]],
            },
        )

    # ------------------------------------------------------------------ baseline
    def _advance_baseline(self) -> str:
        st = self.run["state"]
        if st.get("baseline") is None:
            self._dispatch_batch(
                [
                    {
                        "role": "baseline_coding",
                        "short": "baseline",
                        "title": "复现人类 SOTA 基线（子集 + 全集）",
                        "context": {
                            "baseline": self.problem.get("baseline", {}),
                            "benchmarks": self.problem.get("benchmarks", {}),
                            "metrics": self.problem.get("metrics", []),
                            "constraints": self.problem.get("constraints", []),
                        },
                    }
                ]
            )
            return "running"
        if self._check_gate("after_baseline", "基线已复现，批准后进入想法实验轮次", {"baseline": _compact_metrics(st.get("baseline") or {})}):
            return "waiting_approval"
        return self._set_phase("experimentation", "baseline reproduced; starting idea experiments")

    def _on_baseline_coding(self, task: dict[str, Any], data: dict[str, Any]) -> None:
        st = self.run["state"]
        issue = self._protocol_issue(data)
        if issue:
            self._finalize_run("failed", outcome="baseline_protocol_violation", error=f"baseline coding violated protocol: {issue}")
            return
        base = dict(data)
        base["status"] = "completed"
        base["task_id"] = task["id"]
        base["completed_at"] = utcnow()
        base["workspace"] = task.get("workspace")
        st["baseline"] = base
        self.store.append_event(
            self.run_id,
            {
                "event": "baseline.reproduced",
                "phase": self.run["phase"],
                "task_id": task["id"],
                "message": "baseline reproduced",
                "data": _compact_metrics(base),
            },
        )

    # ------------------------------------------------------------------ experimentation
    def _advance_experimentation(self) -> str:
        st = self.run["state"]
        budgets = self.run["config"]["budgets"]
        if st.get("selector_done"):
            if self._check_gate("after_selection", f"已选定最优想法：{st.get('best_idea', {}).get('title')}，批准后进入消融", {"best_idea": {"id": st["best_idea"].get("id"), "title": st["best_idea"].get("title")}}):
                return "waiting_approval"
            st["ablation"] = _blank_ablation()
            return self._set_phase("ablation", "best idea selected; planning ablations")

        if not st.get("round"):
            st["round"] = 1
            st["round_prepared"] = False
            st["round_evolver_done"] = True
            st["round_candidates"] = []
        if not st.get("round_prepared"):
            if st["round"] > 1 and not st.get("round_evolver_done"):
                traces = self._build_traces()
                self._dispatch_batch(
                    [
                        {
                            "role": "idea_evolver",
                            "short": f"evolve-r{st['round']}",
                            "title": f"根据实验轨迹演化想法 (第 {st['round']} 轮)",
                            "context": {
                                "round": st["round"],
                                "n": int(budgets.get("evolved_candidates_per_round", 1))
                                + max(0, int(budgets.get("candidates_per_round", 2)) - int(budgets.get("seeds_per_round", 1)) - int(budgets.get("evolved_candidates_per_round", 1))),
                                "traces": traces,
                                "ideas": st.get("ideas", []),
                            },
                        }
                    ]
                )
                return "running"
            selected = self._select_round_candidates()
            if not selected:
                return self._experiment_rounds_finished()
            st["round_prepared"] = True
            st["round_candidates"] = [i["id"] for i in selected]
            for idea in selected:
                idea["status"] = "evaluating"
                idea["evaluated_round"] = st["round"]
                st["candidates"][idea["id"]] = {
                    "idea_id": idea["id"],
                    "title": idea.get("title"),
                    "round": st["round"],
                    "stage": "subset_coding",
                    "subset_eng_rounds": 0,
                    "fullset_eng_rounds": 0,
                    "subset": None,
                    "full": None,
                    "subset_decision": None,
                    "subset_feedback": "",
                    "full_decision": None,
                    "full_feedback": "",
                    "subset_history": [],
                    "full_history": [],
                    "gain_summary": None,
                    "finished": False,
                }
            self.store.append_event(
                self.run_id,
                {
                    "event": "experiment.round_started",
                    "phase": self.run["phase"],
                    "message": f"round {st['round']} candidates: " + ", ".join(i["title"] for i in selected),
                    "data": {"round": st["round"], "candidates": [{"id": i["id"], "title": i.get("title"), "source": i.get("source")} for i in selected]},
                },
            )
            return "transition"

        # Check whether the round is over.
        round_cands = [st["candidates"][i] for i in st.get("round_candidates", []) if i in st["candidates"]]
        if all(c.get("finished") for c in round_cands):
            return self._experiment_rounds_finished()

        # Dispatch next task(s) for unfinished candidates.
        defs: list[dict[str, Any]] = []
        for cand in round_cands:
            if cand.get("finished"):
                continue
            idea = self._idea_by_id(cand["idea_id"]) or {}
            stage = cand.get("stage")
            if stage == "subset_coding":
                defs.append(
                    {
                        "role": "subset_coding",
                        "short": f"subset-{idea.get('id')}",
                        "title": f"子集实现：{idea.get('title')}",
                        "context": {
                            "purpose": "experiment_subset",
                            "idea": idea,
                            "baseline": st.get("baseline"),
                            "source_codebase_path": (st.get("baseline") or {}).get("codebase_path"),
                            "benchmarks": self.problem.get("benchmarks", {}),
                            "constraints": self.problem.get("constraints", []),
                        },
                    }
                )
            elif stage == "subset_critic":
                defs.append(
                    {
                        "role": "subset_critic",
                        "short": f"subset-critic-{idea.get('id')}",
                        "title": f"子集评审：{idea.get('title')}",
                        "context": {
                            "idea": idea,
                            "baseline_subset": (st.get("baseline") or {}).get("subset_metrics"),
                            "candidate_subset": (cand.get("subset") or {}).get("metrics"),
                            "engineering_round": cand.get("subset_eng_rounds", 0),
                            "max_engineering_rounds": int(budgets.get("subset_engineering_rounds", 2)),
                        },
                    }
                )
            elif stage == "subset_engineering":
                defs.append(
                    {
                        "role": "subset_engineering",
                        "short": f"subset-eng-{idea.get('id')}",
                        "title": f"子集工程优化：{idea.get('title')}",
                        "context": {
                            "purpose": "experiment_subset_engineering",
                            "idea": idea,
                            "baseline": st.get("baseline"),
                            "candidate": cand.get("subset"),
                            "source_codebase_path": (cand.get("subset") or {}).get("codebase_path"),
                            "feedback": cand.get("subset_feedback", ""),
                            "engineering_round": cand.get("subset_eng_rounds", 0) + 1,
                        },
                    }
                )
            elif stage == "fullset_coding":
                defs.append(
                    {
                        "role": "fullset_coding",
                        "short": f"full-{idea.get('id')}",
                        "title": f"全集扩展：{idea.get('title')}",
                        "context": {
                            "purpose": "experiment_fullset",
                            "idea": idea,
                            "baseline_full": (st.get("baseline") or {}).get("full_metrics"),
                            "subset_result": cand.get("subset"),
                            "source_codebase_path": (cand.get("subset") or {}).get("codebase_path"),
                            "benchmarks": self.problem.get("benchmarks", {}),
                            "constraints": self.problem.get("constraints", []),
                        },
                    }
                )
            elif stage == "fullset_critic":
                defs.append(
                    {
                        "role": "fullset_critic",
                        "short": f"full-critic-{idea.get('id')}",
                        "title": f"全集评审：{idea.get('title')}",
                        "context": {
                            "idea": idea,
                            "baseline_full": (st.get("baseline") or {}).get("full_metrics"),
                            "candidate_full": (cand.get("full") or {}).get("full_metrics"),
                            "subset_metrics": (cand.get("subset") or {}).get("metrics"),
                            "engineering_round": cand.get("fullset_eng_rounds", 0),
                            "max_engineering_rounds": int(budgets.get("fullset_engineering_rounds", 2)),
                        },
                    }
                )
            elif stage == "fullset_engineering":
                defs.append(
                    {
                        "role": "fullset_engineering",
                        "short": f"full-eng-{idea.get('id')}",
                        "title": f"全集工程优化：{idea.get('title')}",
                        "context": {
                            "purpose": "experiment_fullset_engineering",
                            "idea": idea,
                            "baseline_full": (st.get("baseline") or {}).get("full_metrics"),
                            "candidate": cand.get("full"),
                            "source_codebase_path": (cand.get("full") or {}).get("codebase_path"),
                            "feedback": cand.get("full_feedback", ""),
                            "engineering_round": cand.get("fullset_eng_rounds", 0) + 1,
                        },
                    }
                )
            elif stage == "compliance_check":
                full = cand.get("full") or {}
                candidate_view = {**idea, **full}
                defs.append(
                    {
                        "role": "validation_filter",
                        "short": f"compliance-{idea.get('id')}",
                        "title": f"实验后规范合规校验：{idea.get('title')}",
                        "context": {
                            "purpose": "experiment_compliance",
                            "idea": idea,
                            "candidate": full,
                            "best_idea": candidate_view,
                            "baseline": st.get("baseline"),
                            "constraints": self.problem.get("constraints", []),
                            "baseline_protocol_hash": (st.get("baseline") or {}).get("protocol_hash"),
                            "protocol_hash": full.get("protocol_hash") or (cand.get("subset") or {}).get("protocol_hash"),
                            "run_dir": str(self.store.run_dir(self.run_id)),
                        },
                    }
                )
            else:
                # Unknown stage -> fail-safe drop.
                cand["finished"] = True
        if not defs:
            # All candidates should be finished; loop again.
            for cand in round_cands:
                if not cand.get("finished"):
                    cand["finished"] = True
            return "transition"
        max_parallel = max(1, int(budgets.get("max_parallel_tasks", 4)))
        self._dispatch_batch(defs[:max_parallel])
        return "running"

    def _select_round_candidates(self) -> list[dict[str, Any]]:
        st = self.run["state"]
        budgets = self.run["config"]["budgets"]
        ideas = st.get("ideas", [])
        evaluated = set(st.get("candidates", {}).keys())
        seeds = [
            i
            for i in ideas
            if i.get("source") == "seed" and i.get("status") == "pool" and i["id"] not in evaluated
            and (i.get("novelty") or {}).get("status") != "unverified"
        ]
        seeds.sort(key=lambda i: (int(i.get("seed_rank") or 999), -float(i.get("novelty_score") or 0.0)))
        evolved = [
            i
            for i in ideas
            if i.get("source") == "evolved" and i.get("status") == "pool" and i["id"] not in evaluated
        ]
        evolved.sort(key=lambda i: (-float(i.get("novelty_score") or 0.0), i.get("id", "")))
        n_total = int(budgets.get("candidates_per_round", 2))
        top_k = int(budgets.get("top_k_seed_ideas", 4))
        if st.get("round", 1) <= 1:
            if top_k > 0:
                picked = seeds[: min(n_total, top_k)]
            else:
                picked = seeds[:n_total]
        else:
            n_seed = int(budgets.get("seeds_per_round", 1))
            n_evolved = int(budgets.get("evolved_candidates_per_round", 1))
            picked = seeds[:n_seed] + evolved[:n_evolved]
            if len(picked) < n_total:
                picked += evolved[n_evolved : n_evolved + (n_total - len(picked))]
            if len(picked) < n_total:
                picked += seeds[n_seed : n_seed + (n_total - len(picked))]
        # For round 1, if not enough seeds, allow evolved as well.
        if len(picked) < n_total:
            picked += [e for e in evolved if e not in picked][: n_total - len(picked)]
        return picked[:n_total]

    def _experiment_rounds_finished(self) -> str:
        st = self.run["state"]
        budgets = self.run["config"]["budgets"]
        successes = st.get("successful_ideas", [])
        target = int(budgets.get("target_successful_ideas", 4))
        max_rounds = int(budgets.get("max_experiment_rounds", 4))
        if successes and (len(successes) >= target or st.get("round", 1) >= max_rounds):
            if not st.get("selector_dispatched"):
                st["selector_dispatched"] = True
                self._dispatch_batch(
                    [
                        {
                            "role": "selector",
                            "short": "select",
                            "title": "比较已验证想法并选择最优",
                            "context": {
                                "successful": [self._candidate_summary(i) for i in successes],
                                "baseline": st.get("baseline"),
                                "round": st.get("round"),
                            },
                        }
                    ]
                )
                return "running"
            return "transition"
        if len(successes) >= target:
            return "transition"
        if st.get("round", 1) >= max_rounds:
            self._finalize_run("failed", outcome="no_successful_idea", error="no candidate idea succeeded within the experiment budget")
            return "failed"
        # Prepare the next round.
        st["round"] = int(st.get("round", 1)) + 1
        st["round_prepared"] = False
        st["round_evolver_done"] = False
        st["round_candidates"] = []
        st["selector_dispatched"] = False
        self.store.append_event(
            self.run_id,
            {"event": "experiment.round_finished", "phase": self.run["phase"], "message": f"round {st['round'] - 1} finished; starting round {st['round']}"},
        )
        return "transition"

    def _build_traces(self) -> list[dict[str, Any]]:
        st = self.run["state"]
        traces = []
        for idea_id, cand in (st.get("candidates") or {}).items():
            idea = self._idea_by_id(idea_id) or {}
            task_history: list[dict[str, Any]] = []
            failure_logs: list[dict[str, Any]] = []
            for task_id in self.run.get("task_ids", []):
                try:
                    task = self.store.load_task(self.run_id, task_id)
                except (FileNotFoundError, OSError):
                    continue
                task_idea_id = ((task.get("context") or {}).get("idea") or {}).get("id")
                if task_idea_id != idea_id:
                    continue
                task_history.append(
                    {
                        "task_id": task_id,
                        "role": task.get("role"),
                        "status": task.get("status"),
                        "attempts": task.get("attempts", 1),
                        "error": task.get("error") or task.get("last_error"),
                        "summary": (task.get("result") or {}).get("summary") if isinstance(task.get("result"), dict) else None,
                    }
                )
                tail = ""
                try:
                    log_path = self.store.log_file(self.run_id, task_id)
                    if log_path.exists():
                        tail = log_path.read_text(encoding="utf-8", errors="replace")[-2000:]
                except OSError:
                    tail = ""
                if not tail:
                    tail = str(task.get("error") or task.get("last_error") or "")
                if tail:
                    failure_logs.append(
                        {
                            "task_id": task_id,
                            "role": task.get("role"),
                            "status": task.get("status"),
                            "error": task.get("error") or task.get("last_error"),
                            "log_tail": tail,
                        }
                    )
            traces.append(
                {
                    "idea_id": idea_id,
                    "title": idea.get("title"),
                    "hypothesis": idea.get("hypothesis"),
                    "status": idea.get("status"),
                    "round": cand.get("round"),
                    "subset_metrics": (cand.get("subset") or {}).get("metrics"),
                    "subset_decision": cand.get("subset_decision"),
                    "subset_feedback": cand.get("subset_feedback"),
                    "full_metrics": (cand.get("full") or {}).get("full_metrics"),
                    "full_decision": cand.get("full_decision"),
                    "full_feedback": cand.get("full_feedback"),
                    "protocol_violation": cand.get("protocol_violation"),
                    "task_history": task_history,
                    "failure_logs": failure_logs,
                }
            )
        return traces

    def _on_idea_evolver(self, task: dict[str, Any], data: dict[str, Any]) -> None:
        st = self.run["state"]
        round_no = int(task.get("context", {}).get("round") or st.get("round") or 1)
        created = []
        for raw in data.get("ideas", []):
            item = dict(raw)
            item.setdefault("novelty_score", 5.0)
            idea = self._add_idea(item, source="evolved", round_no=round_no)
            created.append(idea["id"])
        st["round_evolver_done"] = True
        st["evolved_in_round"] = created
        self.store.append_event(
            self.run_id,
            {"event": "ideas.evolved", "phase": self.run["phase"], "task_id": task["id"], "message": f"evolved {len(created)} ideas for round {round_no}", "data": {"idea_ids": created}},
        )

    def _on_subset_coding(self, task: dict[str, Any], data: dict[str, Any]) -> None:
        ctx = task.get("context", {})
        idea_id = ctx.get("idea", {}).get("id")
        cand = self._candidate(idea_id)
        if not cand:
            return
        issue = self._protocol_issue(data)
        if issue:
            self._drop_candidate_for_protocol(cand, idea_id, "subset_coding", issue, task)
            return
        cand["subset"] = dict(data)
        cand["subset"]["workspace"] = task.get("workspace")
        cand["stage"] = "subset_critic"
        self.store.append_event(
            self.run_id,
            {"event": "experiment.subset_implemented", "phase": self.run["phase"], "task_id": task["id"], "message": f"subset implementation finished for {idea_id}", "data": {"idea_id": idea_id}},
        )

    def _on_subset_engineering(self, task: dict[str, Any], data: dict[str, Any]) -> None:
        ctx = task.get("context", {})
        idea_id = ctx.get("idea", {}).get("id")
        cand = self._candidate(idea_id)
        if not cand:
            return
        issue = self._protocol_issue(data)
        if issue:
            self._drop_candidate_for_protocol(cand, idea_id, "subset_engineering", issue, task)
            return
        cand["subset_eng_rounds"] = int(cand.get("subset_eng_rounds", 0)) + 1
        merged = dict(cand.get("subset") or {})
        merged.update(data)
        merged["workspace"] = task.get("workspace")
        cand["subset"] = merged
        cand.setdefault("subset_history", []).append({"round": cand["subset_eng_rounds"], "feedback": ctx.get("feedback"), "metrics": data.get("metrics")})
        cand["stage"] = "subset_critic"
        self.store.append_event(
            self.run_id,
            {"event": "experiment.subset_engineered", "phase": self.run["phase"], "task_id": task["id"], "message": f"subset engineering round {cand['subset_eng_rounds']} for {idea_id}"},
        )

    def _on_subset_critic(self, task: dict[str, Any], data: dict[str, Any]) -> None:
        ctx = task.get("context", {})
        idea_id = ctx.get("idea", {}).get("id")
        cand = self._candidate(idea_id)
        if not cand:
            return
        budgets = self.run["config"]["budgets"]
        decision = data.get("decision")
        cand["subset_decision"] = decision
        cand["subset_feedback"] = data.get("feedback", "")
        idea = self._idea_by_id(idea_id)
        if decision == "APPROVE":
            cand["stage"] = "fullset_coding"
        elif decision == "REFINE" and int(cand.get("subset_eng_rounds", 0)) < int(budgets.get("subset_engineering_rounds", 2)):
            cand["stage"] = "subset_engineering"
        else:
            cand["stage"] = "dropped"
            cand["finished"] = True
            if idea:
                idea["status"] = "dropped"
                idea["drop_reason"] = cand["subset_feedback"] or "rejected on subset"
                idea["final_decision"] = decision
        self.store.append_event(
            self.run_id,
            {
                "event": "experiment.subset_critic",
                "phase": self.run["phase"],
                "task_id": task["id"],
                "message": f"subset critic: {decision} for {idea_id}",
                "data": {"idea_id": idea_id, "decision": decision},
            },
        )

    def _on_fullset_coding(self, task: dict[str, Any], data: dict[str, Any]) -> None:
        ctx = task.get("context", {})
        idea_id = ctx.get("idea", {}).get("id")
        cand = self._candidate(idea_id)
        if not cand:
            return
        issue = self._protocol_issue(data)
        if issue:
            self._drop_candidate_for_protocol(cand, idea_id, "fullset_coding", issue, task)
            return
        cand["full"] = dict(data)
        cand["full"]["workspace"] = task.get("workspace")
        cand["stage"] = "fullset_critic"
        self.store.append_event(
            self.run_id,
            {"event": "experiment.fullset_implemented", "phase": self.run["phase"], "task_id": task["id"], "message": f"full-set implementation finished for {idea_id}"},
        )

    def _on_fullset_engineering(self, task: dict[str, Any], data: dict[str, Any]) -> None:
        ctx = task.get("context", {})
        purpose = ctx.get("purpose", "experiment_fullset_engineering")
        if purpose == "experiment_fullset_engineering":
            idea_id = ctx.get("idea", {}).get("id")
            cand = self._candidate(idea_id)
            if not cand:
                return
            issue = self._protocol_issue(data)
            if issue:
                self._drop_candidate_for_protocol(cand, idea_id, "fullset_engineering", issue, task)
                return
            cand["fullset_eng_rounds"] = int(cand.get("fullset_eng_rounds", 0)) + 1
            merged = dict(cand.get("full") or {})
            merged.update(data)
            merged["workspace"] = task.get("workspace")
            cand["full"] = merged
            cand.setdefault("full_history", []).append({"round": cand["fullset_eng_rounds"], "feedback": ctx.get("feedback"), "metrics": data.get("full_metrics")})
            cand["stage"] = "fullset_critic"
            return
        if purpose == "ablation_refinement":
            issue = self._protocol_issue(data)
            if issue:
                abl = self.run["state"]["ablation"]
                abl["stage"] = "done"
                self.store.append_event(
                    self.run_id,
                    {"event": "ablation.refinement_rejected", "phase": self.run["phase"], "task_id": task["id"], "message": f"ablation refinement violated protocol: {issue}"},
                )
                return
            abl = self.run["state"]["ablation"]
            abl["candidate_revision"] = data
            abl["candidate_revision"]["workspace"] = task.get("workspace")
            abl["stage"] = "need_compare"
            return
        if purpose == "meta_refinement":
            issue = self._protocol_issue(data)
            if issue:
                drafting = self.run["state"]["drafting"]
                drafting["stage"] = "done_previous"
                self.store.append_event(
                    self.run_id,
                    {"event": "meta.refinement_rejected", "phase": self.run["phase"], "task_id": task["id"], "message": f"meta refinement violated protocol: {issue}"},
                )
                return
            drafting = self.run["state"]["drafting"]
            drafting["meta_candidate"] = data
            drafting["meta_candidate"]["workspace"] = task.get("workspace")
            drafting["stage"] = "need_meta_compare"
            return
        if purpose == "integrity_repair":
            ig = self.run["state"]["integrity"]
            issue = self._protocol_issue(data)
            if issue:
                ig.setdefault("repair_results", []).append({"role": task["role"], "purpose": purpose, "summary": "rejected: " + issue})
                self.store.append_event(
                    self.run_id,
                    {"event": "integrity.repair_rejected", "phase": self.run["phase"], "task_id": task["id"], "message": f"integrity repair violated protocol: {issue}"},
                )
                self._repair_task_done()
                return
            ig["repair_candidate"] = data
            ig["repair_candidate"]["workspace"] = task.get("workspace")
            best = dict(self.run["state"].get("best_idea") or {})
            best.update(
                {
                    "full_metrics": data.get("full_metrics"),
                    "codebase_path": data.get("codebase_path"),
                    "run_command": data.get("run_command"),
                    "reproduce_command": data.get("reproduce_command") or data.get("run_command"),
                    "workspace": task.get("workspace"),
                    "revision_notes": data.get("changes_made") or data.get("notes"),
                }
            )
            self.run["state"]["best_idea"] = best
            ig.setdefault("repair_results", []).append({"role": task["role"], "purpose": purpose, "summary": data.get("changes_made") or data.get("notes", "")})
            self.store.append_event(
                self.run_id,
                {"event": "integrity.repair", "phase": self.run["phase"], "task_id": task["id"], "message": "candidate repaired after integrity audit"},
            )
            self._repair_task_done()
            return
        # Unknown purpose: store raw for debugging.
        self.run["state"].setdefault("unhandled_results", []).append({"task_id": task["id"], "purpose": purpose})

    def _on_fullset_critic(self, task: dict[str, Any], data: dict[str, Any]) -> None:
        ctx = task.get("context", {})
        idea_id = ctx.get("idea", {}).get("id")
        cand = self._candidate(idea_id)
        if not cand:
            return
        budgets = self.run["config"]["budgets"]
        decision = data.get("decision")
        cand["full_decision"] = decision
        cand["full_feedback"] = data.get("feedback", "")
        idea = self._idea_by_id(idea_id)
        if decision == "APPROVE":
            # The reference workflow runs a validation filter immediately after
            # experimentation and discards protocol-violating solutions before
            # they can be counted as successful.
            cand["stage"] = "compliance_check"
            cand["gain_summary"] = data.get("gain_summary")
        elif decision == "REFINE" and int(cand.get("fullset_eng_rounds", 0)) < int(budgets.get("fullset_engineering_rounds", 2)):
            cand["stage"] = "fullset_engineering"
        else:
            cand["stage"] = "dropped"
            cand["finished"] = True
            if idea:
                idea["status"] = "dropped"
                idea["drop_reason"] = cand["full_feedback"] or "rejected on full set"
                idea["final_decision"] = decision
        self.store.append_event(
            self.run_id,
            {
                "event": "experiment.fullset_critic",
                "phase": self.run["phase"],
                "task_id": task["id"],
                "message": f"full-set critic: {decision} for {idea_id}",
                "data": {"idea_id": idea_id, "decision": decision},
            },
        )

    def _on_selector(self, task: dict[str, Any], data: dict[str, Any]) -> None:
        st = self.run["state"]
        target_id = data.get("selected_idea_id")
        target_title = str(data.get("selected_title") or "").strip().lower()
        chosen_id = None
        for idea_id in st.get("successful_ideas", []):
            idea = self._idea_by_id(idea_id)
            if not idea:
                continue
            if target_id and idea_id == target_id:
                chosen_id = idea_id
                break
            if target_title and str(idea.get("title", "")).strip().lower() == target_title:
                chosen_id = idea_id
                break
        if chosen_id is None and st.get("successful_ideas"):
            chosen_id = st["successful_ideas"][0]
        if chosen_id is None:
            self._finalize_run("failed", outcome="selector_failed", error="selector returned no matching successful idea")
            return
        idea = self._idea_by_id(chosen_id)
        cand = self._candidate(chosen_id) or {}
        full = cand.get("full") or {}
        best = dict(idea or {})
        best.update(
            {
                "id": chosen_id,
                "full_metrics": full.get("full_metrics") or {},
                "codebase_path": full.get("codebase_path") or (cand.get("subset") or {}).get("codebase_path"),
                "run_command": full.get("run_command"),
                "reproduce_command": full.get("reproduce_command") or full.get("run_command"),
                "protocol_hash": full.get("protocol_hash") or (cand.get("subset") or {}).get("protocol_hash"),
                "workspace": full.get("workspace") or task.get("workspace"),
                "gain_summary": cand.get("gain_summary"),
                "selection_rationale": data.get("rationale", ""),
                "ranking": data.get("ranking", []),
            }
        )
        if not best.get("components"):
            best["components"] = _infer_components(best)
        st["best_idea"] = best
        st["selector_done"] = True
        self.store.append_event(
            self.run_id,
            {
                "event": "idea.selected",
                "phase": self.run["phase"],
                "task_id": task["id"],
                "message": f"selected best idea: {best.get('title')}",
                "data": {"idea_id": chosen_id, "title": best.get("title")},
            },
        )

    # ------------------------------------------------------------------ ablation
    def _advance_ablation(self) -> str:
        st = self.run["state"]
        if not st.get("best_idea"):
            self._finalize_run("failed", outcome="missing_best_idea", error="ablation phase requires a selected best idea")
            return "failed"
        abl = st.setdefault("ablation", _blank_ablation())
        if not abl.get("active"):
            abl["active"] = True
            abl["stage"] = "need_plan"
            abl["plan_round"] = 0
            abl["plans"] = []
            abl["plan_states"] = {}
            abl["results"] = {}
            abl["critic"] = None
            abl["candidate_revision"] = None
            abl["comparison"] = None
            abl.setdefault("refinements", 0)
            abl.setdefault("loops", 0)
        stage = abl.get("stage")
        budgets = self.run["config"]["budgets"]
        if stage == "need_plan":
            abl["plan_round"] = int(abl.get("plan_round", 0)) + 1
            abl["stage"] = "planning"
            self._dispatch_batch(
                [
                    {
                        "role": "ablation_planner",
                        "short": f"plan-{abl['plan_round']}",
                        "title": "规划组件级消融实验",
                        "context": {
                            "best_idea": st["best_idea"],
                            "baseline_full": (st.get("baseline") or {}).get("full_metrics"),
                            "plan_round": abl["plan_round"],
                            "critic_feedback": (abl.get("critic") or {}).get("critique"),
                        },
                    }
                ]
            )
            return "running"
        if stage == "planning":
            return "running"
        if stage == "need_ablate":
            if not abl.get("plans"):
                abl["stage"] = "done"
                return "transition"
            pending = [p for p in abl["plans"] if abl["plan_states"].get(p.get("id"), {}).get("status") != "done"]
            if not pending:
                abl["stage"] = "need_critic"
                return "transition"
            max_parallel = max(1, int(budgets.get("max_parallel_tasks", 4)))
            batch = pending[:max_parallel]
            defs = []
            for plan in batch:
                pid = plan.get("id") or f"plan{len(abl['plan_states']) + 1}"
                plan["id"] = pid
                abl["plan_states"][pid] = {"status": "running", "plan": plan}
                defs.append(
                    {
                        "role": "ablation_coding",
                        "short": f"ablate-{pid}",
                        "title": f"消融执行：{plan.get('name') or pid}",
                        "context": {
                            "purpose": "ablation",
                            "plan": plan,
                            "best_idea": st["best_idea"],
                            "baseline_full": (st.get("baseline") or {}).get("full_metrics"),
                            "source_codebase_path": (st["best_idea"] or {}).get("codebase_path"),
                            "constraints": self.problem.get("constraints", []),
                        },
                    }
                )
            abl["stage"] = "ablating"
            self._dispatch_batch(defs)
            return "running"
        if stage == "ablating":
            return "running"
        if stage == "need_critic":
            abl["stage"] = "criticizing"
            self._dispatch_batch(
                [
                    {
                        "role": "ablation_critic",
                        "short": f"critic-{abl.get('plan_round', 1)}",
                        "title": "评估消融结果并判断假设是否定型",
                        "context": {
                            "best_idea": st["best_idea"],
                            "plans": abl.get("plans", []),
                            "results": abl.get("results", {}),
                            "baseline_full": (st.get("baseline") or {}).get("full_metrics"),
                            "refinement_round": abl.get("refinements", 0),
                        },
                    }
                ]
            )
            return "running"
        if stage == "criticizing":
            return "running"
        if stage == "need_refine":
            abl["stage"] = "refining"
            self._dispatch_batch(
                [
                    {
                        "role": "fullset_engineering",
                        "short": "ablation-refine",
                        "title": "根据消融评审改进假设",
                        "context": {
                            "purpose": "ablation_refinement",
                            "idea": st["best_idea"],
                            "baseline_full": (st.get("baseline") or {}).get("full_metrics"),
                            "candidate": {"full_metrics": st["best_idea"].get("full_metrics"), "codebase_path": st["best_idea"].get("codebase_path")},
                            "source_codebase_path": st["best_idea"].get("codebase_path"),
                            "feedback": (abl.get("critic") or {}).get("critique", ""),
                            "recommended_changes": (abl.get("critic") or {}).get("recommended_changes", ""),
                            "ablation_results": abl.get("results", {}),
                        },
                    }
                ]
            )
            return "running"
        if stage == "refining":
            return "running"
        if stage == "need_compare":
            abl["stage"] = "comparing"
            self._dispatch_batch(
                [
                    {
                        "role": "result_comparison",
                        "short": "ablation-compare",
                        "title": "验证消融驱动的改进是否严格优于当前最优",
                        "context": {
                            "purpose": "ablation_refinement",
                            "current_idea": st["best_idea"],
                            "current_metrics": st["best_idea"].get("full_metrics"),
                            "candidate_idea": abl.get("candidate_revision") or {},
                            "candidate_metrics": (abl.get("candidate_revision") or {}).get("full_metrics"),
                            "baseline_full": (st.get("baseline") or {}).get("full_metrics"),
                        },
                    }
                ]
            )
            return "running"
        if stage == "comparing":
            return "running"
        if stage == "done":
            abl["active"] = False
            abl["completed"] = True
            if self._check_gate("after_ablation", "消融分析完成，批准后进入论文写作与评审", {"best_idea": st["best_idea"].get("title"), "ablations": list((abl.get("results") or {}).keys())}):
                return "waiting_approval"
            st["drafting"] = _blank_drafting(meta_refinements=int((st.get("drafting") or {}).get("meta_refinements", 0)))
            return self._set_phase("drafting", "ablation complete; drafting manuscript")
        # Unknown stage -> fail safe.
        self._finalize_run("failed", outcome="unknown_ablation_stage", error=f"unknown ablation stage {stage}")
        return "failed"

    def _on_ablation_planner(self, task: dict[str, Any], data: dict[str, Any]) -> None:
        abl = self.run["state"]["ablation"]
        plans = []
        for idx, raw in enumerate(data.get("plans", [])):
            if not isinstance(raw, dict):
                continue
            plan = dict(raw)
            plan.setdefault("id", f"ab{idx + 1}")
            plan.setdefault("name", f"ablation-{plan['id']}")
            plans.append(plan)
        abl["plans"] = plans
        abl["results"] = {}
        abl["plan_states"] = {p["id"]: {"status": "pending", "plan": p} for p in plans}
        abl["critic"] = None
        abl["stage"] = "need_ablate"
        self.store.append_event(
            self.run_id,
            {"event": "ablation.planned", "phase": self.run["phase"], "task_id": task["id"], "message": f"planned {len(plans)} ablations", "data": {"plans": [p.get("name") for p in plans]}},
        )

    def _on_ablation_coding(self, task: dict[str, Any], data: dict[str, Any]) -> None:
        abl = self.run["state"]["ablation"]
        plan = (task.get("context") or {}).get("plan") or {}
        pid = plan.get("id")
        issue = self._protocol_issue(data)
        row = {"plan": plan, **data, "task_id": task["id"], "workspace": task.get("workspace")}
        if issue:
            row["protocol_violation"] = issue
            self.store.append_event(
                self.run_id,
                {"event": "ablation.protocol_violation", "phase": self.run["phase"], "task_id": task["id"], "message": f"ablation {pid} violated protocol: {issue}", "data": {"plan_id": pid}},
            )
        abl["results"][pid] = row
        abl["plan_states"].setdefault(pid, {})["status"] = "done"
        abl["plan_states"][pid]["result"] = {k: v for k, v in row.items() if k != "metrics"}
        if all(abl["plan_states"].get(p.get("id"), {}).get("status") == "done" for p in abl.get("plans", [])):
            abl["stage"] = "need_critic"
        self.store.append_event(
            self.run_id,
            {"event": "ablation.completed", "phase": self.run["phase"], "task_id": task["id"], "message": f"ablation {pid} done", "data": {"plan_id": pid}},
        )

    def _on_ablation_critic(self, task: dict[str, Any], data: dict[str, Any]) -> None:
        abl = self.run["state"]["ablation"]
        abl["critic"] = data
        budgets = self.run["config"]["budgets"]
        if data.get("finalized") or int(abl.get("refinements", 0)) >= int(budgets.get("max_ablation_refinements", 1)):
            abl["stage"] = "done"
        else:
            abl["stage"] = "need_refine"
        self.store.append_event(
            self.run_id,
            {"event": "ablation.critic", "phase": self.run["phase"], "task_id": task["id"], "message": "ablation finalized" if data.get("finalized") else "ablation critic requested refinement"},
        )

    def _on_result_comparison(self, task: dict[str, Any], data: dict[str, Any]) -> None:
        ctx = task.get("context") or {}
        purpose = ctx.get("purpose")
        if purpose == "ablation_refinement":
            abl = self.run["state"]["ablation"]
            abl["comparison"] = data
            budgets = self.run["config"]["budgets"]
            if data.get("new_is_better"):
                new_best = dict(self.run["state"]["best_idea"])
                revision = abl.get("candidate_revision") or {}
                new_best.update(
                    {
                        "full_metrics": revision.get("full_metrics"),
                        "codebase_path": revision.get("codebase_path"),
                        "run_command": revision.get("run_command"),
                        "reproduce_command": revision.get("reproduce_command"),
                        "workspace": revision.get("workspace"),
                        "revision_notes": revision.get("changes_made") or revision.get("notes"),
                    }
                )
                self.run["state"]["best_idea"] = new_best
                abl["refinements"] = int(abl.get("refinements", 0)) + 1
                abl["loops"] = int(abl.get("loops", 0)) + 1
                self.store.append_event(
                    self.run_id,
                    {"event": "ablation.improved", "phase": self.run["phase"], "task_id": task["id"], "message": "revised hypothesis beats previous best; re-planning ablations"},
                )
                if abl["loops"] >= int(budgets.get("max_ablation_loops", 2)):
                    abl["stage"] = "done"
                else:
                    # Keep refinements/loops; reset plans for another loop.
                    abl["plans"] = []
                    abl["results"] = {}
                    abl["plan_states"] = {}
                    abl["critic"] = None
                    abl["candidate_revision"] = None
                    abl["comparison"] = None
                    abl["stage"] = "need_plan"
            else:
                abl["stage"] = "done"
                self.store.append_event(
                    self.run_id,
                    {"event": "ablation.not_improved", "phase": self.run["phase"], "task_id": task["id"], "message": "revised hypothesis did not beat current best; finalizing previous best"},
                )
            return
        if purpose == "meta_refinement":
            drafting = self.run["state"]["drafting"]
            drafting["meta_comparison"] = data
            if data.get("new_is_better"):
                new_best = dict(self.run["state"]["best_idea"])
                rev = drafting.get("meta_candidate") or {}
                new_best.update(
                    {
                        "full_metrics": rev.get("full_metrics"),
                        "codebase_path": rev.get("codebase_path"),
                        "run_command": rev.get("run_command"),
                        "reproduce_command": rev.get("reproduce_command"),
                        "workspace": rev.get("workspace"),
                        "revision_notes": rev.get("changes_made") or rev.get("notes"),
                    }
                )
                self.run["state"]["best_idea"] = new_best
                drafting["meta_refinements"] = int(drafting.get("meta_refinements", 0)) + 1
                self.store.append_event(
                    self.run_id,
                    {"event": "meta.refined", "phase": self.run["phase"], "task_id": task["id"], "message": "meta-review refinement verified as strictly better; re-running ablations and drafting"},
                )
                # Reset ablation and drafting for a fresh cycle on the new idea.
                self.run["state"]["ablation"] = _blank_ablation()
                drafting = _blank_drafting(meta_refinements=int(drafting.get("meta_refinements", 0)))
                self.run["state"]["drafting"] = drafting
                self.run["phase"] = "ablation"
                self.store.append_event(
                    self.run_id,
                    {"event": "phase.changed", "phase": "ablation", "message": "review-driven refinement accepted; re-running ablation + drafting", "data": {"from": "drafting", "to": "ablation"}},
                )
            else:
                drafting["stage"] = "done_previous"
                self.store.append_event(
                    self.run_id,
                    {"event": "meta.not_improved", "phase": self.run["phase"], "task_id": task["id"], "message": "meta-review refinement did not beat previous best; keeping previous outputs"},
                )
            return
        # generic comparison
        self.run["state"].setdefault("comparisons", []).append({"task_id": task["id"], "data": data})

    # ------------------------------------------------------------------ drafting
    def _advance_drafting(self) -> str:
        st = self.run["state"]
        d = st.setdefault("drafting", _blank_drafting())
        budgets = self.run["config"]["budgets"]
        stage = d.get("stage", "need_draft")
        if stage == "need_draft":
            d["stage"] = "drafting"
            self._dispatch_batch(
                [
                    {
                        "role": "initial_drafter",
                        "short": "draft",
                        "title": "撰写论文初稿",
                        "context": {
                            "best_idea": st.get("best_idea"),
                            "baseline": st.get("baseline"),
                            "ablations": st.get("ablation"),
                            "limitations": st.get("limitations"),
                            "problem": {k: self.problem.get(k) for k in ("title", "research_question", "metrics", "acceptance")},
                            "draft_dir": str(self.store.run_dir(self.run_id) / "artifacts" / "drafts"),
                        },
                    }
                ]
            )
            return "running"
        if stage == "drafting":
            return "running"
        if stage == "need_review":
            d["stage"] = "reviewing"
            self._dispatch_batch(
                [
                    {
                        "role": "peer_reviewer",
                        "short": f"review-{len(d.get('reviews', [])) + 1}",
                        "title": f"同行评审 (第 {len(d.get('reviews', [])) + 1} 轮)",
                        "context": {
                            "draft": d.get("draft"),
                            "review_round": len(d.get("reviews", [])),
                            "best_idea": st.get("best_idea"),
                            "baseline": st.get("baseline"),
                            "threshold": float(budgets.get("peer_review_threshold", 8.0)),
                        },
                    }
                ]
            )
            return "running"
        if stage == "reviewing":
            return "running"
        if stage == "need_rebuttal_plan":
            d["stage"] = "rebuttal_planning"
            latest_review = (d.get("reviews") or [{}])[-1]
            self._dispatch_batch(
                [
                    {
                        "role": "rebuttal_planner",
                        "short": "rebuttal-plan",
                        "title": "根据审稿意见规划补充实验",
                        "context": {
                            "draft": d.get("draft"),
                            "review": latest_review,
                            "best_idea": st.get("best_idea"),
                            "baseline": st.get("baseline"),
                        },
                    }
                ]
            )
            return "running"
        if stage == "rebuttal_planning":
            return "running"
        if stage == "need_rebuttal_run":
            pending = list(d.get("pending_rebuttal_ids") or [])
            if not pending:
                d["stage"] = "need_enhance"
                return "transition"
            max_parallel = max(1, int(budgets.get("max_parallel_tasks", 4)))
            task_by_id = {t.get("id"): t for t in d.get("rebuttal_tasks", []) if isinstance(t, dict)}
            batch = pending[:max_parallel]
            d["pending_rebuttal_ids"] = pending[max_parallel:]
            defs = []
            for rb_id in batch:
                rb = task_by_id.get(rb_id, {"id": rb_id, "description": str(rb_id)})
                defs.append(
                    {
                        "role": "rebuttal_coding",
                        "short": f"rebuttal-{rb_id}",
                        "title": f"答辩补充实验：{rb.get('question_addressed') or rb_id}",
                        "context": {
                            "purpose": "rebuttal",
                            "rebuttal_task": rb,
                            "draft": d.get("draft"),
                            "best_idea": st.get("best_idea"),
                            "baseline": st.get("baseline"),
                            "source_codebase_path": (st.get("best_idea") or {}).get("codebase_path"),
                            "constraints": self.problem.get("constraints", []),
                        },
                    }
                )
            d["stage"] = "rebuttal_running"
            d["rebuttal_running_ids"] = []
            created = self._dispatch_batch(defs)
            d["rebuttal_running_ids"] = [t["id"] for t in created if t.get("status") == "running"]
            return "running"
        if stage == "rebuttal_running":
            return "running"
        if stage == "need_enhance":
            d["stage"] = "enhancing"
            latest_review = (d.get("reviews") or [{}])[-1]
            self._dispatch_batch(
                [
                    {
                        "role": "paper_enhancer",
                        "short": "enhance",
                        "title": "结合审稿意见与补充实验增强论文",
                        "context": {
                            "purpose": "rebuttal",
                            "draft": d.get("draft"),
                            "review": latest_review,
                            "rebuttal_results": d.get("rebuttal_results", []),
                            "best_idea": st.get("best_idea"),
                            "baseline": st.get("baseline"),
                        },
                    }
                ]
            )
            return "running"
        if stage == "enhancing":
            return "running"
        if stage == "need_meta":
            d["stage"] = "meta_reviewing"
            self._dispatch_batch(
                [
                    {
                        "role": "meta_reviewer",
                        "short": "meta",
                        "title": "元评审：最终录用判断",
                        "context": {
                            "draft": d.get("draft"),
                            "review": (d.get("reviews") or [{}])[-1],
                            "reviews": d.get("reviews", []),
                            "best_idea": st.get("best_idea"),
                            "baseline": st.get("baseline"),
                        },
                    }
                ]
            )
            return "running"
        if stage == "meta_reviewing":
            return "running"
        if stage == "need_meta_refine":
            d["stage"] = "meta_refining"
            meta = d.get("meta") or {}
            self._dispatch_batch(
                [
                    {
                        "role": "fullset_engineering",
                        "short": "meta-refine",
                        "title": "根据元评审意见改进核心想法",
                        "context": {
                            "purpose": "meta_refinement",
                            "idea": st.get("best_idea"),
                            "baseline_full": (st.get("baseline") or {}).get("full_metrics"),
                            "candidate": {"full_metrics": st["best_idea"].get("full_metrics"), "codebase_path": st["best_idea"].get("codebase_path")},
                            "source_codebase_path": st["best_idea"].get("codebase_path"),
                            "feedback": meta.get("meta_critique", ""),
                            "required_changes": meta.get("required_changes", []),
                        },
                    }
                ]
            )
            return "running"
        if stage == "meta_refining":
            return "running"
        if stage == "need_meta_compare":
            d["stage"] = "meta_comparing"
            self._dispatch_batch(
                [
                    {
                        "role": "result_comparison",
                        "short": "meta-compare",
                        "title": "验证评审驱动的改进是否严格更优",
                        "context": {
                            "purpose": "meta_refinement",
                            "current_idea": st.get("best_idea"),
                            "current_metrics": st.get("best_idea", {}).get("full_metrics"),
                            "candidate_idea": d.get("meta_candidate") or {},
                            "candidate_metrics": (d.get("meta_candidate") or {}).get("full_metrics"),
                            "baseline_full": (st.get("baseline") or {}).get("full_metrics"),
                        },
                    }
                ]
            )
            return "running"
        if stage == "meta_comparing":
            return "running"
        if stage in {"done", "done_previous"}:
            st["integrity"] = {"checks": {}, "report": None, "repairs": 0, "pending_roles": [], "repair_plan": [], "stage": "need_checks", "repair_pending": []}
            return self._set_phase("integrity", "drafting loop finished; running CoE integrity audit")
        self._finalize_run("failed", outcome="unknown_drafting_stage", error=f"unknown drafting stage {stage}")
        return "failed"

    def _on_initial_drafter(self, task: dict[str, Any], data: dict[str, Any]) -> None:
        d = self.run["state"]["drafting"]
        d["draft"] = dict(data)
        d["stage"] = "need_review"
        self.store.append_event(
            self.run_id,
            {
                "event": "draft.initial",
                "phase": self.run["phase"],
                "task_id": task["id"],
                "message": "initial manuscript draft written",
                "data": {"manuscript_path": data.get("manuscript_path"), "references": len(data.get("references", []))},
            },
        )

    def _on_peer_reviewer(self, task: dict[str, Any], data: dict[str, Any]) -> None:
        st = self.run["state"]
        d = st["drafting"]
        budgets = self.run["config"]["budgets"]
        round_no = int(task.get("context", {}).get("review_round", len(d.get("reviews", [])))) + 1
        review = {"round": round_no, **data, "task_id": task["id"]}
        d.setdefault("reviews", []).append(review)
        d["last_score"] = float(data.get("score", 0.0))
        threshold = float(budgets.get("peer_review_threshold", 8.0))
        acceptance = self._acceptance_config()
        min_review = acceptance.get("min_review_score")
        if isinstance(min_review, (int, float)) and not isinstance(min_review, bool):
            threshold = max(threshold, float(min_review))
        max_rounds = int(budgets.get("max_peer_review_rounds", 2))
        if d["last_score"] >= threshold or len(d.get("reviews", [])) >= max_rounds:
            d["stage"] = "need_meta"
        else:
            d["stage"] = "need_rebuttal_plan"
        self.store.append_event(
            self.run_id,
            {
                "event": "review.completed",
                "phase": self.run["phase"],
                "task_id": task["id"],
                "message": f"peer review round {round_no}: score {d['last_score']} (threshold {threshold})",
                "data": {"score": d["last_score"], "decision": "accept-bar" if d["last_score"] >= threshold else "needs-rebuttal"},
            },
        )

    def _on_rebuttal_planner(self, task: dict[str, Any], data: dict[str, Any]) -> None:
        d = self.run["state"]["drafting"]
        tasks = []
        for idx, raw in enumerate(data.get("tasks", [])):
            if not isinstance(raw, dict):
                continue
            rb = dict(raw)
            rb.setdefault("id", f"rb{idx + 1}")
            tasks.append(rb)
        d["rebuttal_tasks"] = tasks
        d["pending_rebuttal_ids"] = [t["id"] for t in tasks]
        d["rebuttal_running_ids"] = []
        d["rebuttal_results"] = []
        d["stage"] = "need_rebuttal_run"
        self.store.append_event(
            self.run_id,
            {"event": "rebuttal.planned", "phase": self.run["phase"], "task_id": task["id"], "message": f"planned {len(tasks)} rebuttal experiments", "data": {"tasks": [t.get("id") for t in tasks]}},
        )

    def _on_rebuttal_coding(self, task: dict[str, Any], data: dict[str, Any]) -> None:
        d = self.run["state"]["drafting"]
        rb = (task.get("context") or {}).get("rebuttal_task") or {}
        issue = self._protocol_issue(data)
        row = {"rebuttal_id": rb.get("id"), "task_id": task["id"], **data, "workspace": task.get("workspace")}
        if issue:
            row["protocol_violation"] = issue
            self.store.append_event(
                self.run_id,
                {"event": "rebuttal.protocol_violation", "phase": self.run["phase"], "task_id": task["id"], "message": f"rebuttal experiment {rb.get('id')} violated protocol: {issue}", "data": {"rebuttal_id": rb.get("id")}},
            )
        d.setdefault("rebuttal_results", []).append(row)
        running = list(d.get("rebuttal_running_ids") or [])
        if task["id"] in running:
            running.remove(task["id"])
        d["rebuttal_running_ids"] = running
        if not running and not (d.get("pending_rebuttal_ids") or []):
            d["stage"] = "need_enhance"
        else:
            d["stage"] = "need_rebuttal_run" if not running else "rebuttal_running"
        self.store.append_event(
            self.run_id,
            {"event": "rebuttal.completed", "phase": self.run["phase"], "task_id": task["id"], "message": f"rebuttal experiment {rb.get('id')} finished"},
        )

    def _on_paper_enhancer(self, task: dict[str, Any], data: dict[str, Any]) -> None:
        ctx = task.get("context") or {}
        purpose = ctx.get("purpose")
        if purpose == "integrity_repair_references" or purpose == "integrity_repair_alignment" or str(purpose or "").startswith("integrity_repair"):
            d = self.run["state"]["drafting"]
            draft = dict(d.get("draft") or {})
            draft.update({k: v for k, v in data.items() if v is not None})
            # Keep existing references if the enhancer only fixed method text.
            if not draft.get("references") and (d.get("draft") or {}).get("references"):
                draft["references"] = d["draft"]["references"]
            d["draft"] = draft
            ig = self.run["state"]["integrity"]
            ig.setdefault("repair_results", []).append({"role": task["role"], "purpose": purpose, "summary": data.get("changes_summary", "")})
            self._repair_task_done()
            return
        d = self.run["state"]["drafting"]
        draft = dict(d.get("draft") or {})
        draft.update({k: v for k, v in data.items() if v is not None})
        if not draft.get("references") and (d.get("draft") or {}).get("references"):
            draft["references"] = d["draft"]["references"]
        d["draft"] = draft
        d["stage"] = "need_review"
        self.store.append_event(
            self.run_id,
            {"event": "draft.enhanced", "phase": self.run["phase"], "task_id": task["id"], "message": "manuscript enhanced after rebuttal", "data": {"changes": data.get("changes_summary")}},
        )

    def _on_meta_reviewer(self, task: dict[str, Any], data: dict[str, Any]) -> None:
        d = self.run["state"]["drafting"]
        budgets = self.run["config"]["budgets"]
        d["meta"] = data
        if data.get("decision") == "ACCEPT":
            d["stage"] = "done"
        elif int(d.get("meta_refinements", 0)) < int(budgets.get("max_meta_refinements", 1)):
            d["stage"] = "need_meta_refine"
        else:
            d["stage"] = "done_previous"
        self.store.append_event(
            self.run_id,
            {
                "event": "meta.completed",
                "phase": self.run["phase"],
                "task_id": task["id"],
                "message": f"meta-review decision: {data.get('decision')}",
                "data": {"decision": data.get("decision"), "score": data.get("score")},
            },
        )

    # ------------------------------------------------------------------ integrity
    def _advance_integrity(self) -> str:
        st = self.run["state"]
        ig = st.setdefault("integrity", {})
        stage = ig.get("stage", "need_checks")
        budgets = self.run["config"]["budgets"]
        if stage == "need_checks":
            required_roles = ["validation_filter", "reference_verifier", "code_auditor", "score_verifier"]
            missing = [r for r in required_roles if r not in ig.get("checks", {})]
            if not missing:
                ig["stage"] = "need_report"
                return "transition"
            if ig.get("pending_roles"):
                # Some checks are still in flight; the stage should be checking.
                return "waiting"
            d = st.get("drafting") or {}
            best = st.get("best_idea") or {}
            baseline = st.get("baseline") or {}
            refs = (d.get("draft") or {}).get("references", [])
            ctx_by_role = {
                "validation_filter": {
                    "purpose": "integrity_check",
                    "best_idea": best,
                    "baseline": baseline,
                    "constraints": self.problem.get("constraints", []),
                    "protocol_hash": baseline.get("protocol_hash"),
                    "run_dir": str(self.store.run_dir(self.run_id)),
                },
                "reference_verifier": {
                    "purpose": "integrity_check",
                    "references": refs,
                    "draft": d.get("draft"),
                    "run_dir": str(self.store.run_dir(self.run_id)),
                },
                "code_auditor": {
                    "purpose": "integrity_check",
                    "draft": d.get("draft"),
                    "best_idea": best,
                    "run_dir": str(self.store.run_dir(self.run_id)),
                },
                "score_verifier": {
                    "purpose": "integrity_check",
                    "best_idea": best,
                    "baseline": baseline,
                    "reported_metrics": best.get("full_metrics"),
                    "reproduce_command": best.get("reproduce_command") or best.get("run_command"),
                    "tolerance": float(budgets.get("score_tolerance", 0.01)),
                    "run_dir": str(self.store.run_dir(self.run_id)),
                },
            }
            max_parallel = max(1, int(budgets.get("max_parallel_tasks", 4)))
            batch_roles = missing[:max_parallel]
            ig["pending_roles"] = list(batch_roles)
            defs = [
                {
                    "role": role,
                    "short": role.replace("_", "-"),
                    "title": ROLE_SPECS[role]["label"],
                    "context": ctx_by_role[role],
                }
                for role in batch_roles
            ]
            ig["stage"] = "checking"
            self._dispatch_batch(defs)
            return "running"
        if stage == "checking":
            return "running"
        if stage == "need_report":
            checks = ig.get("checks", {})
            report = evaluate_integrity_checks(checks)
            ig["report"] = report
            write_integrity_report(self.store, self.run_id, report)
            self.store.append_event(
                self.run_id,
                {
                    "event": "integrity.reported",
                    "phase": self.run["phase"],
                    "message": f"integrity audit: {sum(1 for c in report['checks'].values() if c['passed'])}/4 checks passed",
                    "data": {"passed": report["passed"], "checks": {k: v["passed"] for k, v in report["checks"].items()}},
                },
            )
            if report["passed"] or int(ig.get("repairs", 0)) >= int(budgets.get("max_integrity_repairs", 1)):
                ig["stage"] = "done"
                return "transition"
            # Build repair plan from the evaluated report (role-keyed checks -> named checks).
            report_checks = report.get("checks", {})
            plan: list[dict[str, Any]] = []
            repair_feedback: dict[str, list[str]] = {}
            if not report_checks.get("specification_compliance", {}).get("passed"):
                details = report_checks.get("specification_compliance", {}).get("details") or {}
                repair_feedback.setdefault("fullset_engineering", []).append("Specification compliance violations: " + compact_json(details.get("violations", []), 1500))
            if not report_checks.get("score_verification", {}).get("passed"):
                details = report_checks.get("score_verification", {}).get("details") or {}
                repair_feedback.setdefault("fullset_engineering", []).append("Score reproduction failed: " + compact_json(details.get("mismatches", details), 1500))
            if not report_checks.get("reference_verification", {}).get("passed"):
                details = report_checks.get("reference_verification", {}).get("details") or {}
                repair_feedback.setdefault("paper_enhancer", []).append("Reference verification failed; replace unverifiable citations using live search. Details: " + compact_json(details, 2000))
            if not report_checks.get("method_code_alignment", {}).get("passed"):
                details = report_checks.get("method_code_alignment", {}).get("details") or {}
                repair_feedback.setdefault("paper_enhancer", []).append("Method-code alignment failed; revise method section to match code. Audit: " + compact_json(details, 2000))
            for role, notes in repair_feedback.items():
                purpose = "integrity_repair"
                if role == "paper_enhancer":
                    purpose = "integrity_repair_alignment" if any("alignment" in n for n in notes) else "integrity_repair_references"
                    if any("Reference" in n for n in notes) and any("alignment" in n for n in notes):
                        purpose = "integrity_repair_references"
                plan.append({"role": role, "purpose": purpose, "feedback": "\n".join(notes)})
            ig["repair_plan"] = plan
            ig["repair_pending"] = [p["role"] for p in plan]
            ig["repairs"] = int(ig.get("repairs", 0)) + 1
            # A repair may replace code, numbers, or the draft. Do not reuse
            # audit passes from the previous artifact set.
            checks.clear()
            ig["stage"] = "need_repair"
            return "transition" if plan else "transition"
        if stage == "need_repair":
            plan = ig.get("repair_plan", [])
            if not plan:
                ig["stage"] = "need_checks"
                return "transition"
            ig["stage"] = "repairing"
            defs = []
            best = st.get("best_idea") or {}
            d = st.get("drafting") or {}
            for item in plan:
                role = item["role"]
                if role == "fullset_engineering":
                    defs.append(
                        {
                            "role": role,
                            "short": "integrity-fix",
                            "title": "修复完整性审计发现的问题",
                            "context": {
                                "purpose": "integrity_repair",
                                "idea": best,
                                "baseline_full": (st.get("baseline") or {}).get("full_metrics"),
                                "candidate": {"full_metrics": best.get("full_metrics"), "codebase_path": best.get("codebase_path")},
                                "source_codebase_path": best.get("codebase_path"),
                                "feedback": item["feedback"],
                                "constraints": self.problem.get("constraints", []),
                            },
                        }
                    )
                else:
                    defs.append(
                        {
                            "role": role,
                            "short": "integrity-fix",
                            "title": "修订论文以通过完整性审计",
                            "context": {
                                "purpose": item["purpose"],
                                "draft": d.get("draft"),
                                "review": {
                                    "from": "integrity_audit",
                                    "weaknesses": [item["feedback"]],
                                    "questions": [],
                                    "score": 0,
                                },
                                "integrity_feedback": item["feedback"],
                                "best_idea": best,
                                "baseline": st.get("baseline"),
                            },
                        }
                    )
            self._dispatch_batch(defs)
            return "running"
        if stage == "repairing":
            return "running"
        if stage == "done":
            final_report = ig.get("report") or {}
            if self._check_gate(
                "before_finalize", "完整性审计已结束，请检查当前稿件和审计结果后定稿",
                {"manuscript": ((st.get("drafting") or {}).get("draft") or {}).get("manuscript_path"),
                 "integrity_passed": final_report.get("passed"),
                 "audit_generated_at": final_report.get("generated_at")},
            ):
                return "waiting_approval"
            write_integrity_report(self.store, self.run_id, final_report)
            self._finalize_run("completed", outcome="completed" if final_report.get("passed") else "completed_with_audit_failures")
            return self.run["status"]
        self._finalize_run("failed", outcome="unknown_integrity_stage", error=f"unknown integrity stage {stage}")
        return "failed"

    def _on_validation_filter(self, task: dict[str, Any], data: dict[str, Any]) -> None:
        ctx = task.get("context") or {}
        if ctx.get("purpose") == "experiment_compliance":
            idea_id = (ctx.get("idea") or {}).get("id")
            cand = self._candidate(idea_id)
            if not cand:
                return
            candidate_data = ctx.get("candidate") or cand.get("full") or {}
            issue = self._compliance_issue(candidate_data, data)
            if issue:
                self._drop_candidate_for_protocol(cand, idea_id, "compliance_check", issue, task)
                self.store.append_event(
                    self.run_id,
                    {"event": "experiment.compliance_failed", "phase": self.run["phase"], "task_id": task["id"], "message": f"post-experiment compliance failed for {idea_id}: {issue}", "data": {"idea_id": idea_id}},
                )
                return
            cand["compliance"] = data
            self._mark_candidate_success(cand, idea_id, data)
            self.store.append_event(
                self.run_id,
                {"event": "experiment.compliance_passed", "phase": self.run["phase"], "task_id": task["id"], "message": f"post-experiment compliance passed for {idea_id}", "data": {"idea_id": idea_id}},
            )
            return
        self._store_check("validation_filter", data)

    def _on_reference_verifier(self, task: dict[str, Any], data: dict[str, Any]) -> None:
        ctx = task.get("context") or {}
        refs = ctx.get("references") or []
        verified = data.get("verified_references") or []

        def norm(value: Any) -> str:
            return str(value or "").strip().lower()

        by_key = {norm(r.get("key")): r for r in verified if isinstance(r, dict) and r.get("key")}
        by_title = {norm(r.get("title")): r for r in verified if isinstance(r, dict) and r.get("title")}
        mismatches: list[dict[str, Any]] = []
        for ref in refs:
            if not isinstance(ref, dict):
                continue
            key = norm(ref.get("key"))
            title = norm(ref.get("title"))
            row = (by_key.get(key) if key else None) or (by_title.get(title) if title else None)
            label = title or key
            if row is None:
                mismatches.append({"reference": label, "reason": "not found in verified_references"})
            elif row.get("verified") is not True or row.get("status", "verified") != "verified":
                mismatches.append({"reference": label, "reason": "marked unverified"})
            elif (title and norm(row.get("title")) != title):
                mismatches.append({"reference": label, "reason": "resolved title does not match"})
            elif self.run.get("config", {}).get("adapter") != "mock" and not (
                str(row.get("source_url") or row.get("doi_or_url") or row.get("source") or "").strip().startswith(("https://", "http://"))
                or str(row.get("doi") or "").strip().startswith("10.")
            ):
                mismatches.append({"reference": label, "reason": "missing primary evidence URL or DOI"})
        data["engine_reference_mismatches"] = mismatches
        data["engine_references_checked"] = len(refs)
        self._store_check("reference_verifier", data)

    def _on_code_auditor(self, task: dict[str, Any], data: dict[str, Any]) -> None:
        self._store_check("code_auditor", data)

    def _on_score_verifier(self, task: dict[str, Any], data: dict[str, Any]) -> None:
        ctx = task.get("context") or {}
        tolerance = ctx.get("tolerance", 0.01)
        if isinstance(tolerance, bool) or not isinstance(tolerance, (int, float)) or not math.isfinite(tolerance) or tolerance < 0:
            tolerance = 0.01
        tolerance = float(tolerance)
        data["tolerance"] = tolerance
        authoritative = ctx.get("reported_metrics")
        worker_reported = data.get("reported_metrics") if isinstance(data.get("reported_metrics"), dict) else {}
        worker_reproduced = data.get("reproduced_metrics") if isinstance(data.get("reproduced_metrics"), dict) else {}
        issues: list[dict[str, Any]] = []
        if not any(
            isinstance(v, (int, float)) and not isinstance(v, bool) and math.isfinite(v)
            for v in _comparable_metrics(authoritative).values()
        ):
            issues.append({"source": "coordinator", "metric": "*", "reason": "no authoritative numeric metrics"})
        else:
            for source, result in (("reported_metrics_vs_context", worker_reported),
                                   ("reproduced_metrics_vs_context", worker_reproduced)):
                for row in compare_metric_dicts(authoritative, result, tolerance=tolerance):
                    issues.append({"source": source, **row})
        data["engine_mismatches"] = issues
        self._store_check("score_verifier", data)

    def _store_check(self, role: str, data: dict[str, Any]) -> None:
        ig = self.run["state"]["integrity"]
        ig.setdefault("checks", {})[role] = data
        pending = list(ig.get("pending_roles") or [])
        if role in pending:
            pending.remove(role)
        ig["pending_roles"] = pending
        if not pending and ig.get("stage") == "checking":
            # If more check roles were dispatched later, _advance will catch; else report.
            required = {"validation_filter", "reference_verifier", "code_auditor", "score_verifier"}
            if required.issubset(set(ig["checks"].keys())):
                ig["stage"] = "need_report"
            else:
                # Dispatch remaining checks in next _advance pass.
                ig["stage"] = "need_checks_reopen"
        if ig.get("stage") == "need_checks_reopen":
            ig["stage"] = "need_checks"
        self.store.append_event(
            self.run_id,
            {"event": f"integrity.{role}", "phase": self.run["phase"], "message": f"{role} check completed", "data": {"passed": _check_passed(role, data)}},
        )

    def _repair_task_done(self) -> None:
        ig = self.run["state"]["integrity"]
        pending = list(ig.get("repair_pending") or [])
        if pending:
            pending.pop(0)
        ig["repair_pending"] = pending
        if not pending:
            ig["stage"] = "need_checks"
            ig["pending_roles"] = []

    # ------------------------------------------------------------------ finalize
    def _acceptance_config(self) -> dict[str, Any]:
        cfg = self.run.get("config") or {}
        acc = cfg.get("acceptance")
        if acc is None:
            acc = self.problem.get("acceptance") or {}
        return acc if isinstance(acc, dict) else {}

    def _acceptance_report(self) -> dict[str, Any]:
        acc = self._acceptance_config()
        st = self.run.get("state") or {}
        checks: list[dict[str, Any]] = []

        def add(name: str, passed: bool, detail: str) -> None:
            checks.append({"name": name, "passed": bool(passed), "detail": detail})

        min_review = acc.get("min_review_score")
        if isinstance(min_review, (int, float)) and not isinstance(min_review, bool):
            drafting = st.get("drafting") or {}
            last_score = drafting.get("last_score")
            meta = drafting.get("meta") or {}
            meta_decision = meta.get("decision") if isinstance(meta, dict) else None
            score_ok = isinstance(last_score, (int, float)) and not isinstance(last_score, bool) and float(last_score) >= float(min_review)
            passed = meta_decision == "ACCEPT" or score_ok
            add("min_review_score", passed, f"meta={meta_decision}, last_score={last_score}, required>={min_review}")

        target = acc.get("coverage_target")
        if isinstance(target, (int, float)) and not isinstance(target, bool):
            tol = acc.get("coverage_tolerance", 0.01)
            tol = float(tol) if isinstance(tol, (int, float)) and not isinstance(tol, bool) else 0.01
            best_metrics = (st.get("best_idea") or {}).get("full_metrics") or {}
            coverage = _metric_number(best_metrics, "coverage")
            passed = coverage is not None and abs(coverage - float(target)) <= tol + 1e-12
            add("coverage_target", passed, f"coverage={coverage}, target={target}, tolerance={tol}")

        rel = acc.get("max_width_regression_vs_baseline_rel")
        if isinstance(rel, (int, float)) and not isinstance(rel, bool):
            best_metrics = (st.get("best_idea") or {}).get("full_metrics") or {}
            baseline_metrics = (st.get("baseline") or {}).get("full_metrics") or {}
            width = _metric_number(best_metrics, "avg_width")
            base_width = _metric_number(baseline_metrics, "avg_width")
            limit = base_width * (1.0 + float(rel)) if base_width is not None else None
            passed = width is not None and limit is not None and width <= limit + 1e-12
            add("max_width_regression_vs_baseline_rel", passed, f"avg_width={width}, baseline={base_width}, allowed<= {limit}, rel={rel}")

        if acc.get("require_ablation_attribution") is True:
            results = (st.get("ablation") or {}).get("results") or {}
            add("require_ablation_attribution", bool(results), f"ablation_results={len(results)}")

        if acc.get("require_integrity_pass") is True:
            report = (st.get("integrity") or {}).get("report") or {}
            passed = bool(report.get("passed"))
            add("require_integrity_pass", passed, f"integrity_passed={report.get('passed')}, passed_count={report.get('passed_count')}")

        passed_all = all(c["passed"] for c in checks) if checks else True
        return {
            "passed": passed_all,
            "checks": checks,
            "summary": f"{sum(1 for c in checks if c['passed'])}/{len(checks)} acceptance checks passed" if checks else "no acceptance checks configured",
        }

    def _finalize_run(self, status: str, outcome: str | None = None, error: str | None = None) -> None:
        if self.run["status"] in {"completed", "failed", "cancelled"} and self.run["state"].get("final"):
            return
        st = self.run["state"]
        best = st.get("best_idea") or {}
        d = st.get("drafting") or {}
        ig = st.get("integrity") or {}
        draft = d.get("draft") or {}
        acceptance = self._acceptance_report()
        if status == "completed" and not acceptance["passed"]:
            failed_names = [c["name"] for c in acceptance["checks"] if not c["passed"]]
            status = "failed"
            outcome = "acceptance_failed"
            error = "acceptance criteria not met: " + ", ".join(failed_names)
        final_summary = {
            "run_id": self.run_id,
            "problem_id": self.run.get("problem_id"),
            "title": self.run.get("title"),
            "status": status,
            "outcome": outcome,
            "error": error,
            "finished_at": utcnow(),
            "acceptance": acceptance,
            "limitations": st.get("limitations", []),
            "seed_ideas": [i for i in st.get("ideas", []) if i.get("source") == "seed"],
            "evolved_ideas": [i for i in st.get("ideas", []) if i.get("source") == "evolved"],
            "successful_ideas": st.get("successful_ideas", []),
            "best_idea": best,
            "baseline_full_metrics": (st.get("baseline") or {}).get("full_metrics"),
            "ablations": (st.get("ablation") or {}).get("results"),
            "draft": draft,
            "reviews": d.get("reviews", []),
            "meta_review": d.get("meta"),
            "integrity": ig.get("report"),
            "paper_path": draft.get("manuscript_path"),
            "latex_path": draft.get("latex_path"),
            "codebase_path": best.get("codebase_path"),
            "reproduce_command": best.get("reproduce_command") or best.get("run_command"),
        }
        report_md = _render_final_report(self.run, final_summary)
        final_dir = self.store.final_dir(self.run_id)
        final_dir.mkdir(parents=True, exist_ok=True)
        (final_dir / "summary.json").write_text(compact_json(final_summary), encoding="utf-8")
        (final_dir / "report.md").write_text(report_md, encoding="utf-8")
        # Copy draft paper / latex into final folder when available.
        paper_copy = None
        if draft.get("manuscript_path"):
            src = Path(draft["manuscript_path"])
            if src.exists():
                dst = final_dir / ("paper.md" if src.suffix.lower() != ".tex" else "paper.tex")
                try:
                    dst.write_bytes(src.read_bytes())
                    paper_copy = str(dst)
                except OSError:
                    paper_copy = str(src)
            else:
                paper_copy = str(src)
        if draft.get("latex_path"):
            src = Path(draft["latex_path"])
            if src.exists():
                try:
                    (final_dir / "paper.tex").write_bytes(src.read_bytes())
                except OSError:
                    pass
        if ig.get("report"):
            (final_dir / "integrity_report.json").write_text(compact_json(ig["report"]), encoding="utf-8")
        if paper_copy:
            final_summary["paper_path"] = paper_copy
        if (final_dir / "paper.tex").exists():
            final_summary["latex_path"] = str(final_dir / "paper.tex")
        (final_dir / "summary.json").write_text(compact_json(final_summary), encoding="utf-8")
        (final_dir / "report.md").write_text(_render_final_report(self.run, final_summary), encoding="utf-8")
        st["final"] = {
            "status": status,
            "outcome": outcome,
            "error": error,
            "finished_at": final_summary["finished_at"],
            "summary_path": str(final_dir / "summary.json"),
            "report_path": str(final_dir / "report.md"),
            "paper_path": paper_copy or draft.get("manuscript_path"),
            "latex_path": final_summary.get("latex_path") or draft.get("latex_path"),
            "codebase_path": best.get("codebase_path"),
            "integrity_passed": (ig.get("report") or {}).get("passed") if isinstance(ig.get("report"), dict) else None,
            "best_idea": best.get("title"),
        }
        self.run["status"] = status
        self.run["outcome"] = outcome
        self.run["error"] = error
        self.run["finished_at"] = final_summary["finished_at"]
        if status == "completed":
            self.run["phase"] = "completed"
        self.store.save_run(self.run)
        self.store.append_event(
            self.run_id,
            {
                "event": "run.finished",
                "phase": self.run.get("phase"),
                "message": f"run {status}" + (f": {outcome}" if outcome else ""),
                "data": {"outcome": outcome, "error": error, "final_report": str(final_dir / "report.md")},
            },
        )

    # ------------------------------------------------------------------ small helpers
    def _protocol_issue(self, data: dict[str, Any], reference: dict[str, Any] | None = None) -> str | None:
        if reference is None:
            reference = (self.run.get("state") or {}).get("baseline") or {}
        if not isinstance(data, dict) or data.get("protocol_unchanged") is not True:
            return "protocol_unchanged is not true"
        ref_hash = str((reference or {}).get("protocol_hash") or "").strip()
        data_hash = str(data.get("protocol_hash") or "").strip()
        if ref_hash:
            if not data_hash:
                return f"missing protocol_hash (baseline={ref_hash})"
            if data_hash != ref_hash:
                return f"protocol_hash mismatch (got {data_hash}, baseline {ref_hash})"
        return None

    def _compliance_issue(self, candidate_data: dict[str, Any], validation_data: dict[str, Any]) -> str | None:
        baseline = (self.run.get("state") or {}).get("baseline") or {}
        candidate_issue = self._protocol_issue(candidate_data, baseline)
        if candidate_issue:
            return candidate_issue
        if validation_data.get("compliant") is not True:
            violations = validation_data.get("violations") or []
            detail = "; ".join(str(v) for v in violations[:3]) if isinstance(violations, list) else str(violations)
            return "validation filter flagged non-compliance" + (f": {detail}" if detail else "")
        if validation_data.get("protocol_unchanged") is not True:
            return "validation filter reported protocol_unchanged is not true"
        violations = validation_data.get("violations") or []
        if violations:
            return "validation filter listed violations: " + "; ".join(str(v) for v in violations[:3])
        base_hash = str(baseline.get("protocol_hash") or "").strip()
        if base_hash:
            candidate_hash = str(candidate_data.get("protocol_hash") or "").strip()
            validation_hash = str(validation_data.get("protocol_hash") or "").strip()
            if candidate_hash and candidate_hash != base_hash:
                return f"protocol_hash mismatch (candidate {candidate_hash}, baseline {base_hash})"
            if validation_hash and validation_hash != base_hash:
                return f"protocol_hash mismatch (validator {validation_hash}, baseline {base_hash})"
            if not candidate_hash and not validation_hash:
                return f"missing protocol_hash (baseline={base_hash})"
        return None

    def _drop_candidate_for_protocol(
        self,
        cand: dict[str, Any],
        idea_id: str | None,
        stage: str,
        issue: str,
        task: dict[str, Any],
    ) -> None:
        cand["stage"] = "dropped"
        cand["finished"] = True
        cand["protocol_violation"] = issue
        cand["final_decision"] = "DROP"
        idea = self._idea_by_id(idea_id)
        if idea:
            idea["status"] = "dropped"
            idea["drop_reason"] = f"protocol violation ({stage}): {issue}"
            idea["final_decision"] = "DROP"
        self.store.append_event(
            self.run_id,
            {
                "event": "experiment.protocol_violation",
                "phase": self.run["phase"],
                "task_id": task.get("id"),
                "role": task.get("role"),
                "message": f"dropped {idea_id} at {stage}: {issue}",
                "data": {"idea_id": idea_id, "stage": stage, "issue": issue},
            },
        )

    def _mark_candidate_success(self, cand: dict[str, Any], idea_id: str | None, compliance: dict[str, Any] | None = None) -> None:
        cand["stage"] = "success"
        cand["finished"] = True
        cand["final_decision"] = "APPROVE"
        if compliance is not None:
            cand["compliance"] = compliance
        idea = self._idea_by_id(idea_id)
        if idea:
            idea["status"] = "success"
            idea["final_decision"] = "APPROVE"
        successes = self.run["state"].setdefault("successful_ideas", [])
        if idea_id and idea_id not in successes:
            successes.append(idea_id)

    def _candidate(self, idea_id: str | None) -> dict[str, Any] | None:
        if not idea_id:
            return None
        return (self.run["state"].get("candidates") or {}).get(idea_id)

    def _idea_by_id(self, idea_id: str | None) -> dict[str, Any] | None:
        if not idea_id:
            return None
        for idea in self.run["state"].get("ideas", []):
            if idea.get("id") == idea_id:
                return idea
        return None

    def _candidate_summary(self, idea_id: str) -> dict[str, Any]:
        idea = self._idea_by_id(idea_id) or {}
        cand = self._candidate(idea_id) or {}
        full = cand.get("full") or {}
        return {
            "id": idea_id,
            "title": idea.get("title"),
            "hypothesis": idea.get("hypothesis"),
            "method_sketch": idea.get("method_sketch"),
            "components": idea.get("components"),
            "full_metrics": full.get("full_metrics"),
            "subset_metrics": (cand.get("subset") or {}).get("metrics"),
            "codebase_path": full.get("codebase_path") or (cand.get("subset") or {}).get("codebase_path"),
            "run_command": full.get("run_command"),
            "reproduce_command": full.get("reproduce_command"),
            "source": idea.get("source"),
            "novelty_score": idea.get("novelty_score"),
            "gain_summary": cand.get("gain_summary"),
        }




def _check_passed(role: str, data: dict[str, Any]) -> bool:
    return _integrity_check_passed(role, data)


def _metric_number(metrics: dict[str, Any], key: str) -> float | None:
    if not isinstance(metrics, dict):
        return None
    overall = metrics.get("overall")
    if isinstance(overall, dict):
        value = overall.get(key)
        if isinstance(value, (int, float)) and not isinstance(value, bool):
            return float(value)
    value = metrics.get(key)
    if isinstance(value, (int, float)) and not isinstance(value, bool):
        return float(value)
    return None


def _compact_metrics(obj: dict[str, Any]) -> dict[str, Any]:
    out: dict[str, Any] = {}
    for key in ("subset_metrics", "full_metrics", "metrics", "overall", "summary"):
        if key in obj:
            out[key] = obj[key]
    if not out:
        return {k: v for k, v in obj.items() if isinstance(v, (str, int, float, bool))}
    return out


def _infer_components(idea: dict[str, Any]) -> list[str]:
    comps = idea.get("components")
    if isinstance(comps, list) and comps:
        return [str(c) for c in comps]
    text = (str(idea.get("method_sketch", "")) + " " + str(idea.get("hypothesis", ""))).lower()
    found: list[str] = []
    keywords = [
        ("thermostat", "thermostatic controller"),
        ("memory", "memory filter"),
        ("asymmetr", "asymmetric decomposition"),
        ("scale", "local scale estimator"),
        ("variance", "variance estimator"),
        ("damping", "damping governor"),
        ("portfolio", "portfolio update"),
        ("quantile", "quantile calibration"),
    ]
    for needle, label in keywords:
        if needle in text and label not in found:
            found.append(label)
    return found or ["method core", "calibration update", "prediction set construction"]


def _blank_ablation() -> dict[str, Any]:
    return {
        "active": False,
        "stage": "need_plan",
        "plan_round": 0,
        "plans": [],
        "plan_states": {},
        "results": {},
        "critic": None,
        "refinements": 0,
        "loops": 0,
        "candidate_revision": None,
        "comparison": None,
        "completed": False,
    }


def _blank_drafting(meta_refinements: int = 0) -> dict[str, Any]:
    return {
        "stage": "need_draft",
        "draft": None,
        "reviews": [],
        "last_score": None,
        "rebuttal_tasks": [],
        "rebuttal_results": [],
        "pending_rebuttal_ids": [],
        "rebuttal_running_ids": [],
        "meta": None,
        "meta_refinements": meta_refinements,
        "meta_candidate": None,
        "meta_comparison": None,
    }


def _render_final_report(run: dict[str, Any], summary: dict[str, Any]) -> str:
    lines = [f"# ResearchCopilot Run Report: {run.get('title')}", ""]
    lines.append(f"- Run id: `{run['run_id']}`")
    lines.append(f"- Problem: `{run.get('problem_id')}`")
    lines.append(f"- Status: **{summary.get('status')}** ({summary.get('outcome')})")
    if summary.get("error"):
        lines.append(f"- Error: {summary['error']}")
    lines.append("")
    best = summary.get("best_idea") or {}
    if best:
        lines += ["## Selected Idea", "", f"**{best.get('title')}** ({best.get('id')})", "", str(best.get("method_sketch") or ""), ""]
        if best.get("hypothesis"):
            lines.append(f"- Hypothesis: {best['hypothesis']}")
        if best.get("full_metrics"):
            lines.append("- Full metrics: `" + compact_json(best.get("full_metrics"), 1200).replace("\n", " ") + "`")
        if best.get("codebase_path"):
            lines.append(f"- Codebase: `{best['codebase_path']}`")
        if best.get("reproduce_command"):
            lines.append(f"- Reproduce: `{best['reproduce_command']}`")
        lines.append("")
    limitations = summary.get("limitations") or []
    if limitations:
        lines += ["## Limitations of Human SOTA", ""]
        for lim in limitations:
            lines.append(f"- **{lim.get('title', lim.get('description', 'limitation'))}**: {lim.get('description', '')}")
        lines.append("")
    ideas = summary.get("successful_ideas") or []
    if ideas:
        lines += ["## Validated Ideas", ""]
        for iid in ideas:
            lines.append(f"- `{iid}`")
        lines.append("")
    reviews = summary.get("reviews") or []
    if reviews:
        lines += ["## Simulated Peer Review", ""]
        for r in reviews:
            lines.append(f"- Round {r.get('round')}: score **{r.get('score')}** — {r.get('summary', '')}")
        lines.append("")
    meta = summary.get("meta_review") or {}
    if meta:
        lines += ["## Meta-Review", "", f"- Decision: **{meta.get('decision')}**", f"- Critique: {meta.get('meta_critique', '')}", ""]
    integ = summary.get("integrity") or {}
    if integ:
        lines += ["## CoE Integrity Audit", ""]
        for name, row in (integ.get("checks") or {}).items():
            lines.append(f"- {name}: {'PASS' if row.get('passed') else 'FAIL'}")
        lines.append("")
    acceptance = summary.get("acceptance") or {}
    if acceptance.get("checks"):
        lines += ["## Acceptance Criteria", ""]
        for row in acceptance["checks"]:
            lines.append(f"- {row.get('name')}: {'PASS' if row.get('passed') else 'FAIL'} — {row.get('detail', '')}")
        lines.append("")
    if summary.get("paper_path"):
        lines += ["## Artifacts", "", f"- Manuscript: `{summary['paper_path']}`"]
        if summary.get("latex_path"):
            lines.append(f"- LaTeX: `{summary['latex_path']}`")
        if summary.get("codebase_path"):
            lines.append(f"- Codebase: `{summary['codebase_path']}`")
        lines.append("")
    return "\n".join(lines).rstrip() + "\n"


def finalize_terminal_run(store: RunStore, run_id: str) -> dict[str, Any]:
    """Write final artifacts for a run already marked terminal by a control action."""
    run = store.load_run(run_id)
    status = run.get("status")
    if status not in {"completed", "failed", "cancelled"} or (run.get("state") or {}).get("final"):
        return run
    engine = Engine(store, {}, None, run_id)
    outcome = run.get("outcome") or status
    error = run.get("error") or (run.get("control") or {}).get("cancel_reason")
    engine._finalize_run(status, outcome=outcome, error=error)
    return store.load_run(run_id)
