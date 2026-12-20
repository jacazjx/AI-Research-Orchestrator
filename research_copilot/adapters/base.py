"""Worker adapter interface used by the ResearchCopilot engine."""

from __future__ import annotations

from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

from ..store import RunStore


@dataclass
class PollResult:
    state: str  # "running" | "completed" | "failed"
    result: dict[str, Any] | None = None
    log: str = ""
    error: str | None = None
    raw: dict[str, Any] = field(default_factory=dict)


class WorkerAdapter:
    """Dispatches one ResearchCopilot role task and reports when it has a result."""

    name = "base"

    def __init__(
        self,
        store: RunStore,
        project_root: str | Path,
        problem: dict[str, Any],
        run_config: dict[str, Any],
        options: dict[str, Any] | None = None,
    ):
        self.store = store
        self.project_root = Path(project_root).resolve()
        self.problem = problem
        self.run_config = run_config
        self.options = options or {}

    def start(self, task: dict[str, Any], run: dict[str, Any], prompt_text: str) -> dict[str, Any]:
        """Start a task. Returns metadata stored in ``task['orca']``."""
        raise NotImplementedError

    def retry(self, task: dict[str, Any], run: dict[str, Any], prompt_text: str) -> dict[str, Any]:
        """Re-start a task after an invalid result (default: fresh start)."""
        return self.start(task, run, prompt_text)

    def poll(self, task: dict[str, Any], run: dict[str, Any]) -> PollResult:
        """Return the current state of a started task."""
        raise NotImplementedError

    def stop(self, task: dict[str, Any], run: dict[str, Any], reason: str = "") -> None:
        """Best-effort cancellation of a running task."""
        return None

    def describe(self) -> dict[str, Any]:
        return {"name": self.name, "project_root": str(self.project_root)}
