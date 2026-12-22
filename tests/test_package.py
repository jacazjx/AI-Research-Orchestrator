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
        self.assertEqual(len(entries), 21)
        packages = {
            "manuscript-writing", "revision-closure", "literature-discovery", "statistical-analysis",
            "submission-preflight", "reproducibility-handoff", "paper-architecture-diagram",
            "good-paper-taste", "grill-me", "clarify-research-idea", "research-novelty-positioning", "anti-defensive-writing",
            "writing-quality-check", "latex-citation-curator", "paper-writing", "paper-review", "paper-policy", "paper-figures-tables",
        }
        bodies = {meta["id"]: body.decode("utf-8") for meta, body in entries}
        registered = {meta["id"]: meta.get("resources", []) for meta, _ in entries}
        for name in packages:
            with self.subTest(name=name):
                body = bodies[name]
                self.assertEqual(body.splitlines()[1], f"name: {name}")
                self.assertTrue(body.splitlines()[2].startswith("description: "))
                self.assertIn("ORCA.md", registered[name])
                package = plugin / "skills" / name
                actual = {p.relative_to(package).as_posix() for p in package.rglob("*")
                          if p.is_file() and "__pycache__" not in p.parts and p.suffix != ".pyc"}
                self.assertEqual(actual, {"SKILL.md", *registered[name]})
        from research_copilot.prompts import ROLE_READING
        from research_copilot.roles import ROLE_SPECS
        self.assertEqual(set(ROLE_READING), set(ROLE_SPECS))
        for skills in ROLE_READING.values():
            self.assertTrue(set(skills) <= set(bodies))
        writing = plugin / "skills" / "manuscript-writing"
        original = (writing / "README.md").read_text(encoding="utf-8")
        self.assertEqual(bodies["manuscript-writing"].split("---\n", 2)[2].lstrip("\n"), original)
        self.assertIn("README_CN.md", registered["manuscript-writing"])
        for name in ("paper-architecture-diagram", "literature-discovery"):
            original = (plugin / "skills" / name / "UPSTREAM.md").read_text(encoding="utf-8")
            self.assertEqual(bodies[name].splitlines()[2:], original.splitlines()[2:])
        for folder in ("compiler", "research-manager", "rigor-reviewer", "data-availability/nature-data"):
            self.assertIn(f"{folder}/SKILL.md", registered["reproducibility-handoff"])
        self.assertIn("references/quality-scoring.md", registered["latex-citation-curator"])
        self.assertIn("scripts/fetch_verified_bibtex.py", registered["latex-citation-curator"])
        self.assertIn("references/hard-rules.yaml", registered["paper-policy"])
        self.assertIn("references/pre-submission-audit.md", registered["paper-review"])
        self.assertIn("references/section-drafting.md", registered["paper-writing"])
        self.assertIn("figure-guide/README_CN.md", registered["paper-figures-tables"])

    def test_dashboard_install_is_idempotent(self):
        for layout in (dashboard.PATCHES, dashboard.LEGACY_PATCHES):
            with self.subTest(layout=layout[0][1]):
                original = "\n".join(old for _, old, _ in layout)
                current = dashboard.dashboard_renderer(original)
                self.assertIn("tabKey:`plugin:local.research-copilot/dashboard`", current)
                self.assertEqual(current.count("!==`plugin:local.research-copilot/dashboard`"), 2)
                self.assertEqual(dashboard.dashboard_renderer(current), current)
