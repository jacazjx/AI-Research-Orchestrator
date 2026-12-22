from __future__ import annotations

import json
import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from research_copilot.adapters.base import PollResult
from research_copilot.adapters.mock import MockAdapter
from research_copilot.config import build_run_config, load_problem
from research_copilot.engine import Engine
from research_copilot.skills import POOL_ENV, load_pool
from research_copilot.store import RunStore
from tests.util import make_problem


def put_pool(root: Path, skill_id: str = "research-check", version: str = "1.0.0") -> Path:
    entry = {"id": skill_id, "title": "Research Check", "description": "Check named records",
             "path": f"{skill_id}/SKILL.md", "source": "test fixture", "license": "MIT", "version": version}
    body = root / entry["path"]
    body.parent.mkdir(parents=True, exist_ok=True)
    body.write_text(f"# TEST CONTENT {version}\n")
    (root / "index.json").write_text(json.dumps({"schema_version": 1, "skills": [entry]}))
    return body


class SkillPoolTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.source = self.root / "pool"
        self.blob = put_pool(self.source)
        self.env = patch.dict(os.environ, {POOL_ENV: str(self.source)})
        self.env.start()
        self.addCleanup(self.env.stop)
        self.problem = load_problem(make_problem(self.root))
        self.config = build_run_config(self.problem, adapter="mock", project_root=self.root)
        self.store = RunStore(self.root / ".research")

    def engine(self, run_id: str) -> Engine:
        return Engine(self.store, self.problem, MockAdapter(self.store, self.root, self.problem, self.config), run_id)

    def test_all_roles_receive_same_index_not_full_skill_bodies(self):
        self.store.create_run(self.problem, self.config, "run-first")
        (self.source / "undocumented.sh").write_text("must not be copied")
        self.store.create_run(self.problem, self.config, "run-test")
        eng = self.engine("run-test")
        self.assertEqual(eng.step(), "running")
        eng._dispatch_one({"role": "novelty_checker", "context": {"ideas": []}})
        root = self.store.run_dir("run-test")
        for prompt in sorted((root / "prompts").glob("*.md")):
            text = prompt.read_text(encoding="utf-8")
            self.assertIn(str(root / "skills" / "index.json"), text)
            self.assertIn("select none", text)
            self.assertNotIn("TEST CONTENT", text)
        self.assertEqual(len(list((root / "prompts").glob("*.md"))), 2)
        self.assertFalse((root / "skills" / "undocumented.sh").exists())

    def test_existing_run_stays_on_old_version_and_tamper_fails(self):
        old = self.store.create_run(self.problem, self.config, "run-old")
        put_pool(self.source, version="2.0.0")
        new = self.store.create_run(self.problem, self.config, "run-new")
        self.assertNotEqual(old["skill_pool"]["index_sha256"], new["skill_pool"]["index_sha256"])
        snapshot = self.store.run_dir("run-old") / "skills" / "research-check" / "SKILL.md"
        self.assertIn("1.0.0", snapshot.read_text())
        self.engine("run-old")
        snapshot.write_text("manually changed")
        with self.assertRaisesRegex(ValueError, "changed within this run"):
            self.engine("run-old")

    def test_run_freezes_listed_skill_files_only(self):
        index = self.source / "index.json"
        catalog = json.loads(index.read_text())
        catalog["skills"][0]["resources"] = ["references/method.md", "scripts/helper.py"]
        index.write_text(json.dumps(catalog))
        root = self.source / "research-check"
        for rel in ["references/method.md", "scripts/helper.py", "scripts/unlisted.py"]:
            (root / rel).parent.mkdir(exist_ok=True)
            (root / rel).write_text("raise RuntimeError('do not execute')")
        self.store.create_run(self.problem, self.config, "with-files")
        frozen = self.store.run_dir("with-files") / "skills" / "research-check"
        (root / "references/method.md").write_text("changed")
        self.assertIn("do not execute", (frozen / "references/method.md").read_text())
        self.assertTrue((frozen / "scripts/helper.py").is_file())
        self.assertFalse((frozen / "scripts/unlisted.py").exists())
        catalog["skills"][0]["resources"] = ["../index.json"]
        index.write_text(json.dumps(catalog))
        with self.assertRaisesRegex(ValueError, "invalid resource path"):
            load_pool(self.source)

    def test_catalog_rejects_outside_file_before_creating_run(self):
        index = self.source / "index.json"
        record = json.loads(index.read_text())
        record["skills"][0]["path"] = "../secret.md"
        index.write_text(json.dumps(record))
        with self.assertRaisesRegex(ValueError, "must reference"):
            self.store.create_run(self.problem, self.config, "bad-run")
        self.assertFalse(self.store.run_dir("bad-run").exists())

    def test_duplicate_catalog_ids_rejected(self):
        file = self.source / "index.json"
        data = json.loads(file.read_text())
        data["skills"].append(dict(data["skills"][0]))
        file.write_text(json.dumps(data))
        with self.assertRaisesRegex(ValueError, "duplicate"):
            load_pool(self.source)

    def test_records_valid_selection_and_rejects_unknown_id(self):
        for run_id, skill, succeeds in [
            ("correct-run", "research-check", True), ("wrong-run", "not-listed", False)
        ]:
            self.store.create_run(self.problem, self.config, run_id)
            eng = self.engine(run_id)
            self.assertEqual(eng.step(), "running")
            task_id = self.store.load_run(run_id)["active_tasks"][0]
            self.store.write_result(run_id, task_id, {
                "status": "ok", "data": {"limitations": []}, "skills_used": [skill],
            })
            with patch.object(eng.adapter, "poll", return_value=PollResult(state="completed")):
                eng._poll_active()
            task = self.store.load_task(run_id, task_id)
            if succeeds:
                self.assertEqual(task["status"], "completed")
                self.assertEqual(task["skills_used"], [skill])
            else:
                self.assertEqual(task["status"], "failed")
                self.assertIn("outside this run's skill catalog", task["error"])
