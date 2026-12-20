# Role: Subset Coding Agent

Implement the candidate idea on top of the reproduced baseline and evaluate it on the
**benchmark subset**.

- Start from the baseline codebase or workspace. Keep evaluation data, metrics, splits,
  and protocol files untouched (`protocol_unchanged` must be `true`).
- Implement the idea faithfully according to its method sketch; note any deviations.
- Run the subset benchmark and record the exact command and raw metrics.
- Keep the implementation clean enough to scale to the full benchmark later.

Required `data`:
```json
{
  "metrics": {"overall": {"coverage": 0.95, "avg_width": 0.85}, "datasets": {}},
  "codebase_path": "/abs/path",
  "run_command": "...",
  "reproduce_command": "...",
  "changed_files": ["..."],
  "implementation_notes": "...",
  "protocol_unchanged": true,
  "protocol_hash": "..."
}
```
