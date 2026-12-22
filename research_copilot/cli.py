"""Command-line interface for the Orca-adapted ResearchCopilot system."""

from __future__ import annotations

import argparse
import json
import os
import subprocess
import sys
from pathlib import Path
from typing import Any

from . import __version__
from .adapters import create_adapter
from .config import build_run_config, load_problem, parse_key_value_overrides
from .engine import Engine, finalize_terminal_run
from .models import compact_json, slugify
from .skill_library import manage_library
from .store import RunStore, read_run_detail, summarize_run


def _research_root(args: argparse.Namespace) -> Path:
    explicit = getattr(args, "research_root", None)
    if explicit:
        return Path(explicit).resolve()
    env = os.environ.get("RESEARCH_COPILOT_RESEARCH_ROOT")
    if env:
        return Path(env).resolve()
    return Path.cwd() / ".research"


def _resolve_run_id(store: RunStore, run_id: str | None) -> str:
    if run_id:
        return run_id
    return store.latest_run_id()


def _print_json(obj: Any) -> None:
    print(json.dumps(obj, ensure_ascii=False, indent=2))


def cmd_init(args: argparse.Namespace) -> int:
    problem = load_problem(args.problem)
    role_agent_overrides: dict[str, dict[str, Any]] = {}
    for item in args.role_agent or []:
        if "=" not in item:
            raise SystemExit(f"--role-agent expects role=agent, got {item!r}")
        role, agent = item.split("=", 1)
        role_agent_overrides.setdefault(role, {})["agent"] = agent
    for item in args.role_model or []:
        if "=" not in item:
            raise SystemExit(f"--role-model expects role=model, got {item!r}")
        role, model = item.split("=", 1)
        role_agent_overrides.setdefault(role, {})["model"] = model
    budgets = parse_key_value_overrides(args.budget, type_cast=str)
    # Cast numeric-looking overrides to int/float using default budget types.
    typed_budgets: dict[str, Any] = {}
    for key, val in budgets.items():
        default = problem["budgets"].get(key)
        if isinstance(default, bool):
            typed_budgets[key] = str(val).lower() in {"1", "true", "yes", "on"}
        elif isinstance(default, int):
            typed_budgets[key] = int(float(val))
        elif isinstance(default, float):
            typed_budgets[key] = float(val)
        else:
            typed_budgets[key] = val
    adapter_options: dict[str, Any] = {}
    if args.orca_backend:
        adapter_options["backend"] = args.orca_backend
    if args.orca_bin:
        adapter_options["orca_bin"] = args.orca_bin
    if args.no_sync_working_tree:
        adapter_options["sync_working_tree"] = False
    if args.orca_surface:
        adapter_options["surface"] = args.orca_surface
    config = build_run_config(
        problem,
        adapter=args.adapter,
        project_root=args.project_root or Path.cwd(),
        gates=args.gate if args.gate is not None else None,
        budget_overrides=typed_budgets,
        agent_overrides=role_agent_overrides,
        adapter_options=adapter_options,
    )
    store = RunStore(_research_root(args))
    run = store.create_run(problem, config, run_id=args.run_id)
    summary = summarize_run(run)
    if args.json:
        _print_json(summary)
    else:
        print(f"Created run {run['run_id']} for problem '{problem['id']}' (adapter={args.adapter})")
        print(f"Run directory: {store.run_dir(run['run_id'])}")
    return 0


def cmd_run(args: argparse.Namespace) -> int:
    store = RunStore(_research_root(args))
    run_id = _resolve_run_id(store, args.run_id)
    run = store.load_run(run_id)
    config = run["config"]
    problem = run.get("problem_snapshot") or load_problem(config["problem_path"])
    adapter_spec = args.adapter or config.get("adapter") or "mock"
    options = dict(config.get("adapter_options") or {})
    if args.orca_backend:
        options["backend"] = args.orca_backend
    if args.orca_bin:
        options["orca_bin"] = args.orca_bin
    if args.poll_interval is not None:
        pass
    adapter = create_adapter(adapter_spec, store, config.get("project_root", str(Path.cwd())), problem, config, options)
    engine = Engine(store, problem, adapter, run_id, poll_interval=args.poll_interval if args.poll_interval is not None else 1.0)
    last_phase = [None]
    last_status = [None]

    def on_step(eng: Engine, step_no: int, status: str) -> None:
        phase = eng.run.get("phase")
        if phase != last_phase[0] or status != last_status[0]:
            if not args.json:
                print(f"[{step_no}] phase={phase} status={status} active={len(eng.run.get('active_tasks') or [])}", flush=True)
            last_phase[0] = phase
            last_status[0] = status

    final = engine.run_until_stop(max_steps=args.max_steps, poll_interval=args.poll_interval, on_step=on_step)
    final_run = store.load_run(run_id)
    if args.json:
        _print_json(read_run_detail(store, run_id))
    else:
        summary = summarize_run(final_run)
        print(
            f"Run {run_id}: status={summary['status']} phase={summary['phase']} "
            f"outcome={summary['outcome']} tasks={len(final_run.get('task_ids', []))}"
        )
        if final_run.get("error"):
            print(f"Error: {final_run['error']}")
        final_info = (final_run.get("state") or {}).get("final") or {}
        if final_info.get("report_path"):
            print(f"Final report: {final_info['report_path']}")
        gate = (final_run.get("control") or {}).get("pending_gate")
        if gate:
            print(f"Waiting for approval at gate '{gate.get('id')}': {gate.get('message')}")
            print(f"Approve with: research-copilot control {run_id} approve")
    if final == "failed":
        return 1
    if final == "completed" and final_run.get("outcome") == "completed_with_audit_failures":
        return 2
    return 0


def cmd_step(args: argparse.Namespace) -> int:
    args.max_steps = 1 if args.max_steps is None else args.max_steps
    return cmd_run(args)


def cmd_status(args: argparse.Namespace) -> int:
    store = RunStore(_research_root(args))
    run_id = _resolve_run_id(store, args.run_id)
    detail = read_run_detail(store, run_id, event_tail=args.tail)
    if args.json:
        _print_json(detail)
        return 0
    s = detail["summary"]
    print(f"Run: {s['run_id']} — {s['title']} [{s['status']}]")
    print(f"Phase: {s['phase']}  Outcome: {s['outcome']}  Adapter: {s['adapter']}")
    print(f"Limitations: {s['limitations']}  Ideas: {s['ideas']}  Successful: {s['successful_ideas']}  Round: {s['round']}")
    if s.get("best_idea"):
        print(f"Best idea: {s['best_idea']}")
    if s.get("review_score") is not None:
        print(f"Last review score: {s['review_score']}  Meta: {s['meta_decision']}")
    if s.get("integrity_passed") is not None:
        print(f"Integrity passed: {s['integrity_passed']}")
    if s.get("pending_gate"):
        print(f"Pending gate: {s['pending_gate'].get('id')} — {s['pending_gate'].get('message')}")
    if s.get("error"):
        print(f"Error: {s['error']}")
    active = [t for t in detail["tasks"] if t.get("status") in {"running", "starting"}]
    if active:
        print("Active tasks:")
        for t in active:
            print(f"  - {t['id']} [{t['role']}] -> {t['agent']} ({t['title']})")
    print(f"Run dir: {store.run_dir(run_id)}")
    return 0


def cmd_list(args: argparse.Namespace) -> int:
    store = RunStore(_research_root(args))
    rows = store.list_runs()
    if args.json:
        _print_json(rows)
        return 0
    if not rows:
        print("No ResearchCopilot runs yet. Create one with: research-copilot init --problem <problem.json>")
        return 0
    for r in rows:
        print(f"{r['run_id']}  {r['status']:<16} {r['phase']:<14} {r.get('adapter') or '':<6}  {r.get('title')}")
    return 0


def cmd_control(args: argparse.Namespace) -> int:
    store = RunStore(_research_root(args))
    run_id = _resolve_run_id(store, args.run_id)
    kwargs: dict[str, Any] = {}
    if args.role:
        kwargs["role"] = args.role
    if args.roles:
        roles = [item.strip() for item in args.roles.split(",") if item.strip()]
        if roles:
            kwargs["roles"] = roles
    if args.agent:
        kwargs["agent"] = args.agent
    if args.model:
        kwargs["model"] = args.model
    if args.effort:
        kwargs["effort"] = args.effort
    if args.clear_model:
        kwargs["clear_model"] = True
    if args.note:
        kwargs["note"] = args.note
    if args.key:
        kwargs["key"] = args.key
    if args.value is not None:
        kwargs["value"] = args.value
    gate_id = args.expected_gate_id
    gate_created_at = args.expected_gate_created_at
    if gate_id is not None or gate_created_at is not None:
        if args.action not in {"approve", "reject"} or not gate_id or not gate_created_at:
            raise ValueError("expected gate ID and creation time are required together for approve or reject")
        kwargs["expected_gate"] = (gate_id, gate_created_at)
    current = store.load_run(run_id)
    if args.action == "resume" and current.get("status") in {"failed", "cancelled"}:
        # Manual resume of an unexpectedly terminated run. Rebuild the adapter so
        # failed tasks can be retried / consumed from a late result file.
        config = current.get("config") or {}
        problem = current.get("problem_snapshot") or load_problem(config["problem_path"])
        adapter_spec = config.get("adapter") or "mock"
        options = dict(config.get("adapter_options") or {})
        adapter = create_adapter(adapter_spec, store, config.get("project_root", str(Path.cwd())), problem, config, options)
        engine = Engine(store, problem, adapter, run_id)
        engine.resume_after_stop()
        run = store.load_run(run_id)
    else:
        run = store.apply_control(run_id, args.action, **kwargs)
        if args.action in {"reject", "cancel"} and run.get("status") == "cancelled":
            run = finalize_terminal_run(store, run_id)
    summary = summarize_run(run)
    if args.json:
        _print_json(summary)
    else:
        print(f"Control '{args.action}' applied to {run_id}: status={summary['status']} phase={summary['phase']}")
        if summary.get("pending_gate"):
            print(f"Pending gate: {summary['pending_gate'].get('id')}")
    return 0


def cmd_events(args: argparse.Namespace) -> int:
    store = RunStore(_research_root(args))
    run_id = _resolve_run_id(store, args.run_id)
    events = store.read_events(run_id, tail=args.tail)
    if args.json:
        _print_json(events)
        return 0
    for e in events:
        task = f" [{e.get('task_id')}]" if e.get("task_id") else ""
        print(f"{e.get('ts')} {e.get('event')} [{e.get('phase')}]{task} {e.get('message', '')}")
    return 0


def cmd_doctor(args: argparse.Namespace) -> int:
    import subprocess

    info: dict[str, Any] = {
        "research_copilot_version": __version__,
        "python": sys.version.split()[0],
        "research_root": str(_research_root(args)),
    }
    orca_bin = args.orca_bin or os.environ.get("ORCA_CLI_COMMAND") or "orca"
    info["orca_bin"] = orca_bin
    try:
        status = subprocess.run([orca_bin, "status", "--json"], capture_output=True, text=True, timeout=15)
        info["orca_status_ok"] = status.returncode == 0
    except Exception as exc:
        info["orca_status_ok"] = False
        info["orca_error"] = str(exc)
    try:
        agents = subprocess.run([orca_bin, "agent", "installed", "--json"], capture_output=True, text=True, timeout=15)
        if agents.returncode == 0:
            data = json.loads(agents.stdout)
            rows = (data.get("result") or {}).get("agents") or []
            info["orca_agents"] = [{"id": a.get("id"), "default": a.get("default")} for a in rows]
    except Exception as exc:
        info["orca_agents_error"] = str(exc)
    if args.json:
        _print_json(info)
    else:
        print(f"ResearchCopilot {info['research_copilot_version']} (Python {info['python']})")
        print(f"Research root: {info['research_root']}")
        print(f"Orca CLI: {orca_bin} — reachable: {info.get('orca_status_ok')}")
        if info.get("orca_agents"):
            print("Installed Orca agents: " + ", ".join(a["id"] for a in info["orca_agents"]))
    return 0


def cmd_skill_library(args: argparse.Namespace) -> int:
    try:
        skills = manage_library(args.action, Path(args.request) if args.request else None)
    except (ValueError, OSError) as exc:
        _print_json({"ok": False, "message": str(exc)})
        return 1
    _print_json({"ok": True, "skills": skills})
    return 0


def cmd_migrate_study(args: argparse.Namespace) -> int:
    """Upgrade a plugin study using the same Node controls as its participants."""
    script = Path(__file__).resolve().parents[1] / "scripts" / "migrate_study.mjs"
    if not script.is_file():
        raise FileNotFoundError("Run migrate-study from the ResearchCopilot source checkout")
    if not args.run_id.startswith("agent-") or Path(args.run_id).name != args.run_id:
        raise ValueError("Expected an agent study ID")
    root = RunStore(_research_root(args)).run_dir(args.run_id)
    return subprocess.run(["node", str(script), str(root), str(args.rev), args.problem]).returncode


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(prog="research-copilot", description="ResearchCopilot autonomous research loop adapted to Orca")
    parser.add_argument("--version", action="version", version=f"research-copilot {__version__}")
    parser.add_argument("--research-root", default=None, help="directory that holds .research (default: $RESEARCH_COPILOT_RESEARCH_ROOT or ./.research)")
    sub = parser.add_subparsers(dest="command", required=True)

    p = sub.add_parser("init", help="create a new research run from a problem specification")
    p.add_argument("--problem", required=True)
    p.add_argument("--run-id", default=None)
    p.add_argument("--adapter", default="mock", help="mock | demo | orca | module:Class")
    p.add_argument("--project-root", default=None)
    p.add_argument("--gate", action="append", default=None, help="human approval gate checkpoint (repeatable; overrides problem gates)")
    p.add_argument("--budget", action="append", default=[], help="budget override key=value")
    p.add_argument("--role-agent", action="append", default=[], help="role=agent override")
    p.add_argument("--role-model", action="append", default=[], help="role=model override")
    p.add_argument("--orca-backend", choices=["agent", "orchestration"], default=None)
    p.add_argument("--orca-bin", default=None)
    p.add_argument("--orca-surface", choices=["chat", "terminal"], default=None, help="explicit Orca worker launch surface (default: follow Orca Chat | CLI setting)")
    p.add_argument("--no-sync-working-tree", action="store_true")
    p.add_argument("--json", action="store_true")
    p.set_defaults(func=cmd_init)

    p = sub.add_parser("run", help="drive a run until terminal state, pause, gate, or max steps")
    p.add_argument("run_id", nargs="?")
    p.add_argument("--adapter", default=None)
    p.add_argument("--orca-backend", choices=["agent", "orchestration"], default=None)
    p.add_argument("--orca-bin", default=None)
    p.add_argument("--max-steps", type=int, default=None)
    p.add_argument("--poll-interval", type=float, default=None)
    p.add_argument("--json", action="store_true")
    p.set_defaults(func=cmd_run)

    p = sub.add_parser("step", help="advance a run by one step")
    p.add_argument("run_id", nargs="?")
    p.add_argument("--adapter", default=None)
    p.add_argument("--orca-backend", choices=["agent", "orchestration"], default=None)
    p.add_argument("--orca-bin", default=None)
    p.add_argument("--max-steps", type=int, default=None)
    p.add_argument("--poll-interval", type=float, default=None)
    p.add_argument("--json", action="store_true")
    p.set_defaults(func=cmd_step)

    p = sub.add_parser("status", help="show run status")
    p.add_argument("run_id", nargs="?")
    p.add_argument("--tail", type=int, default=15)
    p.add_argument("--json", action="store_true")
    p.set_defaults(func=cmd_status)

    p = sub.add_parser("list", help="list research runs")
    p.add_argument("--json", action="store_true")
    p.set_defaults(func=cmd_list)

    p = sub.add_parser("control", help="control a run: pause/resume/approve/reject/cancel/reassign/set-budget")
    p.add_argument("run_id", nargs="?")
    p.add_argument("action", choices=["pause", "resume", "approve", "reject", "cancel", "reassign", "set-budget"])
    p.add_argument("--role", default=None)
    p.add_argument("--roles", default=None, help="comma-separated roles for batch reassignment")
    p.add_argument("--agent", default=None)
    p.add_argument("--model", default=None)
    p.add_argument("--effort", default=None)
    p.add_argument("--clear-model", action="store_true", help="clear the role's model override (follow Agent default)")
    p.add_argument("--note", default=None)
    p.add_argument("--expected-gate-id", default=None, help="only act on this pending gate")
    p.add_argument("--expected-gate-created-at", default=None, help="only act on this revision of the gate")
    p.add_argument("--key", default=None)
    p.add_argument("--value", default=None)
    p.add_argument("--json", action="store_true")
    p.set_defaults(func=cmd_control)

    p = sub.add_parser("events", help="print the run event log")
    p.add_argument("run_id", nargs="?")
    p.add_argument("--tail", type=int, default=50)
    p.add_argument("--json", action="store_true")
    p.set_defaults(func=cmd_events)

    p = sub.add_parser("skill-library", help="manage the local shared skill catalog")
    p.add_argument("action", choices=["list", "save", "set-enabled", "remove", "restore"])
    p.add_argument("--request", default=None, help="path to a UTF-8 JSON request")
    p.set_defaults(func=cmd_skill_library)

    p = sub.add_parser("migrate-study", help="upgrade an active 12-role plugin study in place")
    p.add_argument("run_id")
    p.add_argument("--rev", type=int, required=True, help="current revision from node state.mjs show")
    p.add_argument("--problem", required=True, help="existing research contract as UTF-8 JSON")
    p.set_defaults(func=cmd_migrate_study)

    p = sub.add_parser("doctor", help="check Python and Orca CLI readiness")
    p.add_argument("--orca-bin", default=None)
    p.add_argument("--json", action="store_true")
    p.set_defaults(func=cmd_doctor)

    return parser


def main(argv: list[str] | None = None) -> int:
    parser = build_parser()
    args = parser.parse_args(argv)
    try:
        return int(args.func(args) or 0)
    except (FileNotFoundError, FileExistsError, ValueError) as exc:
        print(f"error: {exc}", file=sys.stderr)
        return 1
    except KeyboardInterrupt:
        print("interrupted", file=sys.stderr)
        return 130


if __name__ == "__main__":
    raise SystemExit(main())
