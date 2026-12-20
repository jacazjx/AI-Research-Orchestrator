from __future__ import annotations

import json
import tempfile
import unittest
from pathlib import Path

from research_copilot.integrity import compare_metric_dicts, evaluate_integrity_checks, write_integrity_report
from research_copilot.store import RunStore

GOOD = {
    "validation_filter": {"compliant": True, "violations": [], "checks": [], "protocol_unchanged": True},
    "reference_verifier": {
        "all_verified": True,
        "hallucinated": [],
        "verified_references": [{"key": "a", "verified": True}, {"key": "b", "verified": True}],
    },
    "code_auditor": {"aligned": True, "discrepancies": [], "method_claims_checked": [], "report": "ok"},
    "score_verifier": {
        "reproduced": True,
        "mismatches": [],
        "reported_metrics": {"coverage": 0.95, "avg_width": 2.3},
        "reproduced_metrics": {"coverage": 0.95, "avg_width": 2.3},
    },
}


class IntegrityTests(unittest.TestCase):
    def test_all_checks_pass(self) -> None:
        report = evaluate_integrity_checks(GOOD)
        self.assertTrue(report["passed"])
        self.assertEqual(report["passed_count"], 4)
        self.assertEqual(report["total"], 4)
        self.assertEqual(set(report["checks"].keys()), {"score_verification", "specification_compliance", "reference_verification", "method_code_alignment"})
        self.assertTrue(all(row["passed"] for row in report["checks"].values()))
        self.assertIn("4/4", report["summary"])

    def test_each_check_can_fail(self) -> None:
        bad_spec = {**GOOD, "validation_filter": {"compliant": False, "violations": ["edited metric"], "protocol_unchanged": False}}
        report = evaluate_integrity_checks(bad_spec)
        self.assertFalse(report["passed"])
        self.assertEqual(report["passed_count"], 3)
        self.assertFalse(report["checks"]["specification_compliance"]["passed"])
        self.assertTrue(report["checks"]["score_verification"]["passed"])

        bad_ref = {
            **GOOD,
            "reference_verifier": {
                "all_verified": True,
                "hallucinated": [],
                "verified_references": [{"key": "a", "verified": True}, {"key": "b", "verified": False}],
            },
        }
        self.assertFalse(evaluate_integrity_checks(bad_ref)["checks"]["reference_verification"]["passed"])

        bad_ref2 = {**GOOD, "reference_verifier": {"all_verified": True, "hallucinated": ["fake paper"], "verified_references": []}}
        self.assertFalse(evaluate_integrity_checks(bad_ref2)["checks"]["reference_verification"]["passed"])

        bad_code = {**GOOD, "code_auditor": {"aligned": True, "discrepancies": ["missing component"]}}
        self.assertFalse(evaluate_integrity_checks(bad_code)["checks"]["method_code_alignment"]["passed"])

        bad_score = {**GOOD, "score_verifier": {"reproduced": True, "mismatches": [{"metric": "coverage"}]}}
        self.assertFalse(evaluate_integrity_checks(bad_score)["checks"]["score_verification"]["passed"])

        bad_protocol_flag = {**GOOD, "validation_filter": {"compliant": True, "violations": [], "protocol_unchanged": False}}
        self.assertFalse(evaluate_integrity_checks(bad_protocol_flag)["checks"]["specification_compliance"]["passed"])

        missing_protocol_flag = {**GOOD, "validation_filter": {"compliant": True, "violations": []}}
        self.assertFalse(evaluate_integrity_checks(missing_protocol_flag)["checks"]["specification_compliance"]["passed"])

        empty_refs = {**GOOD, "reference_verifier": {"all_verified": True, "hallucinated": [], "verified_references": []}}
        self.assertFalse(evaluate_integrity_checks(empty_refs)["checks"]["reference_verification"]["passed"])

        lying_score = {
            **GOOD,
            "score_verifier": {
                "reproduced": True,
                "mismatches": [],
                "reported_metrics": {"coverage": 0.95, "avg_width": 2.3},
                "reproduced_metrics": {"coverage": 0.80, "avg_width": 2.3},
            },
        }
        self.assertFalse(evaluate_integrity_checks(lying_score)["checks"]["score_verification"]["passed"])

        engine_mismatch = {
            **GOOD,
            "score_verifier": {
                "reproduced": True,
                "mismatches": [],
                "reported_metrics": {"coverage": 0.95, "avg_width": 2.3},
                "reproduced_metrics": {"coverage": 0.95, "avg_width": 2.3},
                "engine_mismatches": [{"metric": "coverage", "reason": "value mismatch"}],
            },
        }
        self.assertFalse(evaluate_integrity_checks(engine_mismatch)["checks"]["score_verification"]["passed"])

    def test_missing_check_fails(self) -> None:
        report = evaluate_integrity_checks({k: v for k, v in GOOD.items() if k != "code_auditor"})
        self.assertFalse(report["passed"])
        self.assertEqual(report["passed_count"], 3)
        self.assertFalse(report["checks"]["method_code_alignment"]["passed"])

    def test_compare_metric_dicts(self) -> None:
        reported = {"coverage": 0.95, "avg_width": 2.3, "note": "ignored"}
        reproduced = {"coverage": 0.9501, "avg_width": 2.35}
        mismatches = compare_metric_dicts(reported, reproduced, tolerance=0.01)
        self.assertEqual(len(mismatches), 1)
        self.assertEqual(mismatches[0]["metric"], "avg_width")
        self.assertEqual(compare_metric_dicts(reported, {"coverage": 0.95, "avg_width": 2.3}, tolerance=0.01), [])
        # Full metric envelopes compare their headline overall block.
        self.assertEqual(
            compare_metric_dicts(
                {"overall": {"coverage": 0.95, "avg_width": 2.3}, "datasets": {}},
                {"coverage": 0.95, "avg_width": 2.3},
                tolerance=0.01,
            ),
            [],
        )

    def test_write_integrity_report(self) -> None:
        with tempfile.TemporaryDirectory() as d:
            store = RunStore(Path(d) / ".research")
            run_dir = store.run_dir("r1")
            run_dir.mkdir(parents=True, exist_ok=True)
            report = evaluate_integrity_checks(GOOD)
            path = write_integrity_report(store, "r1", report)
            self.assertTrue(Path(path).exists())
            self.assertTrue((run_dir / "artifacts" / "integrity_report.json").exists())
            loaded = json.loads(Path(path).read_text(encoding="utf-8"))
            self.assertTrue(loaded["passed"])
            self.assertEqual(loaded["passed_count"], 4)


if __name__ == "__main__":
    unittest.main()
