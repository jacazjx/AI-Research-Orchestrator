"""Prompt assembly for ScientistTwo worker tasks."""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

from .models import compact_json
from .roles import ROLE_SPECS

PROMPTS_DIR = Path(__file__).resolve().parent.parent / "prompts"


def _read_prompt_file(path: Path) -> str:
    try:
        return path.read_text(encoding="utf-8").strip()
    except OSError:
        return ""


def problem_brief(problem: dict[str, Any]) -> str:
    lines = [f"## Research Problem: {problem.get('title', problem.get('id'))}"]
    if problem.get("domain"):
        lines.append(f"- Domain: {problem['domain']}")
    if problem.get("research_question"):
        lines.append(f"- Research question: {problem['research_question']}")
    baseline = problem.get("baseline") or {}
    if baseline:
        lines.append(
            "- Human SOTA baseline: "
            + "; ".join(f"{k}={v}" for k, v in baseline.items() if isinstance(v, (str, int, float)) and v != "")
        )
    benchmarks = problem.get("benchmarks")
    if benchmarks:
        lines.append("- Benchmarks / protocol:\n```json\n" + compact_json(benchmarks, 4000) + "\n```")
    if problem.get("metrics"):
        lines.append("- Metrics: " + ", ".join(str(m) for m in problem["metrics"]))
    if problem.get("constraints"):
        lines.append("- Task constraints and hard rules:")
        lines.extend(f"  - {c}" for c in problem["constraints"])
    if problem.get("deliverables"):
        lines.append("- Deliverables: " + "; ".join(str(d) for d in problem["deliverables"]))
    if problem.get("acceptance"):
        lines.append("- Acceptance criteria: " + compact_json(problem["acceptance"], 2000))
    if problem.get("notes"):
        lines.append("- Additional notes: " + str(problem["notes"]))
    return "\n".join(lines)


def result_contract(role: str, result_path: str | Path) -> str:
    spec = ROLE_SPECS[role]
    required = ", ".join(spec.get("required", []))
    return f"""## Required Output Contract

Write a single UTF-8 JSON file to this exact absolute path when you are done:

`{result_path}`

Use this envelope:

```json
{{
  "status": "ok",
  "summary": "one-paragraph summary of what you did and what you found",
  "data": {{ ... role-specific fields ... }},
  "artifacts": ["optional absolute paths of important files you produced"],
  "notes": "optional notes"
}}
```

Required `data` fields for role `{role}`: {required}.

If you truly cannot complete the task, still write the JSON file with
`{{"status":"failed","summary":"...","error":"reason"}}` instead of leaving it missing.
Write the result file atomically or as a single final write; do not place partial JSON.
"""


def common_rules(problem: dict[str, Any]) -> str:
    doc = _read_prompt_file(PROMPTS_DIR / "common.md")
    if doc:
        return doc
    return """# Shared ScientistTwo Worker Rules

You are one specialized agent inside the ScientistTwo autonomous research loop.
Follow scientific rigor and the CoE integrity rules:
- Do not modify evaluation datasets, metrics, or protocol files to manufacture gains.
- Report negative results honestly; never fabricate numbers.
- Every numeric claim must come from an executed artifact.
- Write the required structured result JSON file before ending your turn.
"""


def build_prompt(
    problem: dict[str, Any],
    run: dict[str, Any],
    task: dict[str, Any],
    result_path: str | Path,
) -> str:
    role = task["role"]
    spec = ROLE_SPECS[role]
    role_doc = _read_prompt_file(PROMPTS_DIR / "roles" / f"{role}.md")
    if not role_doc:
        role_doc = f"You are the {role} agent. {spec['description']}"
    workspace = task.get("workspace") or {}
    workspace_text = (
        f"An isolated Orca worktree is prepared for this task at `{workspace.get('path')}`. "
        "Work on code inside that workspace; write structured results and run artifacts to the absolute `artifacts_dir` path."
        if task.get("isolated")
        else "Use the current project workspace for read-only analysis and write outputs under the run artifacts directory."
    )
    context = task.get("context") or {}
    inputs = task.get("inputs") or []
    inputs_text = "\n".join(f"- `{p}`" for p in inputs) if inputs else "- (see context JSON above)"
    state_digest = {
        "run_id": run["run_id"],
        "phase": run.get("phase"),
        "status": run.get("status"),
        "problem_id": run.get("problem_id"),
    }
    return "\n\n".join(
        [
            common_rules(problem),
            f"# Your Role: `{role}` — {spec.get('label', role)}\n\n{spec['description']}\n\n{role_doc}",
            problem_brief(problem),
            "## Run Context\n\n```json\n" + compact_json(state_digest) + "\n```",
            "## Task\n\n"
            f"- Task id: `{task['id']}`\n- Title: {task.get('title')}\n"
            f"- Assigned Orca agent: `{task.get('agent')}`\n"
            f"- Workspace: {workspace_text}\n"
            f"- Artifact directory (absolute): `{Path(task['artifacts_dir'])}`\n"
            f"- Inputs:\n{inputs_text}",
            "## Task Context (authoritative state from the coordinator)\n\n```json\n"
            + compact_json(context, 28000)
            + "\n```",
            result_contract(role, result_path),
            "## Final Checklist\n\n"
            "- [ ] I respected evaluation protocol/data/metric immutability.\n"
            "- [ ] I ran or inspected the real artifacts behind every reported number.\n"
            f"- [ ] I wrote valid JSON to `{result_path}`.\n"
            "- [ ] My final message is a concise summary of the result and any open risks.\n",
        ]
    )


def compact_task_brief(task: dict[str, Any], prompt_path: str | Path, result_path: str | Path) -> str:
    """Short prompt handed to an Orca agent; the full specification is on disk."""
    return (
        f"You are a ScientistTwo worker for role `{task['role']}` (task `{task['id']}`).\n"
        f"Read the full task specification at `{prompt_path}` and execute it carefully.\n"
        f"When finished you MUST write the structured JSON result to `{result_path}`.\n"
        "Do not skip the result file; the coordinator reads it to continue the research loop. "
        "End with a brief summary."
    )
