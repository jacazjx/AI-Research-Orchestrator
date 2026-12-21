from __future__ import annotations

import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from research_copilot.config import build_run_config, load_problem
from research_copilot.skill_library import LIBRARY_ENV, active_pool, manage_library
from research_copilot.skills import POOL_ENV
from research_copilot.store import RunStore
from tests.test_skill_pool import put_pool
from tests.util import make_problem


class SkillLibraryTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.source = self.root / "pool"
        self.builtin = put_pool(self.source)
        self.submission = self.root / "request.json"
        env = patch.dict("os.environ", {POOL_ENV: str(self.source), LIBRARY_ENV: str(self.root / "library.json")})
        env.start()
        self.addCleanup(env.stop)

    def call(self, action, **data):
        self.submission.write_text(json.dumps(data), encoding="utf-8")
        return manage_library(action, self.submission)

    @staticmethod
    def custom(**changes):
        return {"id": "custom", "title": "Custom", "description": "Use for review", "version": "1",
                "source": "Self", "license": "MIT", "body": "# Method", "editing": False, **changes}

    def test_intake_is_configurable_but_never_shared_with_python_workers(self):
        self.call("save", **self.custom(id="grill-me"))
        self.assertIn("grill-me", [row["id"] for row in manage_library("list")])
        self.assertNotIn("grill-me", [row["id"] for row, _ in active_pool()])

    def test_crud_and_enable_for_next_run_only(self):
        store = RunStore(self.root / ".research")
        problem = load_problem(make_problem(self.root))
        config = build_run_config(problem, project_root=self.root)
        first = store.create_run(problem, config, "first-run")
        self.assertEqual(first["skill_pool"]["skills"], ["research-check"])
        self.call("set-enabled", id="research-check", enabled=False)
        self.call("save", **self.custom())
        self.call("save", **self.custom(body="# Revised", editing=True, version="2"))
        self.assertEqual([row["id"] for row, _ in active_pool()], ["custom"])
        second = store.create_run(problem, config, "second-run")
        self.assertEqual(second["skill_pool"]["skills"], ["custom"])
        first_skill = store.run_dir("first-run") / "skills" / "research-check" / "SKILL.md"
        self.assertEqual(first_skill.read_bytes(), self.builtin.read_bytes())
        self.assertIn("Revised", (store.run_dir("second-run") / "skills" / "custom" / "SKILL.md").read_text())
        self.call("remove", id="custom")
        self.assertFalse(active_pool())
        self.assertTrue(next(row for row in manage_library("list") if row["id"] == "custom")["deleted"])
        self.call("restore", id="custom")
        self.assertEqual([row["id"] for row, _ in active_pool()], ["custom"])
        self.call("set-enabled", id="research-check", enabled=True)
        self.assertEqual({row["id"] for row, _ in active_pool()}, {"research-check", "custom"})

    def test_duplicate_add_and_unknown_edits_cannot_overwrite_existing(self):
        self.call("save", **self.custom())
        with self.assertRaisesRegex(ValueError, "已存在"):
            self.call("save", **self.custom(body="not allowed"))
        with self.assertRaisesRegex(ValueError, "已变化"):
            self.call("save", **self.custom(id="not-there", editing=True))
        self.assertEqual(dict((meta["id"], body) for meta, body in active_pool())["custom"], b"# Method")

    def test_editing_and_removing_builtin_never_changes_bundled_file(self):
        original = self.builtin.read_bytes()
        self.call("save", **self.custom(id="research-check", editing=True))
        self.call("remove", id="research-check")
        self.assertEqual(self.builtin.read_bytes(), original)
        self.assertEqual(active_pool(), [])

    def test_rejects_traversal_and_invalid_state(self):
        with self.assertRaisesRegex(ValueError, "ID"):
            self.call("save", **self.custom(id="../outside"))
        with self.assertRaisesRegex(ValueError, "无效"):
            self.call("set-enabled", id="research-check", enabled="false")
