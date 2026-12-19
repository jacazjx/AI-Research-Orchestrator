"""Adapter registry: mock, Orca, and example scripted demo adapters."""

from __future__ import annotations

import importlib
from typing import Any

from ..store import RunStore
from .base import PollResult, WorkerAdapter
from .mock import MockAdapter


def load_adapter_class(spec: str):
    """Resolve ``mock``, ``orca``, ``demo``, or ``module:Class``."""
    if spec == "mock":
        return MockAdapter
    if spec == "orca":
        from .orca import OrcaAdapter

        return OrcaAdapter
    if ":" in spec:
        module_name, class_name = spec.split(":", 1)
        module = importlib.import_module(module_name)
        return getattr(module, class_name)
    raise ValueError(f"unknown adapter: {spec!r}")


def create_adapter(
    spec: str,
    store: RunStore,
    project_root: str,
    problem: dict[str, Any],
    run_config: dict[str, Any],
    options: dict[str, Any] | None = None,
) -> WorkerAdapter:
    if spec == "demo":
        demo = run_config.get("demo_adapter")
        if not demo:
            raise ValueError("adapter 'demo' requested but the problem has no 'demo_adapter'")
        spec = demo
    cls = load_adapter_class(spec)
    return cls(store, project_root, problem, run_config, options)


__all__ = ["PollResult", "WorkerAdapter", "MockAdapter", "create_adapter", "load_adapter_class"]
