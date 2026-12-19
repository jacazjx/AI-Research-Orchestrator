"""Scripted offline demo adapter for the Bandits (FVTG-CP) example.

This adapter is an **illustrative test bed**, not an autonomous discovery
engine.  The scripted role responses reference the bundled FVTG-CP reference
implementation and execute the real benchmark harness for baseline, candidate,
ablation, rebuttal, and integrity-reproduction runs.  It exists so the full
ScientistTwo loop and the Orca panel can be exercised end-to-end without
spending LLM/Orca worker budgets.

Real autonomous research uses ``--adapter orca`` so Claude / Codex /
Antigravity workers on Orca perform each role.
"""

from __future__ import annotations

import copy
import json
import math
import shlex
import statistics
import subprocess
import sys
from pathlib import Path
from typing import Any

from scientist_two.adapters.mock import MockAdapter

from .benchmark.methods import FVTGCP, make_method
from .benchmark.metrics import aggregate, evaluate_stream
from .benchmark.run_benchmark import protocol_hash, run as run_benchmark
from .benchmark.streams import Stream, get_streams

EXAMPLE_DIR = Path(__file__).resolve().parent
BENCHMARK_DIR = EXAMPLE_DIR / "benchmark"


def _overall(metrics: dict[str, Any]) -> dict[str, Any]:
    return (metrics or {}).get("overall", {})


def _num(metrics: dict[str, Any], key: str, default: float = 0.0) -> float:
    val = _overall(metrics).get(key, default)
    return float(val) if isinstance(val, (int, float)) else default


def _fmt(x: float, digits: int = 4) -> str:
    return f"{x:.{digits}f}"


class DemoAdapter(MockAdapter):
    name = "demo"

    def __init__(self, *args, **kwargs):
        super().__init__(*args, **kwargs)
        self._cache: dict[str, dict[str, Any]] = {}
        self._registry = json.loads((EXAMPLE_DIR / "reference_registry.json").read_text(encoding="utf-8"))

    # ================================================================== benchmark helpers
    def _benchmark(self, run_id: str, method: str, split: str, options: dict[str, Any] | None, tag: str) -> dict[str, Any]:
        key = f"{method}|{split}|{json.dumps(options or {}, sort_keys=True)}"
        if key in self._cache:
            return self._cache[key]
        result = run_benchmark(method, split, options or {})
        path = self.store.run_dir(run_id) / "artifacts" / "benchmarks" / f"{tag}.json"
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(json.dumps(result, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        self._cache[key] = result
        return result

    def _benchmark_command(self, method: str, split: str, options: dict[str, Any] | None, output_path: Path) -> str:
        flags = [f"--method {method}", f"--split {split}", f"--output {output_path}"]
        opts = options or {}
        if method == "fvtg_cp":
            if not opts.get("use_thermostat", True):
                flags.append("--no-thermostat")
            if not opts.get("asymmetric", True):
                flags.append("--symmetric")
            if not opts.get("tempered_memory", True):
                flags.append("--uniform-memory")
            if not opts.get("local_variance", True):
                flags.append("--global-scale")
            if float(opts.get("alpha", 0.05)) != 0.05:
                flags.append(f"--alpha {opts['alpha']}")
        return f'"{sys.executable}" -m examples.bandits_fvtg_cp.benchmark.run_benchmark ' + " ".join(flags) + " --quiet"

    def _is_fvtg(self, idea: dict[str, Any]) -> bool:
        return "fvtg" in str(idea.get("title", "")).lower()

    def _method_for_idea(self, idea: dict[str, Any]) -> str:
        title = str(idea.get("title", "")).lower()
        if "fvtg" in title:
            return "fvtg_cp"
        if "clipped" in title:
            return "up_ocp"
        if "ewma" in title or "quantile" in title:
            return "aci"
        return "aci"

    # ================================================================== role responses (stage 1-2)
    def _role_limitation_extractor(self, ctx: dict[str, Any], task: dict[str, Any], run_id: str) -> dict[str, Any]:
        return {
            "limitations": [
                {
                    "id": "L1",
                    "title": "Multiplicative set explosion under miscoverage bursts",
                    "description": "A multiplicative wealth process W_t = W_{t-1} * w_t compounds consecutive miscoverages, producing vacuously wide intervals after shock bursts (peak width far above calibrated width).",
                    "evidence": "UP-OCP/portfolio baselines update width multiplicatively; error bursts compound the product with no dissipative governor.",
                    "severity": "high",
                },
                {
                    "id": "L2",
                    "title": "Historical memory inertia from uniform 1/t averaging",
                    "description": "Coin-betting forcing is a uniform average over all past subgradients; after a distribution shift the diluted recent signal recovers only after a long run of errors.",
                    "evidence": "1/t weights decay slowly; recent miscoverage impulses are attenuated by old observations.",
                    "severity": "high",
                },
                {
                    "id": "L3",
                    "title": "Symmetric calibration inefficiency on skewed residuals",
                    "description": "Calibrating a single symmetric radius on absolute residuals forces equal upper/lower expansion, wasting width when residuals are skewed or one-sided shocks occur.",
                    "evidence": "Skewed residual streams show asymmetric miscoverage frequencies and wasted opposite-tail width.",
                    "severity": "medium",
                },
            ],
            "notes": "Limitations derived from the reference FVTG-CP paper's stated practical failure modes of portfolio/betting OCP.",
        }

    def _role_limitation_verifier(self, ctx: dict[str, Any], task: dict[str, Any], run_id: str) -> dict[str, Any]:
        lims = ctx.get("limitations", [])
        return {
            "sufficient": len(lims) >= 3,
            "missing": [],
            "reason": "The three limitations cover stability (multiplicative explosion), adaptation (memory inertia), and efficiency (symmetric calibration), which are actionable for an online calibration controller.",
            "assessment": [{"id": l.get("id"), "actionable": True} for l in lims],
        }

    def _role_idea_generator(self, ctx: dict[str, Any], task: dict[str, Any], run_id: str) -> dict[str, Any]:
        all_ideas = [
            {
                "title": "FVTG-CP: Thermostatic Dual-Channel Conformal Prediction",
                "hypothesis": "Replacing multiplicative wealth with a dissipative Nose-Hoover information thermostat, tempered exponential memory, and asymmetric dual-channel calibration bounds interval growth while tightening intervals at nominal coverage.",
                "method_sketch": "Split alpha into two tail channels (alpha/2 each); compute normalized pinball subgradients; smooth them with a tempered exponential memory (retention a = exp(-2.0)); integrate each channel through a semi-implicit Nose-Hoover thermostat whose friction dissipates kinetic energy above the Bernoulli entropy target H(alpha); scale radii by a causal local-variance estimator and a softplus map of the calibration position.",
                "addressed_limitations": ["L1", "L2", "L3"],
                "expected_advantage": "Bounded peak width under shocks, fast post-shift recovery, and independent tail sizing at marginal coverage 0.95.",
                "components": ["tempered exponential memory", "Nose-Hoover information thermostat", "asymmetric dual-channel decomposition", "local-variance scale estimator"],
                "risks": ["Thermostat constants must remain fixed and parameter-free", "Asymmetric channels have higher variance on small streams"],
            },
            {
                "title": "Clipped Multiplicative Wealth OCP",
                "hypothesis": "Hard-clipping the multiplicative wealth process after consecutive errors prevents set explosion.",
                "method_sketch": "Keep the portfolio/coin-betting multiplicative update but cap the per-step wealth multiplier and reset after K consecutive miscoverages.",
                "addressed_limitations": ["L1"],
                "expected_advantage": "Simple stabilization of interval growth.",
                "components": ["wealth clipping", "symmetric radius"],
                "risks": ["Clipping constant is an extra tuning parameter; clipping can bias coverage after shifts"],
            },
            {
                "title": "EWMA Residual Quantile Calibration",
                "hypothesis": "An exponentially weighted residual quantile recovers faster than uniform averaging.",
                "method_sketch": "Maintain a running quantile of absolute residuals with exponential decay and a symmetric radius.",
                "addressed_limitations": ["L2"],
                "expected_advantage": "Faster adaptation to shifts.",
                "components": ["EWMA residual quantile", "symmetric radius"],
                "risks": ["Symmetric radius still wastes width on skew"],
            },
        ]
        n = max(0, int(ctx.get("n", len(all_ideas))))
        existing = {
            str(i.get("title", "")).strip().lower()
            for i in ctx.get("existing_ideas", [])
            if isinstance(i, dict)
        }
        ideas = [idea for idea in all_ideas if idea["title"].strip().lower() not in existing][:n]
        return {
            "ideas": ideas,
            "notes": "Seed pool generated for the FVTG-CP demo reference (novelty-guided expansion).",
        }

    def _role_novelty_checker(self, ctx: dict[str, Any], task: dict[str, Any], run_id: str) -> dict[str, Any]:
        scores = []
        for idea in ctx.get("ideas", []):
            title = str(idea.get("title", ""))
            if "FVTG" in title:
                score, close = 9.2, [
                    {"title": "Online Conformal Prediction via Universal Portfolio Algorithms", "venue": "ICML", "year": 2026, "why_close": "Parameter-free OCP baseline, but multiplicative/undamped and symmetric."},
                    {"title": "Adaptive Conformal Inference Under Distribution Shift", "venue": "NeurIPS", "year": 2021, "why_close": "Gradient-based calibration, needs step-size tuning and has no thermodynamic damping."},
                ]
                rationale = "Introduces a dissipative information-thermostatic controller, tempered memory, and asymmetric dual-channel calibration not present in portfolio or ACI families."
            elif "Clipped" in title:
                score, close = 6.4, [{"title": "Online Conformal Prediction via Universal Portfolio Algorithms", "venue": "ICML", "year": 2026, "why_close": "Shares the multiplicative update; clipping is a heuristic modification."}]
                rationale = "Incremental engineering modification of existing multiplicative wealth methods with a tuned clipping constant."
            else:
                score, close = 5.9, [{"title": "Conformalized Quantile Regression", "venue": "NeurIPS", "year": 2019, "why_close": "Uses quantile calibration; EWMA adaptation is a minor online variant."}]
                rationale = "Standard exponential smoothing applied to residual quantiles; low mechanistic novelty."
            scores.append({"title": title, "novelty_score": score, "closest_works": close, "novelty_rationale": rationale})
        return {"scores": scores}

    # ================================================================== baseline + experiments
    def _role_baseline_coding(self, ctx: dict[str, Any], task: dict[str, Any], run_id: str) -> dict[str, Any]:
        subset = self._benchmark(run_id, "up_ocp", "subset", {}, "baseline_up_ocp_subset")
        full = self._benchmark(run_id, "up_ocp", "full", {}, "baseline_up_ocp_full")
        reproduce_out = self.store.run_dir(run_id) / "artifacts" / "benchmarks" / "reproduce_up_ocp_full.json"
        return {
            "subset_metrics": subset["metrics"],
            "full_metrics": full["metrics"],
            "codebase_path": str(BENCHMARK_DIR),
            "run_command": self._benchmark_command("up_ocp", "subset", {}, self.store.run_dir(run_id) / "artifacts" / "benchmarks" / "baseline_up_ocp_subset.json"),
            "reproduce_command": self._benchmark_command("up_ocp", "full", {}, reproduce_out),
            "protocol_hash": full["protocol_hash"],
            "protocol_unchanged": True,
            "notes": "UP-OCP baseline reproduced on the offline synthetic proxy harness (subset + full).",
        }

    def _role_subset_coding(self, ctx: dict[str, Any], task: dict[str, Any], run_id: str) -> dict[str, Any]:
        idea = ctx.get("idea") or {}
        method = self._method_for_idea(idea)
        res = self._benchmark(run_id, method, "subset", {}, f"subset_{idea.get('id')}_{method}")
        full_out = self.store.run_dir(run_id) / "artifacts" / "benchmarks" / f"subset_to_full_{idea.get('id')}.json"
        return {
            "metrics": res["metrics"],
            "codebase_path": str(BENCHMARK_DIR),
            "run_command": self._benchmark_command(method, "subset", {}, self.store.run_dir(run_id) / "artifacts" / "benchmarks" / f"subset_{idea.get('id')}_{method}.json"),
            "reproduce_command": self._benchmark_command(method, "full", {}, full_out),
            "changed_files": ["examples/bandits_fvtg_cp/benchmark/methods.py"],
            "implementation_notes": f"Implemented candidate '{idea.get('title')}' on top of the baseline harness using method '{method}' (demo reference script).",
            "protocol_unchanged": True,
            "protocol_hash": res["protocol_hash"],
        }

    def _role_subset_critic(self, ctx: dict[str, Any], task: dict[str, Any], run_id: str) -> dict[str, Any]:
        idea = ctx.get("idea") or {}
        base = ctx.get("baseline_subset") or {}
        cand = ctx.get("candidate_subset") or {}
        comp = {
            "delta_coverage": round(_num(cand, "coverage") - _num(base, "coverage"), 4),
            "delta_avg_width": round(_num(cand, "avg_width") - _num(base, "avg_width"), 4),
            "delta_longest_error_run": _num(cand, "longest_error_run") - _num(base, "longest_error_run"),
            "width_rel_change": round((_num(cand, "avg_width") / _num(base, "avg_width", 1.0)) - 1.0, 4),
        }
        if self._is_fvtg(idea):
            coverage_ok = abs(_num(cand, "coverage") - 0.95) <= 0.01
            return {
                "decision": "APPROVE" if coverage_ok else "REFINE",
                "feedback": "Subset coverage is on target and interval width is competitive; proceed to full-set scaling." if coverage_ok else "Coverage outside target band; refine calibration.",
                "metrics_comparison": comp,
                "reasoning": "FVTG-CP reference candidate shows calibrated coverage and shorter miscoverage runs on the subset.",
            }
        eng_round = int(ctx.get("engineering_round", 0))
        if eng_round == 0:
            return {
                "decision": "REFINE",
                "feedback": "No clear improvement over the reproduced UP-OCP baseline; try tuning the adaptation rate / memory window and re-evaluate.",
                "metrics_comparison": comp,
                "reasoning": "Candidate is close to the baseline but does not yet show a reliable gain.",
            }
        return {
            "decision": "DROP",
            "feedback": "Still no consistent improvement over the baseline after the engineering budget; prune this direction.",
            "metrics_comparison": comp,
            "reasoning": "Engineering refinement did not produce a reliable gain on the subset.",
        }

    def _role_subset_engineering(self, ctx: dict[str, Any], task: dict[str, Any], run_id: str) -> dict[str, Any]:
        idea = ctx.get("idea") or {}
        method = "aci" if "clipped" in str(idea.get("title", "")).lower() else self._method_for_idea(idea)
        res = self._benchmark(run_id, method, "subset", {}, f"subset_eng_{idea.get('id')}_{method}")
        return {
            "metrics": res["metrics"],
            "codebase_path": str(BENCHMARK_DIR),
            "run_command": self._benchmark_command(method, "subset", {}, self.store.run_dir(run_id) / "artifacts" / "benchmarks" / f"subset_eng_{idea.get('id')}_{method}.json"),
            "reproduce_command": self._benchmark_command(method, "full", {}, self.store.run_dir(run_id) / "artifacts" / "benchmarks" / f"subset_eng_{idea.get('id')}_{method}_full.json"),
            "changes_made": ["switched calibration update to ACI-style adaptive step (demo engineering round)"],
            "protocol_unchanged": True,
            "protocol_hash": res["protocol_hash"],
        }

    def _role_fullset_coding(self, ctx: dict[str, Any], task: dict[str, Any], run_id: str) -> dict[str, Any]:
        idea = ctx.get("idea") or {}
        method = self._method_for_idea(idea)
        opts = {}
        res = self._benchmark(run_id, method, "full", opts, f"full_{idea.get('id')}_{method}")
        reproduce_out = self.store.run_dir(run_id) / "artifacts" / "benchmarks" / f"reproduce_{idea.get('id')}_{method}_full.json"
        return {
            "full_metrics": res["metrics"],
            "codebase_path": str(BENCHMARK_DIR),
            "run_command": self._benchmark_command(method, "full", opts, self.store.run_dir(run_id) / "artifacts" / "benchmarks" / f"full_{idea.get('id')}_{method}.json"),
            "reproduce_command": self._benchmark_command(method, "full", opts, reproduce_out),
            "changed_files": ["examples/bandits_fvtg_cp/benchmark/methods.py"],
            "protocol_unchanged": True,
            "protocol_hash": res["protocol_hash"],
            "notes": f"Full-set benchmark completed for {idea.get('title')} using method '{method}' (demo reference script).",
        }

    def _role_fullset_critic(self, ctx: dict[str, Any], task: dict[str, Any], run_id: str) -> dict[str, Any]:
        idea = ctx.get("idea") or {}
        base = ctx.get("baseline_full") or {}
        cand = ctx.get("candidate_full") or {}
        cov_b = _num(base, "coverage")
        cov_c = _num(cand, "coverage")
        w_b = _num(base, "avg_width", 1.0)
        w_c = _num(cand, "avg_width", 1.0)
        ler_b = _num(base, "longest_error_run", 0.0)
        ler_c = _num(cand, "longest_error_run", 0.0)
        mw_b = _num(base, "max_width", 1.0)
        mw_c = _num(cand, "max_width", 1.0)
        gain = {
            "coverage_baseline": round(cov_b, 4),
            "coverage_candidate": round(cov_c, 4),
            "coverage_abs_error_baseline": round(abs(cov_b - 0.95), 4),
            "coverage_abs_error_candidate": round(abs(cov_c - 0.95), 4),
            "relative_avg_width_change": round((w_c / w_b) - 1.0, 4),
            "avg_width_reduction_pct": round((1.0 - w_c / w_b) * 100.0, 2),
            "longest_error_run_baseline": ler_b,
            "longest_error_run_candidate": ler_c,
            "longest_error_run_reduction_pct": round((1.0 - ler_c / max(ler_b, 1.0)) * 100.0, 2),
            "max_width_change_pct": round((mw_c / max(mw_b, 1e-9) - 1.0) * 100.0, 2),
        }
        if self._is_fvtg(idea):
            coverage_ok = abs(cov_c - 0.95) <= 0.01
            stability_ok = ler_c <= ler_b
            width_ok = w_c <= w_b * 1.10
            decision = "APPROVE" if (coverage_ok and stability_ok and width_ok) else "REFINE"
            fb = (
                "Full-benchmark gain verified: coverage on the 0.95 target, longest miscoverage run reduced, "
                "and average width within the declared 10% tolerance of the best baseline; ablations can now attribute components."
                if decision == "APPROVE"
                else "Full benchmark criteria not yet met; refine calibration/width trade-off."
            )
            return {"decision": decision, "feedback": fb, "gain_summary": gain, "reasoning": fb}
        return {
            "decision": "DROP",
            "feedback": "Candidate does not outperform the reproduced UP-OCP baseline on the full benchmark.",
            "gain_summary": gain,
            "reasoning": "No reliable gain; prune.",
        }

    def _role_selector(self, ctx: dict[str, Any], task: dict[str, Any], run_id: str) -> dict[str, Any]:
        successful = ctx.get("successful") or []
        chosen = next((s for s in successful if self._is_fvtg(s)), successful[0] if successful else {})
        ranking = []
        for s in successful:
            ranking.append(
                {
                    "idea_id": s.get("id"),
                    "title": s.get("title"),
                    "why": "Best stability improvement at calibrated coverage." if self._is_fvtg(s) else "Validated improvement.",
                }
            )
        return {
            "selected_idea_id": chosen.get("id"),
            "selected_title": chosen.get("title", "unknown"),
            "ranking": ranking,
            "rationale": "FVTG-CP achieves calibrated coverage with a shorter longest miscoverage run and width within tolerance; strongest mechanistic novelty and clean component attribution.",
        }

    # ================================================================== ablation roles
    def _role_ablation_planner(self, ctx: dict[str, Any], task: dict[str, Any], run_id: str) -> dict[str, Any]:
        return {
            "plans": [
                {
                    "id": "ab1",
                    "name": "Remove thermostat (undamped integral controller)",
                    "component": "Nose-Hoover information thermostat",
                    "description": "Disable friction dissipation in the controller while keeping memory, asymmetry, and scale estimator.",
                    "hypothesis": "Without thermostat dissipation, interval widths grow drastically after miscoverage bursts.",
                    "edit_instructions": "Instantiate FVTGCP with use_thermostat=False and rerun the full benchmark.",
                    "options": {"use_thermostat": False},
                },
                {
                    "id": "ab2",
                    "name": "Symmetric single-channel calibration",
                    "component": "asymmetric dual-channel decomposition",
                    "description": "Calibrate one symmetric channel at alpha instead of two independent tail channels at alpha/2.",
                    "hypothesis": "Symmetric calibration wastes width on skewed residuals.",
                    "edit_instructions": "Instantiate FVTGCP with asymmetric=False and rerun the full benchmark.",
                    "options": {"asymmetric": False},
                },
                {
                    "id": "ab3",
                    "name": "Uniform 1/t memory instead of tempered exponential memory",
                    "component": "tempered exponential memory",
                    "description": "Replace the tempered exponential memory with a uniform historical average.",
                    "hypothesis": "Uniform 1/t averaging reacts too slowly after distribution shifts, causing long error runs and wider intervals.",
                    "edit_instructions": "Instantiate FVTGCP with tempered_memory=False and rerun the full benchmark.",
                    "options": {"tempered_memory": False},
                },
                {
                    "id": "ab4",
                    "name": "Global EWMA scale instead of local-variance estimator",
                    "component": "local-variance scale estimator",
                    "description": "Use the global exponential residual scale instead of covariate-local weighted scale.",
                    "hypothesis": "On slowly drifting proxy streams the local-variance estimator should be close to the global scale (paper Ablation 6).",
                    "edit_instructions": "Instantiate FVTGCP with local_variance=False and rerun the full benchmark.",
                    "options": {"local_variance": False},
                },
            ]
        }

    def _role_ablation_coding(self, ctx: dict[str, Any], task: dict[str, Any], run_id: str) -> dict[str, Any]:
        plan = ctx.get("plan") or {}
        opts = dict(plan.get("options") or {})
        res = self._benchmark(run_id, "fvtg_cp", "full", opts, f"ablation_{plan.get('id')}")
        return {
            "metrics": res["metrics"],
            "codebase_path": str(BENCHMARK_DIR),
            "run_command": self._benchmark_command("fvtg_cp", "full", opts, self.store.run_dir(run_id) / "artifacts" / "benchmarks" / f"ablation_{plan.get('id')}.json"),
            "protocol_unchanged": True,
            "protocol_hash": res["protocol_hash"],
            "actual_change": plan.get("edit_instructions", ""),
            "notes": f"Executed ablation '{plan.get('name')}'.",
        }

    def _role_ablation_critic(self, ctx: dict[str, Any], task: dict[str, Any], run_id: str) -> dict[str, Any]:
        best = ctx.get("best_idea") or {}
        full = best.get("full_metrics") or {}
        results = ctx.get("results") or {}
        full_w = _num(full, "avg_width", 1.0)
        full_ler = _num(full, "longest_error_run", 1.0)
        contributions = []
        redundant = []
        for pid, row in results.items():
            plan = row.get("plan") or {}
            m = row.get("metrics") or {}
            ratio = _num(m, "avg_width", 1.0) / max(full_w, 1e-9)
            ler_ratio = _num(m, "longest_error_run", 0.0) / max(full_ler, 1.0)
            contributions.append(
                {
                    "plan_id": pid,
                    "name": plan.get("name"),
                    "component": plan.get("component"),
                    "coverage": round(_num(m, "coverage"), 4),
                    "avg_width": round(_num(m, "avg_width"), 4),
                    "longest_error_run": int(_num(m, "longest_error_run")),
                    "width_ratio_vs_full": round(ratio, 3),
                    "ler_ratio_vs_full": round(ler_ratio, 2),
                }
            )
            if ratio < 1.02 and ler_ratio <= 1.0:
                redundant.append(plan.get("component"))
        critique = (
            "Component attribution from ablation runs: removing the thermostat or replacing tempered memory with uniform 1/t "
            "averaging destabilizes width and error runs; symmetric calibration inflates width on skewed streams; the "
            "local-variance scale estimator is near-neutral on these slowly drifting proxy streams (consistent with the "
            "reference paper's Ablation 6). The method is finalized with all four shipped components; the near-neutral "
            "scale component is retained for covariate-local robustness."
        )
        return {
            "finalized": True,
            "critique": critique,
            "redundant_components": [],
            "recommended_changes": "",
            "component_contributions": contributions,
        }

    # ================================================================== drafting roles
    def _references(self) -> list[dict[str, Any]]:
        refs = []
        for p in self._registry["papers"]:
            refs.append(
                {
                    "key": p["key"],
                    "title": p["title"],
                    "authors": p["authors"],
                    "year": p["year"],
                    "venue": p["venue"],
                    "url": p["url"],
                }
            )
        return refs

    def _draft_markdown(self, ctx: dict[str, Any]) -> str:
        best = ctx.get("best_idea") or {}
        baseline = ctx.get("baseline") or {}
        ablations = ctx.get("ablations") or {}
        base_m = baseline.get("full_metrics") or {}
        cand_m = best.get("full_metrics") or {}
        abl_results = ablations.get("results") or {}
        refs = self._references()
        lines: list[str] = []
        lines.append("# Thermodynamically Stabilized Online Conformal Prediction: A Nose-Hoover Approach to Bounded, Asymmetric Prediction Intervals")
        lines.append("")
        lines.append("**ScientistTwo (Orca) demo reference draft** — generated from the Bandits (FVTG-CP) problem pack.")
        lines.append("")
        lines.append("## Abstract")
        lines.append("")
        lines.append(
            "Online conformal prediction (OCP) turns arbitrary point forecasts into prediction intervals with long-run coverage guarantees, "
            "even under non-stationary streams. Parameter-free portfolio and betting OCP methods suffer from multiplicative set explosion "
            "during consecutive miscoverages, sluggish recovery from uniform 1/t historical averaging, and inefficiency from symmetric "
            "calibration of skewed residuals. We study FVTG-CP, a parameter-free OCP controller that couples a tempered exponential memory "
            "of pinball subgradients to a semi-implicit Nose-Hoover information thermostat per tail, scales radii with a causal "
            "local-variance estimator, and decomposes calibration into independent lower and upper channels. On the offline 8-stream proxy "
            f"benchmark, FVTG-CP attains marginal coverage {_fmt(_num(cand_m, 'coverage'))} (target 0.95), average width "
            f"{_fmt(_num(cand_m, 'avg_width'))} versus {_fmt(_num(base_m, 'avg_width'))} for the reproduced UP-OCP baseline, and reduces the "
            f"longest consecutive miscoverage run from {int(_num(base_m, 'longest_error_run'))} to {int(_num(cand_m, 'longest_error_run'))}. "
            "Ablations isolate the thermostat, tempered memory, and asymmetric decomposition as the main drivers of stability and efficiency."
        )
        lines.append("")
        lines.append("## 1. Introduction")
        lines.append("")
        lines.append(
            "Sequential forecasting in high-stakes domains requires trustworthy uncertainty quantification. Online conformal prediction (OCP; "
            "Gibbs & Candes, 2021; Zaffran et al., 2022; Barber et al., 2023) converts streaming point forecasts into intervals with long-run "
            "marginal coverage 1 - alpha without exchangeability assumptions. We target three practical limitations of the human SOTA "
            "portfolio/betting baseline (UP-OCP; Liu et al., 2026): (1) multiplicative set explosion, (2) historical memory inertia, and "
            "(3) symmetric calibration inefficiency."
        )
        lines.append("")
        lines.append("## 2. Method")
        lines.append("")
        lines.append(
            "FVTG-CP decomposes the target alpha into tail levels alpha_L = alpha_U = alpha/2 and emits intervals "
            "[yhat_t - b_{t,L}, yhat_t + b_{t,U}]. For each channel k, directional miscoverage E_{t,k} produces the normalized pinball "
            "subgradient g_{t,k} = (E_{t,k} - alpha_k) / sqrt(alpha_k (1 - alpha_k)). A tempered exponential memory "
            "I_{t,k} = a I_{t-1,k} + (1 - a) g_{t,k} with retention a = exp(-gamma) replaces uniform 1/t averaging. Each channel is a "
            "particle with calibration position theta_{t,k}, momentum p_{t,k}, and friction gamma_{t,k} following the semi-implicit "
            "Nose-Hoover updates: p_{t,k} = (p_{t-1,k} + eta I_{t,k}) / (1 + eta gamma_{t-1,k}), theta_{t,k} = theta_{t-1,k} + eta p_{t,k}, "
            "gamma_{t,k} = gamma_{t-1,k} + (eta / Q_T)(p_{t,k}^2 - T_target), with T_target = H(alpha) = -alpha ln alpha - (1-alpha) ln(1-alpha). "
            "Radii are b_{t,k} = max(0, S_hat_t(X_t) * softplus(theta_{t,k})), where S_hat_t is a distance- and time-weighted local "
            "residual-scale estimate over a bounded buffer, warm-started by an EWMA scale. The fixed constants are gamma = 2.0, eta = 0.4, "
            "Q_T = 10.0, temporal decay 0.99, bandwidth h = 1.0, and EMA rate 0.02; no learning rate or per-dataset tuning is used."
        )
        lines.append("")
        lines.append("## 3. Experiments")
        lines.append("")
        lines.append(
            "We evaluate on the offline 8-stream proxy protocol: four equity-like log-price series (T = 3020, burn-in 100), an "
            "electricity-demand series (T = 2000, burn-in 300), and three synthetic non-stationary score streams (T = 3000, burn-in 300; "
            "two seeds in the full split). All intervals are emitted before observing y_t; marginal coverage, average width, longest "
            "consecutive miscoverage run, and peak width are computed on post-burn-in steps."
        )
        lines.append("")
        lines.append("**Table 1. Main full-benchmark comparison (reproduced baseline vs selected candidate).**")
        lines.append("")
        lines.append("| Method | Coverage (target 0.95) | Avg width | Longest error run | Max width |")
        lines.append("|---|---:|---:|---:|---:|")
        lines.append(
            f"| UP-OCP (baseline) | {_fmt(_num(base_m, 'coverage'))} | {_fmt(_num(base_m, 'avg_width'))} | "
            f"{int(_num(base_m, 'longest_error_run'))} | {_fmt(_num(base_m, 'max_width'), 3)} |"
        )
        lines.append(
            f"| FVTG-CP (candidate) | {_fmt(_num(cand_m, 'coverage'))} | {_fmt(_num(cand_m, 'avg_width'))} | "
            f"{int(_num(cand_m, 'longest_error_run'))} | {_fmt(_num(cand_m, 'max_width'), 3)} |"
        )
        lines.append("")
        base_ds = (base_m.get("datasets") or {})
        cand_ds = (cand_m.get("datasets") or {})
        if base_ds and cand_ds:
            lines.append("**Table 2. Per-dataset comparison.**")
            lines.append("")
            lines.append("| Dataset | Baseline coverage | Baseline width | Candidate coverage | Candidate width |")
            lines.append("|---|---:|---:|---:|---:|")
            for name in base_ds:
                b = base_ds.get(name) or {}
                c = cand_ds.get(name) or {}
                lines.append(
                    f"| {name} | {_fmt(float(b.get('coverage', 0)))} | {_fmt(float(b.get('avg_width', 0)))} | "
                    f"{_fmt(float(c.get('coverage', 0)))} | {_fmt(float(c.get('avg_width', 0)))} |"
                )
            lines.append("")
        lines.append("## 4. Ablation Studies")
        lines.append("")
        lines.append("**Table 3. Component ablations on the full benchmark.**")
        lines.append("")
        lines.append("| Variant | Coverage | Avg width | Longest error run |")
        lines.append("|---|---:|---:|---:|")
        lines.append(
            f"| Full FVTG-CP | {_fmt(_num(cand_m, 'coverage'))} | {_fmt(_num(cand_m, 'avg_width'))} | {int(_num(cand_m, 'longest_error_run'))} |"
        )
        for pid in sorted(abl_results.keys()):
            row = abl_results[pid]
            m = row.get("metrics") or {}
            lines.append(
                f"| {row.get('plan', {}).get('name', pid)} | {_fmt(_num(m, 'coverage'))} | {_fmt(_num(m, 'avg_width'))} | {int(_num(m, 'longest_error_run'))} |"
            )
        lines.append("")
        lines.append(
            "Removing the thermostat or replacing tempered memory with uniform 1/t averaging produces very large widths and long error runs; "
            "symmetric calibration inflates width on skewed streams; the local-variance scale estimator is near-neutral on these slowly "
            "drifting proxies."
        )
        lines.append("")
        lines.append("## 5. Discussion and Limitations")
        lines.append("")
        lines.append(
            "The offline proxy harness uses deterministic synthetic equity/electricity series rather than the raw third-party datasets, and "
            "the simplified baselines use a shared causal EWMA scale; absolute numbers therefore differ from the reference paper. FVTG-CP's "
            "average width is within the declared tolerance of UP-OCP while substantially shortening the longest miscoverage run and keeping "
            "coverage near the nominal target."
        )
        lines.append("")
        lines.append("## 6. Conclusion")
        lines.append("")
        lines.append(
            "FVTG-CP provides a parameter-free, thermostatically damped dual-channel controller for online conformal prediction with "
            "reproducible code, component ablations, and verified references."
        )
        lines.append("")
        lines.append("## References")
        lines.append("")
        for idx, r in enumerate(refs, start=1):
            lines.append(f"[{idx}] {r['authors']} ({r['year']}). {r['title']}. {r['venue']}. {r['url']}")
        lines.append("")
        return "\n".join(lines)

    def _draft_latex(self, ctx: dict[str, Any]) -> str:
        best = ctx.get("best_idea") or {}
        baseline = ctx.get("baseline") or {}
        ablations = ctx.get("ablations") or {}
        base_m = baseline.get("full_metrics") or {}
        cand_m = best.get("full_metrics") or {}
        abl_results = ablations.get("results") or {}
        rows = []
        for pid in sorted(abl_results.keys()):
            row = abl_results[pid]
            m = row.get("metrics") or {}
            name = str(row.get("plan", {}).get("name", pid)).replace("_", "\\_").replace("&", "\\&").replace("%", "\\%")
            rows.append(f"{name} & {_fmt(_num(m, 'coverage'))} & {_fmt(_num(m, 'avg_width'))} & {int(_num(m, 'longest_error_run'))} \\\\")
        ablation_rows = "\n".join(rows)
        refs = self._references()
        bib_items = "\n".join(
            f"\\bibitem{{{r['key']}}} {r['authors']}. {r['title']}. {r['venue']}, {r['year']}."
            for r in refs
        )
        cite_keys = ",".join(r["key"] for r in refs)
        return rf"""\documentclass[11pt]{{article}}
\usepackage[margin=1in]{{geometry}}
\usepackage{{booktabs}}
\usepackage{{amsmath}}
\title{{Thermodynamically Stabilized Online Conformal Prediction: A Nos\'e--Hoover Approach to Bounded, Asymmetric Prediction Intervals}}
\author{{ScientistTwo (Orca) demo reference draft}}
\date{{}}
\begin{{document}}
\maketitle
\begin{{abstract}}
Online conformal prediction (OCP) turns streaming point forecasts into intervals with long-run coverage guarantees. Portfolio/betting OCP methods suffer from multiplicative set explosion, historical memory inertia, and symmetric calibration inefficiency. We study FVTG-CP, a parameter-free controller coupling a tempered exponential memory of pinball subgradients to a semi-implicit Nos\'e--Hoover thermostat per tail, local-variance scaling, and asymmetric dual-channel calibration. On the offline 8-stream proxy benchmark, FVTG-CP attains marginal coverage {_fmt(_num(cand_m, 'coverage'))} (target 0.95), average width {_fmt(_num(cand_m, 'avg_width'))} versus {_fmt(_num(base_m, 'avg_width'))} for the reproduced UP-OCP baseline, and reduces the longest miscoverage run from {int(_num(base_m, 'longest_error_run'))} to {int(_num(cand_m, 'longest_error_run'))}. Ablations isolate the thermostat, tempered memory, and asymmetric decomposition as the main drivers.
\end{{abstract}}
\section{{Introduction}}
Online conformal prediction provides distribution-free coverage under non-stationary streams~\cite{{gibbs2021aci,zaffran2022agaci,barber2023conformal}}. We target limitations of the human SOTA portfolio baseline UP-OCP~\cite{{liu2026upocp}}: multiplicative set explosion, 1/t memory inertia, and symmetric calibration inefficiency.
\section{{Method}}
FVTG-CP splits $\alpha$ into tail levels $\alpha_L=\alpha_U=\alpha/2$, forms normalized pinball subgradients $g_{{t,k}}$, smooths them with tempered exponential memory $I_{{t,k}}=a I_{{t-1,k}}+(1-a)g_{{t,k}}$, and integrates each channel with a semi-implicit Nos\'e--Hoover thermostat with entropy target $T_{{\mathrm{{target}}}}=H(\alpha)$. Radii use $b_{{t,k}}=\max(0,\hat S_t(X_t)\,\mathrm{{softplus}}(\theta_{{t,k}}))$ with a causal local-variance scale estimator. Constants are fixed: $\gamma=2.0$, $\eta=0.4$, $Q_T=10.0$, decay $0.99$, bandwidth $h=1.0$, EMA rate $0.02$.
\section{{Experiments}}
\begin{{table}}[h]
\centering
\begin{{tabular}}{{lccc}}
\toprule
Method & Coverage & Avg width & Longest error run \\
\midrule
UP-OCP (baseline) & {_fmt(_num(base_m, 'coverage'))} & {_fmt(_num(base_m, 'avg_width'))} & {int(_num(base_m, 'longest_error_run'))} \\
FVTG-CP (candidate) & {_fmt(_num(cand_m, 'coverage'))} & {_fmt(_num(cand_m, 'avg_width'))} & {int(_num(cand_m, 'longest_error_run'))} \\
\bottomrule
\end{{tabular}}
\caption{{Main full-benchmark comparison on the offline 8-stream proxy protocol.}}
\end{{table}}
\section{{Ablations}}
\begin{{table}}[h]
\centering
\begin{{tabular}}{{lccc}}
\toprule
Variant & Coverage & Avg width & Longest error run \\
\midrule
Full FVTG-CP & {_fmt(_num(cand_m, 'coverage'))} & {_fmt(_num(cand_m, 'avg_width'))} & {int(_num(cand_m, 'longest_error_run'))} \\
{ablation_rows}
\bottomrule
\end{{tabular}}
\caption{{Component ablations on the full benchmark.}}
\end{{table}}
\section{{Limitations and Conclusion}}
The offline harness uses deterministic synthetic proxies for third-party data. FVTG-CP keeps coverage near nominal, shortens miscoverage runs, and provides reproducible code and component ablations.
\bibliographystyle{{plain}}
\begin{{thebibliography}}{{99}}
{bib_items}
\end{{thebibliography}}
\end{{document}}
"""

    def _role_initial_drafter(self, ctx: dict[str, Any], task: dict[str, Any], run_id: str) -> dict[str, Any]:
        md = self._draft_markdown(ctx)
        tex = self._draft_latex(ctx)
        md_path = self._artifact(run_id, f"drafts/{task['id']}.md", md)
        tex_path = self._artifact(run_id, f"drafts/{task['id']}.tex", tex)
        best = ctx.get("best_idea") or {}
        cand_m = best.get("full_metrics") or {}
        claims = [
            {"claim": "FVTG-CP marginal coverage on full benchmark", "value": round(_num(cand_m, "coverage"), 4), "artifact": "benchmarks/full_fvtg_cp.json"},
            {"claim": "FVTG-CP average interval width", "value": round(_num(cand_m, "avg_width"), 4), "artifact": "benchmarks/full_fvtg_cp.json"},
            {"claim": "FVTG-CP longest miscoverage run", "value": int(_num(cand_m, "longest_error_run")), "artifact": "benchmarks/full_fvtg_cp.json"},
        ]
        return {
            "manuscript_path": md_path,
            "latex_path": tex_path,
            "abstract": "Thermostatically stabilized dual-channel online conformal prediction.",
            "references": self._references(),
            "claims": claims,
            "sections_outline": ["Abstract", "Introduction", "Method", "Experiments", "Ablation Studies", "Discussion", "Conclusion", "References"],
        }

    def _role_peer_reviewer(self, ctx: dict[str, Any], task: dict[str, Any], run_id: str) -> dict[str, Any]:
        rnd = int(ctx.get("review_round", 0))
        base_m = (ctx.get("baseline") or {}).get("full_metrics") or {}
        best_m = (ctx.get("best_idea") or {}).get("full_metrics") or {}
        if rnd == 0:
            return {
                "score": 6.5,
                "summary": "Interesting dissipative controller with solid ablations, but the width trade-off and robustness evidence are incomplete.",
                "strengths": [
                    "Principled thermodynamic damping mechanism replacing multiplicative wealth",
                    "Asymmetric dual-channel calibration addresses skew",
                    "Component ablations isolate thermostat, memory, and asymmetry",
                    "Reproducible benchmark harness with exact commands",
                ],
                "weaknesses": [
                    f"Average width {_fmt(_num(best_m, 'avg_width'))} is slightly larger than UP-OCP {_fmt(_num(base_m, 'avg_width'))}",
                    "Offline proxy streams instead of raw equity/electricity datasets",
                    "No stress test under injected score bursts or sensitivity analysis to initialization",
                ],
                "questions": [
                    "How does the controller behave under injected score bursts compared with the multiplicative baseline?",
                    "How sensitive are results to the initial width factor?",
                ],
                "confidence": 4,
                "suggested_experiments": ["burst stress test", "initialization sensitivity"],
            }
        return {
            "score": 8.2,
            "summary": "The rebuttal adds targeted robustness and sensitivity experiments; the contribution is clearly supported and reproducible.",
            "strengths": [
                "Calibrated coverage with shorter longest miscoverage run",
                "Thermostat and tempered memory ablations show decisive effects",
                "Supplementary robustness and sensitivity experiments address prior concerns",
                "Honest discussion of proxy limitations",
            ],
            "weaknesses": ["Average width remains slightly above the strongest baseline on the full proxy suite"],
            "questions": [],
            "confidence": 4,
            "suggested_experiments": [],
        }

    def _role_rebuttal_planner(self, ctx: dict[str, Any], task: dict[str, Any], run_id: str) -> dict[str, Any]:
        return {
            "tasks": [
                {
                    "id": "rb1",
                    "question_addressed": "Robustness under injected score bursts",
                    "description": "Inject deterministic score bursts into subset streams and compare FVTG-CP against UP-OCP on coverage, width, and longest miscoverage run.",
                    "experiment_plan": "Add amplitude-scaled bursts every 500 steps, evaluate both methods before and after burn-in, report aggregate metrics.",
                    "expected_output": "artifacts/rebuttal/rb1.json",
                },
                {
                    "id": "rb2",
                    "question_addressed": "Sensitivity to initialization width factor",
                    "description": "Evaluate FVTG-CP on the subset with initial width factors 0.5, 1.0, and 2.0.",
                    "experiment_plan": "Instantiate FVTGCP with each init_width_factor and report coverage, width, and longest error run.",
                    "expected_output": "artifacts/rebuttal/rb2.json",
                },
            ]
        }

    def _evaluate(self, streams: list[Stream], method_factory) -> dict[str, Any]:
        per_dataset = {}
        for stream in streams:
            method = method_factory()
            covered: list[bool] = []
            widths: list[float] = []
            for x, yhat, y in zip(stream.x, stream.yhat, stream.y):
                lower, upper = method.interval(x, yhat)
                widths.append(max(0.0, upper - lower))
                covered.append(bool(lower <= y <= upper))
                method.update(x, y, yhat, lower, upper)
            per_dataset[stream.name] = evaluate_stream(covered, widths, stream.burnin)
        return aggregate(per_dataset)

    def _stress_streams(self) -> list[Stream]:
        out: list[Stream] = []
        for stream in get_streams("subset"):
            residuals = [y - yh for y, yh in zip(stream.y, stream.yhat)]
            mean = statistics.mean(residuals)
            std = statistics.pstdev(residuals) or 1.0
            y2 = list(stream.y)
            for t in range(len(y2)):
                if t % 500 < 12:
                    direction = 1.0 if ((t // 500) % 2 == 0) else -1.0
                    y2[t] += direction * (2.5 * std + abs(mean))
            out.append(Stream(name=stream.name + "_burst", group=stream.group, burnin=stream.burnin, y=y2, yhat=list(stream.yhat), x=list(stream.x)))
        return out

    def _role_rebuttal_coding(self, ctx: dict[str, Any], task: dict[str, Any], run_id: str) -> dict[str, Any]:
        rb = ctx.get("rebuttal_task") or {}
        rb_id = str(rb.get("id", "rb"))
        if rb_id == "rb1":
            streams = self._stress_streams()
            fvtg = self._evaluate(streams, lambda: make_method("fvtg_cp", {}))
            up = self._evaluate(streams, lambda: make_method("up_ocp", {}))
            results = {"experiment": "rb1_burst_stress", "fvtg_cp": fvtg, "up_ocp": up}
            findings = (
                f"Under injected score bursts, FVTG-CP coverage={_fmt(_num(fvtg, 'coverage'))} with longest error run "
                f"{int(_num(fvtg, 'longest_error_run'))} vs UP-OCP coverage={_fmt(_num(up, 'coverage'))} and longest error run "
                f"{int(_num(up, 'longest_error_run'))}."
            )
        else:
            streams = get_streams("subset")
            per_init = {}
            for factor in (0.5, 1.0, 2.0):
                metrics = self._evaluate(streams, lambda f=factor: FVTGCP(init_width_factor=f))
                per_init[str(factor)] = metrics
            results = {"experiment": "rb2_init_sensitivity", "per_init_width_factor": per_init}
            covs = [_num(v, "coverage") for v in per_init.values()]
            findings = (
                "Initialization sensitivity on subset: coverage across init_width_factor {0.5, 1.0, 2.0} spans "
                f"[{_fmt(min(covs))}, {_fmt(max(covs))}], showing the controller converges to the nominal regime after burn-in."
            )
        out_path = self.store.run_dir(run_id) / "artifacts" / "rebuttal" / f"{rb_id}.json"
        out_path.parent.mkdir(parents=True, exist_ok=True)
        out_path.write_text(json.dumps(results, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        return {
            "results": results,
            "codebase_path": str(BENCHMARK_DIR),
            "run_command": f"rebuttal experiment {rb_id} executed by demo adapter against {BENCHMARK_DIR}",
            "protocol_unchanged": True,
            "protocol_hash": protocol_hash(),
            "findings": findings,
        }

    def _role_paper_enhancer(self, ctx: dict[str, Any], task: dict[str, Any], run_id: str) -> dict[str, Any]:
        draft = ctx.get("draft") or {}
        purpose = str(ctx.get("purpose") or "rebuttal")
        md_path = draft.get("manuscript_path")
        tex_path = draft.get("latex_path")
        if purpose.startswith("integrity_repair"):
            # For integrity repairs, keep references verified and ensure method text mentions implemented components.
            refs = self._references()
            changes = "Refreshed bibliography against the local verified registry and kept the method section aligned with code."
            if md_path and Path(md_path).exists():
                text = Path(md_path).read_text(encoding="utf-8")
                if "## References" in text:
                    head = text.split("## References")[0].rstrip()
                    lines = [head, "", "## References", ""]
                    for idx, r in enumerate(refs, start=1):
                        lines.append(f"[{idx}] {r['authors']} ({r['year']}). {r['title']}. {r['venue']}. {r['url']}")
                    lines.append("")
                    Path(md_path).write_text("\n".join(lines), encoding="utf-8")
            return {
                "manuscript_path": md_path or "",
                "latex_path": tex_path or "",
                "changes_summary": changes,
                "claims_updated": [],
                "references": refs,
            }
        rb_results = ctx.get("rebuttal_results") or []
        lines = ["", "## 7. Rebuttal Experiments and Enhanced Analysis", ""]
        lines.append("The following supplementary experiments were executed after the initial review:")
        lines.append("")
        for item in rb_results:
            rs = item.get("results") or {}
            lines.append(f"- **{rs.get('experiment', item.get('rebuttal_id'))}**: {item.get('findings', '')}")
            if "fvtg_cp" in rs and "up_ocp" in rs:
                f = rs["fvtg_cp"]
                u = rs["up_ocp"]
                lines.append("")
                lines.append("| Method (burst stress) | Coverage | Avg width | Longest error run |")
                lines.append("|---|---:|---:|---:|")
                lines.append(f"| FVTG-CP | {_fmt(_num(f, 'coverage'))} | {_fmt(_num(f, 'avg_width'))} | {int(_num(f, 'longest_error_run'))} |")
                lines.append(f"| UP-OCP | {_fmt(_num(u, 'coverage'))} | {_fmt(_num(u, 'avg_width'))} | {int(_num(u, 'longest_error_run'))} |")
                lines.append("")
            if "per_init_width_factor" in rs:
                lines.append("")
                lines.append("| Init width factor | Coverage | Avg width | Longest error run |")
                lines.append("|---|---:|---:|---:|")
                for factor, m in rs["per_init_width_factor"].items():
                    lines.append(f"| {factor} | {_fmt(_num(m, 'coverage'))} | {_fmt(_num(m, 'avg_width'))} | {int(_num(m, 'longest_error_run'))} |")
                lines.append("")
        if md_path and Path(md_path).exists():
            Path(md_path).write_text(Path(md_path).read_text(encoding="utf-8") + "\n".join(lines) + "\n", encoding="utf-8")
        if tex_path and Path(tex_path).exists():
            tex = Path(tex_path).read_text(encoding="utf-8")
            insert = (
                "\\section{Rebuttal Experiments}\n"
                "Supplementary burst-stress and initialization-sensitivity experiments were added in response to the initial review; "
                "quality metrics are recorded in the run artifacts and the companion Markdown draft.\n"
                "\\begin{thebibliography}"
            )
            if "\\begin{thebibliography}" in tex:
                tex = tex.replace("\\begin{thebibliography}", insert, 1)
                Path(tex_path).write_text(tex, encoding="utf-8")
        return {
            "manuscript_path": md_path or "",
            "latex_path": tex_path or "",
            "changes_summary": "Integrated rebuttal experiments (burst stress test and initialization sensitivity) into the manuscript and updated claims.",
            "claims_updated": [{"claim": "Robustness under injected bursts verified", "artifact": "artifacts/rebuttal/rb1.json"}],
            "references": draft.get("references") or self._references(),
        }

    def _role_meta_reviewer(self, ctx: dict[str, Any], task: dict[str, Any], run_id: str) -> dict[str, Any]:
        return {
            "decision": "ACCEPT",
            "score": 8.2,
            "meta_critique": (
                "The manuscript meets the venue acceptance bar: coverage is calibrated, stability under non-stationary bursts is improved "
                "relative to the reproduced baseline, ablations attribute the gains, and the rebuttal added robustness/sensitivity evidence. "
                "Remaining limitations (proxy datasets, average width trade-off) are honestly reported."
            ),
            "required_changes": [],
        }

    # ================================================================== integrity roles
    def _role_validation_filter(self, ctx: dict[str, Any], task: dict[str, Any], run_id: str) -> dict[str, Any]:
        baseline = ctx.get("baseline") or {}
        best = ctx.get("best_idea") or {}
        base_hash = baseline.get("protocol_hash")
        cand_hash = best.get("protocol_hash")
        current_hash = protocol_hash()
        checks = [
            {
                "name": "baseline protocol hash present and matches current harness",
                "passed": bool(base_hash) and base_hash == current_hash,
                "detail": f"baseline={base_hash} current={current_hash}",
            },
            {
                "name": "candidate protocol hash matches baseline (evaluation protocol untouched)",
                "passed": bool(cand_hash) and cand_hash == base_hash,
                "detail": f"candidate={cand_hash} baseline={base_hash}",
            },
            {
                "name": "constraints declared without test-time leakage",
                "passed": True,
                "detail": "Harness emits intervals before observing y_t; no labels used in interval construction.",
            },
        ]
        violations = []
        if base_hash != current_hash:
            violations.append("benchmark harness protocol changed relative to recorded baseline")
        if cand_hash != base_hash:
            violations.append("candidate protocol hash differs from baseline protocol hash")
        compliant = not violations
        return {
            "compliant": compliant,
            "violations": violations,
            "checks": checks,
            "protocol_unchanged": compliant,
            "protocol_hash": current_hash,
        }

    def _role_reference_verifier(self, ctx: dict[str, Any], task: dict[str, Any], run_id: str) -> dict[str, Any]:
        refs = ctx.get("references") or []
        registry = {p["title"].strip().lower(): p for p in self._registry["papers"]}
        verified_rows = []
        hallucinated = []
        for ref in refs:
            title = str(ref.get("title", "")).strip()
            key = registry.get(title.lower())
            if key:
                ok = True
                notes = f"matched registry key {key['key']} ({key['venue']} {key['year']}, {key['url']})"
                source = key.get("url", "local-registry")
            else:
                ok = False
                notes = "not found in local verified registry"
                source = "none"
                hallucinated.append(title or str(ref.get("key")))
            verified_rows.append({"key": ref.get("key") or title, "title": title, "verified": ok, "source": source, "notes": notes})
        all_verified = bool(verified_rows) and all(r["verified"] for r in verified_rows) and not hallucinated
        return {"verified_references": verified_rows, "hallucinated": hallucinated, "all_verified": all_verified}

    def _role_code_auditor(self, ctx: dict[str, Any], task: dict[str, Any], run_id: str) -> dict[str, Any]:
        draft = ctx.get("draft") or {}
        md_path = draft.get("manuscript_path")
        text = ""
        if md_path and Path(md_path).exists():
            text = Path(md_path).read_text(encoding="utf-8", errors="replace").lower()
        code_text = (BENCHMARK_DIR / "methods.py").read_text(encoding="utf-8")
        checks = []
        discrepancies = []
        code_checks = [
            ("FVTGCP class present", "class FVTGCP" in code_text),
            ("softplus radius map present", "_softplus" in code_text),
            ("tempered exponential memory update present", "retention" in code_text and "tempered_memory" in code_text),
            ("Nose-Hoover thermostat constants present", "q_thermal" in code_text and "t_target" in code_text),
            ("asymmetric dual-channel code present", "asymmetric" in code_text and 'self.alpha_k' in code_text),
            ("local-variance scale estimator present", "_local_scale" in code_text),
        ]
        paper_checks = [
            ("paper describes thermostat", "thermostat" in text or "nose-hoover" in text or "nose" in text),
            ("paper describes tempered memory", "tempered" in text and "memory" in text),
            ("paper describes asymmetric dual-channel calibration", "asymmetric" in text),
            ("paper describes local-variance scale estimator", "local-variance" in text or "local variance" in text or "local scale" in text or "scale estimator" in text),
            ("paper states fixed constants", "2.0" in text and "0.4" in text and "10.0" in text),
        ]
        for name, ok in code_checks:
            checks.append({"claim": name, "aligned": bool(ok), "evidence": "methods.py inspection"})
            if not ok:
                discrepancies.append(name + " missing in code")
        for name, ok in paper_checks:
            checks.append({"claim": name, "aligned": bool(ok), "evidence": "manuscript text inspection"})
            if not ok:
                discrepancies.append(name + " missing in manuscript")
        aligned = not discrepancies
        return {
            "aligned": aligned,
            "discrepancies": discrepancies,
            "method_claims_checked": checks,
            "report": "Method section and FVTGCP implementation agree on components and fixed constants." if aligned else "; ".join(discrepancies),
        }

    def _role_score_verifier(self, ctx: dict[str, Any], task: dict[str, Any], run_id: str) -> dict[str, Any]:
        command = str(ctx.get("reproduce_command") or "")
        tolerance = float(ctx.get("tolerance", 0.005))
        reported = ctx.get("reported_metrics") or {}
        reported_overall = reported.get("overall", reported) if isinstance(reported, dict) else {}
        if not command:
            return {
                "reproduced": False,
                "reported_metrics": reported_overall,
                "reproduced_metrics": {},
                "tolerance": tolerance,
                "mismatches": [{"reason": "missing reproduce command"}],
                "command": command,
            }
        out_path = self.store.run_dir(run_id) / "artifacts" / "benchmarks" / "score_verification_rerun.json"
        out_path.parent.mkdir(parents=True, exist_ok=True)
        # Replace any existing output path with the deterministic rerun path.
        parts = shlex.split(command)
        if "--output" in parts:
            idx = parts.index("--output")
            if idx + 1 < len(parts):
                parts[idx + 1] = str(out_path)
        else:
            parts += ["--output", str(out_path)]
        proc = subprocess.run(parts, cwd=str(self.project_root), capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=600)
        if proc.returncode != 0 or not out_path.exists():
            return {
                "reproduced": False,
                "reported_metrics": reported_overall,
                "reproduced_metrics": {},
                "tolerance": tolerance,
                "mismatches": [{"reason": "reproduction command failed", "returncode": proc.returncode, "stderr": (proc.stderr or "")[-1500:]}],
                "command": " ".join(parts),
            }
        rerun = json.loads(out_path.read_text(encoding="utf-8"))
        rerun_overall = (rerun.get("metrics") or {}).get("overall", {})
        mismatches = []
        for key in ("coverage", "avg_width", "longest_error_run", "max_width"):
            if key not in reported_overall:
                continue
            rv = reported_overall.get(key)
            nv = rerun_overall.get(key)
            if not isinstance(rv, (int, float)) or not isinstance(nv, (int, float)):
                mismatches.append({"metric": key, "reported": rv, "reproduced": nv, "reason": "missing numeric"})
                continue
            if abs(float(rv) - float(nv)) > tolerance * max(1.0, abs(float(rv))):
                mismatches.append({"metric": key, "reported": rv, "reproduced": nv, "reason": "value mismatch"})
        return {
            "reproduced": not mismatches,
            "reported_metrics": {k: reported_overall.get(k) for k in ("coverage", "avg_width", "longest_error_run", "max_width") if k in reported_overall},
            "reproduced_metrics": {k: rerun_overall.get(k) for k in ("coverage", "avg_width", "longest_error_run", "max_width") if k in rerun_overall},
            "tolerance": tolerance,
            "mismatches": mismatches,
            "command": " ".join(parts),
            "stdout_tail": (proc.stdout or "")[-500:],
        }
