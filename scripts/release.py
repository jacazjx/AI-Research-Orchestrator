"""Build the standalone Orca ZIP. Use --publish to tag and release a pushed main."""
import argparse
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import zipfile

ROOT = Path(__file__).resolve().parents[1]
PLUGIN = ROOT / "orca-plugin" / "research-copilot"
EXTRAS = ROOT / "scripts" / "release"
ZIP = ROOT / "dist" / "ResearchCopilot.zip"
ORCA = os.environ.get("ORCA_CLI_COMMAND") or ("orca-ide" if sys.platform.startswith("linux") else "orca")
REPO = "jacazjx/AI-Research-Orchestrator"


def run(*args, cwd=ROOT):
    subprocess.run(args, cwd=cwd, check=True)


def build(folder, manifest):
    plugin = folder / PLUGIN.name
    src = plugin / "src"
    src.mkdir(parents=True)
    if not (PLUGIN / ".orca/types/tsconfig.json").is_file():
        run(ORCA, "plugin", "types", ".", cwd=PLUGIN)
    compiled = folder.parent / "compiled"
    run(shutil.which("tsc") or "tsc", "-p", ".", "--noEmit", "false",
        "--allowImportingTsExtensions", "false", "--removeComments", "--outDir", compiled, cwd=PLUGIN)
    # Orca and plain Node must both resolve the emitted ESM without a TS loader.
    worker = (compiled / "worker.js").read_text(encoding="utf-8")
    worker = worker.replace("from './workflow'", "from './workflow.mjs'")
    (src / "worker.mjs").write_text(worker, encoding="utf-8")
    shutil.copyfile(compiled / "workflow.js", src / "workflow.mjs")
    manifest["main"] = "src/worker.mjs"
    (plugin / "orca-plugin.json").write_text(json.dumps(manifest, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")

    def copy(name):
        dest = plugin / name
        dest.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(PLUGIN / name, dest)

    for name in ["WORKFLOW.md", "SCORING.md", "STATE.md", "role-prompts.json",
                 "tools/orca_dashboard_left_patch.py", "skills/index.json"]:
        copy(name)
    for panel in manifest["contributes"]["panels"]:
        copy(panel["entry"])
    for rule in (PLUGIN / "rules").glob("*.md"):
        copy(rule.relative_to(PLUGIN))
    for module in (PLUGIN / "src").glob("*.mjs"):
        if not module.name.endswith(".test.mjs"):
            copy(module.relative_to(PLUGIN))
    skills = json.loads((PLUGIN / "skills/index.json").read_text(encoding="utf-8"))["skills"]
    for skill in skills:
        copy(Path("skills") / skill["path"])
        for item in skill.get("resources", []):
            copy(Path("skills") / skill["id"] / item)
    for name in ["install.mjs", "INSTALL.md"]:
        shutil.copyfile(EXTRAS / name, folder / name)
    cmd = "Install-Windows.cmd"
    (folder / cmd).write_text((EXTRAS / cmd).read_text(encoding="utf-8"), encoding="utf-8", newline="\r\n")


def test_compiled(plugin):
    # Only the extracted test copy receives these files. Keep prompts outside
    # the package so the worker has to use the bundled role-prompts.json.
    for test in (PLUGIN / "src").glob("*.test.*"):
        body = test.read_text(encoding="utf-8")
        body = body.replace("from './worker'", "from './worker.mjs'")
        body = body.replace("from './workflow'", "from './workflow.mjs'")
        body = body.replace("../../../prompts/", (ROOT / "prompts").as_uri() + "/")
        (plugin / "src" / test.name).write_text(body, encoding="utf-8")
    run(ORCA, "plugin", "test", ".", cwd=plugin)


def package(manifest):
    ZIP.parent.mkdir(exist_ok=True)
    with tempfile.TemporaryDirectory(prefix="rc-release-", dir=ZIP.parent) as tmp:
        folder = Path(tmp) / "package"
        build(folder, manifest)
        archive = Path(tmp) / ZIP.name
        with zipfile.ZipFile(archive, "w", zipfile.ZIP_DEFLATED) as out:
            for file in sorted(folder.rglob("*")):
                if file.is_file():
                    out.write(file, file.relative_to(folder))
        unpacked = Path(tmp) / "unpacked"
        with zipfile.ZipFile(archive) as package_file:
            package_file.extractall(unpacked)
        plugin = unpacked / PLUGIN.name
        run("node", "--check", unpacked / "install.mjs")
        run("node", "--input-type=module", "-e",
            "import activate from './src/worker.mjs'; import {promptFiles} from './src/study-files.mjs';"
            "if (typeof activate !== 'function' || !promptFiles()['common.md']) process.exit(1)", cwd=plugin)
        for action in ("validate", "check"):
            run(ORCA, "plugin", action, ".", cwd=plugin)
        test_compiled(plugin)
        archive.replace(ZIP)
    print(f"{ZIP} ({ZIP.stat().st_size:,} bytes)")


def publish(version):
    tag = "v" + version
    notes = EXTRAS / f"{tag}.md"
    if not notes.exists():
        raise SystemExit(f"Missing release notes: {notes}")
    run("git", "fetch", "origin", "main")
    run("git", "diff", "--exit-code", "--quiet", "origin/main", "HEAD")
    run("git", "diff", "--exit-code", "--quiet", "HEAD", "--", "orca-plugin", "prompts", "scripts")
    run("git", "push", "origin", f"HEAD:refs/tags/{tag}")
    run("gh", "release", "create", tag, ZIP, "--repo", REPO, "--verify-tag",
        "--title", f"ResearchCopilot {version}", "--notes-file", notes)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--publish", action="store_true")
    args = parser.parse_args()
    run(sys.executable, "scripts/test_orca_dashboard_left_patch.py")
    run(sys.executable, "scripts/gen_prompts.py")
    manifest = json.loads((PLUGIN / "orca-plugin.json").read_text(encoding="utf-8"))
    package(manifest)
    if args.publish:
        publish(manifest["version"])
