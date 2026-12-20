---
name: low-budget-experiment
description: Design a minimal matched falsification test with a cost estimate and stop rule.
---

# Low-budget experiment planning

Use when testing a mechanism, choosing an ablation, or deciding whether to scale an experiment.

1. State one claim the test can falsify and the cheapest observable contrast. Reuse matching logs or fixtures before asking for a new run.
2. Hold the research question, data split, relevant budget, and evaluation endpoint fixed. Vary one mechanism and use a matched control. Estimate work from actual batches or requests; distinguish local, server and evaluation cost.
3. Predeclare the stop/go criterion, how to interpret an inconclusive result, and what can be learned without scaling.

Return a plan, cost estimate (or unknown with reason), matched comparison, and stop rule. This skill plans experiments; it does not authorize running them or tuning on held-out data.
