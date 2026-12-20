from __future__ import annotations

import json
import os
import tempfile
import unittest
from pathlib import Path
from unittest import mock

from research_copilot.adapters.mock import MockAdapter
from research_copilot.config import (
    build_run_config,
    load_global_agent_overrides,
    load_problem,
    resolve_agent_entry,
)
from research_copilot.engine import Engine
from research_copilot.store import RunStore
from tests.util import make_problem, setup_run


class GlobalAgentPrecedenceTests(unittest.TestCase):
    def setUp(self) -> None:
        self._tmp = tempfile.TemporaryDirectory(prefix="st-global-agents-")
        self.tmp = Path(self._tmp.name)
        self.global_file = self.tmp / "global-agents.json"
        self._env = mock.patch.dict(os.environ, {"RESEARCH_COPILOT_GLOBAL_AGENTS": str(self.global_file)})
        self._env.start()

    def tearDown(self) -> None:
        self._env.stop()
        self._tmp.cleanup()

    def _write_global(self, overrides: dict) -> None:
        self.global_file.write_text(
            json.dumps({"version": 1, "agents": overrides}, ensure_ascii=False),
            encoding="utf-8",
        )

    def test_resolve_agent_entry_priority(self) -> None:
        merged = resolve_agent_entry(
            {"agent": "antigravity", "model": "base-model"},
            {"agent": "cursor", "model": "global-model"},
            {"agent": "codex"},
        )
        self.assertEqual(merged["agent"], "codex")
        # Switching Agent without providing a model clears the previous Agent's model.
        self.assertNotIn("model", merged)
        merged_with_model = resolve_agent_entry(
            {"agent": "antigravity", "model": "base-model"},
            {"agent": "cursor", "model": "global-model"},
            {"agent": "codex", "model": "gpt-6.3-astra"},
        )
        self.assertEqual(merged_with_model["agent"], "codex")
        self.assertEqual(merged_with_model["model"], "gpt-6.3-astra")
        # Without a project override the global assignment wins over the base.
        merged_global = resolve_agent_entry({"agent": "antigravity"}, {"agent": "cursor", "model": "global-model"}, {})
        self.assertEqual(merged_global["agent"], "cursor")
        self.assertEqual(merged_global["model"], "global-model")
        # And without a global override the project/base value stays.
        merged_base = resolve_agent_entry({"agent": "antigravity"}, {}, {})
        self.assertEqual(merged_base["agent"], "antigravity")

    def test_global_overrides_apply_but_project_reassignment_wins(self) -> None:
        self._write_global(
            {
                "subset_coding": {"agent": "cursor"},
                "baseline_coding": {"agent": "cursor"},
                "limitation_extractor": {"agent": "claude"},
                "peer_reviewer": {"agent": "cursor"},
            }
        )
        self.assertEqual(load_global_agent_overrides()["peer_reviewer"]["agent"], "cursor")

        store, problem, config, adapter, run = setup_run(self.tmp, MockAdapter, run_id="global-run")
        # Project-internal reassignment recorded after the global defaults exist.
        store.apply_control("global-run", "reassign", role="subset_coding", agent="codex")
        saved = store.load_run("global-run")
        self.assertEqual(saved["config"]["agent_overrides"]["subset_coding"]["agent"], "codex")

        engine = Engine(store, problem, adapter, "global-run", poll_interval=0.0)
        self.assertEqual(engine.run_until_stop(max_steps=300), "completed")

        tasks = store.list_tasks("global-run")
        by_role: dict[str, list[dict]] = {}
        for task in tasks:
            by_role.setdefault(task["role"], []).append(task)

        # Project reassignment beats the global Dashboard default.
        self.assertTrue(all(t["agent"] == "codex" for t in by_role["subset_coding"]))
        # Global defaults beat problem-pack defaults for untouched roles.
        self.assertTrue(all(t["agent"] == "cursor" for t in by_role["baseline_coding"]))
        self.assertTrue(all(t["agent"] == "cursor" for t in by_role["peer_reviewer"]))
        self.assertTrue(all(t["agent"] == "claude" for t in by_role["limitation_extractor"]))
        # Roles without global or project overrides keep the problem default.
        self.assertTrue(all(t["agent"] == "antigravity" for t in by_role["subset_critic"]))

    def test_init_role_override_is_recorded_in_config(self) -> None:
        problem_path = make_problem(self.tmp)
        problem = load_problem(problem_path)
        config = build_run_config(
            problem,
            adapter="mock",
            project_root=self.tmp,
            agent_overrides={"subset_coding": {"agent": "copilot"}},
        )
        self.assertEqual(config["agents"]["subset_coding"]["agent"], "copilot")
        self.assertEqual(config["agent_overrides"]["subset_coding"]["agent"], "copilot")

        self._write_global({"subset_coding": {"agent": "cursor"}})
        store = RunStore(self.tmp / ".research")
        run = store.create_run(problem, config, run_id="init-override-run")
        adapter = MockAdapter(store, self.tmp, problem, config)
        adapter.run = run
        engine = Engine(store, problem, adapter, "init-override-run", poll_interval=0.0)
        self.assertEqual(engine.run_until_stop(max_steps=300), "completed")
        subset_tasks = [t for t in store.list_tasks("init-override-run") if t["role"] == "subset_coding"]
        self.assertTrue(subset_tasks)
        self.assertTrue(all(t["agent"] == "copilot" for t in subset_tasks))


    def test_model_based_global_and_project_reassignment(self) -> None:
        self._write_global(
            {
                "subset_coding": {"agent": "claude", "model": "claude-opus-5"},
                "peer_reviewer": {"agent": "codex", "model": "gpt-6.3-astra"},
            }
        )
        store, problem, config, adapter, run = setup_run(self.tmp, MockAdapter, run_id="model-run")
        store.apply_control(
            "model-run",
            "reassign",
            role="subset_coding",
            agent="claude",
            model="claude-haiku-5-5",
        )
        engine = Engine(store, problem, adapter, "model-run", poll_interval=0.0)
        self.assertEqual(engine.run_until_stop(max_steps=300), "completed")
        tasks = store.list_tasks("model-run")
        subset = [t for t in tasks if t["role"] == "subset_coding"]
        reviewers = [t for t in tasks if t["role"] == "peer_reviewer"]
        self.assertTrue(subset and all(t["model"] == "claude-haiku-5-5" for t in subset))
        self.assertTrue(subset and all(t["agent"] == "claude" for t in subset))
        self.assertTrue(reviewers and all(t["model"] == "gpt-6.3-astra" for t in reviewers))
        self.assertTrue(reviewers and all(t["agent"] == "codex" for t in reviewers))


if __name__ == "__main__":
    unittest.main()
