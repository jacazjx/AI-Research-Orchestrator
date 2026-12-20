from __future__ import annotations

import json
import tempfile
from pathlib import Path
from typing import Any

from research_copilot.config import build_run_config, load_problem
from research_copilot.store import RunStore

REPO_ROOT = Path(__file__).resolve().parent.parent


def make_problem(tmp: Path, **overrides: Any) -> Path:
    problem: dict[str, Any] = {
        "id": "test-problem",
        "title": "Test Problem",
        "research_question": "Can we improve the baseline?",
        "baseline": {"paper_title": "Baseline Paper", "repository": "examples/baseline"},
        "benchmarks": {"subset": ["a"], "full": ["a", "b"]},
        "metrics": ["coverage", "avg_width"],
        "constraints": ["do not modify evaluation protocol"],
        "deliverables": ["paper", "code"],
        "acceptance": {"min_review_score": 8.0},
        "default_agent": "antigravity",
        "role_agents": {"subset_coding": "claude", "peer_reviewer": "codex"},
        "budgets": {
            "seed_pool_size": 4,
            "candidates_per_round": 2,
            "target_successful_ideas": 1,
            "max_experiment_rounds": 1,
            "max_peer_review_rounds": 1,
            "max_ablation_refinements": 0,
            "max_meta_refinements": 0,
            "max_integrity_repairs": 1,
            "max_worker_attempts": 1,
        },
        "gates": [],
    }
    problem.update(overrides)
    path = tmp / "problem.json"
    path.write_text(json.dumps(problem), encoding="utf-8")
    return path


def setup_run(tmp: Path, adapter_cls, *, run_id: str = "test-run", **problem_overrides: Any):
    problem_path = make_problem(tmp, **problem_overrides)
    problem = load_problem(problem_path)
    config = build_run_config(problem, adapter="mock", project_root=tmp)
    store = RunStore(tmp / ".research")
    run = store.create_run(problem, config, run_id=run_id)
    adapter = adapter_cls(store, tmp, problem, config)
    adapter.run = run
    return store, problem, config, adapter, run
