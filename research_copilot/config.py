"""Problem specification and run configuration loading."""

from __future__ import annotations

import copy
import json
from pathlib import Path
from typing import Any

from .environment import setting
from .models import slugify
from .roles import ROLE_SPECS

# Global per-role agent defaults shared by every project. The Orca plugin's
# Dashboard settings page writes this file; the engine reads it when resolving
# the agent for each dispatched task. Precedence is:
#   run/project agent_overrides (user reassignment in a project panel)
#   > global overrides (Dashboard settings)
#   > problem-pack defaults in run config.agents
GLOBAL_AGENTS_ENV = "RESEARCH_COPILOT_GLOBAL_AGENTS"


def global_agents_path() -> Path:
    explicit = setting(GLOBAL_AGENTS_ENV)
    if explicit and explicit.strip():
        return Path(explicit).expanduser()
    return Path.home() / ".researchcopilot" / "global-agents.json"


def _clean_agent_entry(entry: Any) -> dict[str, Any]:
    if isinstance(entry, str):
        return {"agent": entry.strip()} if entry.strip() else {}
    if isinstance(entry, dict):
        out: dict[str, Any] = {}
        for key in ("agent", "model", "effort"):
            value = entry.get(key)
            if value is not None and value != "":
                out[key] = value
        return out
    return {}


def normalize_agent_overrides(raw: Any) -> dict[str, dict[str, Any]]:
    """Normalize a role -> agent map from disk or control payloads."""
    if not isinstance(raw, dict):
        return {}
    if isinstance(raw.get("agents"), dict):
        raw = raw["agents"]
    out: dict[str, dict[str, Any]] = {}
    for role, entry in raw.items():
        if not isinstance(role, str):
            continue
        cleaned = _clean_agent_entry(entry)
        if cleaned:
            out[role] = cleaned
    return out


def load_global_agent_overrides(path: str | Path | None = None) -> dict[str, dict[str, Any]]:
    target = Path(path).expanduser() if path is not None else global_agents_path()
    try:
        raw = json.loads(target.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}
    return normalize_agent_overrides(raw)


def resolve_agent_entry(
    base: dict[str, Any] | None,
    global_override: dict[str, Any] | None,
    project_override: dict[str, Any] | None,
) -> dict[str, Any]:
    """Merge agent settings with project > global > problem-default precedence."""
    out: dict[str, Any] = {}
    for source in (base, global_override, project_override):
        cleaned = _clean_agent_entry(source)
        if not cleaned:
            continue
        # Models/efforts belong to a specific Agent; switching Agent without a
        # new model must not carry over the previous Agent's model.
        if cleaned.get("agent") and out.get("agent") and cleaned["agent"] != out["agent"]:
            out.pop("model", None)
            out.pop("effort", None)
        out.update(cleaned)
    return out

DEFAULT_BUDGETS: dict[str, Any] = {
    # Limitations (paper Appendix A.2: max 16 rounds)
    "max_limitation_rounds": 16,
    # Seed ideas
    "seed_pool_size": 6,
    "top_k_seed_ideas": 4,
    # Experiment rounds (paper: up to 4 rounds, 2 candidates each, stop at 4 successes)
    "max_experiment_rounds": 4,
    "candidates_per_round": 2,
    "seeds_per_round": 1,
    "evolved_candidates_per_round": 1,
    "target_successful_ideas": 4,
    "subset_engineering_rounds": 2,
    "fullset_engineering_rounds": 2,
    # Ablations
    "max_ablation_refinements": 1,
    "max_ablation_loops": 2,
    # Drafting and review
    "peer_review_threshold": 8.0,
    "max_peer_review_rounds": 2,
    "max_meta_refinements": 1,
    # Integrity
    "max_integrity_repairs": 1,
    "score_tolerance": 0.01,
    # Execution
    "max_parallel_tasks": 4,
    "max_worker_attempts": 2,
    "active_task_timeout_seconds": 0,
}

GATE_CHECKPOINTS = [
    "after_limitations",
    "after_ideas",
    "after_baseline",
    "after_selection",
    "after_ablation",
    "before_finalize",
]


def _deep_merge(base: dict[str, Any], override: dict[str, Any]) -> dict[str, Any]:
    out = copy.deepcopy(base)
    for key, value in (override or {}).items():
        if isinstance(value, dict) and isinstance(out.get(key), dict):
            out[key] = _deep_merge(out[key], value)
        else:
            out[key] = copy.deepcopy(value)
    return out


def load_problem(path: str | Path) -> dict[str, Any]:
    """Load and normalise a problem specification JSON file."""
    path = Path(path).resolve()
    raw = json.loads(path.read_text(encoding="utf-8"))
    if not isinstance(raw, dict):
        raise ValueError(f"problem specification must be a JSON object: {path}")
    problem = copy.deepcopy(raw)
    problem.setdefault("schema_version", 1)
    problem.setdefault("id", slugify(path.stem))
    problem.setdefault("title", problem["id"])
    problem.setdefault("research_question", "")
    problem.setdefault("baseline", {})
    problem.setdefault("benchmarks", {})
    problem.setdefault("metrics", [])
    problem.setdefault("constraints", [])
    problem.setdefault("deliverables", [])
    problem.setdefault("acceptance", {})
    problem.setdefault("default_agent", "claude")
    problem.setdefault("role_agents", {})
    problem.setdefault("gates", [])
    budgets = _deep_merge(DEFAULT_BUDGETS, raw.get("budgets", {}))
    problem["budgets"] = budgets
    problem["_path"] = str(path)
    problem["_dir"] = str(path.parent)
    # Make sure every gate name is known.
    for gate in problem["gates"]:
        if gate not in GATE_CHECKPOINTS:
            raise ValueError(f"unknown gate checkpoint: {gate}")
    return problem


def build_agent_map(problem: dict[str, Any], overrides: dict[str, dict[str, Any]] | None = None) -> dict[str, dict[str, Any]]:
    """Resolve the per-role agent assignment (agent id + optional model/effort)."""
    default_agent = problem.get("default_agent") or "claude"
    role_agents = problem.get("role_agents") or {}
    role_models = problem.get("role_models") or {}
    role_efforts = problem.get("role_efforts") or {}
    out: dict[str, dict[str, Any]] = {}
    for role in ROLE_SPECS:
        entry: dict[str, Any] = {"agent": default_agent}
        configured = role_agents.get(role, role_agents.get("*"))
        if isinstance(configured, str):
            entry["agent"] = configured
        elif isinstance(configured, dict):
            entry.update(configured)
        if role in role_models:
            entry["model"] = role_models[role]
        if role in role_efforts:
            entry["effort"] = role_efforts[role]
        if overrides and role in overrides:
            entry.update({k: v for k, v in overrides[role].items() if v is not None})
        out[role] = entry
    return out


def build_run_config(
    problem: dict[str, Any],
    *,
    adapter: str = "mock",
    project_root: str | Path | None = None,
    gates: list[str] | None = None,
    budget_overrides: dict[str, Any] | None = None,
    agent_overrides: dict[str, dict[str, Any]] | None = None,
    adapter_options: dict[str, Any] | None = None,
) -> dict[str, Any]:
    budgets = _deep_merge(problem["budgets"], budget_overrides or {})
    chosen_gates = list(problem.get("gates", []) if gates is None else gates)
    for gate in chosen_gates:
        if gate not in GATE_CHECKPOINTS:
            raise ValueError(f"unknown gate checkpoint: {gate}")
    root = Path(project_root).resolve() if project_root else Path(problem["_dir"]).resolve()
    demo_adapter = problem.get("demo_adapter")
    explicit_overrides = normalize_agent_overrides(agent_overrides or {})
    return {
        "problem_id": problem["id"],
        "problem_path": problem["_path"],
        "problem_dir": problem["_dir"],
        "project_root": str(root),
        "adapter": adapter,
        "demo_adapter": demo_adapter,
        "adapter_options": adapter_options or {},
        "gates": chosen_gates,
        "acceptance": copy.deepcopy(problem.get("acceptance") or {}),
        "budgets": budgets,
        "agents": build_agent_map(problem, agent_overrides),
        # Explicit per-run/project assignments recorded by CLI overrides and
        # `control reassign`; these take precedence over global Dashboard defaults.
        "agent_overrides": explicit_overrides,
    }


def parse_key_value_overrides(items: list[str] | None, type_cast: type = str) -> dict[str, Any]:
    out: dict[str, Any] = {}
    for item in items or []:
        if "=" not in item:
            raise ValueError(f"expected key=value, got: {item!r}")
        key, value = item.split("=", 1)
        if type_cast is bool:
            out[key] = value.strip().lower() in {"1", "true", "yes", "on"}
        else:
            out[key] = type_cast(value)
    return out
