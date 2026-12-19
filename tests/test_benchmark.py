from __future__ import annotations

import json
import tempfile
import unittest
from pathlib import Path

from examples.bandits_fvtg_cp.benchmark.methods import FVTGCP, make_method
from examples.bandits_fvtg_cp.benchmark.run_benchmark import main as bench_main
from examples.bandits_fvtg_cp.benchmark.run_benchmark import protocol_hash, run
from examples.bandits_fvtg_cp.benchmark.streams import get_streams


class BenchmarkTests(unittest.TestCase):
    def test_protocol_streams_and_hash(self) -> None:
        subset = get_streams("subset")
        full = get_streams("full")
        self.assertEqual([s.name for s in subset], ["equity_AXP", "elec2", "synth_sin_envelope"])
        self.assertEqual(len(full), 11)
        self.assertEqual(len({s.name for s in full}), 11)
        self.assertEqual(protocol_hash(), run("up_ocp", "subset")["protocol_hash"])
        self.assertEqual(len(protocol_hash()), 16)
        for stream in full:
            self.assertEqual(len(stream.y), len(stream.yhat))
            self.assertEqual(len(stream.y), len(stream.x))
            self.assertGreater(stream.burnin, 0)

    def test_fvtg_beats_baselines_on_stability_and_coverage(self) -> None:
        up = run("up_ocp", "subset")
        fvtg = run("fvtg_cp", "subset")
        self.assertEqual(up["protocol_hash"], fvtg["protocol_hash"])
        uo = up["metrics"]["overall"]
        fo = fvtg["metrics"]["overall"]
        self.assertGreaterEqual(fo["coverage"], 0.93)
        self.assertLessEqual(fo["coverage"], 0.97)
        self.assertLess(fo["avg_width"], uo["avg_width"])
        self.assertLessEqual(fo["longest_error_run"], uo["longest_error_run"])
        self.assertGreater(fo["n"], 0)
        self.assertEqual(len(fvtg["metrics"]["datasets"]), 3)

    def test_ablation_switches_change_behavior(self) -> None:
        full = run("fvtg_cp", "subset")
        full_w = full["metrics"]["overall"]["avg_width"]
        no_thermo = run("fvtg_cp", "subset", {"use_thermostat": False})
        self.assertGreater(no_thermo["metrics"]["overall"]["avg_width"], full_w * 5)
        uniform = run("fvtg_cp", "subset", {"tempered_memory": False})
        self.assertGreater(uniform["metrics"]["overall"]["avg_width"], full_w * 5)
        symmetric = run("fvtg_cp", "subset", {"asymmetric": False})
        self.assertGreater(symmetric["metrics"]["overall"]["avg_width"], full_w)
        global_scale = run("fvtg_cp", "subset", {"local_variance": False})
        self.assertTrue(global_scale["metrics"]["overall"]["avg_width"] > 0)

    def test_methods_deterministic_and_valid_interval(self) -> None:
        a = run("fvtg_cp", "subset")
        b = run("fvtg_cp", "subset")
        self.assertEqual(a["metrics"], b["metrics"])
        method = make_method("fvtg_cp")
        lower, upper = method.interval([0.5], 1.0)
        self.assertLessEqual(lower, upper)
        method.update([0.5], 1.2, 1.0, lower, upper)
        self.assertIsInstance(method, FVTGCP)
        for name in ("aci", "decaying_aci", "kt", "up_ocp"):
            m = make_method(name)
            lo, hi = m.interval([0.0], 0.0)
            self.assertLessEqual(lo, hi, name)

    def test_cli_outputs_json(self) -> None:
        with tempfile.TemporaryDirectory() as d:
            out = Path(d) / "out.json"
            code = bench_main(["--method", "fvtg_cp", "--split", "subset", "--output", str(out), "--quiet"])
            self.assertEqual(code, 0)
            data = json.loads(out.read_text(encoding="utf-8"))
            self.assertEqual(data["method"], "fvtg_cp")
            self.assertEqual(data["split"], "subset")
            self.assertIn("overall", data["metrics"])
            self.assertIn("coverage", data["metrics"]["overall"])


if __name__ == "__main__":
    unittest.main()
