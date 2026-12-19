from __future__ import annotations

import json
import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

from scientist_two.adapters.orca import OrcaAdapter
from scientist_two.config import build_run_config, load_problem
from scientist_two.models import utcnow
from scientist_two.store import RunStore
from tests.util import make_problem

FAKE_ORCA = Path(__file__).resolve().parent / "fake_orca.py"


class OrcaAdapterTest(unittest.TestCase):
    def setUp(self) -> None:
        self._tmp = tempfile.TemporaryDirectory(prefix="st-orca-")
        self.tmp = Path(self._tmp.name)
        self.project = self.tmp / "project"
        self.project.mkdir()
        subprocess.run(["git", "init", "-q"], cwd=self.project, check=True)
        (self.project / "tracked.txt").write_text("tracked content\n", encoding="utf-8")
        subprocess.run(["git", "add", "tracked.txt"], cwd=self.project, check=True)
        (self.project / "untracked.txt").write_text("uncommitted content\n", encoding="utf-8")
        self.log_path = self.tmp / "orca-log.jsonl"
        self.worktrees = self.tmp / "worktrees"
        self._old_env = dict(os.environ)
        os.environ["FAKE_ORCA_LOG"] = str(self.log_path)
        os.environ["FAKE_ORCA_WORKTREES"] = str(self.worktrees)
        os.environ.pop("FAKE_ORCA_MODE", None)
        os.environ.pop("FAKE_ORCA_FAIL_RUNCREATE", None)
        os.environ.pop("FAKE_ORCA_WORKER_STATE", None)
        problem_path = make_problem(self.tmp)
        self.problem = load_problem(problem_path)
        self.config = build_run_config(self.problem, adapter="orca", project_root=self.project)
        self.store = RunStore(self.tmp / ".research")
        self.run = self.store.create_run(self.problem, self.config, run_id="orca-run")

    def tearDown(self) -> None:
        os.environ.clear()
        os.environ.update(self._old_env)
        self._tmp.cleanup()

    def make_adapter(self, **options):
        opts = {"orca_bin": [sys.executable, str(FAKE_ORCA)], "backend": "agent", "sync_working_tree": True}
        opts.update(options)
        return OrcaAdapter(self.store, self.project, self.problem, self.config, opts)

    def make_task(self, *, isolated: bool, role: str = "limitation_extractor", started_at: str | None = None, timeout: int = 120):
        prompt_file = self.tmp / "prompt.md"
        result_file = self.tmp / f"result-{role}-{isolated}.json"
        prompt_file.write_text(
            "Read spec; write result to the required location.\n",
            encoding="utf-8",
        )
        task = {
            "id": f"t0001-{role}",
            "role": role,
            "title": "Test task",
            "agent": "claude",
            "model": None,
            "effort": None,
            "isolated": isolated,
            "prompt_file": str(prompt_file),
            "result_file": str(result_file),
            "timeout_seconds": timeout,
            "started_at": started_at or utcnow(),
            "context": {},
        }
        from scientist_two import prompts
        from scientist_two.roles import ROLE_SPECS

        prompt_text = (
            f"You are role `{role}`. Read the full task specification at `{prompt_file}` and execute it carefully.\n"
            f"When finished you MUST write the structured JSON result to `{result_file}`."
        )
        return task, prompt_file, result_file, prompt_text

    def read_log(self) -> list[list[str]]:
        if not self.log_path.exists():
            return []
        return [json.loads(line)["argv"] for line in self.log_path.read_text(encoding="utf-8").splitlines() if line.strip()]

    def test_agent_backend_isolated_worktree_sync_launch_and_result(self) -> None:
        adapter = self.make_adapter()
        task, prompt_file, result_file, prompt_text = self.make_task(isolated=True)
        meta = adapter.start(task, self.run, prompt_text)
        self.assertEqual(meta["backend"], "agent")
        self.assertEqual(meta["outcome_kind"], "structured")
        self.assertEqual(meta["session_id"], "orca_session_id:sess-1")
        self.assertEqual(meta["workspace"]["kind"], "worktree")
        wt_path = Path(meta["workspace"]["path"])
        self.assertTrue(wt_path.is_dir())
        # Coordinator working tree (including untracked/uncommitted files) is synced into the worktree.
        self.assertEqual((wt_path / "tracked.txt").read_text(encoding="utf-8"), "tracked content\n")
        self.assertEqual((wt_path / "untracked.txt").read_text(encoding="utf-8"), "uncommitted content\n")
        self.assertTrue(prompt_file.exists())
        log = self.read_log()
        self.assertEqual(log[0][:2], ["worktree", "create"])
        self.assertIn("--name", log[0])
        self.assertEqual(log[1][:2], ["agent", "launch"])
        self.assertIn("--worktree", log[1])
        self.assertTrue(any(str(wt_path) in arg for arg in log[1]))
        self.assertIn("--agent", log[1])
        self.assertIn("claude", log[1])
        # Fake agent received the short brief and wrote the structured result file.
        task["orca"] = meta
        poll = adapter.poll(task, self.run)
        self.assertEqual(poll.state, "completed")
        self.assertEqual(poll.result["data"]["fake"], True)
        self.assertEqual(poll.result["data"]["result_file"], str(result_file))
        # describe exposes configuration.
        desc = adapter.describe()
        self.assertEqual(desc["backend"], "agent")

    def test_agent_backend_current_workspace_and_reassign_agent_id(self) -> None:
        adapter = self.make_adapter()
        task, prompt_file, result_file, prompt_text = self.make_task(isolated=False)
        task["agent"] = "codex"
        meta = adapter.start(task, self.run, prompt_text)
        self.assertEqual(meta["workspace"]["kind"], "current")
        log = self.read_log()
        self.assertEqual(len(log), 1)
        self.assertEqual(log[0][:2], ["agent", "launch"])
        idx = log[0].index("--worktree")
        self.assertEqual(log[0][idx + 1], "current")
        aidx = log[0].index("--agent")
        self.assertEqual(log[0][aidx + 1], "codex")

    def test_missing_result_fails_after_agent_done_grace(self) -> None:
        os.environ["FAKE_ORCA_MODE"] = "noresult"
        adapter = self.make_adapter(settled_grace_seconds=0.0)
        task, prompt_file, result_file, prompt_text = self.make_task(isolated=False)
        meta = adapter.start(task, self.run, prompt_text)
        task["orca"] = meta
        self.assertFalse(result_file.exists())
        first = adapter.poll(task, self.run)
        self.assertEqual(first.state, "running")
        self.assertTrue(task["orca"].get("_settled_at"))
        second = adapter.poll(task, self.run)
        self.assertEqual(second.state, "failed")
        self.assertIn("without result file", second.error or "")
        self.assertIn("fake transcript log line", second.log)

    def test_timeout_detected(self) -> None:
        adapter = self.make_adapter()
        task, prompt_file, result_file, _ = self.make_task(isolated=False, started_at="2000-01-01T00:00:00Z", timeout=1)
        poll = adapter.poll(task, self.run)
        self.assertEqual(poll.state, "failed")
        self.assertIn("timed out", poll.error or "")

    def test_orchestration_backend_lifecycle_and_stop(self) -> None:
        adapter = self.make_adapter(backend="orchestration")
        task, prompt_file, result_file, prompt_text = self.make_task(isolated=False)
        meta = adapter.start(task, self.run, prompt_text)
        self.assertEqual(meta["backend"], "orchestration")
        self.assertEqual(meta["orca_run_id"], "orun-1")
        self.assertEqual(meta["dispatch_id"], "disp-1")
        log = self.read_log()
        self.assertEqual(log[0][:2], ["orchestration", "run-create"])
        self.assertEqual(log[1][:2], ["orchestration", "worker-start"])
        self.assertIn("--spec-file", log[1])
        self.assertIn(str(prompt_file), log[1])
        self.assertIn("orun-1", log[1])
        task["orca"] = meta
        poll = adapter.poll(task, self.run)
        self.assertEqual(poll.state, "running")
        self.assertEqual(poll.raw.get("worker_status"), "running")
        adapter.stop(task, self.run, "test stop")
        log = self.read_log()
        self.assertEqual(log[-1][:2], ["orchestration", "worker-stop"])
        self.assertIn("disp-1", log[-1])
        # Worker result file appears -> completed.
        result_file.write_text(json.dumps({"status": "ok", "summary": "done", "data": {"x": 1}}), encoding="utf-8")
        poll = adapter.poll(task, self.run)
        self.assertEqual(poll.state, "completed")

    def test_orchestration_backend_falls_back_to_agent(self) -> None:
        os.environ["FAKE_ORCA_FAIL_RUNCREATE"] = "1"
        adapter = self.make_adapter(backend="orchestration")
        task, prompt_file, result_file, prompt_text = self.make_task(isolated=False)
        meta = adapter.start(task, self.run, prompt_text)
        self.assertEqual(meta["backend"], "agent")
        self.assertTrue(adapter.describe()["warnings"])
        log = self.read_log()
        self.assertEqual(log[0][:2], ["orchestration", "run-create"])
        self.assertEqual(log[-1][:2], ["agent", "launch"])


if __name__ == "__main__":
    unittest.main()
