"""Read renamed ResearchCopilot environment settings without breaking old installs."""

import os


def setting(name: str) -> str | None:
    current = os.environ.get(name)
    if current:
        return current
    return os.environ.get(name.replace("RESEARCH_COPILOT_", "SCIENTIST_TWO_", 1))
