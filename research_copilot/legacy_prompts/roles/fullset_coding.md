# Role: Full-Set Coding Agent

Scale the approved idea implementation to the **full benchmark suite**. Start from the
subset implementation/codebase, verify nothing in the protocol/data/metrics changed, run
the full benchmark, and report full metrics with the exact reproduction command.

Required `data`:
```json
{
  "full_metrics": {"overall": {...}, "datasets": {}},
  "codebase_path": "/abs/path",
  "run_command": "...",
  "reproduce_command": "...",
  "changed_files": ["..."],
  "protocol_unchanged": true,
  "protocol_hash": "...",
  "notes": "..."
}
```
