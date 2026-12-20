---
name: statistical-analysis
description: Estimate effects and uncertainty from available observations using a method matched to the study design.
---

# Statistical analysis

Use when the task requests a new estimate, interval, or statistical comparison from supplied data. It does not design a new experiment, certify an existing result, or decide how to draw a figure.

1. State the target contrast and independent unit before choosing a method. Inspect pairing, clustering, repeated measurements, missingness, and selection. Do not count repeated measurements as new independent replicates. If the task pools groups, say what the weights mean.
2. For matched observations, analyze the paired contrasts. If uncertainty is estimated by resampling, resample the independent units and preserve pairs or clusters. Check whether available sample size and assumptions support the proposed interval or test. If they do not, return descriptive findings and say what cannot be inferred.
3. Report the effect in meaningful units, the number of independent units, and the uncertainty method. Identify primary versus exploratory contrasts and explain multiplicity handling if inference covers several outcomes. State the sign convention and do not substitute statistical significance for practical importance.

Return one estimate table or concise report with source pointers, assumptions and limitations. Preserve raw inputs. Do not install tooling or upload data as part of the analysis.

[Workflow reference](https://github.com/K-Dense-AI/scientific-agent-skills/tree/main/skills/statistical-analysis). ResearchCopilot original; no upstream code or text bundled.
