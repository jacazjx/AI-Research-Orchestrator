"""Manage the optional Orca desktop Dashboard navigation patch."""
from pathlib import Path
import runpy

if __name__ == "__main__":
    script = Path(__file__).resolve().parents[1] / "orca-plugin" / "research-copilot" / "tools" / Path(__file__).name
    runpy.run_path(str(script), run_name="__main__")
