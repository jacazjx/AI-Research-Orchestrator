See [AGENTS.md](AGENTS.md) for repository instructions.

Quick orientation:
- Core loop: `research_copilot/engine.py` (persisted state machine + gates/controls).
- Orca adaptation: `research_copilot/adapters/orca.py` (worktree + agent launch, or supervised orchestration workers).
- Orca role prompts live in `prompts/common.md` and `prompts/roles/*.md`. Run `python scripts/gen_prompts.py` to update the standalone plugin bundle.
- Python CLI task contracts in `research_copilot/roles.py` are separate from the 16 Orca roles.
- Example problem pack (Bandits / FVTG-CP): `examples/bandits_fvtg_cp/`.
- Orca sidebar plugin: `orca-plugin/research-copilot/` (run `orca plugin test .`, `orca plugin check .`).
- Tests: `python -m unittest discover -s tests -v`.
