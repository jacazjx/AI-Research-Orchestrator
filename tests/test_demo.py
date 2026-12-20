from __future__ import annotations

import json
import tempfile
import unittest
from pathlib import Path

from examples.bandits_fvtg_cp.demo_adapter import DemoAdapter
from research_copilot.config import build_run_config, load_problem
from research_copilot.engine import Engine
from research_copilot.store import RunStore
from tests.util import REPO_ROOT

PROBLEM_PATH = REPO_ROOT / "examples" / "bandits_fvtg_cp" / "problem.json"


class DemoExampleTests(unittest.TestCase):
    def test_bandits_fvtg_cp_demo_end_to_end(self) -> None:
        with tempfile.TemporaryDirectory(prefix="st-demo-test-") as d:
            tmp = Path(d)
            problem = load_problem(PROBLEM_PATH)
            config = build_run_config(problem, adapter="demo", project_root=REPO_ROOT)
            store = RunStore(tmp / ".research")
            store.create_run(problem, config, run_id="bandits-demo-test")
            adapter = DemoAdapter(store, REPO_ROOT, problem, config)
            engine = Engine(store, problem, adapter, "bandits-demo-test", poll_interval=0.0)
            final = engine.run_until_stop(max_steps=500)
            self.assertEqual(final, "completed")

            run = store.load_run("bandits-demo-test")
            state = run["state"]
            self.assertEqual(run["outcome"], "completed")
            # Limitations from the paper.
            lim_titles = " ".join(l["title"].lower() for l in state["limitations"])
            self.assertIn("multiplicative", lim_titles)
            self.assertIn("memory", lim_titles)
            self.assertIn("symmetric", lim_titles)
            # Idea selection: FVTG-CP succeeds, the clipped-multiplicative candidate is refined then pruned.
            ideas = {i["id"]: i for i in state["ideas"]}
            self.assertIn("FVTG", state["best_idea"]["title"])
            self.assertEqual(state["best_idea"]["id"], "I001")
            self.assertEqual(ideas["I001"]["status"], "success")
            self.assertEqual(ideas["I002"]["status"], "dropped")
            self.assertEqual(state["candidates"]["I002"]["subset_eng_rounds"], 1)
            # Full metrics are real benchmark outputs.
            best_m = state["best_idea"]["full_metrics"]["overall"]
            baseline_m = state["baseline"]["full_metrics"]["overall"]
            self.assertAlmostEqual(best_m["coverage"], 0.9495, places=3)
            self.assertLessEqual(abs(best_m["coverage"] - 0.95), 0.01)
            self.assertLess(best_m["longest_error_run"], baseline_m["longest_error_run"])
            self.assertGreater(best_m["avg_width"], 0)
            # Ablations ran on the real benchmark.
            self.assertEqual(set(state["ablation"]["results"].keys()), {"ab1", "ab2", "ab3", "ab4"})
            ab1 = state["ablation"]["results"]["ab1"]["metrics"]["overall"]
            self.assertGreater(ab1["avg_width"], best_m["avg_width"] * 5)
            self.assertTrue(state["ablation"]["completed"])
            # Peer review + rebuttal + meta review.
            reviews = state["drafting"]["reviews"]
            self.assertEqual([r["score"] for r in reviews], [6.5, 8.2])
            self.assertEqual(state["drafting"]["meta"]["decision"], "ACCEPT")
            roles = [t["role"] for t in store.list_tasks("bandits-demo-test")]
            self.assertEqual(roles.count("ablation_coding"), 4)
            self.assertEqual(roles.count("rebuttal_coding"), 2)
            self.assertEqual(roles.count("peer_reviewer"), 2)
            self.assertEqual(roles.count("meta_reviewer"), 1)
            self.assertEqual(roles.count("validation_filter"), 2)  # post-experiment compliance + final integrity audit
            for role in ("reference_verifier", "code_auditor", "score_verifier"):
                self.assertEqual(roles.count(role), 1, role)
            pa_tasks = [t for t in store.list_tasks("bandits-demo-test") if t["role"] == "paper_enhancer"]
            self.assertTrue(pa_tasks and all(t["agent"] == "claude" for t in pa_tasks))
            # Integrity audit passed with a real re-execution of the reproduction command.
            report = state["integrity"]["report"]
            self.assertTrue(report["passed"])
            self.assertEqual(report["passed_count"], 4)
            rerun_path = store.run_dir("bandits-demo-test") / "artifacts" / "benchmarks" / "score_verification_rerun.json"
            self.assertTrue(rerun_path.exists())
            rerun = json.loads(rerun_path.read_text(encoding="utf-8"))
            self.assertAlmostEqual(rerun["metrics"]["overall"]["coverage"], best_m["coverage"], places=4)
            # Final artifacts.
            final_dir = store.final_dir("bandits-demo-test")
            for name in ("report.md", "summary.json", "integrity_report.json", "paper.md", "paper.tex"):
                self.assertTrue((final_dir / name).exists(), name)
            paper = (final_dir / "paper.md").read_text(encoding="utf-8")
            self.assertIn("Rebuttal Experiments", paper)
            self.assertIn("FVTG-CP", paper)
            self.assertIn("References", paper)
            report_md = (final_dir / "report.md").read_text(encoding="utf-8")
            self.assertIn("FVTG-CP", report_md)
            self.assertIn("CoE Integrity Audit", report_md)
            # Summary JSON records outcome.
            summary = json.loads((final_dir / "summary.json").read_text(encoding="utf-8"))
            self.assertEqual(summary["status"], "completed")
            self.assertEqual(summary["best_idea"]["id"], "I001")


if __name__ == "__main__":
    unittest.main()
