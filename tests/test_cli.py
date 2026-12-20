from __future__ import annotations

import json
import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

from tests.util import REPO_ROOT, make_problem


def run_cli(args: list[str], research_root: Path, cwd: Path | None = None) -> subprocess.CompletedProcess[str]:
    env = os.environ.copy()
    env["RESEARCH_COPILOT_RESEARCH_ROOT"] = str(research_root)
    env["PYTHONPATH"] = str(REPO_ROOT) + os.pathsep + env.get("PYTHONPATH", "")
    return subprocess.run(
        [sys.executable, "-m", "research_copilot", *args],
        cwd=str(cwd or REPO_ROOT),
        env=env,
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
        timeout=120,
    )


class CliTests(unittest.TestCase):
    def setUp(self) -> None:
        self._tmp = tempfile.TemporaryDirectory(prefix="st-cli-")
        self.tmp = Path(self._tmp.name)
        self.problem = make_problem(
            self.tmp,
            budgets={
                "seed_pool_size": 2,
                "candidates_per_round": 2,
                "target_successful_ideas": 1,
                "max_experiment_rounds": 1,
                "max_peer_review_rounds": 1,
                "max_ablation_refinements": 0,
                "max_meta_refinements": 0,
                "max_integrity_repairs": 1,
                "max_worker_attempts": 1,
            },
        )
        self.research_root = self.tmp / ".research"

    def tearDown(self) -> None:
        self._tmp.cleanup()

    def test_init_run_status_list_events(self) -> None:
        res = run_cli(["init", "--problem", str(self.problem), "--adapter", "mock", "--run-id", "cli-run", "--project-root", str(self.tmp), "--json"], self.research_root)
        self.assertEqual(res.returncode, 0, res.stderr)
        created = json.loads(res.stdout)
        self.assertEqual(created["run_id"], "cli-run")

        res = run_cli(["run", "cli-run", "--json"], self.research_root)
        self.assertEqual(res.returncode, 0, res.stderr)
        detail = json.loads(res.stdout)
        self.assertEqual(detail["summary"]["status"], "completed")
        self.assertTrue(detail["progress"]["integrity"]["report"]["passed"])

        res = run_cli(["status", "cli-run", "--json"], self.research_root)
        self.assertEqual(res.returncode, 0, res.stderr)
        status = json.loads(res.stdout)
        self.assertEqual(status["summary"]["best_idea"], "Thermostatic dual-channel calibration")

        res = run_cli(["list", "--json"], self.research_root)
        rows = json.loads(res.stdout)
        self.assertEqual([r["run_id"] for r in rows], ["cli-run"])

        res = run_cli(["events", "cli-run", "--tail", "5", "--json"], self.research_root)
        events = json.loads(res.stdout)
        self.assertTrue(events)
        self.assertEqual(events[-1]["event"], "run.finished")

        res = run_cli(["status"], self.research_root)
        self.assertEqual(res.returncode, 0)
        self.assertIn("cli-run", res.stdout)
        self.assertIn("completed", res.stdout)

    def test_pause_resume_and_gate_approval_cli(self) -> None:
        res = run_cli(["init", "--problem", str(self.problem), "--adapter", "mock", "--run-id", "gate-cli", "--project-root", str(self.tmp), "--gate", "after_ideas"], self.research_root)
        self.assertEqual(res.returncode, 0, res.stderr)
        res = run_cli(["run", "gate-cli"], self.research_root)
        self.assertEqual(res.returncode, 0, res.stderr)
        self.assertIn("Waiting for approval", res.stdout)
        run_file = self.research_root / "runs" / "gate-cli" / "run.json"
        before = run_file.read_bytes()
        gate = json.loads(before)["control"]["pending_gate"]
        for action in ("approve", "reject"):
            res = run_cli(["control", "gate-cli", action, "--expected-gate-id", gate["id"],
                           "--expected-gate-created-at", "old-revision", "--json"], self.research_root)
            self.assertNotEqual(res.returncode, 0)
            self.assertIn("pending gate changed", res.stderr)
            self.assertEqual(run_file.read_bytes(), before)
        res = run_cli(["control", "gate-cli", "approve", "--note", "ok", "--expected-gate-id", gate["id"],
                       "--expected-gate-created-at", gate["created_at"], "--json"], self.research_root)
        self.assertEqual(res.returncode, 0, res.stderr)
        self.assertEqual(json.loads(res.stdout)["status"], "running")
        res = run_cli(["run", "gate-cli"], self.research_root)
        self.assertEqual(res.returncode, 0, res.stderr)
        detail = json.loads(run_cli(["status", "gate-cli", "--json"], self.research_root).stdout)
        self.assertEqual(detail["summary"]["status"], "completed")

        res = run_cli(["init", "--problem", str(self.problem), "--adapter", "mock", "--run-id", "pause-cli", "--project-root", str(self.tmp)], self.research_root)
        self.assertEqual(res.returncode, 0, res.stderr)
        res = run_cli(["control", "pause-cli", "pause"], self.research_root)
        self.assertEqual(res.returncode, 0, res.stderr)
        res = run_cli(["run", "pause-cli"], self.research_root)
        self.assertEqual(res.returncode, 0, res.stderr)
        self.assertIn("status=paused", res.stdout)
        res = run_cli(["control", "pause-cli", "resume"], self.research_root)
        self.assertEqual(res.returncode, 0, res.stderr)
        res = run_cli(["run", "pause-cli"], self.research_root)
        self.assertEqual(res.returncode, 0, res.stderr)
        detail = json.loads(run_cli(["status", "pause-cli", "--json"], self.research_root).stdout)
        self.assertEqual(detail["summary"]["status"], "completed")

    def test_resume_failed_run_cli(self) -> None:
        res = run_cli(["init", "--problem", str(self.problem), "--adapter", "mock", "--run-id", "resume-cli", "--project-root", str(self.tmp), "--json"], self.research_root)
        self.assertEqual(res.returncode, 0, res.stderr)
        from research_copilot.store import RunStore

        store = RunStore(self.research_root)
        run = store.load_run("resume-cli")
        run["status"] = "failed"
        run["outcome"] = "task_failed"
        run["error"] = "simulated unexpected termination"
        run["state"]["final"] = {"status": "failed", "outcome": "task_failed", "error": run["error"]}
        store.save_run(run)
        res = run_cli(["control", "resume-cli", "resume", "--json"], self.research_root)
        self.assertEqual(res.returncode, 0, res.stderr)
        summary = json.loads(res.stdout)
        self.assertEqual(summary["status"], "running")
        res = run_cli(["run", "resume-cli", "--json"], self.research_root)
        self.assertEqual(res.returncode, 0, res.stderr)
        detail = json.loads(res.stdout)
        self.assertEqual(detail["summary"]["status"], "completed")

    def test_reassign_and_doctor(self) -> None:
        res = run_cli(["init", "--problem", str(self.problem), "--adapter", "mock", "--run-id", "agent-cli", "--project-root", str(self.tmp), "--role-agent", "subset_coding=claude"], self.research_root)
        self.assertEqual(res.returncode, 0, res.stderr)
        res = run_cli(["control", "agent-cli", "reassign", "--role", "subset_coding", "--agent", "codex"], self.research_root)
        self.assertEqual(res.returncode, 0, res.stderr)
        detail = json.loads(run_cli(["status", "agent-cli", "--json"], self.research_root).stdout)
        self.assertEqual(detail["run"]["agents"]["subset_coding"]["agent"], "codex")
        res = run_cli(
            ["control", "agent-cli", "reassign", "--roles", "subset_coding,baseline_coding", "--agent", "claude", "--model", "claude-opus-5", "--effort", "high"],
            self.research_root,
        )
        self.assertEqual(res.returncode, 0, res.stderr)
        detail = json.loads(run_cli(["status", "agent-cli", "--json"], self.research_root).stdout)
        for role in ("subset_coding", "baseline_coding"):
            self.assertEqual(detail["run"]["agents"][role]["agent"], "claude")
            self.assertEqual(detail["run"]["agents"][role]["model"], "claude-opus-5")
            self.assertEqual(detail["run"]["agents"][role]["effort"], "high")
        res = run_cli(["doctor", "--json"], self.research_root)
        self.assertEqual(res.returncode, 0, res.stderr)
        info = json.loads(res.stdout)
        self.assertIn("research_copilot_version", info)
        self.assertIn("orca_bin", info)

    def test_cancel_finalizes_immediately(self) -> None:
        res = run_cli(["init", "--problem", str(self.problem), "--adapter", "mock", "--run-id", "cancel-cli", "--project-root", str(self.tmp), "--json"], self.research_root)
        self.assertEqual(res.returncode, 0, res.stderr)
        res = run_cli(["control", "cancel-cli", "cancel", "--note", "stop", "--json"], self.research_root)
        self.assertEqual(res.returncode, 0, res.stderr)
        summary = json.loads(res.stdout)
        self.assertEqual(summary["status"], "cancelled")
        final_dir = self.research_root / "runs" / "cancel-cli" / "final"
        self.assertTrue((final_dir / "report.md").exists())
        self.assertTrue((final_dir / "summary.json").exists())

    def test_invalid_run_reports_error(self) -> None:
        res = run_cli(["status", "does-not-exist"], self.research_root)
        self.assertEqual(res.returncode, 1)
        self.assertIn("error:", res.stderr)


if __name__ == "__main__":
    unittest.main()
