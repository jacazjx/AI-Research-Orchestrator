# AGENTS.md — ResearchCopilot (Orca)

This repository implements ResearchCopilot on the Orca multi-agent platform: an Orca plugin
(`orca-plugin/research-copilot/`) with shared-memory multi-agent workflow rules, an automatic
handoff dispatcher, append-only handoff history, and bundled research skills.

## Commands agents should know

Orca plugin and shared-memory tests:

```bash
cd orca-plugin/research-copilot
node --test src/
orca plugin validate . --json
orca plugin test . --json
orca plugin check . --json
npx tsc -p . --noEmit
```

Regenerate bundled standalone role prompts after editing `prompts/common.md` or `prompts/roles/*.md`:

```bash
python scripts/gen_prompts.py
```

Per-study shared-memory CLI (inside `.research/runs/<run_id>/`):

```bash
node state.mjs problem
node state.mjs plan
node state.mjs show
node state.mjs events
node state.mjs lessons
node state.mjs skills
node state.mjs contacts <role>
```

## Rules when working in this repo

- When adding, changing, or removing a bundled skill, follow [the skill contribution guide](orca-plugin/research-copilot/skills/CONTRIBUTING.md).
- Every research run is recorded under `.research/runs/<run_id>/`. Do not hand-edit `memory/state.json`, `memory/plan.json`, or `memory/problem.json`; mutate them through `node state.mjs` so `memory/events.jsonl` stays accurate.
- After changing `prompts/` or `orca-plugin/research-copilot/src/`, run `python scripts/gen_prompts.py` (when prompts changed), `npx tsc -p . --noEmit`, `orca plugin validate . --json`, `orca plugin test . --json`, and `orca plugin check . --json`.
