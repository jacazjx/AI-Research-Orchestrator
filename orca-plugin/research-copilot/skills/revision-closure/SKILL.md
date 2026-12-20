---
name: revision-closure
description: Draft author responses or reconcile reviewer comments against the actual revised manuscript and evidence.
---

# Reviewer response and revision closure

## When to use

Use for an author's response, revision plan, or verification that requested changes were made. Do not use for general manuscript polishing, assigned peer review, or predicting an editorial decision.

## Workflow

1. Identify the reviewer comment(s) and the decision letter's requirements. Split compound concerns into checkable items. If the original and revised files are available, identify both versions before comparing them.
2. For each item, note the underlying concern, the exact location of a change or related evidence, and the state: verified, partial, planned, or unresolved. A response draft or proposed experiment does not establish that a change was made. If an item cannot be addressed, explain the constraint and what the current evidence does support, without promising an unapproved experiment.
3. When drafting, answer the point directly, report only changes you can locate, and identify any necessary follow-up. Distinguish newly collected evidence from changes in how existing evidence is described. Do not attribute claims to the authors that the cited version did not make.
4. Return one response or revision table in the active role's format. Cite section, figure, table, or revision location as available. Keep reviewer material private; do not submit, send, or change manuscript files unless separately authorized.

## Full reference from DELONG-L / paper-review

# Decide Whether Further Revision Is Needed

Use at the end of substantial manuscript review or revision. Decide from the
remaining problem and inspected evidence, not the number of style suggestions.
This is an editorial conclusion, separate from formal submission readiness.

| Situation | Conclusion | Useful next action |
|---|---|---|
| Requested scope is coherent and supported; remaining suggestions are optional | Finish this revision | Deliver and retain optional advice without opening another polish loop |
| A concrete local defect remains and a supported fix is available | Complete a bounded fix | Name the cause, affected passages, fix, and how to verify it |
| A central claim or inference remains unsupported, or the argument needs reconstruction | Substantive work remains | Identify the evidence or author decision required; complete independent supported work |
| The material is partial, truncated, or missing essential sections | Whole-paper judgment unavailable | State inspected scope and missing material; still return useful local findings |

Use plain language; no new status vocabulary is required in the paper-policy
schema. A correctable formatting issue may remain after substantive editing
finishes. If formatting is part of the authorized task, fix it without reopening
unrelated prose. Do not label an unready submission READY just because rewriting
is finished.

Before another revision pass, identify what the pass will change and why that
could resolve the problem. If the same issue survived the last attempt, diagnose
the cause instead of repeating a cosmetic transformation. New evidence or a
different substantive fix may justify continuing; an arbitrary round count does
not justify stopping with required work unfinished.

Avoid stopping or continuing on detector scores, finding counts, imagined
acceptance probabilities, or the fact that wording could always be improved.
Do not relabel an unresolved central flaw as an acceptable limitation solely to
close the task. Conversely, do not turn an optional stylistic preference into a
substantive flaw.

For multi-round author responses, consult `revision-plan.md`: distinguish edits
that exist from promised edits, and verify current locations. A review note can
hold the closure decision and source revision; no additional file is required.

Example: the argument is complete, but an appendix reference points to the old
section number. Correct that reference and check the build. It does not require
another rewrite of the Introduction.

Example: only the Results excerpt was inspected. Finish its local edit without
asserting that the whole manuscript has a complete argument.

Inspired by claude-scholar's
[revision closure](https://github.com/OniReimu/claude-scholar/blob/d5eb9fc2e46128fccaf0a198519035c752f358b7/policy/rules/paper-revision-closure.md),
with completion governed by remaining work rather than a fixed one-round limit.
