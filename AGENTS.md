# AGENTS.md — ResearchCopilot (Orca)

This repository implements a ResearchCopilot autonomous research loop adapted to the Orca
multi-agent platform.

## Commands agents should know

```bash
python -m research_copilot doctor
python -m research_copilot init --problem examples/bandits_fvtg_cp/problem.json --adapter demo --run-id <id>
python -m research_copilot run <id>
python -m research_copilot status <id> --json
python -m research_copilot control <id> pause|resume|approve|reject|cancel|reassign|set-budget ...
python -m unittest discover -s tests -v
```

Orca plugin (sidebar console): `orca-plugin/research-copilot/`

```bash
cd orca-plugin/research-copilot
orca plugin validate . --json
orca plugin test . --json
orca plugin check . --json
npx tsc -p . --noEmit
```

## Rules when working in this repo

- When adding, changing, or removing a bundled skill, follow [the skill contribution guide](orca-plugin/research-copilot/skills/CONTRIBUTING.md).

- Do **not** modify `examples/bandits_fvtg_cp/benchmark/streams.py` or `metrics.py` when running
  an actual ResearchCopilot experiment: the protocol hash (`protocol_hash()`) is part of the CoE
  specification-compliance audit. Protocol changes invalidate comparisons and should be a
  deliberate, documented benchmark revision.
- Every research run is recorded under `.research/runs/<run_id>/`. Do not hand-edit run state
  except through `research_copilot` CLI/controls; keep artifacts and result JSON valid.
- The `demo` adapter is a scripted reference path for offline verification; use `--adapter orca`
  for real multi-agent discovery through Orca worktrees and agents.
- When using Orca primitives, prefer `orca worktree create` / `orca agent launch` (agent
  backend) or `orca orchestration worker-start` (orchestration backend) through
  `research_copilot/adapters/orca.py`; do not weaken isolation or add evaluation tampering.
- Run the Python test suite and the Orca plugin test/check commands after changes.
