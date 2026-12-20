from __future__ import annotations

import json
import tempfile
import unittest
from pathlib import Path

from research_copilot.adapters.mock import MockAdapter
from research_copilot.engine import Engine
from research_copilot.prompts import build_prompt
from tests.util import setup_run


class ResearchHygieneTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.root = Path(self.tmp.name)
        self.store, self.problem, _, adapter, run = setup_run(self.root, MockAdapter)
        self.eng = Engine(self.store, self.problem, adapter, run["run_id"])

    def test_saved_problem_snapshot_survives_source_updates(self):
        self.problem["research_question"] = "Unapproved replacement"
        run = self.store.load_run(self.eng.run_id)
        self.assertNotEqual(run["problem_snapshot"]["research_question"], self.problem["research_question"])

    def test_completed_task_is_reconciled_once_without_relaunch(self):
        eng = self.eng
        task = {"id": "t0001-limitations", "role": "limitation_extractor",
                "status": "completed", "result": {"data": {"limitations": []}, "summary": "complete"}}
        eng.run["active_tasks"] = [task["id"]]
        self.store.save_task(eng.run_id, task)
        self.store.save_run(eng.run)
        eng._poll_active()
        eng._poll_active()
        saved = self.store.load_run(eng.run_id)
        self.assertEqual(saved["active_tasks"], [])
        self.assertTrue(saved["state"]["limitation_extract_done"])
        lines = (self.store.run_dir(eng.run_id) / "events.jsonl").read_text().splitlines()
        self.assertEqual(sum(json.loads(row)["event"] == "task.completed" for row in lines), 1)

    def test_scores_use_coordinator_threshold_and_required_keys(self):
        eng = self.eng
        eng._on_score_verifier(
            {"context": {"tolerance": 0.01, "reported_metrics": {"accuracy": 0.9, "latency": 4.0}}},
            {"tolerance": 2.0, "reported_metrics": {"accuracy": .9}, "reproduced_metrics": {"accuracy": .6}},
        )
        check = eng.run["state"]["integrity"]["checks"]["score_verifier"]
        self.assertEqual(check["tolerance"], .01)
        self.assertEqual({i["metric"] for i in check["engine_mismatches"]}, {"accuracy", "latency"})

    def test_unverified_novelty_cannot_be_misassigned_by_order(self):
        eng = self.eng
        eng.run["config"]["adapter"] = "orca"  # exercise validation only, no worker dispatch
        eng.run["state"]["ideas"] = [{"id": "I001", "title": "A", "source": "seed"},
                                     {"id": "I002", "title": "B", "source": "seed"}]
        eng._on_novelty_checker({"id": "novelty"}, {"scores": [
            {"idea_id": "I002", "status": "verified", "novelty_score": 8, "closest_works": [
                {"doi_or_url": "https://example.org/paper", "source_locator": "Sec 3", "concrete_difference": "different loss"}
            ]},
            {"idea_id": "unknown", "title": "A", "novelty_score": 9},
        ]})
        a, b = eng._idea_by_id("I001"), eng._idea_by_id("I002")
        self.assertIsNone(a["novelty_score"])
        self.assertNotIn("seed_rank", a)
        self.assertEqual(b["novelty_score"], 8)
        self.assertEqual(b["seed_rank"], 1)

    def test_audit_repair_invalidates_other_passes_and_final_gate_is_post_audit(self):
        eng = self.eng
        eng.run["phase"] = "integrity"
        eng.run["config"]["gates"] = ["before_finalize"]
        integrity = eng.run["state"]["integrity"]
        integrity.update(stage="need_report", checks={
            "reference_verifier": {"all_verified": False},
            "code_auditor": {"aligned": True},
        })
        self.assertEqual(eng._advance_integrity(), "transition")
        self.assertEqual(integrity["stage"], "need_repair")
        self.assertEqual(integrity["checks"], {})
        self.assertIsNone(eng.run["control"]["pending_gate"])

        integrity.update(stage="done", report={"passed": True, "generated_at": "verified-current"})
        self.assertEqual(eng._advance_integrity(), "waiting_approval")
        self.assertEqual(eng.run["control"]["pending_gate"]["payload"]["audit_generated_at"], "verified-current")

    def test_large_prompt_uses_valid_json_pointer_and_no_none_worktree(self):
        task = {"role": "subset_coding", "id": "t1", "isolated": True,
                "artifacts_dir": str(self.root / "artifacts"), "context": {"trace": "测" * 30000}}
        path = self.store.result_file(self.eng.run_id, "t1")
        text = build_prompt(self.problem, self.eng.run, task, path)
        context = text.split("## Task Context", 1)[1].split("```json\n", 1)[1].split("\n```", 1)[0]
        self.assertEqual(json.loads(context)["full_context_path"], str(self.store.task_file(self.eng.run_id, "t1")))
        self.assertIn(".research-copilot-handoff.json", text)
        self.assertNotIn("at `None`", text)
