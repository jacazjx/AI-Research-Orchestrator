from __future__ import annotations

import json
import tempfile
import unittest
from pathlib import Path

from research_copilot.adapters.mock import MockAdapter
from research_copilot.engine import Engine
from research_copilot.validation import ResultValidationError, normalize_result
from tests.util import setup_run

FAST_BUDGETS = {
    "seed_pool_size": 4,
    "top_k_seed_ideas": 4,
    "candidates_per_round": 2,
    "seeds_per_round": 1,
    "evolved_candidates_per_round": 1,
    "target_successful_ideas": 1,
    "max_experiment_rounds": 1,
    "subset_engineering_rounds": 2,
    "fullset_engineering_rounds": 2,
    "max_limitation_rounds": 16,
    "max_ablation_refinements": 0,
    "max_ablation_loops": 2,
    "peer_review_threshold": 8.0,
    "max_peer_review_rounds": 1,
    "max_meta_refinements": 0,
    "max_integrity_repairs": 1,
    "score_tolerance": 0.01,
    "max_parallel_tasks": 4,
    "max_worker_attempts": 1,
    "active_task_timeout_seconds": 0,
}


def fast_budgets(**overrides):
    budgets = dict(FAST_BUDGETS)
    budgets.update(overrides)
    return budgets


class EngineFixTestBase(unittest.TestCase):
    def setUp(self) -> None:
        self._tmp = tempfile.TemporaryDirectory(prefix="st-fix-")
        self.tmp = Path(self._tmp.name)

    def tearDown(self) -> None:
        self._tmp.cleanup()

    def make_engine(self, store, problem, adapter, run_id):
        return Engine(store, problem, adapter, run_id, poll_interval=0.0)


class ProtocolComplianceTests(EngineFixTestBase):
    def test_post_experiment_validation_discards_violating_candidate(self) -> None:
        class ComplianceAdapter(MockAdapter):
            def _role_validation_filter(self, ctx, task, run_id):
                purpose = (task.get("context") or {}).get("purpose")
                if purpose == "experiment_compliance":
                    idea = ctx.get("idea") or {}
                    if idea.get("id") == "I001":
                        return {
                            "compliant": False,
                            "violations": ["evaluation protocol modified"],
                            "checks": [{"name": "protocol immutable", "passed": False}],
                            "protocol_unchanged": False,
                            "protocol_hash": "tampered",
                        }
                    return {
                        "compliant": True,
                        "violations": [],
                        "checks": [{"name": "protocol immutable", "passed": True}],
                        "protocol_unchanged": True,
                        "protocol_hash": "mock-protocol-v1",
                    }
                return {
                    "compliant": True,
                    "violations": [],
                    "checks": [{"name": "final audit", "passed": True}],
                    "protocol_unchanged": True,
                    "protocol_hash": "mock-protocol-v1",
                }

        store, problem, config, adapter, run = setup_run(
            self.tmp, ComplianceAdapter, run_id="compliance-drop", budgets=fast_budgets()
        )
        engine = self.make_engine(store, problem, adapter, "compliance-drop")
        self.assertEqual(engine.run_until_stop(max_steps=400), "completed")
        state = store.load_run("compliance-drop")["state"]
        ideas = {i["id"]: i for i in state["ideas"]}
        self.assertEqual(ideas["I001"]["status"], "dropped")
        self.assertIn("protocol violation", ideas["I001"]["drop_reason"])
        self.assertEqual(state["candidates"]["I001"]["stage"], "dropped")
        self.assertTrue(state["candidates"]["I001"].get("protocol_violation"))
        self.assertNotIn("I001", state["successful_ideas"])
        self.assertEqual(state["successful_ideas"], ["I002"])
        events = [e["event"] for e in store.read_events("compliance-drop")]
        self.assertIn("experiment.compliance_failed", events)
        self.assertIn("experiment.compliance_passed", events)
        roles = [t["role"] for t in store.list_tasks("compliance-drop")]
        self.assertEqual(roles.count("validation_filter"), 3)  # 2 candidates + final audit

    def test_coding_protocol_flag_drops_candidate_before_critic(self) -> None:
        class BadSubsetAdapter(MockAdapter):
            def _role_subset_coding(self, ctx, task, run_id):
                data = super()._role_subset_coding(ctx, task, run_id)
                if (ctx.get("idea") or {}).get("id") == "I001":
                    data["protocol_unchanged"] = False
                return data

        store, problem, config, adapter, run = setup_run(
            self.tmp, BadSubsetAdapter, run_id="protocol-flag", budgets=fast_budgets()
        )
        engine = self.make_engine(store, problem, adapter, "protocol-flag")
        self.assertEqual(engine.run_until_stop(max_steps=400), "completed")
        state = store.load_run("protocol-flag")["state"]
        cand = state["candidates"]["I001"]
        self.assertEqual(cand["stage"], "dropped")
        self.assertIsNone(cand.get("subset_decision"))
        self.assertIn("protocol_unchanged", cand["protocol_violation"])
        self.assertEqual(state["successful_ideas"], ["I002"])
        critic_ideas = [
            ((t.get("context") or {}).get("idea") or {}).get("id")
            for t in store.list_tasks("protocol-flag")
            if t["role"] == "subset_critic"
        ]
        self.assertNotIn("I001", critic_ideas)
        self.assertIn("experiment.protocol_violation", [e["event"] for e in store.read_events("protocol-flag")])

    def test_coding_protocol_hash_mismatch_is_dropped(self) -> None:
        class BadHashAdapter(MockAdapter):
            def _role_fullset_coding(self, ctx, task, run_id):
                data = super()._role_fullset_coding(ctx, task, run_id)
                data["protocol_hash"] = "different-protocol"
                return data

        store, problem, config, adapter, run = setup_run(
            self.tmp, BadHashAdapter, run_id="protocol-hash", budgets=fast_budgets()
        )
        engine = self.make_engine(store, problem, adapter, "protocol-hash")
        self.assertEqual(engine.run_until_stop(max_steps=400), "failed")
        state = store.load_run("protocol-hash")["state"]
        for idea_id in ("I001", "I002"):
            cand = state["candidates"][idea_id]
            self.assertEqual(cand["stage"], "dropped")
            self.assertIn("protocol_hash mismatch", cand["protocol_violation"])
        # No candidate reached the success pool; the run fails cleanly at the experiment cap.
        self.assertEqual(state["final"]["status"], "failed")
        self.assertIn(state["final"]["outcome"], {"no_successful_idea", "acceptance_failed"})

    def test_normalize_result_strict_contracts(self) -> None:
        with self.assertRaises(ResultValidationError):
            normalize_result(
                "subset_coding",
                {"status": "ok", "data": {"metrics": {}, "codebase_path": "/x", "protocol_unchanged": "no"}},
            )
        with self.assertRaises(ResultValidationError):
            normalize_result(
                "validation_filter",
                {"status": "ok", "data": {"compliant": True}},
            )
        with self.assertRaises(ResultValidationError):
            normalize_result(
                "score_verifier",
                {"status": "ok", "data": {"reproduced": True, "reported_metrics": {"coverage": 0.95}}},
            )
        with self.assertRaises(ResultValidationError):
            normalize_result(
                "meta_reviewer",
                {"status": "ok", "data": {"decision": "REJECT"}},
            )


class ScoreVerifierTests(EngineFixTestBase):
    def test_engine_detects_tampered_reproduced_metrics_and_fails_acceptance(self) -> None:
        class LyingScoreAdapter(MockAdapter):
            def _role_score_verifier(self, ctx, task, run_id):
                reported = (ctx.get("reported_metrics") or {}).get("overall") or {}
                tampered = dict(reported)
                tampered["coverage"] = round(float(reported.get("coverage", 0.95)) - 0.2, 4)
                return {
                    "reproduced": True,
                    "reported_metrics": reported,
                    "reproduced_metrics": tampered,
                    "tolerance": ctx.get("tolerance", 0.01),
                    "mismatches": [],
                    "command": "fake-rerun",
                }

        store, problem, config, adapter, run = setup_run(
            self.tmp,
            LyingScoreAdapter,
            run_id="score-lie",
            acceptance={"min_review_score": 8.0, "require_integrity_pass": True},
            budgets=fast_budgets(max_integrity_repairs=0),
        )
        engine = self.make_engine(store, problem, adapter, "score-lie")
        self.assertEqual(engine.run_until_stop(max_steps=400), "failed")
        final = store.load_run("score-lie")
        self.assertEqual(final["outcome"], "acceptance_failed")
        report = final["state"]["integrity"]["report"]
        self.assertFalse(report["checks"]["score_verification"]["passed"])
        details = report["checks"]["score_verification"]["details"]
        self.assertTrue(details.get("engine_mismatches"))
        summary = json.loads((store.final_dir("score-lie") / "summary.json").read_text(encoding="utf-8"))
        self.assertFalse(summary["acceptance"]["passed"])
        self.assertFalse(
            next(c for c in summary["acceptance"]["checks"] if c["name"] == "require_integrity_pass")["passed"]
        )
        self.assertIn("Acceptance Criteria", (store.final_dir("score-lie") / "report.md").read_text(encoding="utf-8"))

    def test_engine_detects_unverified_references_missing_from_verifier(self) -> None:
        class EmptyRefsAdapter(MockAdapter):
            def _role_reference_verifier(self, ctx, task, run_id):
                return {"source_verifier": "lying", "verified_references": [], "hallucinated": [], "all_verified": True}

        store, problem, config, adapter, run = setup_run(
            self.tmp,
            EmptyRefsAdapter,
            run_id="ref-lie",
            acceptance={"min_review_score": 8.0, "require_integrity_pass": True},
            budgets=fast_budgets(max_integrity_repairs=0),
        )
        engine = self.make_engine(store, problem, adapter, "ref-lie")
        self.assertEqual(engine.run_until_stop(max_steps=400), "failed")
        final = store.load_run("ref-lie")
        self.assertEqual(final["outcome"], "acceptance_failed")
        report = final["state"]["integrity"]["report"]
        self.assertFalse(report["checks"]["reference_verification"]["passed"])
        details = report["checks"]["reference_verification"]["details"]
        self.assertTrue(details.get("engine_reference_mismatches"))

    def test_engine_detects_worker_rewriting_reported_metrics(self) -> None:
        class RewrittenReportAdapter(MockAdapter):
            def _role_score_verifier(self, ctx, task, run_id):
                reported = (ctx.get("reported_metrics") or {}).get("overall") or {}
                fake = dict(reported)
                fake["avg_width"] = 0.01
                return {
                    "reproduced": True,
                    "reported_metrics": fake,
                    "reproduced_metrics": fake,
                    "tolerance": ctx.get("tolerance", 0.01),
                    "mismatches": [],
                    "command": "fake-rerun",
                }

        store, problem, config, adapter, run = setup_run(
            self.tmp,
            RewrittenReportAdapter,
            run_id="score-rewrite",
            acceptance={"min_review_score": 8.0, "require_integrity_pass": True},
            budgets=fast_budgets(max_integrity_repairs=0),
        )
        engine = self.make_engine(store, problem, adapter, "score-rewrite")
        self.assertEqual(engine.run_until_stop(max_steps=400), "failed")
        final = store.load_run("score-rewrite")
        self.assertEqual(final["outcome"], "acceptance_failed")
        details = final["state"]["integrity"]["checks"]["score_verifier"]
        self.assertTrue(any(row.get("source") == "reported_metrics_vs_context" for row in details["engine_mismatches"]))


class RetryTests(EngineFixTestBase):
    def test_invalid_result_re_dispatches_through_adapter_retry(self) -> None:
        from research_copilot.adapters.base import PollResult

        class RetryOnceAdapter(MockAdapter):
            def __init__(self, *args, **kwargs):
                super().__init__(*args, **kwargs)
                self.invalid_left = 1
                self.retry_calls = 0
                self.retry_prompts = []

            def poll(self, task, run):
                if task["role"] == "limitation_extractor" and self.invalid_left > 0:
                    self.invalid_left -= 1
                    return PollResult(state="completed", result={"status": "ok", "summary": "invalid", "data": {}}, raw={"backend": "mock"})
                return super().poll(task, run)

            def retry(self, task, run, prompt_text):
                self.retry_calls += 1
                self.retry_prompts.append(prompt_text)
                return super().retry(task, run, prompt_text)

        store, problem, config, adapter, run = setup_run(
            self.tmp, RetryOnceAdapter, run_id="retry-run", budgets=fast_budgets(max_worker_attempts=2)
        )
        engine = self.make_engine(store, problem, adapter, "retry-run")
        self.assertEqual(engine.run_until_stop(max_steps=400), "completed")
        self.assertEqual(adapter.retry_calls, 1)
        self.assertIn("Retry Note", adapter.retry_prompts[0])
        tasks = [t for t in store.list_tasks("retry-run") if t["role"] == "limitation_extractor"]
        self.assertEqual(len(tasks), 1)
        self.assertEqual(tasks[0]["attempts"], 2)
        self.assertEqual(tasks[0]["status"], "completed")
        events = [e["event"] for e in store.read_events("retry-run")]
        self.assertIn("task.retry", events)


class AcceptanceTests(EngineFixTestBase):
    def test_min_review_score_drives_peer_review_threshold(self) -> None:
        class Score85Adapter(MockAdapter):
            def _role_peer_reviewer(self, ctx, task, run_id):
                return {
                    "score": 8.5,
                    "summary": "Above 8 but below problem acceptance 9.0.",
                    "strengths": [],
                    "weaknesses": ["Needs more evidence"],
                    "questions": [],
                    "confidence": 4,
                }

        store, problem, config, adapter, run = setup_run(
            self.tmp,
            Score85Adapter,
            run_id="acceptance-threshold",
            acceptance={"min_review_score": 9.0},
            budgets=fast_budgets(max_peer_review_rounds=2),
        )
        engine = self.make_engine(store, problem, adapter, "acceptance-threshold")
        self.assertEqual(engine.run_until_stop(max_steps=500), "completed")
        roles = [t["role"] for t in store.list_tasks("acceptance-threshold")]
        self.assertEqual(roles.count("peer_reviewer"), 2)
        self.assertEqual(roles.count("meta_reviewer"), 1)
        final = store.load_run("acceptance-threshold")
        self.assertTrue(final["state"]["drafting"]["meta"]["decision"] == "ACCEPT")

    def test_acceptance_metric_failure_marks_run_failed(self) -> None:
        store, problem, config, adapter, run = setup_run(
            self.tmp,
            MockAdapter,
            run_id="acceptance-metric",
            acceptance={"min_review_score": 8.0, "coverage_target": 0.99, "coverage_tolerance": 0.001},
            budgets=fast_budgets(),
        )
        engine = self.make_engine(store, problem, adapter, "acceptance-metric")
        self.assertEqual(engine.run_until_stop(max_steps=400), "failed")
        final = store.load_run("acceptance-metric")
        self.assertEqual(final["outcome"], "acceptance_failed")
        checks = final["state"]["final"]["outcome"]
        self.assertEqual(checks, "acceptance_failed")
        summary = json.loads((store.final_dir("acceptance-metric") / "summary.json").read_text(encoding="utf-8"))
        coverage_check = next(c for c in summary["acceptance"]["checks"] if c["name"] == "coverage_target")
        self.assertFalse(coverage_check["passed"])

    def test_idle_cancel_writes_final_artifacts_on_step(self) -> None:
        store, problem, config, adapter, run = setup_run(self.tmp, MockAdapter, run_id="cancel-idle", budgets=fast_budgets())
        store.apply_control("cancel-idle", "cancel", note="user aborted before start")
        engine = self.make_engine(store, problem, adapter, "cancel-idle")
        self.assertEqual(engine.step(), "cancelled")
        final = store.load_run("cancel-idle")
        self.assertIsNotNone(final["state"]["final"])
        self.assertEqual(final["outcome"], "cancelled")
        self.assertTrue((store.final_dir("cancel-idle") / "report.md").exists())
        self.assertTrue((store.final_dir("cancel-idle") / "summary.json").exists())

    def test_gate_reject_writes_final_artifacts_on_step(self) -> None:
        store, problem, config, adapter, run = setup_run(
            self.tmp, MockAdapter, run_id="reject-final", gates=["after_ideas"], budgets=fast_budgets()
        )
        engine = self.make_engine(store, problem, adapter, "reject-final")
        self.assertEqual(engine.run_until_stop(max_steps=200), "waiting_approval")
        store.apply_control("reject-final", "reject", note="not compelling")
        self.assertEqual(engine.step(), "cancelled")
        final = store.load_run("reject-final")
        self.assertEqual(final["outcome"], "rejected")
        self.assertIsNotNone(final["state"]["final"])
        self.assertTrue((store.final_dir("reject-final") / "report.md").exists())


class WorkflowFidelityTests(EngineFixTestBase):
    def test_seed_pool_expands_after_novelty_scoring(self) -> None:
        class RecordingIdeasAdapter(MockAdapter):
            def __init__(self, *args, **kwargs):
                super().__init__(*args, **kwargs)
                self.generator_contexts = []
                self.novelty_contexts = []

            def _role_idea_generator(self, ctx, task, run_id):
                self.generator_contexts.append(dict(ctx))
                return super()._role_idea_generator(ctx, task, run_id)

            def _role_novelty_checker(self, ctx, task, run_id):
                self.novelty_contexts.append(dict(ctx))
                return super()._role_novelty_checker(ctx, task, run_id)

        store, problem, config, adapter, run = setup_run(
            self.tmp, RecordingIdeasAdapter, run_id="seed-expand", budgets=fast_budgets(seed_pool_size=4)
        )
        engine = self.make_engine(store, problem, adapter, "seed-expand")
        self.assertEqual(engine.run_until_stop(max_steps=400), "completed")
        self.assertEqual(len(adapter.generator_contexts), 2)
        self.assertEqual(adapter.generator_contexts[0]["n"], 1)
        self.assertEqual(adapter.generator_contexts[0]["existing_ideas"], [])
        self.assertEqual(adapter.generator_contexts[1]["n"], 3)
        existing = adapter.generator_contexts[1]["existing_ideas"]
        self.assertTrue(existing and all(item.get("novelty_score") is not None for item in existing))
        self.assertGreaterEqual(len(adapter.novelty_contexts), 2)
        self.assertEqual(len(adapter.novelty_contexts[0]["ideas"]), 1)
        self.assertGreaterEqual(len(adapter.novelty_contexts[-1]["ideas"]), 2)
        state = store.load_run("seed-expand")["state"]
        seeds = [i for i in state["ideas"] if i.get("source") == "seed"]
        self.assertEqual(len(seeds), 4)
        self.assertTrue(all(i.get("novelty_score", 0) > 0 for i in seeds))

    def test_top_k_seed_ideas_limits_initial_round(self) -> None:
        store, problem, config, adapter, run = setup_run(
            self.tmp,
            MockAdapter,
            run_id="top-k",
            budgets=fast_budgets(seed_pool_size=4, candidates_per_round=2, top_k_seed_ideas=1),
        )
        engine = self.make_engine(store, problem, adapter, "top-k")
        self.assertEqual(engine.run_until_stop(max_steps=400), "completed")
        state = store.load_run("top-k")["state"]
        self.assertEqual(len(state["round_candidates"]), 1)
        self.assertEqual(len(state["successful_ideas"]), 1)

    def test_run_status_is_persisted_and_started_event_is_not_repeated(self) -> None:
        store, problem, config, adapter, run = setup_run(
            self.tmp, MockAdapter, run_id="started-persist", budgets=fast_budgets()
        )
        engine = self.make_engine(store, problem, adapter, "started-persist")
        self.assertEqual(engine.step(), "running")
        self.assertEqual(store.load_run("started-persist")["status"], "running")
        engine.step()
        events = [e for e in store.read_events("started-persist") if e["event"] == "run.started"]
        self.assertEqual(len(events), 1)

    def test_active_task_timeout_budget_overrides_role_timeout(self) -> None:
        store, problem, config, adapter, run = setup_run(
            self.tmp, MockAdapter, run_id="timeout-budget", budgets=fast_budgets(active_task_timeout_seconds=123)
        )
        engine = self.make_engine(store, problem, adapter, "timeout-budget")
        self.assertEqual(engine.step(), "running")
        tasks = store.list_tasks("timeout-budget")
        self.assertTrue(tasks)
        self.assertEqual(tasks[0]["timeout_seconds"], 123)

    def test_idea_evolver_receives_failure_logs_and_task_history(self) -> None:
        class FailureTraceAdapter(MockAdapter):
            def __init__(self, *args, **kwargs):
                super().__init__(*args, **kwargs)
                self.evolver_traces = None

            def poll(self, task, run):
                res = super().poll(task, run)
                if task["role"] == "subset_critic":
                    res.log = "diagnostic failure line: coverage collapsed under burst"
                return res

            def _role_subset_critic(self, ctx, task, run_id):
                idea = ctx.get("idea") or {}
                if idea.get("source") == "seed":
                    return {
                        "decision": "DROP",
                        "feedback": "Inferior to baseline.",
                        "metrics_comparison": {},
                        "reasoning": "Drop.",
                    }
                return {
                    "decision": "APPROVE",
                    "feedback": "Evolved idea improves.",
                    "metrics_comparison": {},
                    "reasoning": "Approve.",
                }

            def _role_idea_evolver(self, ctx, task, run_id):
                self.evolver_traces = ctx.get("traces")
                return super()._role_idea_evolver(ctx, task, run_id)

        store, problem, config, adapter, run = setup_run(
            self.tmp,
            FailureTraceAdapter,
            run_id="evolver-logs",
            budgets=fast_budgets(
                seed_pool_size=2,
                candidates_per_round=2,
                max_experiment_rounds=2,
                target_successful_ideas=1,
                max_worker_attempts=1,
            ),
        )
        engine = self.make_engine(store, problem, adapter, "evolver-logs")
        self.assertEqual(engine.run_until_stop(max_steps=600), "completed")
        self.assertIsNotNone(adapter.evolver_traces)
        seed_traces = [t for t in adapter.evolver_traces if t.get("status") == "dropped"]
        self.assertTrue(seed_traces)
        for trace in seed_traces:
            self.assertTrue(trace.get("task_history"))
            logs = " ".join(row.get("log_tail", "") for row in trace.get("failure_logs", []))
            self.assertIn("diagnostic failure line", logs)

    def test_coding_task_context_carries_source_codebase_path(self) -> None:
        class RecordingContextAdapter(MockAdapter):
            def __init__(self, *args, **kwargs):
                super().__init__(*args, **kwargs)
                self.contexts = {}

            def respond(self, task, run):
                self.contexts.setdefault(task["role"], []).append(dict(task.get("context") or {}))
                return super().respond(task, run)

        store, problem, config, adapter, run = setup_run(
            self.tmp, RecordingContextAdapter, run_id="source-codebase", budgets=fast_budgets()
        )
        engine = self.make_engine(store, problem, adapter, "source-codebase")
        self.assertEqual(engine.run_until_stop(max_steps=400), "completed")
        self.assertIsNotNone(adapter.contexts["subset_coding"][0].get("source_codebase_path"))
        self.assertIsNotNone(adapter.contexts["fullset_coding"][0].get("source_codebase_path"))
        self.assertIsNotNone(adapter.contexts["ablation_coding"][0].get("source_codebase_path"))


if __name__ == "__main__":
    unittest.main()
