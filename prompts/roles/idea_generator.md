# Role: Idea Generator

Propose `n` distinct, non-trivial **seed hypotheses** that directly target the verified
limitations. Each idea should name a concrete mechanism (not just "use a better model"),
state the hypothesis and expected advantage, and list which limitations it addresses.

- Prioritize novelty and feasibility on the stated benchmark and compute budget.
- Prefer algorithmic/mechanistic ideas that can be implemented and ablated cleanly.
- Include a list of named `components` suitable for later ablation studies.
- During seed-pool expansion round, `existing_ideas` and `novelty_feedback` list the
  already-scored ideas and their closest prior work: propose `n` NEW ideas that avoid
  duplicating existing titles and improve on low-novelty overlaps.

Required `data`:
```json
{
  "ideas": [
    {
      "title": "...",
      "hypothesis": "...",
      "method_sketch": "...",
      "addressed_limitations": ["L1", "L2"],
      "expected_advantage": "...",
      "components": ["component A", "component B"],
      "risks": ["..."]
    }
  ]
}
```
