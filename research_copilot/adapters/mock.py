"""Deterministic in-process adapter used for tests and dry runs.

It does not call any LLM.  Each role receives a context dictionary from the
engine and returns a valid structured result so the full state machine can be
exercised offline.  The ``examples/bandits-fvtg-cp`` demo adapter subclasses
this class and replaces the responses with the FVTG-CP reference path.
"""

from __future__ import annotations

from pathlib import Path
from typing import Any
import zlib

from .base import PollResult, WorkerAdapter


def mock_metrics(avg_width: float, coverage: float = 0.95, longest_error_run: int = 3) -> dict[str, Any]:
    return {
        "overall": {
            "coverage": coverage,
            "avg_width": avg_width,
            "longest_error_run": longest_error_run,
        },
        "datasets": {},
    }


class MockAdapter(WorkerAdapter):
    name = "mock"

    def start(self, task: dict[str, Any], run: dict[str, Any], prompt_text: str) -> dict[str, Any]:
        return {"backend": "mock", "started_at": task.get("started_at")}

    def poll(self, task: dict[str, Any], run: dict[str, Any]) -> PollResult:
        result = self.respond(task, run)
        return PollResult(state="completed", result=result, raw={"backend": "mock"})

    # ------------------------------------------------------------------ helpers
    def _artifact(self, run_id: str, relative_path: str, content: str) -> str:
        path = self.store.run_dir(run_id) / "artifacts" / relative_path
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(content, encoding="utf-8")
        return str(path)

    # ------------------------------------------------------------------ scripted responses
    def respond(self, task: dict[str, Any], run: dict[str, Any]) -> dict[str, Any]:
        role = task["role"]
        ctx = task.get("context") or {}
        run_id = run["run_id"]
        handler = getattr(self, f"_role_{role}", None)
        if handler is None:
            raise NotImplementedError(f"mock adapter has no response for role {role}")
        data = handler(ctx, task, run_id)
        return {"status": "ok", "summary": f"{role} completed (mock)", "data": data}

    # ------------------------------------------------------------------ stage helpers
    def _role_limitation_extractor(self, ctx: dict[str, Any], task: dict[str, Any], run_id: str) -> dict[str, Any]:
        n = int(ctx.get("round", 1))
        limitations = [
            {
                "id": f"L{n}-{i + 1}",
                "title": title,
                "description": desc,
                "evidence": "baseline diagnostics",
                "severity": "high" if i == 0 else "medium",
            }
            for i, (title, desc) in enumerate(
                [
                    ("Multiplicative set explosion", "Compounding multiplicative updates produce vacuously wide sets after error bursts."),
                    ("Historical memory inertia", "Uniform 1/t averaging dilutes recent signal after distribution shifts."),
                    ("Symmetric calibration inefficiency", "A single symmetric radius wastes width on skewed residuals."),
                ]
            )
        ]
        return {"limitations": limitations, "notes": "mock limitation set"}

    def _role_limitation_verifier(self, ctx: dict[str, Any], task: dict[str, Any], run_id: str) -> dict[str, Any]:
        return {"sufficient": True, "missing": [], "reason": "The extracted limitations cover the main failure modes."}

    def _role_idea_generator(self, ctx: dict[str, Any], task: dict[str, Any], run_id: str) -> dict[str, Any]:
        n = int(ctx.get("n", 4))
        titles = [
            ("Thermostatic dual-channel calibration", "Use a dissipative friction governor to bound radius growth and split the two tails."),
            ("Tempered exponential memory controller", "Replace 1/t averaging with an O(1) exponential memory filter."),
            ("Local-variance scaled prediction sets", "Factor out heteroscedasticity with a non-parametric local scale estimate."),
            ("Bounded multiplicative wealth reset", "Reset the wealth process after consecutive miscoverage bursts."),
            ("Asymmetric quantile decomposition", "Calibrate lower and upper radii independently."),
            ("Adaptive step-size damping", "Combine coverage feedback with momentum damping."),
            ("Adaptive conformal horizon weighting", "Weight recent calibration residuals by their forward horizon."),
            ("Dual-timescale score filtering", "Track fast and slow residual scales with a blended score filter."),
        ]
        existing = {
            str(i.get("title", "")).strip().lower()
            for i in ctx.get("existing_ideas", [])
            if isinstance(i, dict)
        }
        ideas = []
        for title, sketch in titles:
            if title.strip().lower() in existing:
                continue
            ideas.append(
                {
                    "title": title,
                    "hypothesis": f"{title} improves coverage stability and reduces interval width.",
                    "method_sketch": sketch,
                    "addressed_limitations": ["L1", "L2", "L3"],
                    "expected_advantage": "Tighter intervals at nominal coverage under non-stationary streams.",
                    "components": ["calibration controller", "memory filter", "scale estimator"],
                }
            )
            if len(ideas) >= n:
                break
        return {"ideas": ideas}

    def _role_novelty_checker(self, ctx: dict[str, Any], task: dict[str, Any], run_id: str) -> dict[str, Any]:
        scores = []
        base = 8.6
        for idx, idea in enumerate(ctx.get("ideas", [])):
            scores.append(
                {
                    "idea_id": idea.get("id"),
                    "title": idea.get("title"),
                    "novelty_score": round(max(4.0, base - 0.45 * idx), 2),
                    "closest_works": ["Online conformal prediction via universal portfolios"],
                    "novelty_rationale": "Combines the idea with online calibration in a way not covered by the closest baseline.",
                }
            )
        return {"scores": scores}

    def _role_baseline_coding(self, ctx: dict[str, Any], task: dict[str, Any], run_id: str) -> dict[str, Any]:
        return {
            "subset_metrics": mock_metrics(1.0, 0.93, 8),
            "full_metrics": mock_metrics(1.0, 0.932, 9),
            "codebase_path": str(self.project_root),
            "run_command": "python -m mock_baseline --split subset",
            "reproduce_command": "python -m mock_baseline --split full",
            "protocol_hash": "mock-protocol-v1",
            "protocol_unchanged": True,
            "notes": "Baseline reproduced (mock).",
        }

    def _candidate_metrics(self, ctx: dict[str, Any]) -> dict[str, Any]:
        idea = ctx.get("idea") or {}
        seed = sum(ord(c) for c in str(idea.get("title", ""))) % 7
        width = round(0.80 + seed * 0.01, 4)
        return mock_metrics(width, 0.951, 3)

    def _role_subset_coding(self, ctx: dict[str, Any], task: dict[str, Any], run_id: str) -> dict[str, Any]:
        return {
            "metrics": self._candidate_metrics(ctx),
            "codebase_path": ctx.get("workspace_path") or str(self.store.run_dir(run_id) / "artifacts" / "mock_code"),
            "run_command": "python -m mock_candidate --split subset",
            "reproduce_command": "python -m mock_candidate --split full",
            "changed_files": ["method.py"],
            "implementation_notes": "Implemented candidate on top of baseline (mock).",
            "protocol_unchanged": True,
            "protocol_hash": "mock-protocol-v1",
        }

    def _role_subset_critic(self, ctx: dict[str, Any], task: dict[str, Any], run_id: str) -> dict[str, Any]:
        return {
            "decision": "APPROVE",
            "feedback": "Consistent improvement over the subset baseline.",
            "metrics_comparison": {"delta_avg_width": -0.15},
            "reasoning": "Coverage is on target and width is lower.",
        }

    def _role_subset_engineering(self, ctx: dict[str, Any], task: dict[str, Any], run_id: str) -> dict[str, Any]:
        metrics = self._candidate_metrics(ctx)
        metrics["overall"]["avg_width"] = round(metrics["overall"]["avg_width"] - 0.03, 4)
        return {
            "metrics": metrics,
            "codebase_path": ctx.get("workspace_path") or str(self.store.run_dir(run_id) / "artifacts" / "mock_code"),
            "run_command": "python -m mock_candidate --split subset --tuned",
            "reproduce_command": "python -m mock_candidate --split full",
            "changes_made": ["tuned step size"],
            "protocol_unchanged": True,
            "protocol_hash": "mock-protocol-v1",
        }

    def _role_fullset_coding(self, ctx: dict[str, Any], task: dict[str, Any], run_id: str) -> dict[str, Any]:
        metrics = self._candidate_metrics(ctx)
        metrics["overall"]["avg_width"] = round(metrics["overall"]["avg_width"] - 0.01, 4)
        return {
            "full_metrics": metrics,
            "codebase_path": ctx.get("workspace_path") or str(self.store.run_dir(run_id) / "artifacts" / "mock_code"),
            "run_command": "python -m mock_candidate --split full",
            "reproduce_command": "python -m mock_candidate --split full",
            "changed_files": ["method.py"],
            "protocol_unchanged": True,
            "protocol_hash": "mock-protocol-v1",
            "notes": "Full-set scaling complete (mock).",
        }

    def _role_fullset_critic(self, ctx: dict[str, Any], task: dict[str, Any], run_id: str) -> dict[str, Any]:
        return {
            "decision": "APPROVE",
            "feedback": "Full-benchmark gain verified.",
            "gain_summary": {"relative_avg_width_reduction": 0.19},
            "reasoning": "Candidate beats the reproduced baseline on the full benchmark.",
        }

    def _role_fullset_engineering(self, ctx: dict[str, Any], task: dict[str, Any], run_id: str) -> dict[str, Any]:
        metrics = self._candidate_metrics(ctx)
        metrics["overall"]["avg_width"] = round(metrics["overall"]["avg_width"] - 0.05, 4)
        return {
            "full_metrics": metrics,
            "codebase_path": ctx.get("workspace_path") or str(self.store.run_dir(run_id) / "artifacts" / "mock_code"),
            "run_command": "python -m mock_candidate --split full --refined",
            "reproduce_command": "python -m mock_candidate --split full --refined",
            "changes_made": ["applied critique refinement"],
            "protocol_unchanged": True,
            "protocol_hash": "mock-protocol-v1",
            "notes": ctx.get("feedback", ""),
        }

    def _role_idea_evolver(self, ctx: dict[str, Any], task: dict[str, Any], run_id: str) -> dict[str, Any]:
        rnd = ctx.get("round", 2)
        ideas = []
        for i in range(int(ctx.get("n", 2))):
            ideas.append(
                {
                    "title": f"Evolved thermostatic controller r{rnd}-{i + 1}",
                    "hypothesis": "Combining the best traces yields a more stable controller.",
                    "method_sketch": "Refine the strongest prior idea using failure traces from previous rounds.",
                    "addressed_limitations": ["L1", "L2"],
                    "based_on": [t.get("idea_id") for t in ctx.get("traces", [])][:3],
                    "changes": "Tune memory retention and scale estimator.",
                }
            )
        return {"ideas": ideas}

    def _role_selector(self, ctx: dict[str, Any], task: dict[str, Any], run_id: str) -> dict[str, Any]:
        successful = ctx.get("successful") or []
        selected = successful[0] if successful else {}
        return {
            "selected_idea_id": selected.get("id"),
            "selected_title": selected.get("title", "unknown"),
            "ranking": [{"idea_id": s.get("id"), "title": s.get("title")} for s in successful],
            "rationale": "Selected the strongest validated full-benchmark result.",
        }

    def _role_ablation_planner(self, ctx: dict[str, Any], task: dict[str, Any], run_id: str) -> dict[str, Any]:
        best = ctx.get("best_idea") or {}
        components = best.get("components") or ["controller", "memory filter", "scale estimator"]
        plans = []
        for idx, comp in enumerate(components[:4]):
            plans.append(
                {
                    "id": f"ab{idx + 1}",
                    "name": f"Remove {comp}",
                    "component": comp,
                    "description": f"Ablate {comp} while keeping the remaining method fixed.",
                    "hypothesis": f"{comp} contributes to the observed gain.",
                    "edit_instructions": f"Disable {comp} in the candidate code and rerun the full benchmark.",
                }
            )
        return {"plans": plans}

    def _role_ablation_coding(self, ctx: dict[str, Any], task: dict[str, Any], run_id: str) -> dict[str, Any]:
        plan = ctx.get("plan") or {}
        width = round(0.86 + 0.02 * (zlib.crc32(str(plan.get("id", "ab")).encode("utf-8")) % 4), 4)
        return {
            "metrics": mock_metrics(width, 0.948, 5),
            "codebase_path": ctx.get("workspace_path") or str(self.store.run_dir(run_id) / "artifacts" / "mock_ablation"),
            "run_command": f"python -m mock_candidate --ablate {plan.get('id')}",
            "protocol_unchanged": True,
            "protocol_hash": "mock-protocol-v1",
            "actual_change": plan.get("edit_instructions", ""),
            "notes": f"Executed ablation {plan.get('name')} (mock).",
        }

    def _role_ablation_critic(self, ctx: dict[str, Any], task: dict[str, Any], run_id: str) -> dict[str, Any]:
        return {
            "finalized": True,
            "critique": "Every proposed component contributes to the gain; no further refinement required.",
            "redundant_components": [],
            "recommended_changes": "",
        }

    def _role_result_comparison(self, ctx: dict[str, Any], task: dict[str, Any], run_id: str) -> dict[str, Any]:
        return {
            "new_is_better": True,
            "decision": "UPDATE",
            "explanation": "The revised candidate strictly improves the headline metric.",
            "metric_deltas": {"avg_width": -0.03},
        }

    def _draft_text(self, ctx: dict[str, Any]) -> str:
        best = ctx.get("best_idea") or {}
        baseline = ctx.get("baseline") or {}
        return (
            f"# {best.get('title', 'Autonomous Research Draft')}\n\n"
            "## Abstract\n\n"
            "We investigate the stated limitations of the human state-of-the-art baseline and propose a new method.\n\n"
            "## Method\n\n"
            f"{best.get('method_sketch', '')}\n\n"
            "## Experiments\n\n"
            f"Baseline full metrics: {baseline.get('full_metrics')}\n\n"
            f"Best candidate metrics: {best.get('full_metrics')}\n\n"
            "## References\n\n"
            "- [1] Baseline paper.\n"
        )

    def _role_initial_drafter(self, ctx: dict[str, Any], task: dict[str, Any], run_id: str) -> dict[str, Any]:
        text = self._draft_text(ctx)
        path = self._artifact(run_id, f"drafts/{task['id']}.md", text)
        refs = [
            {"key": "ref1", "title": "Online conformal prediction", "authors": "Gibbs & Candes", "year": 2021, "venue": "ICML", "url": "https://example.org/ref1"},
            {"key": "ref2", "title": "Adaptive conformal inference", "authors": "Zaffran et al.", "year": 2022, "venue": "ICML", "url": "https://example.org/ref2"},
        ]
        return {
            "manuscript_path": path,
            "latex_path": "",
            "abstract": "Draft abstract.",
            "references": refs,
            "claims": [{"claim": "Candidate beats baseline", "artifact": "metrics"}],
            "sections_outline": ["Introduction", "Related Work", "Method", "Experiments", "Ablation", "Conclusion"],
        }

    def _role_peer_reviewer(self, ctx: dict[str, Any], task: dict[str, Any], run_id: str) -> dict[str, Any]:
        rnd = int(ctx.get("review_round", 0))
        score = 8.5 if rnd == 0 else 8.7
        return {
            "score": score,
            "summary": "Clear improvement with adequate experiments.",
            "strengths": ["Well-motivated method", "Strong empirical results"],
            "weaknesses": ["Some extra baselines would help"] if rnd == 0 else [],
            "questions": [] if rnd == 0 else [],
            "confidence": 4,
        }

    def _role_rebuttal_planner(self, ctx: dict[str, Any], task: dict[str, Any], run_id: str) -> dict[str, Any]:
        return {
            "tasks": [
                {
                    "id": "rb1",
                    "question_addressed": "Add robustness analysis",
                    "description": "Run a stress-test experiment on the full benchmark.",
                    "experiment_plan": "Evaluate under a shock stream and report coverage and width.",
                }
            ]
        }

    def _role_rebuttal_coding(self, ctx: dict[str, Any], task: dict[str, Any], run_id: str) -> dict[str, Any]:
        rb = ctx.get("rebuttal_task") or {}
        return {
            "results": {"experiment": rb.get("id"), "coverage": 0.951, "avg_width": 0.81},
            "codebase_path": ctx.get("workspace_path") or str(self.store.run_dir(run_id) / "artifacts" / "mock_rebuttal"),
            "run_command": "python -m mock_candidate --rebuttal",
            "protocol_unchanged": True,
            "protocol_hash": "mock-protocol-v1",
            "findings": "Supplementary experiment confirms robustness.",
        }

    def _role_paper_enhancer(self, ctx: dict[str, Any], task: dict[str, Any], run_id: str) -> dict[str, Any]:
        draft = ctx.get("draft") or {}
        path = draft.get("manuscript_path")
        if not path:
            path = self._artifact(run_id, f"drafts/{task['id']}.md", self._draft_text(ctx))
        else:
            p = Path(path)
            if p.exists():
                text = p.read_text(encoding="utf-8")
                text += "\n\n## Revision\n\nRevised with reviewer feedback and supplementary experiments.\n"
                p.write_text(text, encoding="utf-8")
        return {
            "manuscript_path": path,
            "latex_path": draft.get("latex_path", ""),
            "changes_summary": "Addressed reviewer concerns and updated claims.",
            "claims_updated": [],
            "references": draft.get("references", []),
        }

    def _role_meta_reviewer(self, ctx: dict[str, Any], task: dict[str, Any], run_id: str) -> dict[str, Any]:
        return {
            "decision": "ACCEPT",
            "score": 8.5,
            "meta_critique": "The manuscript meets the venue acceptance bar.",
            "required_changes": [],
        }

    def _role_validation_filter(self, ctx: dict[str, Any], task: dict[str, Any], run_id: str) -> dict[str, Any]:
        return {
            "compliant": True,
            "violations": [],
            "checks": [{"name": "evaluation protocol unchanged", "passed": True, "detail": "No protocol edits detected."}],
            "protocol_unchanged": True,
            "protocol_hash": "mock-protocol-v1",
        }

    def _role_reference_verifier(self, ctx: dict[str, Any], task: dict[str, Any], run_id: str) -> dict[str, Any]:
        refs = ctx.get("references") or []
        verified = [{"key": r.get("key") or r.get("title"), "title": r.get("title"), "verified": True, "source": "mock-registry", "notes": "found"} for r in refs]
        return {"verified_references": verified, "hallucinated": [], "all_verified": True}

    def _role_code_auditor(self, ctx: dict[str, Any], task: dict[str, Any], run_id: str) -> dict[str, Any]:
        return {
            "aligned": True,
            "discrepancies": [],
            "method_claims_checked": [{"claim": "method components present in code", "aligned": True}],
            "report": "Method section matches the implementation (mock).",
        }

    def _role_score_verifier(self, ctx: dict[str, Any], task: dict[str, Any], run_id: str) -> dict[str, Any]:
        reported = ctx.get("reported_metrics") or mock_metrics(0.80, 0.951, 3)
        overall = reported.get("overall", reported) if isinstance(reported, dict) else {}
        tolerance = ctx.get("tolerance", 0.01)
        return {
            "reproduced": True,
            "reported_metrics": overall,
            "reproduced_metrics": overall,
            "tolerance": tolerance,
            "mismatches": [],
            "command": ctx.get("reproduce_command", "mock-rerun"),
        }
