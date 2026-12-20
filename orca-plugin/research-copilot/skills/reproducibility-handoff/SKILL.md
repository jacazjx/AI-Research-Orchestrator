---
name: reproducibility-handoff
description: Assemble a manifest and a runnable handoff for existing research artifacts without republishing them.
---

# Reproducibility handoff

Use when someone wants another person to reproduce an existing result or take over an existing research artifact. Do not use to design a new experiment, audit a scientific claim on its merits, or certify submission compliance.

1. Choose the results to reproduce. Map each figure, table, or claim to its exact run or data snapshot, config, code revision, generator, and expected output. Record dependency and hardware constraints that affect execution. Distinguish launch commands that were actually used from a proposed command.
2. Document data and code access separately: verified public locator and version, controlled-access route, or unavailable with a reason. Do not claim that material is public or released when access has not been checked. Exclude secrets, private data, unpublished third-party files, and ambient working copies; never upload or change access yourself.
3. Provide the lowest-cost first check (for example, regenerate one table from saved outputs). If execution was authorized and done, report the command and the observed result; otherwise mark it unrun. Distinguish recomputing a figure from replaying training and list what is required for each.

Return one manifest or handoff at the requested location. Point to canonical artifacts rather than making multiple copies. A missing input stays unresolved; never reconstruct it by guessing.

[Workflow reference](https://github.com/Orchestra-Research/AI-Research-SKILLs/tree/main/22-agent-native-research-artifact). [Data availability reference](https://github.com/Yuan1z0825/nature-skills/tree/main/skills/nature-data). ResearchCopilot original; no upstream text, assets or scripts bundled.
