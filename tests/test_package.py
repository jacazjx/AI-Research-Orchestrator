"""Check the ResearchCopilot CLI and the Orca plugin entry points."""

import json
import subprocess
import sys
import unittest

from research_copilot import __version__
from research_copilot.skills import load_pool
from scripts import orca_dashboard_left_patch as dashboard
from tests.util import REPO_ROOT


class PackageTests(unittest.TestCase):
    def test_cli_version(self):
        proc = subprocess.run(
            [sys.executable, "-m", "research_copilot", "--version"],
            cwd=REPO_ROOT, capture_output=True, text=True, check=True,
        )
        self.assertEqual(proc.stdout.strip(), f"research-copilot {__version__}")

    def test_manifest_and_bundled_skills(self):
        plugin = REPO_ROOT / "orca-plugin" / "research-copilot"
        manifest = json.loads((plugin / "orca-plugin.json").read_text(encoding="utf-8"))
        self.assertEqual(manifest["id"], "research-copilot")
        self.assertEqual({panel["id"] for panel in manifest["contributes"]["panels"]},
                         {"research-copilot", "dashboard"})
        entries = load_pool(plugin / "skills")
        self.assertEqual(len(entries), 15)
        added = {"grill-me", "clarify-research-idea", "research-novelty-positioning", "anti-defensive-writing"}
        bodies = {meta["id"]: body.decode("utf-8") for meta, body in entries}
        for name in added:
            with self.subTest(name=name):
                body = bodies[name]
                self.assertEqual(body.splitlines()[1], f"name: {name}")
                self.assertTrue(body.splitlines()[2].startswith("description: "))
                self.assertNotRegex(body, r"(?i)\.codex/|\.claude/|references/|call the skill tool|[a-z]:\\")

    def test_dashboard_install_is_idempotent(self):
        for layout in (dashboard.PATCHES, dashboard.LEGACY_PATCHES):
            with self.subTest(layout=layout[0][1]):
                original = "\n".join(old for _, old, _ in layout)
                current = dashboard.dashboard_renderer(original)
                self.assertIn("tabKey:`plugin:local.research-copilot/dashboard`", current)
                self.assertEqual(current.count("!==`plugin:local.research-copilot/dashboard`"), 2)
                self.assertEqual(dashboard.dashboard_renderer(current), current)
