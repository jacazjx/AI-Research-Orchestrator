"""Add a full-page ResearchCopilot Dashboard entry to Orca's left navigation rail.

Orca's plugin manifest currently only supports right-sidebar panels. This local
compatibility patch adds a "Dashboard" icon to the left app rail (the same rail
as Workspaces / Tasks / Automations) that opens the ResearchCopilot Dashboard
plugin panel as a full-page view, and hides the duplicate Dashboard tab from the
right sidebar. The ResearchCopilot plugin still supplies the actual page, frame
and worker; this script only adds the shell navigation entry.

Usage:
    python scripts/orca_dashboard_left_patch.py enable
    python scripts/orca_dashboard_left_patch.py disable
    python scripts/orca_dashboard_left_patch.py status
    python scripts/orca_dashboard_left_patch.py apply
    python scripts/orca_dashboard_left_patch.py revert

The script backs up the original renderer file under
``~/.researchcopilot/orca-patch/`` so ``revert`` restores it exactly. Restart
Orca after applying or reverting.
"""

from __future__ import annotations

import argparse
import subprocess
import tempfile
import json
import re
import os
import shutil
import struct
import sys
from pathlib import Path

PLUGIN_TAB_KEY = "plugin:local.research-copilot/dashboard"
MARKER = "research-dashboard"
DISPLAY_NAME = "Dashboard"
PATCH_MARKER = "data-research-copilot-dashboard"

LEGACY_PATCHES: list[tuple[str, str, str]] = [
    (
        "full-page helper view list",
        "function yS(e){return hS(e)&&vS.some(t=>t===e.activeView)}",
        "function yS(e){return hS(e)&&(vS.some(t=>t===e.activeView)||e.activeView===`research-dashboard`)}",
    ),
    (
        "full-page view helper",
        "function H8(e){return e===`terminal`||e===`tasks`||e===`automations`||e===`artifacts`||e===`skills`}",
        "function H8(e){return e===`terminal`||e===`tasks`||e===`automations`||e===`artifacts`||e===`skills`||e===`research-dashboard`}",
    ),
    (
        "hide Dashboard from right sidebar panel lists",
        "j=(0,Z.useMemo)(()=>k?A:[],[A,k])",
        f"j=(0,Z.useMemo)(()=>k?A.filter(e=>e.tabKey!==`{PLUGIN_TAB_KEY}`):[],[A,k])",
    ),
    (
        "hide Dashboard from right sidebar installed tabs",
        "F=(0,Z.useMemo)(()=>qie(M),[M])",
        f"F=(0,Z.useMemo)(()=>new Set([...qie(M)].filter(e=>e!==`{PLUGIN_TAB_KEY}`)),[M])",
    ),
    (
        "lazy full-page plugin panel component",
        "G3e=J(()=>K(()=>import(`./PluginsPage-yQvmL83Q.js`),",
        "RCDash=J(()=>K(()=>import(`./PluginPanel-DF_5v3Is.js`),[],import.meta.url)),G3e=J(()=>K(()=>import(`./PluginsPage-yQvmL83Q.js`),",
    ),
    (
        "render full-page Dashboard view",
        "t===`plugins`?(0,$.jsx)(G3e,{}):null,",
        "t===`plugins`?(0,$.jsx)(G3e,{}):null,"
        "t===`research-dashboard`?(0,$.jsx)(`div`,{className:`flex min-h-0 flex-1 flex-col overflow-hidden`,\"data-research-copilot-dashboard\":``,children:(0,$.jsx)(RCDash,{tabKey:`"
        + PLUGIN_TAB_KEY + "`,visible:!0})}):null,",
    ),
    (
        "hide right sidebar on global Dashboard",
        "s=_(`rightSidebarOpen`),c=_(`rightSidebarTab`)",
        "s=_(`rightSidebarOpen`)&&n!==`research-dashboard`,c=_(`rightSidebarTab`)",
    ),
    (
        "hide right sidebar titlebar controls on global Dashboard",
        "H=Is(n),U=N&&!S&&w",
        "H=Is(n)&&n!==`research-dashboard`,U=N&&!S&&w",
    ),
    (
        "open/toggle Dashboard action",
        "function ive(){return Y.getState().openSettingsPage()}",
        "function ive(){return Y.getState().openSettingsPage()}"
        "function rcOpen(){let e=Y.getState();"
        "if(e.activeView===`research-dashboard`){Y.setState({activeView:e.previousViewBeforeResearchDashboard||`terminal`});return}"
        "Y.setState({previousViewBeforeResearchDashboard:e.activeView===`research-dashboard`?e.previousViewBeforeResearchDashboard:e.activeView,activeView:`research-dashboard`})}",
    ),
    (
        "left rail active selector",
        "let{workspacesActive:s,activityActive:c,listShowsWorkspaces:l,activityInbox:u}=o,d=_(`activeView`,cve),f=_(`settings`,sve),",
        "let{workspacesActive:s,activityActive:c,listShowsWorkspaces:l,activityInbox:u}=o,d=_(`activeView`,cve),rcActive=_(`activeView`)===`research-dashboard`,f=_(`settings`,sve),",
    ),
    (
        "left rail item id",
        "x0e=[`workspaces`,`activity`,`tasks`,`automations`,`artifacts`,`skills`,`plugins`,`mobile`,`customize`,`more`,`workspaceBoard`,`revealCurrent`,`account`]",
        "x0e=[`workspaces`,`researchDashboard`,`activity`,`tasks`,`automations`,`artifacts`,`skills`,`plugins`,`mobile`,`customize`,`more`,`workspaceBoard`,`revealCurrent`,`account`]",
    ),
    (
        "left rail Dashboard item",
        "children:[Ne,Pe,Fe,Ie]",
        "children:[Ne,(0,$.jsx)(eU,{tooltip:`Dashboard`,children:(0,$.jsx)($H,{itemId:`researchDashboard`,"
        "icon:(0,$.jsx)(`svg`,{width:15,height:15,viewBox:`0 0 24 24`,fill:`none`,stroke:`currentColor`,strokeWidth:1.75,strokeLinecap:`round`,strokeLinejoin:`round`,\"aria-hidden\":!0,"
        "children:(0,$.jsx)(`path`,{d:`M3 3h7v9H3zM14 3h7v5h-7zM14 12h7v9h-7zM3 16h7v5H3z`})}),"
        "label:`Dashboard`,active:rcActive,tabStop:rcActive,onClick:rcOpen})}),Pe,Fe,Ie]",
    ),
    (
        "close full-page view when returning to a workspace",
        "for(;r!==`terminal`&&!n.has(r);)n.add(r),t()[CS[r]](),r=t().activeView;",
        "for(;r!==`terminal`&&!n.has(r);){n.add(r);let e=t(),i=e[CS[r]];typeof i===`function`?i.call(e):e.setActiveView(`terminal`),r=t().activeView}",
    ),
]

# Orca 1.4.314+ (app rail with More/Customize menus, RightSidebar split into its own chunk).
PATCHES: list[tuple[str, str, str]] = [
    (
        "full-page helper view list",
        "function MS(e){return OS(e)&&jS.some(t=>t===e.activeView)}",
        "function MS(e){return OS(e)&&(jS.some(t=>t===e.activeView)||e.activeView===`research-dashboard`)}",
    ),
    (
        "full-page view helper",
        "function q8(e){return e===`terminal`||e===`tasks`||e===`automations`||e===`artifacts`||e===`skills`}",
        "function q8(e){return e===`terminal`||e===`tasks`||e===`automations`||e===`artifacts`||e===`skills`||e===`research-dashboard`}",
    ),
    (
        "hide Dashboard from right sidebar panel lists",
        "j=(0,Z.useMemo)(()=>k?A:[],[A,k])",
        f"j=(0,Z.useMemo)(()=>k?A.filter(e=>e.tabKey!==`{PLUGIN_TAB_KEY}`):[],[A,k])",
    ),
    (
        "hide Dashboard from right sidebar installed tabs",
        "F=(0,Z.useMemo)(()=>Aie(M),[M])",
        f"F=(0,Z.useMemo)(()=>new Set([...Aie(M)].filter(e=>e!==`{PLUGIN_TAB_KEY}`)),[M])",
    ),
    (
        "lazy full-page plugin panel component",
        "oye=w(()=>K(()=>import(`./PluginsPage-BZj892Cx.js`),",
        "RCDash=w(()=>K(()=>import(`./PluginPanel-C1Smx56u.js`),[],import.meta.url)),"
        "oye=w(()=>K(()=>import(`./PluginsPage-BZj892Cx.js`),",
    ),
    (
        "render full-page Dashboard view",
        "t===`plugins`?(0,$.jsx)(oye,{}):null,",
        "t===`plugins`?(0,$.jsx)(oye,{}):null,"
        "t===`research-dashboard`?(0,$.jsx)(`div`,{className:`flex min-h-0 flex-1 flex-col overflow-hidden`,\"data-research-copilot-dashboard\":``,"
        "children:(0,$.jsx)(Z.Suspense,{fallback:null,children:(0,$.jsx)(RCDash,{tabKey:`"
        + PLUGIN_TAB_KEY + "`,visible:!0})})}):null,",
    ),
    (
        "hide right sidebar on global Dashboard",
        "s=y(`rightSidebarOpen`),c=y(`rightSidebarTab`)",
        "s=y(`rightSidebarOpen`)&&n!==`research-dashboard`,c=y(`rightSidebarTab`)",
    ),
    (
        "hide right sidebar titlebar controls on global Dashboard",
        "H=Zs(n),U=N&&!S&&w",
        "H=Zs(n)&&n!==`research-dashboard`,U=N&&!S&&w",
    ),
    (
        "open/toggle Dashboard action",
        "function yge(){return Y.getState().openSettingsPage()}",
        "function yge(){return Y.getState().openSettingsPage()}"
        "function rcGo(){let e=Y.getState();"
        "if(e.activeView===`research-dashboard`){Y.setState({activeView:e.previousViewBeforeResearchDashboard||`terminal`});return}"
        "Y.setState({previousViewBeforeResearchDashboard:e.activeView,activeView:`research-dashboard`})}",
    ),
    (
        "left rail active selector",
        "let{workspacesActive:s,activityActive:c,listShowsWorkspaces:l,activityInbox:u}=o,d=y(`activeView`,Cge),f=y(`settings`,Sge),",
        "let{workspacesActive:s,activityActive:c,listShowsWorkspaces:l,activityInbox:u}=o,d=y(`activeView`,Cge),"
        "rcShown=y(`activeView`)===`research-dashboard`,f=y(`settings`,Sge),",
    ),
    (
        "left rail item id",
        "Hhe=[`workspaces`,`activity`,`tasks`,`automations`,`artifacts`,`skills`,`plugins`,`mobile`,`customize`,`more`,`workspaceBoard`,`revealCurrent`,`account`]",
        "Hhe=[`workspaces`,`researchDashboard`,`activity`,`tasks`,`automations`,`artifacts`,`skills`,`plugins`,`mobile`,`customize`,`more`,`workspaceBoard`,`revealCurrent`,`account`]",
    ),
    (
        "left rail keyboard navigation order",
        "let B=z,V=[`workspaces`,...u?[`activity`]:[],...L,I.more?`more`:`customize`,...N?[`revealCurrent`]:[],...P?[`workspaceBoard`]:[],`account`],H=h&&M.includes(h)?h:null,U=s?`workspaces`:c?`activity`:H?L.includes(H)?H:`more`:d?`account`:null,",
        "let B=z,V=[`workspaces`,...rcShown?[`researchDashboard`]:[],...u?[`activity`]:[],...L,I.more?`more`:`customize`,...N?[`revealCurrent`]:[],...P?[`workspaceBoard`]:[],`account`],H=h&&M.includes(h)?h:null,U=rcShown?`researchDashboard`:s?`workspaces`:c?`activity`:H?L.includes(H)?H:`more`:d?`account`:null,",
    ),
    (
        "left rail Dashboard item",
        "children:[je,Me,Ne,Pe]",
        "children:[je,(0,$.jsx)(cU,{tooltip:`Dashboard`,children:(0,$.jsx)(sU,{itemId:`researchDashboard`,"
        "icon:(0,$.jsx)(`svg`,{width:15,height:15,viewBox:`0 0 24 24`,fill:`none`,stroke:`currentColor`,strokeWidth:1.75,strokeLinecap:`round`,strokeLinejoin:`round`,\"aria-hidden\":!0,"
        "children:(0,$.jsx)(`path`,{d:`M3 3h7v9H3zM14 3h7v5h-7zM14 12h7v9h-7zM3 16h7v5H3z`})}),"
        "label:`Dashboard`,active:rcShown,tabStop:rcShown,onClick:rcGo})}),Me,Ne,Pe]",
    ),
    (
        "close full-page view when returning to a workspace",
        "for(;r!==`terminal`&&!n.has(r);)n.add(r),t()[IS[r]](),r=t().activeView;",
        "for(;r!==`terminal`&&!n.has(r);){n.add(r);let e=t(),i=e[IS[r]];typeof i===`function`?i.call(e):e.setActiveView(`terminal`),r=t().activeView}",
    ),
]


def dashboard_layout(text: str) -> tuple[str, str]:
    """Edit the layout's public flags, independent of titlebar/status bar computations."""
    matches = [m for m in re.finditer(r'\.useMemo\(\(\)=>\(\{activeView:([\w$]+),[^;]*?\}\),\[', text)
               if 'showRightSidebarControls:' in m[0]]
    if len(matches) != 1:
        raise SystemExit(f"Expected one sidebar layout, found {len(matches)}")
    original, view = matches[0][0], matches[0][1]
    updated = original
    for flag in ('rightSidebarOpen', 'showRightSidebarControls'):
        updated, count = re.subn(rf'\b{flag}:[\w$]+(?=[,}}])',
                                 lambda m: m[0] + f'&&{view}!==`research-dashboard`', updated)
        if count != 1:
            raise SystemExit(f"Expected one sidebar flag {flag}, found {count}")
    return original, updated


def rail_page(text: str) -> tuple[str, str]:
    """Find the full-page selector by how the layout computes sidebar visibility."""
    layout = list(re.finditer(
        r'\(`activeView`\),([\w$]+)=[\w$]+\(`sidebarOpen`\),[\w$]+=[\w$]+\(`sidebarWidth`\),'
        r'([\w$]+)=[\w$]+\(([\w$]+)\),[\w$]+=\1&&!\2,', text))
    if len(layout) != 1:
        raise SystemExit(f"Expected one rail page selector in sidebar layout, found {len(layout)}")
    name = layout[0][3]
    # Orca 1.4.328 moves this selector into a shared module. Wrap the binding
    # in App only, without modifying the shared module or its destination list.
    binding = re.escape(name)
    inline = r'function (' + binding + r')\(e\)\{return [\w$]+\(e\)&&[\w$]+\.some\(t=>t===e\.activeView\)\}'
    imported = r'import\{[^{}]*?\bas (' + binding + r')(?=[,}])[^{}]*\}from"[^"]+";'
    hits = [hit for pattern in (inline, imported) for hit in re.finditer(pattern, text)]
    if len(hits) != 1:
        raise SystemExit(f"Expected one local or imported rail selector, found {len(hits)}")
    match = hits[0]
    offset = match.start(1) - match.start()
    renamed = match[0][:offset] + 'rcBaseRailPage' + match[0][offset + len(name):]
    # Preserve Orca's visibility settings, using Plugins as the layout model.
    wrapper = ('function ' + name + '(e){return rcBaseRailPage('
               'e.activeView===`research-dashboard`?{...e,activeView:`plugins`}:e)}')
    return match[0], renamed + wrapper


def modern_patches(text: str, panel: str) -> list[tuple[str, str, str]]:
    """Locate the navigation components by their UI roles, not minifier names."""
    def anchor(pattern: str) -> re.Match:
        hits = list(re.finditer(pattern, text))
        if len(hits) != 1:
            raise SystemExit(f"Unsupported Orca layout: expected one {pattern[:60]}, found {len(hits)}")
        return hits[0]

    changes = []
    def replace(label, old, new):
        changes.append((label, old, new))

    replace('rail page', *rail_page(text))
    views = 'e===`terminal`||e===`tasks`||e===`automations`||e===`artifacts`||e===`skills`'
    replace('view type', views, views + '||e===`research-dashboard`')

    side = anchor(r'([\w$]+)=([\w$]+)\.useMemo\(\(\)=>([\w$]+)\?([\w$]+):\[\],\[\4,\3\]\)(?=,[\w$]+=[\w$]+\(e=>e\.plugins\))')
    react, panels = side[2], side[4]
    replace('sidebar panel list', side[0], side[0].replace('?' + panels,
        '?' + panels + '.filter(e=>e.tabKey!==`' + PLUGIN_TAB_KEY + '`)'))
    keys = anchor(r'([\w$]+)=[\w$]+\.useMemo\(\(\)=>([\w$]+\(([\w$]+)\)),\[\3\]\)(?=,[\w$]+=[\w$]+\(e=>e\.rightSidebarOpen)')
    replace('installed panel keys', keys[0], keys[0].replace(keys[2],
        'new Set([...' + keys[2] + '].filter(e=>e!==`' + PLUGIN_TAB_KEY + '`))'))

    lazy = anchor(r'([\w$]+)=([\w$]+)\(\(\)=>[\w$]+\(\(\)=>import\(`\./PluginsPage-[\w-]+\.js`\),')
    replace('lazy panel', lazy[0], f'RCDash={lazy[2]}(()=>import(`./{panel}`)),' + lazy[0])
    page = anchor(r'([\w$]+)===`plugins`\?([\w$]+\.jsx)\(' + re.escape(lazy[1]) + r',\{\}\):null,')
    jsx = page[2]
    replace('dashboard page', page[0], page[0] +
        page[1] + '===`research-dashboard`?' + jsx + '(`div`,{className:`flex min-h-0 flex-1 flex-col overflow-hidden`,'
        '"data-research-copilot-dashboard":``,children:' + jsx + '(' + react + '.Suspense,{fallback:null,children:' +
        jsx + '(RCDash,{tabKey:`' + PLUGIN_TAB_KEY + '`,visible:!0})})}):null,')
    replace('hide right sidebar and controls', *dashboard_layout(text))

    settings = anchor(r'function [\w$]+\(\)\{return ([\w$]+)\.getState\(\)\.openSettingsPage\(\)\}')
    store = settings[1]
    replace('toggle dashboard', settings[0], settings[0] +
        'function rcGo(){const e=' + store + '.getState();if(e.activeView===`research-dashboard`){' +
        store + '.setState({activeView:e.previousViewBeforeResearchDashboard||`terminal`});return}' +
        store + '.setState({previousViewBeforeResearchDashboard:e.activeView,activeView:`research-dashboard`})}')
    selector = anchor(r'activityInbox:[\w$]+\}=[\w$]+,[\w$]+=[\w$]+\(`activeView`,[\w$]+\),')
    replace('rail active state', selector[0], selector[0] + 'rcShown=' + store + '(e=>e.activeView===`research-dashboard`),')
    rail = '[`workspaces`,`activity`'
    replace('rail ids', rail, rail.replace('`activity`', '`researchDashboard`,`activity`'))
    order = anchor(r'\[`workspaces`,\.\.\.[\w$]+\?\[`activity`\].{1,210}?\[`workspaceBoard`\]:\[\],`account`\],.{1,90}?([\w$]+)=([\w$]+)\?`workspaces`:[\w$]+\?`activity`')
    replace('keyboard navigation', order[0], order[0].replace('[`workspaces`,','[`workspaces`,`researchDashboard`,')
        .replace(order[1]+'='+order[2]+'?',order[1]+'=rcShown?`researchDashboard`:'+order[2]+'?'))
    button = anchor(r'([\w$]+)=[\w$]+\.jsx\(([\w$]+),\{itemId:`workspaces`,')
    tip = anchor(r'([\w$]+)=[\w$]+\.jsx\(([\w$]+),\{tooltip:[\w$]+,children:' + re.escape(button[1]) + r'\}\)')
    tab = anchor(r'([\w$]+)===`workspaces`,[\w$]+,[\w$]+;[\w$]+\[\d+\]!==')
    group = anchor(r'children:\[' + re.escape(tip[1]) + r',[\w$]+,[\w$]+,[\w$]+\]')
    icon = jsx + '(`svg`,{width:15,height:15,viewBox:`0 0 24 24`,fill:`none`,stroke:`currentColor`,strokeWidth:1.75,strokeLinejoin:`round`,"aria-hidden":!0,children:' + jsx + '(`path`,{d:`M3 3h7v9H3zM14 3h7v5h-7zM14 12h7v9h-7zM3 16h7v5H3z`})})'
    entry = jsx + '(' + tip[2] + ',{tooltip:`科研总览`,children:' + jsx + '(' + button[2] + ',{itemId:`researchDashboard`,icon:' + icon + ',label:`科研总览`,active:rcShown,tabStop:' + tab[1] + '===`researchDashboard`,onClick:rcGo})})'
    replace('rail entry', group[0], group[0].replace(',', ',' + entry + ',', 1))
    close = anchor(r'for\(;([\w$]+)!==`terminal`&&!([\w$]+)\.has\(\1\);\)\2\.add\(\1\),([\w$]+)\(\)\[[\w$]+\[\1\]\]\(\),\1=\3\(\)\.activeView;')
    replace('return to workspace', close[0], close[0].replace(';)',';){if(' + close[1] + '===`research-dashboard`){' +
        close[3] + '().setActiveView(`terminal`);break}') + '}')
    return changes


def select_patches(text: str) -> list[tuple[str, str, str]]:
    if "function MS(e){return OS(e)&&jS.some" in text and "Hhe=[" in text:
        return PATCHES
    if "function yS(e){return hS(e)" in text:
        return LEGACY_PATCHES
    raise SystemExit("Unsupported Orca renderer version (unknown navigation layout)")


def default_resources_dir() -> Path:
    env = os.environ.get("ORCA_RESOURCES_DIR")
    if env:
        return Path(env).expanduser()
    local = os.environ.get("LOCALAPPDATA")
    if local:
        candidate = Path(local) / "Programs" / "orca" / "resources"
        if candidate.is_dir():
            return candidate
    if sys.platform == "darwin":
        return Path("/Applications/Orca.app/Contents/Resources")
    return Path("/opt/orca/resources")


def find_app_chunk(resources: Path) -> Path:
    candidates_root = [
        resources / "app.asar.unpacked" / "out" / "renderer" / "assets",
        resources / "out" / "renderer" / "assets",
    ]
    assets = next((path for path in candidates_root if path.is_dir()), None)
    if assets is None:
        raise SystemExit(f"Orca renderer assets not found under: {resources}")
    candidates = sorted(assets.glob("App-*.js"))
    for candidate in candidates:
        try:
            text = candidate.read_text(encoding="utf-8")
        except OSError:
            continue
        if (candidate.name.startswith("App-") and "data-app-rail-item" in text and "PluginsPage-" in text) or ("function wG(" in text and "function uye(" in text):
            return candidate
    raise SystemExit("Could not locate the Orca App renderer chunk (unsupported Orca version?)")


def backup_dir() -> Path:
    return Path.home() / ".researchcopilot" / "orca-patch"


def backup_path(app_file: Path) -> Path:
    return backup_dir() / f"{app_file.name}.orig"


def is_patched(text: str) -> bool:
    return PATCH_MARKER in text and MARKER in text and "RCDash" in text


ASAR_HEADER_OFFSET = 16


def asar_path(resources: Path) -> Path:
    return resources / "app.asar"


def _read_asar_header(asar: Path) -> tuple[bytes, str]:
    with open(asar, "rb") as f:
        head = f.read(ASAR_HEADER_OFFSET)
        if len(head) != ASAR_HEADER_OFFSET:
            raise SystemExit(f"Unsupported asar header: {asar}")
        strlen = struct.unpack("<I", head[12:16])[0]
        raw = f.read(strlen)
    if len(raw) != strlen:
        raise SystemExit(f"Truncated asar header: {asar}")
    return raw, raw.decode("utf-8")


def _entry_span(raw_header: str, entry_name: str) -> tuple[int, int]:
    needle = json.dumps(entry_name) + ":"
    if raw_header.count(needle) != 1:
        raise SystemExit(f"Could not uniquely locate asar entry {entry_name!r}")
    start = raw_header.find(needle) + len(needle)
    if raw_header[start] != "{":
        raise SystemExit(f"Unexpected asar entry format for {entry_name!r}")
    depth = 0
    in_string = False
    escaped = False
    for i in range(start, len(raw_header)):
        ch = raw_header[i]
        if in_string:
            if escaped:
                escaped = False
            elif ch == "\\":
                escaped = True
            elif ch == '"':
                in_string = False
            continue
        if ch == '"':
            in_string = True
        elif ch == "{":
            depth += 1
        elif ch == "}":
            depth -= 1
            if depth == 0:
                return start, i + 1
    raise SystemExit(f"Unclosed asar entry {entry_name!r}")


def package_entry(data: bytes) -> dict:
    """Let Electron's packager generate the unpacked file's archive metadata."""
    tools = backup_dir() / "tools"
    package = tools / "node_modules" / "@electron" / "asar"
    if not package.is_dir():
        raise SystemExit(f"Missing Electron packager. Run npm install --prefix \"{tools}\" --ignore-scripts @electron/asar@3.4.1")
    with tempfile.TemporaryDirectory(prefix="rc-dashboard-") as tmp:
        source = Path(tmp) / "source"
        source.mkdir()
        (source / "App.js").write_bytes(data)
        script = """
const [mod, dir, archive] = process.argv.slice(1)
const asar = require(mod)
asar.createPackageWithOptions(dir, archive, {unpack:'*.js'}).then(() => {
  console.log(JSON.stringify(asar.statFile(archive,'App.js')))
})
"""
        result = subprocess.run(["node", "-e", script, str(package), str(source), str(Path(tmp) / "ui.asar")],
                                capture_output=True, check=True, timeout=15)
        return json.loads(result.stdout)


def archive_update(resources: Path, app_file: Path, data: bytes):
    archive = asar_path(resources)
    if not archive.exists():
        return None
    raw, header = _read_asar_header(archive)
    start, end = _entry_span(header, app_file.name)
    entry = json.loads(header[start:end])
    if not entry.get("unpacked"):
        raise SystemExit("Expected an unpacked Orca renderer")
    packaged = package_entry(data)
    entry["size"] = packaged["size"]
    if "integrity" in entry:
        entry["integrity"] = packaged["integrity"]
    encoded = json.dumps(entry, separators=(",", ":")).encode()
    offset = len(header[:start].encode())
    before = header[start:end].encode()
    if len(encoded) != len(before) or raw[offset:offset+len(before)] != before:
        raise SystemExit("Archive layout changed; no changes written")
    return archive, ASAR_HEADER_OFFSET + offset, before, encoded


def replace_renderer(resources: Path, app_file: Path, data: bytes):
    """Prepare both writes before changing the installation; restore both on failure."""
    old = app_file.read_bytes()
    change = archive_update(resources, app_file, data)
    if not change:
        temp = app_file.with_suffix(".tmp")
        temp.write_bytes(data)
        temp.replace(app_file)
        return
    archive, offset, before, after = change
    with archive.open("r+b") as stream:
        stream.seek(offset)
        if stream.read(len(before)) != before or app_file.read_bytes() != old:
            raise SystemExit("Orca changed while preparing the update. Try again after the update.")
        try:
            app_file.write_bytes(data)
            stream.seek(offset)
            stream.write(after)
            stream.flush()
            os.fsync(stream.fileno())
            stream.seek(offset)
            if stream.read(len(after)) != after or app_file.read_bytes() != data:
                raise OSError("Orca renderer update did not persist")
        except BaseException:
            stream.seek(offset)
            stream.write(before)
            app_file.write_bytes(old)
            raise


def _read_text(path: Path) -> str:
    with open(path, "r", encoding="utf-8", newline="") as f:
        return f.read()


def dashboard_renderer(original: str, panel: str = "") -> str:
    if is_patched(original):
        return original
    patched = original
    patches = modern_patches(original, panel) if panel and "itemId:`workspaces`" in original and ".jsx(" in original else select_patches(original)
    for label, old, new in patches:
        count = patched.count(old)
        if count != 1:
            raise SystemExit(f"[{label}] expected exactly one anchor, found {count}; no changes written")
        patched = patched.replace(old, new, 1)
    if "research-dashboard" not in patched or PATCH_MARKER not in patched:
        raise SystemExit("Patch validation failed; no changes written")
    return patched


def render(app_file: Path) -> bytes:
    text = _read_text(app_file)
    panels = [p for p in app_file.parent.glob("PluginPanel-*.js") if p.name.startswith("PluginPanel-")]
    if len(panels) != 1:
        raise SystemExit("Expected one PluginPanel module, found " + str(len(panels)))
    patched = dashboard_renderer(text, panels[0].name).encode()
    result = subprocess.run(["node", "--input-type=module", "--check"], input=patched,
                            capture_output=True, timeout=15)
    if result.returncode:
        raise SystemExit("Patched renderer did not pass the JavaScript syntax check")
    return patched


def apply_patch(resources: Path) -> bool:
    app_file = find_app_chunk(resources)
    if is_patched(_read_text(app_file)):
        print(f"Already patched: {app_file}")
        return False
    data = render(app_file)
    backup = backup_path(app_file)
    backup.parent.mkdir(parents=True, exist_ok=True)
    if backup.exists() and backup.read_bytes() != app_file.read_bytes():
        raise SystemExit("Different original with the same name; keeping both the installation and backup unchanged")
    if not backup.exists():
        shutil.copy2(app_file, backup)
    replace_renderer(resources, app_file, data)
    print(f"Patched: {app_file}\nBackup: {backup}")
    return True


def revert_patch(resources: Path):
    app_file = find_app_chunk(resources)
    backup = backup_path(app_file)
    if not is_patched(_read_text(app_file)):
        print("Orca already has the original navigation.")
        return
    if not backup.is_file():
        raise SystemExit("No backup for this version of Orca")
    replace_renderer(resources, app_file, backup.read_bytes())
    print(f"Restored: {app_file}")


def version(resources: Path) -> str:
    manifest = resources / "app.asar.unpacked" / "out" / "package.json"
    return json.loads(manifest.read_text(encoding="utf-8"))["version"]


def auto_config() -> Path:
    return backup_dir() / "dashboard-auto.json"


def save_config(config: dict):
    file = auto_config()
    file.parent.mkdir(parents=True, exist_ok=True)
    temp = file.with_suffix(".tmp")
    temp.write_text(json.dumps(config, ensure_ascii=False, indent=2), encoding="utf-8")
    temp.replace(file)


def restore_after_update(resources: Path, restart):
    file = auto_config()
    if not file.is_file():
        return
    config = json.loads(file.read_text(encoding="utf-8"))
    if resources.resolve() != Path(config["resources"]).resolve():
        return
    current = version(resources)
    if current == config["version"]:
        return
    changed = apply_patch(resources)
    # Record success before requesting restart. Reopening the same build is a no-op.
    save_config({**config, "version": current})
    if changed:
        restart()


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("command", choices=["apply", "revert", "status", "enable", "disable", "startup"])
    parser.add_argument("--orca-resources", type=Path, default=default_resources_dir())
    args = parser.parse_args(argv)
    resources = args.orca_resources.resolve()
    if args.command == "status":
        app_file = find_app_chunk(resources)
        print(f"App chunk: {app_file}\nPatched: {is_patched(_read_text(app_file))}")
        print(f"Backup: {backup_path(app_file)}")
        print(f"Automatic restore: {auto_config().is_file()}")
    elif args.command == "startup":
        restore_after_update(resources, lambda: print("RESTART_REQUIRED"))
    elif args.command in ("disable", "revert"):
        auto_config().unlink(missing_ok=True)
        print("Automatic restore disabled.")
        if args.command == "revert":
            revert_patch(resources)
    else:
        if args.command == "enable" and sys.platform != "win32":
            raise SystemExit("Automatic restore currently supports Windows desktop only")
        changed = apply_patch(resources)
        if args.command == "enable":
            save_config({"resources": str(resources), "version": version(resources), "python": sys.executable})
            print("Automatic restore enabled for future Orca updates.")
        if changed:
            print("Restart Orca to load the Dashboard entry.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
