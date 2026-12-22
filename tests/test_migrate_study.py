import json
import tempfile
import unittest
from pathlib import Path

from tests.test_cli import run_cli


class StudyMigrationTests(unittest.TestCase):
    def test_existing_experiment_keeps_its_owner_and_evidence(self):
        with tempfile.TemporaryDirectory() as tmp:
            project = Path(tmp)
            root = project / ".research" / "runs" / "agent-example"
            memory = root / "memory"
            memory.mkdir(parents=True)
            (root / "prompts/roles").mkdir(parents=True)
            (root / "prompts/roles/experiment_coder.md").write_text("Original instructions")
            home = project / ".research_copilot"
            home.mkdir()
            roles = [
                "idea_proposer", "novelty_critic", "experiment_coder", "experiment_critic",
                "analysis_coder", "analysis_critic", "paper_writer", "paper_editor",
                "peer_reviewer", "meta_reviewer", "release_packager", "release_auditor",
            ]
            old = "```mermaid\n" + "\n".join(
                f"  {a} --> {b}" for a, b in zip(["human", *roles], [*roles, "outputs"])
            ) + "\n```"
            for directory in (root, home):
                (directory / "WORKFLOW.md").write_text(old, encoding="utf-8")
            task = dict(id="t9", role="experiment_coder", owner="live", state="active",
                        idea_id="B", round=2, evidence="artifacts/t7/result.json")
            sessions = {role: [] for role in roles}
            sessions["experiment_coder"].append(dict(task_id="t9", session_id="live", idea_id="B"))
            state = dict(run=root.name, rev=10, status="running", tasks=[task], role_sessions=sessions)
            target = dict(venue="Venue", edition="2026", direction="Topic")
            plan = dict(title="Example", research_goal="Goal", steps={"t9": "Continue"}, review_target=target)
            (root / "roles.json").write_text(json.dumps({r: {"agent": "codex"} for r in roles}))
            (memory / "state.json").write_text(json.dumps(state))
            (memory / "plan.json").write_text(json.dumps(plan))
            contract = project / "contract.json"
            contract.write_text(json.dumps({"constraints": ["Keep the split"]}))
            args = ["migrate-study", root.name, "--problem", str(contract), "--rev"]
            self.assertNotEqual(run_cli([*args, "9"], project / ".research").returncode, 0)
            result = run_cli([*args, "10"], project / ".research")
            self.assertEqual(result.returncode, 0, result.stderr)
            backup = Path(json.loads(result.stdout)["backup"])
            self.assertEqual(json.loads((backup / "memory/state.json").read_text()), state)
            self.assertEqual((backup / "prompts/roles/experiment_coder.md").read_text(), "Original instructions")
            migrated = json.loads((memory / "state.json").read_text(encoding="utf-8"))
            self.assertEqual(migrated["rev"], 11)
            self.assertEqual(migrated["tasks"], [task])
            self.assertEqual(migrated["role_sessions"], {**sessions, "research_intake": []})
            problem = json.loads((memory / "problem.json").read_text(encoding="utf-8"))
            self.assertEqual(problem["review_target"], target)
            self.assertEqual(problem["constraints"], ["Keep the split"])
            self.assertEqual(json.loads((memory / "plan.json").read_text())["steps"], plan["steps"])
            self.assertTrue((root / "prompts/roles/research_intake.md").is_file())
