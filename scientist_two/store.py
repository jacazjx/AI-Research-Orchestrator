"""Filesystem-backed run record shared by the engine, CLI, and Orca plugin.

All state lives under ``<trusted project root>/.research/runs/<run_id>/`` so a
panel or a new agent session can reopen a research run at any time:

    run.json          canonical run state and control flags
    events.jsonl      append-only timeline
    tasks/<id>.json   one handoff record per worker task
    prompts/<id>.md   full task specification given to the worker
    results/<id>.json structured result written by the worker
    logs/<id>.log     bounded worker output / diagnostics
    artifacts/        intermediate generated artifacts
    final/            final paper, code pointers, audit report, summary
"""

from __future__ import annotations

import json
import os
import re
import tempfile
from pathlib import Path
from typing import Any

from .skill_library import active_pool
from .skills import snapshot_pool

from .models import compact_json, new_id, slugify, utcnow


def _atomic_write_text(path: Path, text: str) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp = tempfile.mkstemp(prefix=path.name + ".", suffix=".tmp", dir=str(path.parent))
    try:
        with os.fdopen(fd, "w", encoding="utf-8", newline="\n") as fh:
            fh.write(text)
        os.replace(tmp, path)
    finally:
        if os.path.exists(tmp):
            try:
                os.unlink(tmp)
            except OSError:
                pass


def _atomic_write_json(path: Path, data: Any) -> None:
    _atomic_write_text(path, json.dumps(data, ensure_ascii=False, indent=2) + "\n")


def _read_json(path: Path, default: Any = None) -> Any:
    if not path.exists():
        return default
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (json.JSONDecodeError, OSError):
        return default


class RunStore:
    def __init__(self, research_root: str | Path | None = None):
        if research_root is None:
            research_root = Path.cwd() / ".research"
        self.root = Path(research_root).resolve()
        self.runs_dir = self.root / "runs"

    # ------------------------------------------------------------------ paths
    def run_dir(self, run_id: str) -> Path:
        return self.runs_dir / run_id

    def run_file(self, run_id: str) -> Path:
        return self.run_dir(run_id) / "run.json"

    def events_file(self, run_id: str) -> Path:
        return self.run_dir(run_id) / "events.jsonl"

    def tasks_dir(self, run_id: str) -> Path:
        return self.run_dir(run_id) / "tasks"

    def prompts_dir(self, run_id: str) -> Path:
        return self.run_dir(run_id) / "prompts"

    def results_dir(self, run_id: str) -> Path:
        return self.run_dir(run_id) / "results"

    def logs_dir(self, run_id: str) -> Path:
        return self.run_dir(run_id) / "logs"

    def artifacts_dir(self, run_id: str) -> Path:
        return self.run_dir(run_id) / "artifacts"

    def final_dir(self, run_id: str) -> Path:
        return self.run_dir(run_id) / "final"

    def task_file(self, run_id: str, task_id: str) -> Path:
        return self.tasks_dir(run_id) / f"{task_id}.json"

    def prompt_file(self, run_id: str, task_id: str) -> Path:
        return self.prompts_dir(run_id) / f"{task_id}.md"

    def result_file(self, run_id: str, task_id: str) -> Path:
        return self.results_dir(run_id) / f"{task_id}.json"

    def log_file(self, run_id: str, task_id: str) -> Path:
        return self.logs_dir(run_id) / f"{task_id}.log"

    # ------------------------------------------------------------------ runs
    def create_run(self, problem: dict[str, Any], config: dict[str, Any], run_id: str | None = None) -> dict[str, Any]:
        if run_id is None:
            stamp = utcnow()[:10].replace("-", "")
            run_id = f"{stamp}-{slugify(problem['id'], 24)}-{new_id('r', 4).split('-')[1]}"
        if not re.match(r"^[A-Za-z0-9][A-Za-z0-9_.-]{1,80}$", run_id):
            raise ValueError(f"invalid run id: {run_id!r}")
        rdir = self.run_dir(run_id)
        if rdir.exists():
            raise FileExistsError(f"run already exists: {run_id}")
        skills = active_pool()
        for sub in ("tasks", "prompts", "results", "logs", "artifacts", "final"):
            (rdir / sub).mkdir(parents=True, exist_ok=True)
        skill_pool = snapshot_pool(rdir / "skills", skills)
        now = utcnow()
        run: dict[str, Any] = {
            "schema_version": 1,
            "run_id": run_id,
            "created_at": now,
            "updated_at": now,
            "problem_id": problem["id"],
            "title": problem.get("title", problem["id"]),
            "research_question": problem.get("research_question", ""),
            "domain": problem.get("domain", ""),
            "phase": "limitations",
            "status": "initialized",
            "outcome": None,
            "error": None,
            "config": config,
            "problem_snapshot": problem,
            "skill_pool": skill_pool,
            "control": {
                "paused": False,
                "cancel_requested": False,
                "cancel_reason": None,
                "pending_gate": None,
                "decisions": [],
            },
            "task_ids": [],
            "active_tasks": [],
            "counters": {
                "limitation_cycles": 0,
                "idea_seq": 0,
                "task_seq": 0,
                "review_round": 0,
            },
            "state": {
                "limitation_feedback": [],
                "limitations": [],
                "limitations_sufficient": False,
                "ideas": [],  # list of idea dicts
                "idea_generation_done": False,
                "novelty_checked": False,
                "seed_expansion_done": False,
                "seed_expansion_rounds": 0,
                "baseline": None,
                "round": 0,
                "round_evolver_done": False,
                "evolved_in_round": [],
                "round_candidates": [],
                "candidates": {},  # idea_id -> work item state
                "successful_ideas": [],
                "best_idea": None,
                "ablation": {
                    "active": False,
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
                },
                "drafting": {
                    "stage": "need_draft",
                    "draft": None,
                    "reviews": [],
                    "last_score": None,
                    "rebuttal_tasks": [],
                    "rebuttal_results": [],
                    "meta": None,
                    "meta_refinements": 0,
                    "pending_rebuttal_ids": [],
                },
                "integrity": {
                    "checks": {},
                    "report": None,
                    "repairs": 0,
                    "pending_roles": [],
                    "repair_plan": [],
                },
                "final": None,
            },
        }
        _atomic_write_json(self.run_file(run_id), run)
        self.append_event(run_id, {"event": "run.created", "phase": run["phase"], "message": f"run created for {problem['id']}", "data": {"adapter": config.get("adapter")}})
        return run

    def load_run(self, run_id: str) -> dict[str, Any]:
        run = _read_json(self.run_file(run_id))
        if run is None:
            raise FileNotFoundError(f"run not found: {run_id}")
        return run

    def save_run(self, run: dict[str, Any]) -> None:
        run["updated_at"] = utcnow()
        _atomic_write_json(self.run_file(run["run_id"]), run)

    def run_exists(self, run_id: str) -> bool:
        return self.run_file(run_id).exists()

    def list_runs(self) -> list[dict[str, Any]]:
        if not self.runs_dir.exists():
            return []
        rows: list[dict[str, Any]] = []
        for path in self.runs_dir.iterdir():
            if path.is_dir() and (path / "run.json").exists():
                run = _read_json(path / "run.json")
                if isinstance(run, dict):
                    rows.append(summarize_run(run))
        rows.sort(key=lambda r: r.get("updated_at", ""), reverse=True)
        return rows

    def latest_run_id(self) -> str:
        rows = self.list_runs()
        if not rows:
            raise FileNotFoundError("no research runs found under .research/runs")
        return rows[0]["run_id"]

    # ------------------------------------------------------------------ events
    def append_event(self, run_id: str, event: dict[str, Any]) -> dict[str, Any]:
        record = {"ts": utcnow(), **event}
        path = self.events_file(run_id)
        path.parent.mkdir(parents=True, exist_ok=True)
        with path.open("a", encoding="utf-8", newline="\n") as fh:
            fh.write(json.dumps(record, ensure_ascii=False) + "\n")
        return record

    def read_events(self, run_id: str, tail: int | None = None) -> list[dict[str, Any]]:
        path = self.events_file(run_id)
        if not path.exists():
            return []
        rows: list[dict[str, Any]] = []
        with path.open("r", encoding="utf-8", errors="replace") as fh:
            for line in fh:
                line = line.strip()
                if not line:
                    continue
                try:
                    rows.append(json.loads(line))
                except json.JSONDecodeError:
                    continue
        return rows[-tail:] if tail else rows

    # ------------------------------------------------------------------ tasks
    def save_task(self, run_id: str, task: dict[str, Any]) -> None:
        task["updated_at"] = utcnow()
        _atomic_write_json(self.task_file(run_id, task["id"]), task)

    def load_task(self, run_id: str, task_id: str) -> dict[str, Any]:
        task = _read_json(self.task_file(run_id, task_id))
        if task is None:
            raise FileNotFoundError(f"task not found: {task_id}")
        return task

    def list_tasks(self, run_id: str) -> list[dict[str, Any]]:
        directory = self.tasks_dir(run_id)
        if not directory.exists():
            return []
        tasks = []
        for path in directory.glob("*.json"):
            task = _read_json(path)
            if isinstance(task, dict):
                tasks.append(task)
        tasks.sort(key=lambda t: t.get("created_at", ""))
        return tasks

    def write_prompt(self, run_id: str, task_id: str, text: str) -> Path:
        path = self.prompt_file(run_id, task_id)
        _atomic_write_text(path, text)
        return path

    def read_result(self, run_id: str, task_id: str) -> dict[str, Any] | None:
        return _read_json(self.result_file(run_id, task_id))

    def write_result(self, run_id: str, task_id: str, result: dict[str, Any]) -> Path:
        path = self.result_file(run_id, task_id)
        _atomic_write_json(path, result)
        return path

    def write_log(self, run_id: str, task_id: str, text: str) -> Path:
        path = self.log_file(run_id, task_id)
        _atomic_write_text(path, text)
        return path

    # ------------------------------------------------------------------ control
    def apply_control(self, run_id: str, action: str, *, expected_gate: tuple[str, str] | None = None, **kwargs: Any) -> dict[str, Any]:
        run = self.load_run(run_id)
        control = run["control"]
        if expected_gate is not None:
            gate = control.get("pending_gate") or {}
            if action not in {"approve", "reject"} or (gate.get("id"), gate.get("created_at")) != expected_gate:
                raise ValueError("pending gate changed; refresh the run before approving or rejecting")
        now = utcnow()
        decision: dict[str, Any] = {"at": now, "action": action, **{k: v for k, v in kwargs.items() if v is not None}}
        if action == "pause":
            control["paused"] = True
            if run["status"] in {"initialized", "running"}:
                run["status"] = "paused"
        elif action == "resume":
            control["paused"] = False
            if run["status"] == "paused":
                run["status"] = "running"
        elif action == "approve":
            gate = control.get("pending_gate")
            if not gate:
                raise ValueError("run has no pending gate to approve")
            decision["gate"] = gate.get("id")
            control["pending_gate"] = None
            control["paused"] = False
            run["status"] = "running"
        elif action == "reject":
            gate = control.get("pending_gate")
            if not gate:
                raise ValueError("run has no pending gate to reject")
            decision["gate"] = gate.get("id")
            control["pending_gate"] = None
            control["cancel_requested"] = True
            control["cancel_reason"] = kwargs.get("note") or "rejected at human gate"
            run["status"] = "cancelled"
            run["outcome"] = "rejected"
            run["finished_at"] = now
        elif action == "cancel":
            control["cancel_requested"] = True
            control["cancel_reason"] = kwargs.get("note") or "cancelled by user"
            if not run.get("active_tasks"):
                run["status"] = "cancelled"
                run["outcome"] = "cancelled"
                run["finished_at"] = now
            else:
                run["status"] = "cancelling"
        elif action == "reassign":
            raw_roles = kwargs.get("roles")
            role_list: list[str] = []
            if isinstance(raw_roles, (list, tuple, set)):
                role_list = [str(item).strip() for item in raw_roles if str(item).strip()]
            elif isinstance(raw_roles, str):
                role_list = [item.strip() for item in raw_roles.split(",") if item.strip()]
            single_role = kwargs.get("role")
            if single_role and str(single_role) not in role_list:
                role_list.append(str(single_role))
            if not role_list:
                raise ValueError("reassign requires role")
            requested_agent = kwargs.get("agent")
            model = kwargs.get("model")
            effort = kwargs.get("effort")
            clear_model = bool(kwargs.get("clear_model"))
            if not requested_agent and not model:
                raise ValueError("reassign requires agent or model")
            agents = run["config"].setdefault("agents", {})
            overrides = run["config"].setdefault("agent_overrides", {})
            resolved_agents: dict[str, str] = {}
            for role in role_list:
                agent = requested_agent
                # Model-centric reassignment may provide only the model; keep the
                # Agent field if an older caller provides only the Agent.
                if not agent and model:
                    existing = (agents.get(role) or {})
                    agent = existing.get("agent")
                if not agent:
                    raise ValueError("reassign requires agent or model")
                resolved_agents[role] = str(agent)
                for bucket in (agents, overrides):
                    entry = bucket.setdefault(role, {})
                    previous_agent = entry.get("agent")
                    if previous_agent and previous_agent != agent:
                        entry.pop("model", None)
                        entry.pop("effort", None)
                    entry["agent"] = agent
                    if clear_model:
                        entry.pop("model", None)
                        entry.pop("effort", None)
                    elif model:
                        entry["model"] = model
                    elif model == "":
                        entry.pop("model", None)
                        entry.pop("effort", None)
                    if effort:
                        entry["effort"] = effort
                    elif model:
                        entry.pop("effort", None)
            decision["role"] = role_list[0]
            if len(role_list) > 1:
                decision["roles"] = role_list
                decision["agents"] = resolved_agents
            decision["agent"] = resolved_agents.get(role_list[0])
            if model:
                decision["model"] = model
        elif action == "set_budget":
            key = kwargs.get("key")
            value = kwargs.get("value")
            if not key:
                raise ValueError("set_budget requires key")
            budgets = run["config"]["budgets"]
            old = budgets.get(key)
            if isinstance(old, bool):
                cast: Any = str(value).lower() in {"1", "true", "yes", "on"}
            elif isinstance(old, int):
                cast = int(value)
            elif isinstance(old, float):
                cast = float(value)
            else:
                cast = value
            budgets[key] = cast
            decision["key"] = key
            decision["value"] = cast
        else:
            raise ValueError(f"unknown control action: {action}")
        control.setdefault("decisions", []).append(decision)
        run["updated_at"] = now
        _atomic_write_json(self.run_file(run_id), run)
        self.append_event(run_id, {"event": f"control.{action}", "phase": run["phase"], "message": f"control action: {action}", "data": decision})
        return run

    # ------------------------------------------------------------------ final
    def write_final(self, run_id: str, relative_path: str, content: str | bytes) -> Path:
        path = self.final_dir(run_id) / relative_path
        if isinstance(content, bytes):
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_bytes(content)
        else:
            _atomic_write_text(path, content)
        return path


def summarize_run(run: dict[str, Any]) -> dict[str, Any]:
    state = run.get("state", {})
    drafting = state.get("drafting", {})
    integrity = state.get("integrity", {})
    best = state.get("best_idea") or {}
    gate = (run.get("control") or {}).get("pending_gate")
    active = run.get("active_tasks") or []
    return {
        "run_id": run["run_id"],
        "problem_id": run.get("problem_id"),
        "title": run.get("title"),
        "domain": run.get("domain"),
        "phase": run.get("phase"),
        "status": run.get("status"),
        "outcome": run.get("outcome"),
        "created_at": run.get("created_at"),
        "updated_at": run.get("updated_at"),
        "adapter": (run.get("config") or {}).get("adapter"),
        "active_tasks": len(active),
        "pending_gate": gate,
        "best_idea": best.get("title") if isinstance(best, dict) else None,
        "limitations": len(state.get("limitations", [])),
        "ideas": len(state.get("ideas", [])),
        "successful_ideas": len(state.get("successful_ideas", [])),
        "round": state.get("round", 0),
        "review_score": drafting.get("last_score"),
        "meta_decision": (drafting.get("meta") or {}).get("decision") if isinstance(drafting.get("meta"), dict) else None,
        "integrity_passed": (integrity.get("report") or {}).get("passed") if isinstance(integrity.get("report"), dict) else None,
        "error": run.get("error"),
    }


def read_run_detail(store: RunStore, run_id: str, event_tail: int = 30) -> dict[str, Any]:
    """Build the JSON payload shown in the CLI status and the Orca panel."""
    run = store.load_run(run_id)
    tasks = store.list_tasks(run_id)
    events = store.read_events(run_id, tail=event_tail)
    summary = summarize_run(run)
    config = run.get("config") or {}
    state = run.get("state") or {}
    current_agent_rows = []
    for task in tasks[-40:]:
        current_agent_rows.append(
            {
                "id": task.get("id"),
                "role": task.get("role"),
                "title": task.get("title"),
                "agent": task.get("agent"),
                "model": task.get("model"),
                "kind": (task.get("role_spec") or {}).get("kind"),
                "status": task.get("status"),
                "isolated": task.get("isolated"),
                "workspace": task.get("workspace"),
                "created_at": task.get("created_at"),
                "started_at": task.get("started_at"),
                "finished_at": task.get("finished_at"),
                "attempts": task.get("attempts", 1),
                "error": task.get("error"),
                "summary": (task.get("result") or {}).get("summary") if isinstance(task.get("result"), dict) else None,
                "artifacts": task.get("artifacts", []),
                "orca": task.get("orca"),
            }
        )
    return {
        "summary": summary,
        "run": {
            "run_id": run["run_id"],
            "title": run.get("title"),
            "research_question": run.get("research_question"),
            "phase": run.get("phase"),
            "status": run.get("status"),
            "outcome": run.get("outcome"),
            "error": run.get("error"),
            "control": run.get("control"),
            "gates": config.get("gates", []),
            "budgets": config.get("budgets", {}),
            "agents": config.get("agents", {}),
            "adapter": config.get("adapter"),
            "project_root": config.get("project_root"),
            "created_at": run.get("created_at"),
            "updated_at": run.get("updated_at"),
        },
        "progress": {
            "limitations": state.get("limitations", []),
            "limitations_sufficient": state.get("limitations_sufficient", False),
            "ideas": [
                {
                    "id": i.get("id"),
                    "title": i.get("title"),
                    "source": i.get("source"),
                    "novelty_score": i.get("novelty_score"),
                    "status": i.get("status"),
                    "hypothesis": i.get("hypothesis"),
                }
                for i in state.get("ideas", [])
            ],
            "round": state.get("round", 0),
            "successful_ideas": state.get("successful_ideas", []),
            "baseline": state.get("baseline"),
            "best_idea": state.get("best_idea"),
            "ablation": state.get("ablation"),
            "drafting": state.get("drafting"),
            "integrity": state.get("integrity"),
            "final": state.get("final"),
        },
        "tasks": current_agent_rows,
        "events": events,
    }
