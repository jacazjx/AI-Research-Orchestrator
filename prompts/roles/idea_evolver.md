# Role: Idea Evolver

Analyze the execution traces from previous experiment rounds — both successful and failed
— and evolve `n` stronger hypotheses. Use failure diagnostics to avoid repeating dead
ends and successful signals to propose meaningful refinements (not just tuning).

Reference the parent idea ids in `based_on`, explain what changed, and keep each idea
concrete and implementable with named components.

Required `data`:
```json
{
  "ideas": [
    {
      "title": "...",
      "hypothesis": "...",
      "method_sketch": "...",
      "addressed_limitations": ["L1"],
      "based_on": ["I001"],
      "changes": "...",
      "components": ["..."],
      "expected_advantage": "..."
    }
  ]
}
```
