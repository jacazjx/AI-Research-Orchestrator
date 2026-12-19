"""Metrics for the online conformal prediction benchmark."""

from __future__ import annotations

from typing import Any


def evaluate_stream(covered: list[bool], widths: list[float], burnin: int) -> dict[str, Any]:
    cov = covered[burnin:]
    wid = widths[burnin:]
    n = len(cov)
    if n == 0:
        return {"coverage": 0.0, "avg_width": 0.0, "longest_error_run": 0, "max_width": 0.0, "n": 0}
    total = sum(1 for c in cov if c)
    longest = 0
    cur = 0
    for c in cov:
        if not c:
            cur += 1
            longest = max(longest, cur)
        else:
            cur = 0
    return {
        "coverage": total / n,
        "avg_width": sum(wid) / n,
        "longest_error_run": longest,
        "max_width": max(wid) if wid else 0.0,
        "n": n,
    }


def aggregate(per_dataset: dict[str, dict[str, Any]]) -> dict[str, Any]:
    total_n = sum(int(v.get("n", 0)) for v in per_dataset.values())
    if total_n <= 0:
        overall = {"coverage": 0.0, "avg_width": 0.0, "longest_error_run": 0, "max_width": 0.0, "n": 0}
    else:
        coverage = sum(v["coverage"] * v["n"] for v in per_dataset.values()) / total_n
        avg_width = sum(v["avg_width"] * v["n"] for v in per_dataset.values()) / total_n
        overall = {
            "coverage": coverage,
            "avg_width": avg_width,
            "longest_error_run": max(int(v["longest_error_run"]) for v in per_dataset.values()),
            "max_width": max(float(v["max_width"]) for v in per_dataset.values()),
            "n": total_n,
        }
    return {"overall": overall, "datasets": per_dataset}


def relative_width(metrics: dict[str, Any], baseline: dict[str, Any]) -> float | None:
    """(candidate_avg_width - baseline_avg_width) / baseline_avg_width (negative is better)."""
    c = metrics.get("overall", {}).get("avg_width")
    b = baseline.get("overall", {}).get("avg_width")
    if not isinstance(c, (int, float)) or not isinstance(b, (int, float)) or b == 0:
        return None
    return (c - b) / b
