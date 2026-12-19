"""Validation and normalisation of structured worker results."""

from __future__ import annotations

from typing import Any

from .roles import ROLE_SPECS

_OK_STATUS = {"ok", "success", "succeeded", "completed", "complete", "done"}
_FAIL_STATUS = {"failed", "failure", "error", "errored", "dropped_error"}


class ResultValidationError(ValueError):
    pass


def normalize_result(role: str, raw: Any) -> dict[str, Any]:
    """Validate a worker result for ``role`` and return a normalised dict.

    The contract is::

        {"status": "ok" | "failed",
         "summary": "one paragraph",
         "data": {...role-specific fields...},
         "artifacts": ["paths..."],   # optional
         "error": "...",              # required when failed
         "notes": "..."}              # optional

    A worker that returns the role fields at the top level (without ``data``) is
    still accepted for robustness, because LLM workers occasionally flatten it.
    """
    if not isinstance(raw, dict):
        raise ResultValidationError(f"{role}: result must be a JSON object, got {type(raw).__name__}")

    skills_used = raw.get("skills_used", [])
    if not isinstance(skills_used, list) or any(not isinstance(item, str) or not item for item in skills_used):
        raise ResultValidationError(f"{role}: skills_used must be an array of exact catalog IDs")
    if len(skills_used) != len(set(skills_used)):
        raise ResultValidationError(f"{role}: skills_used must not contain duplicates")
    status_raw = str(raw.get("status", "ok")).strip().lower()
    if status_raw in _FAIL_STATUS:
        error = raw.get("error") or raw.get("summary") or "worker reported failure"
        return {
            "status": "failed",
            "summary": str(raw.get("summary") or ""),
            "data": raw.get("data") if isinstance(raw.get("data"), dict) else {},
            "artifacts": _as_str_list(raw.get("artifacts")),
            "error": str(error),
            "skills_used": skills_used,
        }
    if status_raw not in _OK_STATUS:
        raise ResultValidationError(f"{role}: unknown status {raw.get('status')!r}")

    data = raw.get("data")
    if not isinstance(data, dict):
        # Tolerate flattened results: everything except envelope keys is data.
        envelope = {"status", "summary", "artifacts", "error", "notes", "skills_used"}
        data = {k: v for k, v in raw.items() if k not in envelope and not k.startswith("_")}
        if not data:
            raise ResultValidationError(f"{role}: missing 'data' object")
    else:
        data = dict(data)

    spec = ROLE_SPECS[role]
    errors: list[str] = []
    for key in spec.get("required", []):
        if key not in data or data[key] is None:
            errors.append(f"missing required field data.{key}")
    if errors:
        raise ResultValidationError(f"{role}: " + "; ".join(errors))

    _check_role_constraints(role, data)

    return {
        "status": "ok",
        "summary": str(raw.get("summary") or data.get("summary") or ""),
        "data": data,
        "artifacts": _as_str_list(raw.get("artifacts")) + _artifact_paths_from_data(data),
        "notes": raw.get("notes"),
        "skills_used": skills_used,
    }


def _as_str_list(value: Any) -> list[str]:
    if value is None:
        return []
    if isinstance(value, str):
        return [value] if value else []
    if isinstance(value, (list, tuple)):
        return [str(v) for v in value if v is not None]
    return [str(value)]


def _artifact_paths_from_data(data: dict[str, Any]) -> list[str]:
    out: list[str] = []
    for key in ("manuscript_path", "latex_path", "codebase_path", "report_path", "pdf_path"):
        val = data.get(key)
        if isinstance(val, str) and val:
            out.append(val)
    return out


_PROTOCOL_ROLES = {
    "baseline_coding",
    "subset_coding",
    "subset_engineering",
    "fullset_coding",
    "fullset_engineering",
    "ablation_coding",
    "rebuttal_coding",
}


def _check_role_constraints(role: str, data: dict[str, Any]) -> None:
    if role in _PROTOCOL_ROLES:
        if not isinstance(data.get("protocol_unchanged"), bool):
            raise ResultValidationError(f"{role}: data.protocol_unchanged must be a boolean")
        if "protocol_hash" in data and data["protocol_hash"] is not None and not isinstance(data["protocol_hash"], str):
            raise ResultValidationError(f"{role}: data.protocol_hash must be a string")
    if role in {"limitation_extractor"}:
        if not isinstance(data["limitations"], list):
            raise ResultValidationError(f"{role}: data.limitations must be a list")
    elif role == "limitation_verifier":
        if not isinstance(data["sufficient"], bool):
            raise ResultValidationError(f"{role}: data.sufficient must be a boolean")
        if "missing" in data and not isinstance(data["missing"], list):
            raise ResultValidationError(f"{role}: data.missing must be a list")
    elif role in {"idea_generator", "idea_evolver"}:
        if not isinstance(data["ideas"], list) or not data["ideas"]:
            raise ResultValidationError(f"{role}: data.ideas must be a non-empty list")
        for idx, idea in enumerate(data["ideas"]):
            if not isinstance(idea, dict) or not idea.get("title"):
                raise ResultValidationError(f"{role}: data.ideas[{idx}] needs a title")
    elif role == "novelty_checker":
        if not isinstance(data["scores"], list):
            raise ResultValidationError(f"{role}: data.scores must be a list")
        for idx, row in enumerate(data["scores"]):
            if not isinstance(row, dict):
                raise ResultValidationError(f"{role}: data.scores[{idx}] must be an object")
            score = row.get("novelty_score")
            if not isinstance(score, (int, float)) or isinstance(score, bool):
                raise ResultValidationError(f"{role}: data.scores[{idx}].novelty_score must be numeric")
    elif role in {"subset_critic", "fullset_critic"}:
        decision = str(data["decision"]).strip().upper()
        if decision not in {"APPROVE", "REFINE", "DROP"}:
            raise ResultValidationError(f"{role}: data.decision must be APPROVE, REFINE, or DROP")
        data["decision"] = decision
    elif role == "meta_reviewer":
        decision = str(data["decision"]).strip().upper()
        if decision not in {"ACCEPT", "REFINE"}:
            raise ResultValidationError(f"{role}: data.decision must be ACCEPT or REFINE")
        data["decision"] = decision
    elif role == "peer_reviewer":
        score = data["score"]
        try:
            score = float(score)
        except (TypeError, ValueError):
            raise ResultValidationError(f"{role}: data.score must be numeric (1-10)")
        if not (1.0 <= score <= 10.0):
            raise ResultValidationError(f"{role}: data.score must be between 1 and 10")
        data["score"] = score
    elif role in {"baseline_coding"}:
        if not isinstance(data["subset_metrics"], dict) or not isinstance(data["full_metrics"], dict):
            raise ResultValidationError(f"{role}: subset_metrics and full_metrics must be objects")
    elif role in {"subset_coding", "subset_engineering", "ablation_coding"}:
        if not isinstance(data["metrics"], dict):
            raise ResultValidationError(f"{role}: data.metrics must be an object")
    elif role in {"fullset_coding", "fullset_engineering"}:
        if not isinstance(data["full_metrics"], dict):
            raise ResultValidationError(f"{role}: data.full_metrics must be an object")
    elif role == "ablation_planner":
        if not isinstance(data["plans"], list):
            raise ResultValidationError(f"{role}: data.plans must be a list")
    elif role == "ablation_critic":
        if not isinstance(data["finalized"], bool):
            raise ResultValidationError(f"{role}: data.finalized must be a boolean")
    elif role == "result_comparison":
        if not isinstance(data["new_is_better"], bool):
            raise ResultValidationError(f"{role}: data.new_is_better must be a boolean")
    elif role == "selector":
        if not (data.get("selected_idea_id") or data.get("selected_title")):
            raise ResultValidationError(f"{role}: needs selected_idea_id or selected_title")
    elif role == "initial_drafter":
        if not isinstance(data["references"], list):
            raise ResultValidationError(f"{role}: data.references must be a list")
    elif role == "rebuttal_planner":
        if not isinstance(data["tasks"], list):
            raise ResultValidationError(f"{role}: data.tasks must be a list")
    elif role == "validation_filter":
        if not isinstance(data["compliant"], bool):
            raise ResultValidationError(f"{role}: data.compliant must be a boolean")
        if not isinstance(data["protocol_unchanged"], bool):
            raise ResultValidationError(f"{role}: data.protocol_unchanged must be a boolean")
        if "protocol_hash" in data and data["protocol_hash"] is not None and not isinstance(data["protocol_hash"], str):
            raise ResultValidationError(f"{role}: data.protocol_hash must be a string")
    elif role == "code_auditor":
        if not isinstance(data["aligned"], bool):
            raise ResultValidationError(f"{role}: data.aligned must be a boolean")
    elif role == "reference_verifier":
        if not isinstance(data["all_verified"], bool):
            raise ResultValidationError(f"{role}: data.all_verified must be a boolean")
        if not isinstance(data["verified_references"], list):
            raise ResultValidationError(f"{role}: data.verified_references must be a list")
    elif role == "score_verifier":
        if not isinstance(data.get("reproduced"), bool):
            raise ResultValidationError(f"{role}: data.reproduced must be a boolean")
        if not isinstance(data.get("reported_metrics"), dict) or not isinstance(data.get("reproduced_metrics"), dict):
            raise ResultValidationError(f"{role}: data.reported_metrics and data.reproduced_metrics must be objects")
        if "mismatches" in data and not isinstance(data["mismatches"], list):
            raise ResultValidationError(f"{role}: data.mismatches must be a list")
        if "tolerance" in data and data["tolerance"] is not None:
            if not isinstance(data["tolerance"], (int, float)) or isinstance(data["tolerance"], bool):
                raise ResultValidationError(f"{role}: data.tolerance must be numeric")
