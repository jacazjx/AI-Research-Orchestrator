from __future__ import annotations

import json
import tempfile
import unittest
from pathlib import Path

from research_copilot.adapters.mock import MockAdapter, mock_metrics
from research_copilot.engine import Engine
from research_copilot.store import RunStore, read_run_detail, summarize_run
from tests.util import setup_run


class EngineTestBase(unittest.TestCase):
    def setUp(self) -> None:
        self._tmp = tempfile.TemporaryDirectory(prefix="st-test-")
        self.tmp = Path(self._tmp.name)

    def tearDown(self) -> None:
        self._tmp.cleanup()

    def make_engine(self, adapter, *, poll_interval: float = 0.0) -> Engine:
        return Engine(adapter.store, adapter.problem, adapter, adapter.run["run_id"], poll_interval=poll_interval)


class FullPipelineTests(EngineTestBase):
    def test_full_pipeline_mock(self) -> None:
        store, problem, config, adapter, run = setup_run(self.tmp, MockAdapter, run_id="full-run")
        engine = self.make_engine(adapter)
        final = engine.run_until_stop(max_steps=300)
        self.assertEqual(final, "completed")
        saved = store.load_run("full-run")
        self.assertEqual(saved["status"], "completed")
        self.assertEqual(saved["outcome"], "completed")
        self.assertEqual(saved["phase"], "completed")
        state = saved["state"]
        self.assertGreaterEqual(len(state["limitations"]), 3)
        self.assertTrue(state["limitations_sufficient"])
        self.assertGreaterEqual(len(state["ideas"]), 2)
        self.assertEqual(len(state["successful_ideas"]), 2)
        self.assertIsNotNone(state["best_idea"])
        self.assertEqual(state["best_idea"]["title"], "Thermostatic dual-channel calibration")
        self.assertEqual(len(state["ablation"]["results"]), 3)
        self.assertTrue(state["drafting"]["reviews"])
        self.assertEqual(state["drafting"]["meta"]["decision"], "ACCEPT")
        self.assertTrue(state["integrity"]["report"]["passed"])
        self.assertEqual(state["integrity"]["report"]["passed_count"], 4)
        self.assertTrue((store.final_dir("full-run") / "report.md").exists())
        self.assertTrue((store.final_dir("full-run") / "summary.json").exists())
        self.assertTrue((store.final_dir("full-run") / "paper.md").exists())
        self.assertTrue((store.final_dir("full-run") / "integrity_report.json").exists())
        # Every completed task has a prompt, a result file, and completed status.
        tasks = store.list_tasks("full-run")
        self.assertGreater(len(tasks), 15)
        for task in tasks:
            self.assertEqual(task["status"], "completed", task["id"])
            self.assertTrue(Path(task["prompt_file"]).exists())
            self.assertTrue(Path(task["result_file"]).exists())
        events = [e["event"] for e in store.read_events("full-run")]
        for needle in ("run.created", "limitations.extracted", "ideas.ranked", "baseline.reproduced", "idea.selected", "ablation.completed", "review.completed", "meta.completed", "integrity.reported", "run.finished"):
            self.assertIn(needle, events, needle)
        # Final report mentions the selected idea and audit.
        report = (store.final_dir("full-run") / "report.md").read_text(encoding="utf-8")
        self.assertIn("Thermostatic dual-channel calibration", report)
        self.assertIn("CoE Integrity Audit", report)

    def test_resumable_with_fresh_engine_each_step(self) -> None:
        store, problem, config, adapter, run = setup_run(self.tmp, MockAdapter, run_id="resume-run")
        status = "initialized"
        for _ in range(200):
            fresh_adapter = MockAdapter(store, self.tmp, problem, config)
            engine = Engine(store, problem, fresh_adapter, "resume-run", poll_interval=0.0)
            status = engine.step()
            if status in {"completed", "failed", "cancelled", "paused", "waiting_approval"}:
                break
        self.assertEqual(status, "completed")
        saved = store.load_run("resume-run")
        self.assertEqual(saved["status"], "completed")
        self.assertTrue(saved["state"]["final"]["report_path"])

    def test_pause_resume_before_dispatch(self) -> None:
        store, problem, config, adapter, run = setup_run(self.tmp, MockAdapter, run_id="pause-run")
        paused = store.apply_control("pause-run", "pause")
        self.assertEqual(paused["status"], "paused")
        engine = self.make_engine(adapter)
        self.assertEqual(engine.run_until_stop(max_steps=20), "paused")
        saved = store.load_run("pause-run")
        self.assertEqual(saved["active_tasks"], [])
        self.assertEqual(saved["task_ids"], [])
        store.apply_control("pause-run", "resume")
        self.assertEqual(engine.run_until_stop(max_steps=300), "completed")

    def test_cancel_with_active_task_stops_and_finalizes(self) -> None:
        store, problem, config, adapter, run = setup_run(self.tmp, MockAdapter, run_id="cancel-run")
        engine = self.make_engine(adapter)
        status = engine.step()
        self.assertEqual(status, "running")
        saved = store.load_run("cancel-run")
        self.assertEqual(len(saved["active_tasks"]), 1)
        task_id = saved["active_tasks"][0]
        cancelling = store.apply_control("cancel-run", "cancel", note="user aborted")
        self.assertEqual(cancelling["status"], "cancelling")
        self.assertEqual(engine.step(), "cancelled")
        final = store.load_run("cancel-run")
        self.assertEqual(final["status"], "cancelled")
        self.assertEqual(final["outcome"], "cancelled")
        self.assertEqual(final["active_tasks"], [])
        task = store.load_task("cancel-run", task_id)
        self.assertEqual(task["status"], "cancelled")
        self.assertTrue(final["state"]["final"]["report_path"])


class ManualResumeTests(EngineTestBase):
    def _make_failed_run(self, run_id: str, *, with_result: bool):
        store, problem, config, adapter, run = setup_run(self.tmp, MockAdapter, run_id=run_id)
        engine = self.make_engine(adapter)
        self.assertEqual(engine.step(), "running")
        run = store.load_run(run_id)
        task_id = run["active_tasks"][0]
        task = store.load_task(run_id, task_id)
        if with_result:
            store.write_result(run_id, task_id, adapter.respond(task, run))
        task["status"] = "failed"
        task["error"] = "simulated worker failure"
        task["finished_at"] = "2026-12-19T16:18:12Z"
        store.save_task(run_id, task)
        run["active_tasks"].remove(task_id)
        engine._finalize_run("failed", outcome="task_failed", error=f"{task['role']} ({task_id}): simulated worker failure")
        self.assertEqual(store.load_run(run_id)["status"], "failed")
        return store, engine, task_id

    def test_resume_consumes_late_result_file_and_finishes(self) -> None:
        store, engine, task_id = self._make_failed_run("resume-result", with_result=True)
        self.assertEqual(engine.resume_after_stop(), "running")
        run = store.load_run("resume-result")
        self.assertEqual(run["status"], "running")
        self.assertNotIn("final", run["state"])
        self.assertIsNone(run["error"])
        self.assertIn(task_id, run["active_tasks"])
        task = store.load_task("resume-result", task_id)
        self.assertEqual(task["status"], "running")
        self.assertEqual(task["resumed_action"], "result_pending")
        self.assertEqual(task["resume_count"], 1)
        self.assertIn(task_id, run["control"]["decisions"][-1]["recovered_tasks"])
        events = [e["event"] for e in store.read_events("resume-result")]
        self.assertIn("task.resumed", events)
        self.assertIn("run.resumed", events)
        # Next steps consume the existing result and finish the full pipeline.
        self.assertEqual(engine.run_until_stop(max_steps=300), "completed")

    def test_resume_redispatches_failed_task_without_result(self) -> None:
        store, engine, task_id = self._make_failed_run("resume-retry", with_result=False)
        self.assertEqual(engine.resume_after_stop(), "running")
        task = store.load_task("resume-retry", task_id)
        self.assertEqual(task["status"], "running")
        self.assertEqual(task["resumed_action"], "redispatched")
        self.assertEqual((task.get("orca") or {}).get("backend"), "mock")
        run = store.load_run("resume-retry")
        self.assertIn(task_id, run["active_tasks"])
        self.assertEqual(engine.run_until_stop(max_steps=300), "completed")

    def test_resume_cancelled_run_redispatches_cancelled_tasks(self) -> None:
        store, problem, config, adapter, run = setup_run(self.tmp, MockAdapter, run_id="resume-cancel")
        engine = self.make_engine(adapter)
        self.assertEqual(engine.step(), "running")
        run = store.load_run("resume-cancel")
        task_id = run["active_tasks"][0]
        store.apply_control("resume-cancel", "cancel", note="accidental")
        self.assertEqual(engine.step(), "cancelled")
        self.assertEqual(store.load_task("resume-cancel", task_id)["status"], "cancelled")
        self.assertEqual(engine.resume_after_stop(), "running")
        saved = store.load_run("resume-cancel")
        self.assertEqual(saved["status"], "running")
        self.assertFalse(saved["control"]["cancel_requested"])
        self.assertIn(task_id, saved["active_tasks"])
        self.assertEqual(store.load_task("resume-cancel", task_id)["status"], "running")
        self.assertEqual(engine.run_until_stop(max_steps=300), "completed")

    def test_resume_rejects_non_terminal_run(self) -> None:
        store, problem, config, adapter, run = setup_run(self.tmp, MockAdapter, run_id="resume-invalid")
        engine = self.make_engine(adapter)
        self.assertEqual(engine.step(), "running")
        with self.assertRaises(ValueError):
            engine.resume_after_stop()


class GateAndControlTests(EngineTestBase):
    def test_gate_approval_flow(self) -> None:
        store, problem, config, adapter, run = setup_run(
            self.tmp, MockAdapter, run_id="gate-run", gates=["after_ideas"]
        )
        engine = self.make_engine(adapter)
        status = engine.run_until_stop(max_steps=100)
        self.assertEqual(status, "waiting_approval")
        saved = store.load_run("gate-run")
        gate = saved["control"]["pending_gate"]
        self.assertEqual(gate["id"], "after_ideas")
        self.assertEqual(saved["status"], "waiting_approval")
        self.assertEqual(saved["active_tasks"], [])
        task_count = len(saved["task_ids"])
        # Stepping while gated must not dispatch more tasks.
        self.assertEqual(engine.step(), "waiting_approval")
        self.assertEqual(len(store.load_run("gate-run")["task_ids"]), task_count)
        store.apply_control("gate-run", "approve", note="looks good")
        self.assertEqual(engine.run_until_stop(max_steps=300), "completed")
        final = store.load_run("gate-run")
        self.assertEqual(final["status"], "completed")
        decisions = final["control"]["decisions"]
        self.assertTrue(any(d["action"] == "approve" for d in decisions))

    def test_gate_rejection_cancels(self) -> None:
        store, problem, config, adapter, run = setup_run(
            self.tmp, MockAdapter, run_id="reject-run", gates=["after_ideas"]
        )
        engine = self.make_engine(adapter)
        self.assertEqual(engine.run_until_stop(max_steps=100), "waiting_approval")
        rejected = store.apply_control("reject-run", "reject", note="not promising")
        self.assertEqual(rejected["status"], "cancelled")
        self.assertEqual(rejected["outcome"], "rejected")
        self.assertEqual(store.load_run("reject-run")["control"]["pending_gate"], None)
        self.assertEqual(engine.step(), "cancelled")

    def test_reassign_role_agent(self) -> None:
        store, problem, config, adapter, run = setup_run(self.tmp, MockAdapter, run_id="reassign-run")
        store.apply_control("reassign-run", "reassign", role="subset_coding", agent="codex")
        store.apply_control("reassign-run", "reassign", role="baseline_coding", agent="cursor")
        engine = self.make_engine(adapter)
        self.assertEqual(engine.run_until_stop(max_steps=300), "completed")
        tasks = store.list_tasks("reassign-run")
        by_role: dict[str, list[dict]] = {}
        for t in tasks:
            by_role.setdefault(t["role"], []).append(t)
        self.assertTrue(all(t["agent"] == "codex" for t in by_role["subset_coding"]))
        self.assertTrue(all(t["agent"] == "cursor" for t in by_role["baseline_coding"]))
        # Default agent from problem spec for unmodified roles.
        self.assertTrue(all(t["agent"] == "antigravity" for t in by_role["limitation_extractor"]))
        # peer_reviewer was configured to codex in the problem spec.
        self.assertTrue(all(t["agent"] == "codex" for t in by_role["peer_reviewer"]))


class RefineDropAdapter(MockAdapter):
    def _role_subset_critic(self, ctx, task, run_id):
        idea = ctx.get("idea") or {}
        if "thermostatic" in str(idea.get("title", "")).lower():
            if int(ctx.get("engineering_round", 0)) == 0:
                return {
                    "decision": "REFINE",
                    "feedback": "Try one engineering round before pruning.",
                    "metrics_comparison": {},
                    "reasoning": "Needs tuning.",
                }
            return {
                "decision": "DROP",
                "feedback": "Still not good enough after engineering.",
                "metrics_comparison": {},
                "reasoning": "Pruned after budget.",
            }
        return {
            "decision": "APPROVE",
            "feedback": "Consistent improvement.",
            "metrics_comparison": {},
            "reasoning": "Approved.",
        }


class NoSuccessAdapter(MockAdapter):
    def _role_subset_critic(self, ctx, task, run_id):
        return {
            "decision": "DROP",
            "feedback": "Inferior to baseline.",
            "metrics_comparison": {},
            "reasoning": "Drop.",
        }


class ExperimentTests(EngineTestBase):
    def test_refine_then_drop_and_select_other_idea(self) -> None:
        store, problem, config, adapter, run = setup_run(
            self.tmp,
            RefineDropAdapter,
            run_id="refine-run",
            budgets={
                "seed_pool_size": 4,
                "candidates_per_round": 2,
                "target_successful_ideas": 1,
                "max_experiment_rounds": 1,
                "subset_engineering_rounds": 2,
                "max_peer_review_rounds": 1,
                "max_ablation_refinements": 0,
                "max_meta_refinements": 0,
            },
        )
        engine = self.make_engine(adapter)
        self.assertEqual(engine.run_until_stop(max_steps=300), "completed")
        saved = store.load_run("refine-run")
        state = saved["state"]
        ideas = {i["title"]: i for i in state["ideas"]}
        thermostatic = next(v for k, v in ideas.items() if "thermostatic" in k.lower())
        self.assertEqual(thermostatic["status"], "dropped")
        cand = state["candidates"][thermostatic["id"]]
        self.assertEqual(cand["subset_eng_rounds"], 1)
        self.assertEqual(cand["subset_decision"], "DROP")
        self.assertEqual(len(state["successful_ideas"]), 1)
        self.assertNotEqual(state["best_idea"]["title"], thermostatic["title"])
        tasks = store.list_tasks("refine-run")
        roles = [t["role"] for t in tasks]
        self.assertIn("subset_engineering", roles)
        self.assertGreaterEqual(roles.count("subset_critic"), 3)

    def test_no_successful_idea_fails_cleanly(self) -> None:
        store, problem, config, adapter, run = setup_run(
            self.tmp,
            NoSuccessAdapter,
            run_id="nosuccess-run",
            budgets={
                "seed_pool_size": 2,
                "candidates_per_round": 2,
                "target_successful_ideas": 1,
                "max_experiment_rounds": 1,
                "max_peer_review_rounds": 1,
                "max_ablation_refinements": 0,
                "max_meta_refinements": 0,
            },
        )
        engine = self.make_engine(adapter)
        self.assertEqual(engine.run_until_stop(max_steps=200), "failed")
        saved = store.load_run("nosuccess-run")
        self.assertEqual(saved["status"], "failed")
        self.assertEqual(saved["outcome"], "no_successful_idea")
        self.assertTrue(saved["state"]["final"]["report_path"])
        self.assertIn("no_successful_idea", saved["state"]["final"]["outcome"])


class RepairAdapter(MockAdapter):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, **kwargs)
        self.validation_calls = 0
        self.repair_results = []

    def _role_validation_filter(self, ctx, task, run_id):
        if (task.get("context") or {}).get("purpose") == "experiment_compliance":
            return {
                "compliant": True,
                "violations": [],
                "checks": [{"name": "evaluation protocol unchanged", "passed": True}],
                "protocol_unchanged": True,
                "protocol_hash": "mock-protocol-v1",
            }
        self.validation_calls += 1
        if self.validation_calls == 1:
            return {
                "compliant": False,
                "violations": ["changed the evaluation metric"],
                "checks": [{"name": "metric file immutable", "passed": False, "detail": "modified metrics.py"}],
                "protocol_unchanged": False,
            }
        return {"compliant": True, "violations": [], "checks": [{"name": "metric file immutable", "passed": True}], "protocol_unchanged": True}

    def _role_fullset_engineering(self, ctx, task, run_id):
        if (task.get("context") or {}).get("purpose") == "integrity_repair":
            self.repair_results.append(ctx.get("feedback"))
            return {
                "full_metrics": mock_metrics(0.79, 0.951, 3),
                "codebase_path": str(self.store.run_dir(run_id) / "artifacts" / "repaired_code"),
                "run_command": "python -m repaired",
                "reproduce_command": "python -m repaired --full",
                "changed_files": ["method.py"],
                "protocol_unchanged": True,
                "protocol_hash": "mock-protocol-v1",
                "notes": "Reverted protocol change and fixed reproduction.",
            }
        return super()._role_fullset_engineering(ctx, task, run_id)


class IntegrityRepairTests(EngineTestBase):
    def test_integrity_failure_triggers_repair_and_recheck(self) -> None:
        store, problem, config, adapter, run = setup_run(self.tmp, RepairAdapter, run_id="repair-run")
        engine = self.make_engine(adapter)
        self.assertEqual(engine.run_until_stop(max_steps=400), "completed")
        self.assertEqual(adapter.validation_calls, 2)
        self.assertEqual(len(adapter.repair_results), 1)
        self.assertIn("changed the evaluation metric", adapter.repair_results[0])
        saved = store.load_run("repair-run")
        ig = saved["state"]["integrity"]
        self.assertEqual(ig["repairs"], 1)
        self.assertTrue(ig["report"]["passed"])
        self.assertEqual(ig["report"]["passed_count"], 4)
        roles = [t["role"] for t in store.list_tasks("repair-run")]
        self.assertEqual(roles.count("fullset_engineering"), 1)  # only the integrity repair task
        self.assertGreaterEqual(roles.count("validation_filter"), 2)
        self.assertTrue(any("integrity.repair" == e["event"] for e in store.read_events("repair-run")))


class MetaRefineAdapter(MockAdapter):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, **kwargs)
        self.meta_calls = 0
        self.review_calls = 0

    def _role_peer_reviewer(self, ctx, task, run_id):
        self.review_calls += 1
        round_no = int(ctx.get("review_round", 0))
        return {
            "score": 6.5 if round_no == 0 else 7.5,
            "summary": "Below acceptance bar.",
            "strengths": ["Good setup"],
            "weaknesses": ["Core weakness not fixed"],
            "questions": ["Can the core idea be improved?"],
            "confidence": 4,
        }

    def _role_meta_reviewer(self, ctx, task, run_id):
        self.meta_calls += 1
        if self.meta_calls == 1:
            return {
                "decision": "REFINE",
                "score": 5.0,
                "meta_critique": "Refine the core hypothesis to strengthen the contribution.",
                "required_changes": ["improve idea"],
            }
        return {
            "decision": "ACCEPT",
            "score": 8.5,
            "meta_critique": "Refined idea meets the bar.",
            "required_changes": [],
        }


class MetaRefinementTests(EngineTestBase):
    def test_review_rebuttal_meta_refine_triggers_idea_refinement_cycle(self) -> None:
        store, problem, config, adapter, run = setup_run(
            self.tmp,
            MetaRefineAdapter,
            run_id="meta-run",
            budgets={
                "seed_pool_size": 4,
                "candidates_per_round": 2,
                "target_successful_ideas": 1,
                "max_experiment_rounds": 1,
                "max_peer_review_rounds": 2,
                "max_meta_refinements": 1,
                "max_ablation_refinements": 0,
                "max_ablation_loops": 2,
                "peer_review_threshold": 8.0,
                "max_integrity_repairs": 1,
            },
        )
        engine = self.make_engine(adapter)
        self.assertEqual(engine.run_until_stop(max_steps=500), "completed")
        self.assertEqual(adapter.meta_calls, 2)
        saved = store.load_run("meta-run")
        state = saved["state"]
        self.assertEqual(state["drafting"]["meta_refinements"], 1)
        self.assertEqual(state["drafting"]["meta"]["decision"], "ACCEPT")
        self.assertTrue(state["integrity"]["report"]["passed"])
        events = [e["event"] for e in store.read_events("meta-run")]
        self.assertIn("rebuttal.planned", events)
        self.assertIn("rebuttal.completed", events)
        self.assertIn("draft.enhanced", events)
        self.assertIn("meta.refined", events)
        roles = [t["role"] for t in store.list_tasks("meta-run")]
        self.assertGreaterEqual(roles.count("rebuttal_planner"), 2)
        self.assertGreaterEqual(roles.count("paper_enhancer"), 2)
        self.assertGreaterEqual(roles.count("ablation_planner"), 2)
        self.assertGreaterEqual(roles.count("initial_drafter"), 2)
        self.assertGreaterEqual(roles.count("meta_reviewer"), 2)
        # First review scored below threshold, rebuttal ran, second review also below threshold -> meta.
        reviews = state["drafting"]["reviews"]
        self.assertTrue(all(r["score"] < 8.0 for r in reviews))
        self.assertEqual(len(reviews), 2)


class DetailTests(EngineTestBase):
    def test_detail_payload_shape(self) -> None:
        store, problem, config, adapter, run = setup_run(self.tmp, MockAdapter, run_id="detail-run")
        engine = self.make_engine(adapter)
        self.assertEqual(engine.run_until_stop(max_steps=300), "completed")
        detail = read_run_detail(store, "detail-run")
        for key in ("summary", "run", "progress", "tasks", "events"):
            self.assertIn(key, detail)
        self.assertEqual(detail["summary"]["status"], "completed")
        self.assertEqual(detail["run"]["adapter"], "mock")
        self.assertTrue(detail["progress"]["integrity"]["report"]["passed"])
        self.assertTrue(detail["tasks"])
        self.assertTrue(detail["events"])
        self.assertEqual(detail["summary"]["integrity_passed"], True)
        summary = summarize_run(store.load_run("detail-run"))
        self.assertEqual(summary["best_idea"], "Thermostatic dual-channel calibration")


if __name__ == "__main__":
    unittest.main()
