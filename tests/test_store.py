from __future__ import annotations

import tempfile
import unittest
from pathlib import Path

from research_copilot.config import build_run_config, load_problem
from research_copilot.store import RunStore
from tests.util import make_problem


class StoreTests(unittest.TestCase):
    def setUp(self) -> None:
        self._tmp = tempfile.TemporaryDirectory(prefix="st-store-")
        self.tmp = Path(self._tmp.name)
        self.problem = load_problem(make_problem(self.tmp))
        self.config = build_run_config(self.problem, adapter="mock", project_root=self.tmp)
        self.store = RunStore(self.tmp / ".research")

    def tearDown(self) -> None:
        self._tmp.cleanup()

    def test_create_load_list(self) -> None:
        run = self.store.create_run(self.problem, self.config, run_id="alpha")
        self.assertEqual(run["run_id"], "alpha")
        self.assertEqual(run["phase"], "limitations")
        self.assertEqual(run["status"], "initialized")
        self.assertTrue(self.store.run_exists("alpha"))
        with self.assertRaises(FileExistsError):
            self.store.create_run(self.problem, self.config, run_id="alpha")
        with self.assertRaises(ValueError):
            self.store.create_run(self.problem, self.config, run_id="../bad")
        self.store.create_run(self.problem, self.config, run_id="beta")
        rows = self.store.list_runs()
        self.assertEqual({r["run_id"] for r in rows}, {"alpha", "beta"})
        self.assertEqual(self.store.load_run("alpha")["problem_id"], "test-problem")
        with self.assertRaises(FileNotFoundError):
            self.store.load_run("missing")

    def test_events_append_and_tail(self) -> None:
        self.store.create_run(self.problem, self.config, run_id="ev")
        self.store.append_event("ev", {"event": "custom", "phase": "ideas", "message": "hello"})
        events = self.store.read_events("ev")
        self.assertGreaterEqual(len(events), 2)
        self.assertEqual(events[-1]["event"], "custom")
        self.assertEqual(self.store.read_events("ev", tail=1)[-1]["message"], "hello")

    def test_control_actions_and_validation(self) -> None:
        self.store.create_run(self.problem, self.config, run_id="ctl")
        with self.assertRaises(ValueError):
            self.store.apply_control("ctl", "pause_unknown")
        with self.assertRaises(ValueError):
            self.store.apply_control("ctl", "approve")
        with self.assertRaises(ValueError):
            self.store.apply_control("ctl", "reject")
        with self.assertRaises(ValueError):
            self.store.apply_control("ctl", "reassign", role="subset_coding")
        paused = self.store.apply_control("ctl", "pause", note="stop")
        self.assertTrue(paused["control"]["paused"])
        resumed = self.store.apply_control("ctl", "resume")
        self.assertFalse(resumed["control"]["paused"])
        modified = self.store.apply_control("ctl", "set_budget", key="seed_pool_size", value="5")
        self.assertEqual(modified["config"]["budgets"]["seed_pool_size"], 5)
        modified = self.store.apply_control("ctl", "set_budget", key="peer_review_threshold", value="8.5")
        self.assertEqual(modified["config"]["budgets"]["peer_review_threshold"], 8.5)
        modified = self.store.apply_control("ctl", "reassign", role="subset_coding", agent="codex", model="m1")
        self.assertEqual(modified["config"]["agents"]["subset_coding"]["agent"], "codex")
        self.assertEqual(modified["config"]["agents"]["subset_coding"]["model"], "m1")
        cleared_model = self.store.apply_control("ctl", "reassign", role="subset_coding", agent="codex", clear_model=True)
        self.assertEqual(cleared_model["config"]["agents"]["subset_coding"]["agent"], "codex")
        self.assertNotIn("model", cleared_model["config"]["agents"]["subset_coding"])
        self.assertNotIn("model", cleared_model["config"]["agent_overrides"]["subset_coding"])
        self.assertEqual(len(cleared_model["control"]["decisions"]), 6)
        cancelled = self.store.apply_control("ctl", "cancel", note="abort")
        self.assertEqual(cancelled["status"], "cancelled")
        self.assertEqual(cancelled["outcome"], "cancelled")

    def test_batch_reassign_roles(self) -> None:
        self.store.create_run(self.problem, self.config, run_id="batch")
        updated = self.store.apply_control(
            "batch",
            "reassign",
            roles=["subset_coding", "baseline_coding"],
            agent="claude",
            model="m2",
            effort="high",
        )
        for role in ("subset_coding", "baseline_coding"):
            self.assertEqual(updated["config"]["agents"][role]["agent"], "claude")
            self.assertEqual(updated["config"]["agents"][role]["model"], "m2")
            self.assertEqual(updated["config"]["agents"][role]["effort"], "high")
            self.assertEqual(updated["config"]["agent_overrides"][role]["agent"], "claude")
            self.assertEqual(updated["config"]["agent_overrides"][role]["model"], "m2")
            self.assertEqual(updated["config"]["agent_overrides"][role]["effort"], "high")
        self.assertEqual(len(updated["control"]["decisions"]), 1)
        cleared = self.store.apply_control(
            "batch",
            "reassign",
            roles=["subset_coding", "baseline_coding"],
            agent="claude",
            clear_model=True,
        )
        for role in ("subset_coding", "baseline_coding"):
            self.assertEqual(cleared["config"]["agents"][role]["agent"], "claude")
            self.assertNotIn("model", cleared["config"]["agents"][role])
            self.assertNotIn("effort", cleared["config"]["agents"][role])
            self.assertNotIn("model", cleared["config"]["agent_overrides"][role])
            self.assertNotIn("effort", cleared["config"]["agent_overrides"][role])
        self.assertEqual(len(cleared["control"]["decisions"]), 2)
        with self.assertRaises(ValueError):
            self.store.apply_control("batch", "reassign", roles=[])

    def test_gate_approve_reject(self) -> None:
        run = self.store.create_run(self.problem, self.config, run_id="gate")
        run["control"]["pending_gate"] = {"id": "after_ideas", "message": "ok?"}
        run["status"] = "waiting_approval"
        self.store.save_run(run)
        rejected = self.store.apply_control("gate", "reject", note="no")
        self.assertEqual(rejected["status"], "cancelled")
        self.assertEqual(rejected["outcome"], "rejected")
        run = self.store.create_run(self.problem, self.config, run_id="gate2")
        run["control"]["pending_gate"] = {"id": "after_ideas", "message": "ok?"}
        run["status"] = "waiting_approval"
        self.store.save_run(run)
        approved = self.store.apply_control("gate2", "approve", note="yes")
        self.assertEqual(approved["status"], "running")
        self.assertIsNone(approved["control"]["pending_gate"])
        self.assertIn("approve", approved["control"]["decisions"][-1]["action"])


if __name__ == "__main__":
    unittest.main()
