"""Agent roles used by the ResearchCopilot research loop.

The Python CLI task contracts are independent of the Orca workflow roster.
Each task declares whether
its work runs in an isolated Orca worktree, how long it may run, and the
structured result fields the engine expects.
"""

from __future__ import annotations

from typing import Any

ROLE_SPECS: dict[str, dict[str, Any]] = {
    # ------------------------------------------------------------------ stage 1
    "limitation_extractor": {
        "phase": "limitations",
        "label": "局限提取器",
        "kind": "analysis",
        "isolated": False,
        "timeout": 1800,
        "required": ["limitations"],
        "description": "Extract actionable limitations of the human state-of-the-art baseline.",
    },
    "limitation_verifier": {
        "phase": "limitations",
        "label": "局限核验器",
        "kind": "analysis",
        "isolated": False,
        "timeout": 1200,
        "required": ["sufficient"],
        "description": "Judge whether extracted limitations sufficiently cover the baseline weaknesses.",
    },
    # ------------------------------------------------------------------ stage 2
    "idea_generator": {
        "phase": "ideas",
        "label": "想法生成器",
        "kind": "analysis",
        "isolated": False,
        "timeout": 2400,
        "required": ["ideas"],
        "description": "Generate distinct, limitation-targeting seed hypotheses.",
    },
    "novelty_checker": {
        "phase": "ideas",
        "label": "新颖性检查器",
        "kind": "analysis",
        "isolated": False,
        "timeout": 2400,
        "required": ["scores"],
        "description": "Search the literature and score candidate ideas for novelty.",
    },
    # ------------------------------------------------------------------ stage 3
    "baseline_coding": {
        "phase": "baseline",
        "label": "基线编码代理",
        "kind": "coding",
        "isolated": True,
        "timeout": 14400,
        "required": ["subset_metrics", "full_metrics", "reproduce_command", "protocol_unchanged"],
        "description": "Reproduce the human SOTA baseline on the benchmark subset and full set.",
    },
    "subset_coding": {
        "phase": "experimentation",
        "label": "子集实现代理",
        "kind": "coding",
        "isolated": True,
        "timeout": 10800,
        "required": ["metrics", "codebase_path", "protocol_unchanged"],
        "description": "Implement a candidate idea on top of the baseline and evaluate it on the subset.",
    },
    "subset_critic": {
        "phase": "experimentation",
        "label": "子集评审器",
        "kind": "analysis",
        "isolated": False,
        "timeout": 1200,
        "required": ["decision"],
        "description": "Decide whether a subset-tested idea is approved, refined, or dropped.",
    },
    "subset_engineering": {
        "phase": "experimentation",
        "label": "子集工程代理",
        "kind": "coding",
        "isolated": True,
        "timeout": 10800,
        "required": ["metrics", "codebase_path", "protocol_unchanged"],
        "description": "Refine an idea implementation and hyperparameters on the subset.",
    },
    "fullset_coding": {
        "phase": "experimentation",
        "label": "全集实现代理",
        "kind": "coding",
        "isolated": True,
        "timeout": 14400,
        "required": ["full_metrics", "codebase_path", "protocol_unchanged"],
        "description": "Scale an approved idea to the full benchmark suite.",
    },
    "fullset_critic": {
        "phase": "experimentation",
        "label": "全集评审器",
        "kind": "analysis",
        "isolated": False,
        "timeout": 1800,
        "required": ["decision"],
        "description": "Validate full-benchmark results and decide approve, refine, or drop.",
    },
    "fullset_engineering": {
        "phase": "experimentation",
        "label": "全集工程代理",
        "kind": "coding",
        "isolated": True,
        "timeout": 14400,
        "required": ["full_metrics", "codebase_path", "protocol_unchanged"],
        "description": "Engineer an approved idea more deeply on the full benchmark.",
    },
    "idea_evolver": {
        "phase": "experimentation",
        "label": "想法演化器",
        "kind": "analysis",
        "isolated": False,
        "timeout": 1800,
        "required": ["ideas"],
        "description": "Evolve hypotheses using successful and failed execution traces.",
    },
    "selector": {
        "phase": "experimentation",
        "label": "最优想法选择器",
        "kind": "analysis",
        "isolated": False,
        "timeout": 1200,
        "required": ["selected_title"],
        "description": "Select the best validated idea for ablations and drafting.",
    },
    # ------------------------------------------------------------------ stage 4
    "ablation_planner": {
        "phase": "ablation",
        "label": "消融规划器",
        "kind": "analysis",
        "isolated": False,
        "timeout": 1800,
        "required": ["plans"],
        "description": "Plan component-level ablations for the selected method.",
    },
    "ablation_coding": {
        "phase": "ablation",
        "label": "消融编码代理",
        "kind": "coding",
        "isolated": True,
        "timeout": 10800,
        "required": ["metrics", "protocol_unchanged"],
        "description": "Implement and execute one ablation plan in an isolated worktree.",
    },
    "ablation_critic": {
        "phase": "ablation",
        "label": "消融评审器",
        "kind": "analysis",
        "isolated": False,
        "timeout": 1800,
        "required": ["finalized"],
        "description": "Inspect ablation breakdown and decide whether the hypothesis is final.",
    },
    "result_comparison": {
        "phase": "ablation",
        "label": "结果比较器",
        "kind": "analysis",
        "isolated": False,
        "timeout": 1200,
        "required": ["new_is_better"],
        "description": "Verify whether a revised hypothesis strictly beats the previous best.",
    },
    # ------------------------------------------------------------------ stage 5
    "initial_drafter": {
        "phase": "drafting",
        "label": "初稿写作代理",
        "kind": "analysis",
        "isolated": False,
        "timeout": 3600,
        "required": ["manuscript_path", "references"],
        "description": "Draft a conference-format manuscript from validated ideas and results.",
    },
    "peer_reviewer": {
        "phase": "drafting",
        "label": "同行评审代理",
        "kind": "analysis",
        "isolated": False,
        "timeout": 2400,
        "required": ["score"],
        "description": "Critically review the manuscript on the 1-10 conference scale.",
    },
    "rebuttal_planner": {
        "phase": "drafting",
        "label": "答辩规划器",
        "kind": "analysis",
        "isolated": False,
        "timeout": 1800,
        "required": ["tasks"],
        "description": "Plan supplementary experiments that answer reviewer concerns.",
    },
    "rebuttal_coding": {
        "phase": "drafting",
        "label": "答辩实验代理",
        "kind": "coding",
        "isolated": True,
        "timeout": 10800,
        "required": ["results"],
        "description": "Implement and run one supplementary rebuttal experiment.",
    },
    "paper_enhancer": {
        "phase": "drafting",
        "label": "论文增强代理",
        "kind": "analysis",
        "isolated": False,
        "timeout": 3600,
        "required": ["manuscript_path"],
        "description": "Revise the manuscript using review findings and supplementary results.",
    },
    "meta_reviewer": {
        "phase": "drafting",
        "label": "元评审代理",
        "kind": "analysis",
        "isolated": False,
        "timeout": 2400,
        "required": ["decision"],
        "description": "Assess overall publication readiness and issue strategic critique.",
    },
    # ------------------------------------------------------------------ audit
    "validation_filter": {
        "phase": "integrity",
        "label": "规范合规审计",
        "kind": "analysis",
        "isolated": False,
        "timeout": 2400,
        "required": ["compliant", "protocol_unchanged"],
        "description": "CoE I2: check the solution respects evaluation protocol and task rules.",
    },
    "reference_verifier": {
        "phase": "integrity",
        "label": "参考文献核验",
        "kind": "analysis",
        "isolated": False,
        "timeout": 2400,
        "required": ["verified_references", "all_verified"],
        "description": "CoE I3: verify every bibliography entry against live or local sources.",
    },
    "code_auditor": {
        "phase": "integrity",
        "label": "方法-代码对齐审计",
        "kind": "analysis",
        "isolated": False,
        "timeout": 2400,
        "required": ["aligned"],
        "description": "CoE I4: reconcile the manuscript method section with the implementation.",
    },
    "score_verifier": {
        "phase": "integrity",
        "label": "分数复现审计",
        "kind": "analysis",
        "isolated": False,
        "timeout": 7200,
        "required": ["reproduced", "reported_metrics", "reproduced_metrics"],
        "description": "CoE I1: re-run the repository and compare reported numbers.",
    },
}

# Roles whose output passes through enum checks in validation.py.
DECISION_ROLES = {"subset_critic", "fullset_critic"}
REVIEW_DECISION_ROLES = {"meta_reviewer"}

AGENT_CHOICES = ["claude", "codex", "antigravity", "cursor", "copilot"]
