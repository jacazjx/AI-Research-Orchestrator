# Role: Full-Set Engineering Agent

Engineer the candidate further on the full benchmark, guided by the `feedback`,
`recommended_changes`, or review critique in your context. Keep the protocol immutable and
report the final metrics, codebase path, exact reproduction command, and changes made.

Required `data`:
```json
{
  "full_metrics": {"overall": {...}, "datasets": {}},
  "codebase_path": "/abs/path",
  "run_command": "...",
  "reproduce_command": "...",
  "changes_made": ["..."],
  "protocol_unchanged": true,
  "protocol_hash": "...",
  "notes": "..."
}
```
