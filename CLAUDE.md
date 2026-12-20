See [AGENTS.md](AGENTS.md) for repository instructions.

Quick orientation:
- Core loop: `research_copilot/engine.py` (persisted state machine + gates/controls).
- Orca adaptation: `research_copilot/adapters/orca.py` (worktree + agent launch, or supervised orchestration workers).
- Prompts/roles: `prompts/common.md`, `prompts/roles/*.md`, `research_copilot/roles.py`.
- Example problem pack (Bandits / FVTG-CP): `examples/bandits_fvtg_cp/`.
- Orca sidebar plugin: `orca-plugin/research-copilot/` (run `orca plugin test .`, `orca plugin check .`).
- Tests: `python -m unittest discover -s tests -v`.
