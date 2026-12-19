"""CoE integrity audit aggregation and helpers."""

from __future__ import annotations

import json
from typing import Any

from .models import compact_json, deep_get, utcnow
from .store import RunStore


def _check_passed(role: str, data: dict[str, Any]) -> bool:
    if role == "validation_filter":
        return bool(data.get("compliant")) and data.get("protocol_unchanged") is not False
    if role == "reference_verifier":
        hallucinations = data.get("hallucinated") or []
        refs = data.get("verified_references") or []
        all_ok = bool(data.get("all_verified")) and not hallucinations
        # If verified_references list exists, every entry must be marked verified.
        if refs and any(not r.get("verified", False) for r in refs if isinstance(r, dict)):
            all_ok = False
        return all_ok
    if role == "code_auditor":
        return bool(data.get("aligned")) and not data.get("discrepancies")
    if role == "score_verifier":
        return bool(data.get("reproduced")) and not data.get("mismatches")
    return False


CHECKS: list[tuple[str, str, str]] = [
    ("score_verification", "score_verifier", "I1 Score verification: rerun code and match reported numbers"),
    ("specification_compliance", "validation_filter", "I2 Specification compliance: no rule-breaking or reward hacking"),
    ("reference_verification", "reference_verifier", "I3 Reference verification: no hallucinated citations"),
    ("method_code_alignment", "code_auditor", "I4 Method-code alignment: manuscript matches implementation"),
]


def evaluate_integrity_checks(checks_by_role: dict[str, Any]) -> dict[str, Any]:
    out_checks: dict[str, Any] = {}
    passed_count = 0
    for check_name, role, title in CHECKS:
        data = checks_by_role.get(role) or {}
        passed = _check_passed(role, data) if data else False
        if passed:
            passed_count += 1
        out_checks[check_name] = {
            "title": title,
            "role": role,
            "passed": passed,
            "details": data,
        }
    total = len(CHECKS)
    report = {
        "schema_version": 1,
        "generated_at": utcnow(),
        "passed": passed_count == total,
        "passed_count": passed_count,
        "total": total,
        "checks": out_checks,
        "summary": f"{passed_count}/{total} CoE integrity checks passed",
    }
    return report


def write_integrity_report(store: RunStore, run_id: str, report: dict[str, Any]) -> str:
    text = json.dumps(report, ensure_ascii=False, indent=2) + "\n"
    artifacts = store.run_dir(run_id) / "artifacts" / "integrity_report.json"
    artifacts.parent.mkdir(parents=True, exist_ok=True)
    artifacts.write_text(text, encoding="utf-8")
    final_path = store.final_dir(run_id) / "integrity_report.json"
    final_path.parent.mkdir(parents=True, exist_ok=True)
    final_path.write_text(text, encoding="utf-8")
    return str(final_path)


def compare_metric_dicts(reported: dict[str, Any], reproduced: dict[str, Any], tolerance: float = 0.01) -> list[dict[str, Any]]:
    """Compare flat numeric metrics; returns a list of mismatch descriptions."""
    mismatches: list[dict[str, Any]] = []
    for key, value in (reported or {}).items():
        if not isinstance(value, (int, float)) or isinstance(value, bool):
            continue
        other = deep_get(reproduced, key)
        if not isinstance(other, (int, float)) or isinstance(other, bool):
            mismatches.append({"metric": key, "reported": value, "reproduced": other, "reason": "missing"})
            continue
        if abs(float(value) - float(other)) > tolerance * max(1.0, abs(float(value))):
            mismatches.append({"metric": key, "reported": value, "reproduced": other, "reason": "value mismatch"})
    return mismatches
