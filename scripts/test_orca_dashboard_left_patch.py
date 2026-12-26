"""Regression cases for the optional Windows rail entry."""
from pathlib import Path
import runpy
import unittest


tools = Path(__file__).resolve().parents[1] / "orca-plugin" / "research-copilot" / "tools"
dashboard_layout = runpy.run_path(str(tools / "orca_dashboard_left_patch.py"))["dashboard_layout"]


class DashboardLayoutTest(unittest.TestCase):
    def test_status_bar_is_independent_of_dashboard_visibility(self):
        for view, status in (("n", "d&&!e"), ("i", "p&&r")):
            with self.subTest(status=status):
                original = (f"let bar={status};return R.useMemo(()=>({{activeView:{view},"
                            "rightSidebarOpen:open,rightSidebarTab:tab,showRightSidebarControls:controls,"
                            f"statusBarShown:bar}}),[{view},open,tab,controls,bar])")
                old, new = dashboard_layout(original)
                hide = f"&&{view}!==`research-dashboard`"
                expected = original.replace("Open:open", "Open:open" + hide).replace(
                    "Controls:controls", "Controls:controls" + hide)
                self.assertEqual(original.replace(old, new), expected)

    def test_missing_or_ambiguous_layout_is_not_patched(self):
        memo = "R.useMemo(()=>({activeView:v,showRightSidebarControls:c,rightSidebarOpen:o}),[v,c,o])"
        for text in (memo.replace("rightSidebarOpen", "unknown"), memo + ";" + memo):
            with self.assertRaises(SystemExit):
                dashboard_layout(text)


if __name__ == "__main__":
    unittest.main()
