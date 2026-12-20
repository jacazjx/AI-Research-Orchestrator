"""Check the new public names and the compatibility inputs kept for upgrades."""
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

from research_copilot.adapters.orca import OrcaAdapter
from research_copilot.environment import setting
from research_copilot.skills import load_pool
from tests.util import REPO_ROOT


class RenameTests(unittest.TestCase):
    def test_cli_old_and_new_entrypoints(self):
        for module in ("research_copilot", "scientist_two"):
            with self.subTest(module=module):
                proc = subprocess.run(
                    [sys.executable, "-m", module, "--version"],
                    cwd=REPO_ROOT, capture_output=True, text=True, check=True,
                )
                self.assertTrue(proc.stdout.startswith("research-copilot "))

    def test_old_environment_is_fallback_only(self):
        with patch.dict(os.environ, {"SCIENTIST_TWO_SKILL_POOL": "old"}, clear=True):
            self.assertEqual(setting("RESEARCH_COPILOT_SKILL_POOL"), "old")
            os.environ["RESEARCH_COPILOT_SKILL_POOL"] = "new"
            self.assertEqual(setting("RESEARCH_COPILOT_SKILL_POOL"), "new")

    def test_new_manifest_and_bundled_skills(self):
        plugin = REPO_ROOT / "orca-plugin" / "research-copilot"
        manifest = json.loads((plugin / "orca-plugin.json").read_text(encoding="utf-8"))
        self.assertEqual(manifest["id"], "research-copilot")
        self.assertIn("research-copilot", {panel["id"] for panel in manifest["contributes"]["panels"]})
        self.assertEqual(len(load_pool(plugin / "skills")), 11)

    def test_old_handoff_is_fallback_only(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            src = root / "src"
            src.mkdir()
            for name in ("old.md", "new.md"):
                (src / name).write_text(name, encoding="utf-8")
            (src / ".scientist-two-handoff.json").write_text(
                json.dumps({"schema_version": 1, "files": ["old.md"]}), encoding="utf-8"
            )
            self.assertEqual(OrcaAdapter._copy_workspace_inputs(src, root / "first")[1], {"old.md"})
            (src / ".research-copilot-handoff.json").write_text(
                json.dumps({"schema_version": 1, "files": ["new.md"]}), encoding="utf-8"
            )
            self.assertEqual(OrcaAdapter._copy_workspace_inputs(src, root / "second")[1], {"new.md"})
            self.assertFalse((root / "second" / "old.md").exists())
