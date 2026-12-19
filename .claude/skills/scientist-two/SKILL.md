---
name: scientist-two
description: >-
  Run and operate the Orca-adapted ScientistTwo autonomous research loop in this repository.
  Use when the user asks to start, inspect, control, approve, pause, cancel, reassign, or audit
  a ScientistTwo research run, or when they mention ResearchCopilot, Bandits (FVTG-CP),
  CoE integrity audit, or the ScientistTwo Orca panel.
---

# ScientistTwo on Orca (ResearchCopilot)

You are operating the ScientistTwo implementation in this repository. The engine is a
resumable state machine persisted under `<project>/.research/runs/<run_id>/`.

## Commands

```bash
python -m scientist_two doctor
python -m scientist_two init --problem examples/bandits_fvtg_cp/problem.json --adapter demo --run-id <id>
python -m scientist_two init --problem <problem.json> --adapter orca --orca-backend agent --run-id <id>
python -m scientist_two run <id>            # drives until terminal/pause/gate
python -m scientist_two status <id> --json  # phases, tasks, evidence, audit
python -m scientist_two events <id> --tail 30
python -m scientist_two control <id> pause|resume|approve|reject|cancel|reassign|set-budget
python -m scientist_two list --json
```

- `--adapter demo` = offline scripted reference path (real benchmark execution, no LLM cost).
- `--adapter orca` = real Orca agents. Coding roles get isolated Orca worktrees via
  `orca worktree create` + `orca agent launch`; analysis roles run in the current workspace.
  `--orca-backend orchestration` uses `orca orchestration worker-start` supervised workers.
- Role→agent mapping lives in the problem's `default_agent` + `role_agents`; reassign future
  tasks with `control <id> reassign --role <role> --agent <agent>`.
- Human gates: `--gate after_ideas` (or `"gates": [...]` in problem.json). Approve with
  `control <id> approve`, reject with `control <id> reject`.
- Safety: never edit benchmark streams/metrics/protocol when running an experiment; the CoE
  specification-compliance audit checks `protocol_hash()`. Never fabricate numbers; every
  claim must trace to an artifact/command.

## Operating a run

1. Inspect `status <id> --json` (or the Orca panel) before acting. Active tasks show role,
   agent, isolated workspace, and Orca metadata.
2. If status is `waiting_approval`, explain the pending gate message and ask the user (or use
   the user's instruction) before approving/rejecting.
3. If paused, resume with `control <id> resume` then `run <id>`.
4. If a task failed, read `tasks/<task>.json` and `logs/<task>.log`; fix the cause, or use
   `control` (reassign) before continuing. The run record is authoritative; don't edit
   `run.json` by hand.
5. Final outputs: `final/report.md`, `final/summary.json`, `final/paper.md`, `final/paper.tex`,
   `final/integrity_report.json`.

## Orca sidebar plugin

Located at `orca-plugin/scientist-two/`. Validate/test with:

```bash
cd orca-plugin/scientist-two
orca plugin validate . --json
orca plugin test . --json
orca plugin check . --json
npx tsc -p . --noEmit
```

Load for development with `orca plugin dev watch ./orca-plugin/scientist-two` (asks the user
for approval). The panel reads the same `.research/` record and can approve gates, pause,
resume, cancel, reassign agents, create runs from `examples/*/problem.json`, and launch
`scientist-two run` in an Orca terminal.
