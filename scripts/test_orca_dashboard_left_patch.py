"""Regression cases for the optional Windows rail entry."""
from pathlib import Path
import runpy
import subprocess
import unittest


tools = Path(__file__).resolve().parents[1] / "orca-plugin" / "research-copilot" / "tools"
patch = runpy.run_path(str(tools / "orca_dashboard_left_patch.py"))
dashboard_layout = patch["dashboard_layout"]
rail_page = patch["rail_page"]


class DashboardLayoutTest(unittest.TestCase):
    layout = ('function layout(){let v=read(`activeView`),open=read(`sidebarOpen`),'
              'w=read(`sidebarWidth`),page=use(rail$),visible=open&&!page,other=0}')

    def test_rail_selector_stays_local_or_moves_to_an_import(self):
        inline = ('const pages=[`tasks`,`plugins`,`extra`],enabled=e=>e.enabled;'
                  'function rail$(e){return enabled(e)&&pages.some(t=>t===e.activeView)}')
        split = ('import{f as rail$,g as extra}from"data:text/javascript,'
                 'export function f(e){return e.enabled%26%26e.activeView===%27plugins%27}export const g=0";')
        checks = """
        for (const enabled of [true,false]) {
          const state = Object.freeze({enabled,activeView:'research-dashboard'})
          if (rail$(state)!==enabled) throw Error('incorrect dashboard visibility')
          if (rail$({enabled,activeView:'plugins'})!==enabled) throw Error('changed Plugins')
          if (rail$({enabled,activeView:'terminal'})) throw Error('changed workspace')
        }
        """
        for binding in (inline, split):
            with self.subTest(binding=binding):
                src = binding + self.layout
                old, new = rail_page(src)
                code = src.replace(old, new, 1) + checks
                subprocess.run(["node", "--input-type=module"], input=code, text=True, check=True)

    def test_rail_selector_must_match_the_layout(self):
        binding = 'import{f as rail$}from"./navigation.js";'
        for src in (self.layout, binding, binding + self.layout * 2, binding * 2 + self.layout):
            with self.assertRaises(SystemExit):
                rail_page(src)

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
