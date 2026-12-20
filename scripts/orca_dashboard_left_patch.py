"""Add a full-page ResearchCopilot Dashboard entry to Orca's left navigation rail.

Orca's plugin manifest currently only supports right-sidebar panels. This local
compatibility patch adds a "Dashboard" icon to the left app rail (the same rail
as Workspaces / Tasks / Automations) that opens the ResearchCopilot Dashboard
plugin panel as a full-page view, and hides the duplicate Dashboard tab from the
right sidebar. The ResearchCopilot plugin still supplies the actual page, frame
and worker; this script only adds the shell navigation entry.

Usage:
    python scripts/orca_dashboard_left_patch.py status
    python scripts/orca_dashboard_left_patch.py apply
    python scripts/orca_dashboard_left_patch.py revert

The script backs up the original renderer file under
``~/.researchcopilot/orca-patch/`` so ``revert`` restores it exactly. Restart
Orca after applying or reverting.
"""

from __future__ import annotations

import argparse
import hashlib
import json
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
        if "function wG(" in text and ("function uye(" in text or "function Y3e({layout:e})" in text):
            return candidate
    raise SystemExit("Could not locate the Orca App renderer chunk (unsupported Orca version?)")


def backup_dir() -> Path:
    return Path.home() / ".researchcopilot" / "orca-patch"


def backup_path(app_file: Path) -> Path:
    version = app_file.parents[2].name if False else app_file.name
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


def _entry_rel_path(resources: Path, app_file: Path) -> str:
    return app_file.relative_to(resources / "app.asar.unpacked").as_posix()


def _sha256_hex(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def _block_hashes(data: bytes, block_size: int) -> list[str]:
    if block_size <= 0:
        return [_sha256_hex(data)]
    return [_sha256_hex(data[i:i + block_size]) for i in range(0, max(len(data), 1), block_size)]


def _patch_asar_entry_text(entry_text: str, data: bytes) -> str:
    entry = json.loads(entry_text)
    new_size = len(data)
    new_hash = _sha256_hex(data)
    integrity = entry["integrity"]
    new_blocks = _block_hashes(data, integrity["blockSize"])
    if len(new_blocks) != len(integrity["blocks"]):
        raise SystemExit("Patched file crosses an asar integrity block boundary; cannot update header in place")
    old_size = entry["size"]
    old_hash = integrity["hash"]
    old_blocks = integrity["blocks"]
    updated = entry_text
    size_token = f'"size":{old_size}'
    if updated.count(size_token) != 1 or len(str(old_size)) != len(str(new_size)):
        raise SystemExit("Cannot update asar size field in place")
    updated = updated.replace(size_token, f'"size":{new_size}', 1)
    if len(old_hash) != len(new_hash) or updated.count(old_hash) != 1 + len(old_blocks):
        raise SystemExit("Cannot update asar integrity hash in place")
    updated = updated.replace(old_hash, new_hash)
    for old_block, new_block in zip(old_blocks, new_blocks):
        if old_block != old_hash:
            if len(old_block) != len(new_block) or updated.count(old_block) != 1:
                raise SystemExit("Cannot update asar integrity block hash in place")
            updated = updated.replace(old_block, new_block, 1)
    check = json.loads(updated)
    if (
        len(updated) != len(entry_text)
        or check["size"] != new_size
        or check["integrity"]["hash"] != new_hash
        or check["integrity"]["blocks"] != new_blocks
    ):
        raise SystemExit("Asar header update validation failed")
    return updated


def sync_asar_header(resources: Path, app_file: Path, data: bytes) -> bool:
    """Keep app.asar's size/integrity metadata in sync with an unpacked file."""
    asar = asar_path(resources)
    if not asar.exists():
        return False
    raw, raw_header = _read_asar_header(asar)
    entry_name = app_file.name
    start, end = _entry_span(raw_header, entry_name)
    entry_text = raw_header[start:end]
    updated_entry = _patch_asar_entry_text(entry_text, data)
    if updated_entry == entry_text:
        return False
    updated_header = raw_header[:start] + updated_entry + raw_header[end:]
    encoded = updated_header.encode("utf-8")
    if len(encoded) != len(raw):
        raise SystemExit("Asar header length changed; aborting without writing")
    with open(asar, "r+b") as f:
        f.seek(ASAR_HEADER_OFFSET)
        f.write(encoded)
        f.flush()
        os.fsync(f.fileno())
    return True


def read_asar_metadata(resources: Path, app_file: Path) -> dict | None:
    asar = asar_path(resources)
    if not asar.exists():
        return None
    _, raw_header = _read_asar_header(asar)
    start, end = _entry_span(raw_header, app_file.name)
    entry = json.loads(raw_header[start:end])
    return {"size": entry["size"], "hash": entry["integrity"]["hash"]}


def _read_text(path: Path) -> str:
    with open(path, "r", encoding="utf-8", newline="") as f:
        return f.read()


def _write_text(path: Path, text: str) -> None:
    with open(path, "w", encoding="utf-8", newline="") as f:
        f.write(text)


def dashboard_renderer(original: str) -> str:
    if is_patched(original):
        return original
    patched = original
    patches = select_patches(original)
    for label, old, new in patches:
        count = patched.count(old)
        if count != 1:
            raise SystemExit(f"[{label}] expected exactly one anchor, found {count}; no changes written")
        patched = patched.replace(old, new, 1)
    if "research-dashboard" not in patched or PATCH_MARKER not in patched:
        raise SystemExit("Patch validation failed; no changes written")
    return patched


def apply_patch(resources: Path) -> int:
    app_file = find_app_chunk(resources)
    original = _read_text(app_file)
    patched = dashboard_renderer(original)
    if patched == original:
        sync_asar_header(resources, app_file, app_file.read_bytes())
        print(f"Already patched: {app_file}")
        return 0

    bdir = backup_dir()
    bdir.mkdir(parents=True, exist_ok=True)
    backup = backup_path(app_file)
    if not backup.exists():
        shutil.copy2(app_file, backup)
    boot_meta = read_asar_metadata(resources, app_file)
    meta = {
        "orca_resources": str(resources),
        "app_file": str(app_file),
        "backup": str(backup),
        "plugin_tab_key": PLUGIN_TAB_KEY,
        "asar_entry": _entry_rel_path(resources, app_file),
        "stock_size": backup.stat().st_size,
        "stock_hash": boot_meta["hash"] if boot_meta else None,
    }
    _write_text(app_file, patched)
    try:
        synced = sync_asar_header(resources, app_file, app_file.read_bytes())
    except (OSError, SystemExit):
        _write_text(app_file, original)
        raise
    (bdir / "patch.json").write_text(json.dumps(meta, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"Patched: {app_file}")
    print(f"Backup:  {backup}")
    print(f"app.asar header: {'synced to patched size/hash' if synced else 'unchanged'}")
    print("Restart Orca to load the left-rail Dashboard entry.")
    return 0


def revert_patch(resources: Path) -> int:
    app_file = find_app_chunk(resources)
    backup = backup_path(app_file)
    if not backup.exists():
        print("No patch backup found; nothing to revert.")
        return 0
    shutil.copy2(backup, app_file)
    synced = sync_asar_header(resources, app_file, app_file.read_bytes())
    print(f"Reverted: {app_file}")
    print(f"app.asar header: {'restored to stock size/hash' if synced else 'already consistent'}")
    print("Restart Orca to return to the stock renderer.")
    return 0


def status(resources: Path) -> int:
    app_file = find_app_chunk(resources)
    text = _read_text(app_file)
    backup = backup_path(app_file)
    print(f"App chunk: {app_file}")
    print(f"Patched:   {is_patched(text)}")
    if PLUGIN_TAB_KEY in text:
        print(f"Dashboard: {PLUGIN_TAB_KEY}")
    print(f"Backup:    {backup} ({'exists' if backup.exists() else 'missing'})")
    actual = app_file.read_bytes()
    meta = read_asar_metadata(resources, app_file)
    if meta:
        print(
            f"Asar hdr:  size={meta['size']} actual={len(actual)} "
            f"match={meta['size'] == len(actual) and meta['hash'] == _sha256_hex(actual)}"
        )
    else:
        print("Asar hdr:  app.asar not found")
    return 0


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("command", choices=["apply", "revert", "status"])
    parser.add_argument("--orca-resources", default=None, help="Orca resources directory (default: auto-detect)")
    args = parser.parse_args(argv)
    resources = Path(args.orca_resources).expanduser() if args.orca_resources else default_resources_dir()
    if args.command == "apply":
        return apply_patch(resources)
    if args.command == "revert":
        return revert_patch(resources)
    return status(resources)


if __name__ == "__main__":
    raise SystemExit(main())
