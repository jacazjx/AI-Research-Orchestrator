"""Test package bootstrap.

Keep the Python tests independent of any real global agent settings the user
may have saved through the Orca plugin dashboard.
"""

from __future__ import annotations

import os
import tempfile
from pathlib import Path

os.environ.setdefault(
    "RESEARCH_COPILOT_GLOBAL_AGENTS",
    str(Path(tempfile.mkdtemp(prefix="st-test-global-")) / "global-agents.json"),
)
