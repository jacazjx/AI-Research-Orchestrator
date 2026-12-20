---
name: research-novelty-positioning
description: Investigate and position a concrete research idea against its closest prior work by reading the actual methods, settings, evidence, and contribution boundaries. Use for novelty checks, nearest-work comparisons, contribution positioning, idea differentiation, or deciding whether an idea should be retained, revised, or abandoned. Do not use for citation-only requests or broad literature surveys with no candidate idea.
---

# Research Novelty Positioning

## Objective

Find the strongest defensible contribution in the user's idea. Similar work is a comparison target, not an automatic rejection. Retain and develop the idea when a meaningful difference remains; stop the novelty argument only when the core problem, mechanism, and claimed contribution materially coincide with prior work.

## Establish the Candidate Claim

Before searching, express the idea as a compact comparison tuple:

- research question and intended claim;
- task, data, population, or system setting;
- proposed mechanism and where it acts;
- learning signal, objective, or optimization target;
- assumptions and resource constraints;
- evaluation target and expected evidence;
- contribution type: new problem, method, integration, theory, evidence, or reframing.

Infer this tuple from the user's description and current project artifacts. Ask one focused question only when a missing element would materially change the comparison.

## Retrieve the Closest Work

Search the current literature; novelty conclusions are time-sensitive. For technical searches, rely on primary sources such as papers, proceedings, author manuscripts, official repositories, and benchmark documentation.

Use several query families as needed:

- exact mechanism plus task or domain;
- problem setting plus the defining constraint;
- component names, older terminology, and likely precursors;
- claimed benefit plus the evaluation setting;
- recent and concurrent work that combines the same ingredients.

Rank hits by conceptual proximity, not keyword overlap. Open and read the most relevant papers far enough to establish their problem formulation, core method, technical mechanism, experimental setting, main results, limitations, and authors' stated contribution. A title or abstract can nominate a paper, but cannot establish a collision.

Stop when new searches repeatedly return already-covered method families and no new close collision appears. State the search date and any database or access limitation that affects confidence.

## Build a Collision Matrix

For each closest paper, compare:

| Dimension | Prior work | Candidate idea | Consequence |
|---|---|---|---|
| Research question | | | |
| Setting and constraints | | | |
| Core mechanism | | | |
| Integration or execution path | | | |
| Assumptions | | | |
| Evidence and evaluation | | | |
| Main contribution claim | | | |

Classify the relationship using one of these labels:

- `core_collision`: same central problem, key mechanism, and main contribution;
- `substantial_overlap`: important shared core, but a credible differentiator may remain;
- `component_precursor`: a building block exists, while the proposed organization or use is different;
- `adjacent_work`: relevant context without a direct novelty threat.

Do not treat work in the same topic area, use of one shared component, or a superficial vocabulary match as a collision.

## Test Whether the Difference Matters

A difference can support novelty when it does at least one of the following:

- addresses a constraint or failure mode the closest work leaves unresolved;
- changes the mechanism, objective, information flow, or theoretical account;
- combines known pieces into a technically non-obvious system with a new capability;
- extends the valid operating regime or exposes a previously unmeasured phenomenon;
- provides stronger causal, theoretical, or empirical evidence for a disputed point;
- reorganizes the problem so that a new research question becomes testable.

A renamed component, an arbitrary dataset swap, packaging alone, or an unverified performance gain is not enough. When the difference depends on an empirical claim, identify the decisive experiment needed to establish it.

## Decide and Position

Return exactly one primary disposition:

- `RETAIN`: the core contribution is distinct and already clear;
- `REPOSITION`: the idea remains valuable, but its novelty should be stated relative to known precursors;
- `REVISE`: a substantial collision exists and a concrete methodological change is needed;
- `STOP_NOVELTY_CLAIM`: unavoidable core collision leaves no credible contribution boundary.

For `RETAIN`, `REPOSITION`, or `REVISE`, write one concise novelty paragraph in this form:

> Existing work establishes the nearest capability and its boundary. The proposed work advances it through a specific technical difference. That difference matters because it changes the question that can be answered, the regime that can be handled, or the evidence that can be obtained.

Replace the generic wording with paper-specific mechanisms and evidence. Avoid claims of absolute originality or universal superiority.

For `STOP_NOVELTY_CLAIM`, name the colliding work, identify the overlapping problem, mechanism, and contribution, and explain why the remaining differences are not substantive. Do not manufacture novelty to preserve the idea.

## Deliverable

Lead with the disposition, then provide:

1. the candidate-claim tuple;
2. the closest-work collision matrix with direct source links and method-level evidence locators where possible;
3. the defensible novelty paragraph or the collision explanation;
4. the claim boundary: what may and may not be said;
5. the smallest next technical change or experiment that would strengthen the contribution.

Preserve negative findings and unresolved uncertainty. Never invent papers, results, or technical details. Do not start experiments or modify research artifacts unless the user also asked for those actions.
