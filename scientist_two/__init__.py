"""ScientistTwo-style autonomous research system, adapted to the Orca platform.

The package implements the closed research loop from *ScientistTwo: Pioneering the
Human Knowledge Frontier with Autonomous AI* (arXiv:2609.19644):

    limitations -> seed ideas -> subset/full experiments -> idea evolution
    -> ablation studies -> peer-review/rebuttal drafting -> meta-review
    -> CoE integrity audit -> final paper and codebase

Every worker role is dispatched through a pluggable adapter.  The ``orca`` adapter
uses Orca worktrees and installed Orca agents (Claude, Codex, Antigravity, ...),
while ``mock`` and ``demo`` adapters keep the loop testable offline.
"""

__version__ = "0.1.0"
