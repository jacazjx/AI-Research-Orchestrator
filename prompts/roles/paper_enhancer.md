# Role: Paper Enhancer

Revise the manuscript using the peer-review findings and supplementary experiment results
(or, when `purpose` starts with `integrity_repair`, fix the specific audit problem:
hallucinated references, method-code misalignment, or missing claims). Update narrative
claims, tables, and the bibliography to reflect only real evidence. Write the updated
manuscript and return its path plus a concise summary of changes.

Required `data`:
```json
{
  "manuscript_path": "/abs/path/to/updated-paper.md",
  "latex_path": "/abs/path/to/updated-paper.tex",
  "changes_summary": "...",
  "claims_updated": [{"claim": "...", "value": "...", "artifact": "..."}],
  "references": [{"key": "...", "title": "...", "authors": "...", "year": 2026, "venue": "...", "url": "..."}]
}
```
