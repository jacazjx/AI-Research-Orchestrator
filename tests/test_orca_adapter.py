from __future__ import annotations

import json
import os
import subprocess
import sys
import tempfile
import time
import unittest
from pathlib import Path

from research_copilot.adapters.orca import OrcaAdapter
from research_copilot.config import build_run_config, load_problem
from research_copilot.models import utcnow
from research_copilot.store import RunStore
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
        for key in (
            "FAKE_ORCA_LAUNCH_SURFACE",
            "FAKE_ORCA_TERMINAL_STATUS",
            "FAKE_ORCA_AGENT_STATE",
            "FAKE_ORCA_CONTINUATION_SEARCH",
            "FAKE_ORCA_CONTINUATION_STATE",
            "FAKE_ORCA_CONTINUATION_AGENT",
            "FAKE_ORCA_READ_TEXT",
        ):
            os.environ.pop(key, None)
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
        from research_copilot import prompts
        from research_copilot.roles import ROLE_SPECS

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
        # Tracked inputs are synced; unlisted scratch files are not.
        self.assertEqual((wt_path / "tracked.txt").read_text(encoding="utf-8"), "tracked content\n")
        self.assertFalse((wt_path / "untracked.txt").exists())
        self.assertTrue((self.project / "untracked.txt").exists())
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
        adapter = self.make_adapter(settled_grace_seconds=0.0, handoff_grace_seconds=0.0)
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

    def test_surface_option_is_passed_to_agent_launch(self) -> None:
        adapter = self.make_adapter(surface="terminal")
        task, prompt_file, result_file, prompt_text = self.make_task(isolated=False)
        adapter.start(task, self.run, prompt_text)
        log = self.read_log()
        self.assertEqual(log[-1][:2], ["agent", "launch"])
        idx = log[-1].index("--surface")
        self.assertEqual(log[-1][idx + 1], "terminal")

    def test_parse_structured_launch_derives_session_from_handle(self) -> None:
        adapter = self.make_adapter()
        parsed = adapter._parse_launch(
            {
                "ok": True,
                "result": {
                    "outcome": {
                        "kind": "structured",
                        "handle": "structured-agent-session-41b1a8ef-c676-454b-811f-bb2e5a09f638",
                    },
                    "prompt": {"outcome": "sent"},
                },
            }
        )
        self.assertEqual(parsed["session_id"], "orca_session_id:41b1a8ef-c676-454b-811f-bb2e5a09f638")
        self.assertEqual(parsed["outcome_kind"], "structured")
        self.assertEqual(parsed["handle"], "structured-agent-session-41b1a8ef-c676-454b-811f-bb2e5a09f638")

    def test_retry_reuses_isolated_worktree(self) -> None:
        adapter = self.make_adapter()
        task, prompt_file, result_file, prompt_text = self.make_task(isolated=True)
        meta = adapter.start(task, self.run, prompt_text)
        task["orca"] = meta
        task["workspace"] = meta["workspace"]
        result_file.unlink(missing_ok=True)
        retry_meta = adapter.retry(task, self.run, prompt_text)
        self.assertTrue(retry_meta.get("reused_workspace"))
        log = self.read_log()
        self.assertEqual(sum(1 for row in log if row[:2] == ["worktree", "create"]), 1)
        launches = [row for row in log if row[:2] == ["agent", "launch"]]
        self.assertEqual(len(launches), 2)
        idx = launches[1].index("--worktree")
        self.assertEqual(launches[1][idx + 1], f"path:{meta['workspace']['path']}")

    def test_validator_retry_prepares_new_worktree_name_instead_of_reusing(self) -> None:
        adapter = self.make_adapter()
        task, _, result_file, prompt_text = self.make_task(isolated=True)
        task["run_id"] = self.run["run_id"]
        meta = adapter.start(task, self.run, prompt_text)
        task["workspace"] = meta["workspace"]
        task["orca"] = meta
        task["retry_clean_workspace"] = True
        task["attempts"] = 2
        result_file.unlink(missing_ok=True)
        retry = adapter.retry(task, self.run, prompt_text)
        self.assertFalse(retry.get("reused_workspace", False))
        creates = [row for row in self.read_log() if row[:2] == ["worktree", "create"]]
        self.assertEqual(len(creates), 2)
        self.assertNotEqual(creates[0][creates[0].index("--name") + 1], creates[1][creates[1].index("--name") + 1])

    def test_rejects_invalid_handoff_before_copying(self) -> None:
        dest = self.tmp / "handoff-dest"
        dest.mkdir()
        manifest = self.project / ".research-copilot-handoff.json"
        for rel in ("../outside.txt", ".research/results.json", "missing.txt"):
            with self.subTest(rel=rel):
                manifest.write_text(json.dumps({"schema_version": 1, "files": [rel]}), encoding="utf-8")
                with self.assertRaisesRegex(ValueError, "handoff"):
                    self.make_adapter()._copy_workspace_inputs(self.project, dest)
                self.assertEqual(list(dest.iterdir()), [])

    def test_isolated_worktree_seeds_prior_codebase(self) -> None:
        prior = self.tmp / "prior-worktree"
        (prior / "pkg").mkdir(parents=True)
        (prior / "pkg" / "impl.py").write_text("prior candidate implementation\n", encoding="utf-8")
        (prior / "old-draft.md").write_text("obsolete", encoding="utf-8")
        (prior / ".research-copilot-handoff.json").write_text(json.dumps({"schema_version": 1, "files": ["pkg/impl.py"]}), encoding="utf-8")
        adapter = self.make_adapter()
        task, prompt_file, result_file, prompt_text = self.make_task(isolated=True)
        task["context"]["source_codebase_path"] = str(prior)
        meta = adapter.start(task, self.run, prompt_text)
        wt_path = Path(meta["workspace"]["path"])
        self.assertFalse((wt_path / "old-draft.md").exists())
        self.assertTrue((prior / "old-draft.md").exists())
        self.assertEqual(json.loads((wt_path / ".research-copilot-handoff.json").read_text())["files"], ["pkg/impl.py"])
        self.assertEqual((wt_path / "pkg" / "impl.py").read_text(encoding="utf-8"), "prior candidate implementation\n")
        self.assertEqual(meta["worktree"].get("seeded_from"), str(prior.resolve()))
        # Main project sync still ran alongside source seeding.
        self.assertTrue((wt_path / "tracked.txt").exists())
        self.assertFalse((wt_path / "untracked.txt").exists())

    def test_terminal_surface_exit_without_result_is_detected(self) -> None:
        os.environ["FAKE_ORCA_LAUNCH_SURFACE"] = "terminal"
        os.environ["FAKE_ORCA_MODE"] = "noresult"
        os.environ["FAKE_ORCA_TERMINAL_STATUS"] = "exited"
        adapter = self.make_adapter(settled_grace_seconds=0.0, handoff_grace_seconds=0.0)
        task, prompt_file, result_file, prompt_text = self.make_task(isolated=False)
        meta = adapter.start(task, self.run, prompt_text)
        self.assertEqual(meta["outcome_kind"], "terminal")
        self.assertIsNone(meta["session_id"])
        self.assertEqual(meta["handle"], "term-1")
        self.assertEqual(meta["pane_key"], "pane-term-1")
        task["orca"] = meta
        first = adapter.poll(task, self.run)
        self.assertEqual(first.state, "running")
        second = adapter.poll(task, self.run)
        self.assertEqual(second.state, "failed")
        self.assertIn("terminal exited without writing result file", second.error or "")
        self.assertIn("fake terminal log line", second.log)

    def test_terminal_exit_follows_orca_continuation_session(self) -> None:
        os.environ["FAKE_ORCA_LAUNCH_SURFACE"] = "terminal"
        os.environ["FAKE_ORCA_MODE"] = "noresult"
        os.environ["FAKE_ORCA_TERMINAL_STATUS"] = "exited"
        os.environ["FAKE_ORCA_CONTINUATION_SEARCH"] = "1"
        os.environ["FAKE_ORCA_CONTINUATION_STATE"] = "working"
        adapter = self.make_adapter(
            settled_grace_seconds=0.0,
            handoff_grace_seconds=120.0,
            continuation_probe_seconds=0.0,
        )
        task, prompt_file, result_file, prompt_text = self.make_task(isolated=False)
        meta = adapter.start(task, self.run, prompt_text)
        task["orca"] = meta
        first = adapter.poll(task, self.run)
        self.assertEqual(first.state, "running")
        self.assertEqual(task["orca"].get("continuation_session_id"), "cont-1")
        self.assertTrue(first.raw.get("handoff"))
        # The handoff is found by searching for the terminal's Orca pane key.
        log = self.read_log()
        self.assertTrue(any(row[:2] == ["search", "pane-term-1"] for row in log), log)

        second = adapter.poll(task, self.run)
        self.assertEqual(second.state, "running")
        self.assertEqual(second.raw.get("continuation_state"), "working")

        result_file.write_text(json.dumps({"status": "ok", "summary": "done", "data": {"x": 1}}), encoding="utf-8")
        third = adapter.poll(task, self.run)
        self.assertEqual(third.state, "completed")
        self.assertEqual(third.result["summary"], "done")

    def test_structured_chat_handoff_follows_continuation_session(self) -> None:
        os.environ["FAKE_ORCA_MODE"] = "noresult"
        os.environ["FAKE_ORCA_AGENT_STATE"] = "done"
        os.environ["FAKE_ORCA_CONTINUATION_SEARCH"] = "1"
        os.environ["FAKE_ORCA_CONTINUATION_STATE"] = "working"
        adapter = self.make_adapter(
            settled_grace_seconds=0.0,
            handoff_grace_seconds=120.0,
            continuation_probe_seconds=0.0,
        )
        task, prompt_file, result_file, prompt_text = self.make_task(isolated=False)
        meta = adapter.start(task, self.run, prompt_text)
        self.assertEqual(meta["outcome_kind"], "structured")
        task["orca"] = meta
        first = adapter.poll(task, self.run)
        self.assertEqual(first.state, "running")
        self.assertEqual(task["orca"].get("continuation_session_id"), "cont-1")
        # Without a pane key, the unique result filename locates the handoff.
        log = self.read_log()
        self.assertTrue(any(row[:2] == ["search", result_file.name] for row in log), log)
        result_file.write_text(json.dumps({"status": "ok", "summary": "chat handoff done", "data": {}}), encoding="utf-8")
        second = adapter.poll(task, self.run)
        self.assertEqual(second.state, "completed")

    def test_continuation_done_without_result_fails_after_handoff_grace(self) -> None:
        os.environ["FAKE_ORCA_LAUNCH_SURFACE"] = "terminal"
        os.environ["FAKE_ORCA_MODE"] = "noresult"
        os.environ["FAKE_ORCA_TERMINAL_STATUS"] = "exited"
        os.environ["FAKE_ORCA_CONTINUATION_SEARCH"] = "1"
        os.environ["FAKE_ORCA_CONTINUATION_STATE"] = "working"
        adapter = self.make_adapter(
            settled_grace_seconds=0.0,
            handoff_grace_seconds=0.05,
            continuation_probe_seconds=0.0,
        )
        task, prompt_file, result_file, prompt_text = self.make_task(isolated=False)
        meta = adapter.start(task, self.run, prompt_text)
        task["orca"] = meta
        first = adapter.poll(task, self.run)
        self.assertEqual(first.state, "running")
        self.assertEqual(meta.get("continuation_session_id"), "cont-1")
        os.environ["FAKE_ORCA_CONTINUATION_STATE"] = "done"
        waiting = adapter.poll(task, self.run)
        self.assertEqual(waiting.state, "running")
        time.sleep(0.07)
        failed = adapter.poll(task, self.run)
        self.assertEqual(failed.state, "failed")
        self.assertIn("continuation agent", failed.error or "")
        self.assertIn("fake transcript log line", failed.log)

    def test_continuation_found_via_agent_list_fallback(self) -> None:
        os.environ["FAKE_ORCA_LAUNCH_SURFACE"] = "terminal"
        os.environ["FAKE_ORCA_MODE"] = "noresult"
        os.environ["FAKE_ORCA_TERMINAL_STATUS"] = "exited"
        os.environ["FAKE_ORCA_CONTINUATION_STATE"] = "working"
        adapter = self.make_adapter(
            settled_grace_seconds=0.0,
            handoff_grace_seconds=120.0,
            continuation_probe_seconds=0.0,
        )
        task, prompt_file, result_file, prompt_text = self.make_task(isolated=False)
        # Agent-list fallback verifies the candidate session's first prompt.
        os.environ["FAKE_ORCA_READ_TEXT"] = f"... {result_file.name} ... Orca pane: pane-term-1"
        meta = adapter.start(task, self.run, prompt_text)
        task["orca"] = meta
        poll = adapter.poll(task, self.run)
        self.assertEqual(poll.state, "running")
        self.assertEqual(meta.get("continuation_session_id"), "cont-1")
        self.assertEqual((meta.get("continuation_session") or {}).get("source"), "agent_list")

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
