# ResearchCopilot 研究工作流（6 阶段双 Agent 博弈）

本研究分为 **6 个阶段**，每个阶段配置 **2 个异构 Agent（共 12 个角色）**：左方负责建构与执行，右方负责独立质疑、证据核验与阶段放行。每个会话认领自己的任务后，先读 `STATE.md`、`memory/problem.json`、`memory/plan.json`、`memory/state.json`，按需查阅 `memory/lessons.jsonl`，依托项目根目录的公共工作区推进工作，对照研究契约与可核查证据进行阶段内博弈并决定推进、本阶段重做还是退回上游。

## 协作图

```mermaid
flowchart TB
  human["用户的研究目标"]
  subgraph ideas["构思 · Framing & Ideation"]
    idea_proposer["方案构思者"] -->|提交方案或已有想法，独立查新| novelty_critic["查新与立项裁判"]
    novelty_critic -->|重合或假设不清，打回重构| idea_proposer
  end
  subgraph evaluation["实验 · Baseline & Experiments"]
    experiment_coder["实验工程师"] --> experiment_critic["实验审计官"]
    experiment_critic -->|修复缺陷或子集升全集| experiment_coder
  end
  subgraph analysis["分析 · Mechanism & Analysis"]
    analysis_coder["分析工程师"] --> analysis_critic["机制质疑官"]
    analysis_critic -->|对照不严，打回补测| analysis_coder
  end
  subgraph writing["写作 · Writing & Rebuttal"]
    paper_writer["论文作者"] --> paper_editor["独立读者编辑"]
    paper_editor -->|阅读障碍或回应未落正文，打回| paper_writer
  end
  subgraph review["评审 · Review & Arbitration"]
    peer_reviewer["独立审稿人"] --> meta_reviewer["元评审主席"]
    meta_reviewer -->|样本或论据不足，退回重审| peer_reviewer
  end
  subgraph release["交付 · Release & Audit"]
    release_packager["交付整理员"] --> release_auditor["一致性审计官"]
    release_auditor -->|打包或说明缺漏，打回补齐| release_packager
  end
  human --> idea_proposer
  idea_proposer -->|已有基线或方案，直接进实验| experiment_coder
  idea_proposer -->|已有全集结果，直接进分析| analysis_coder
  idea_proposer -->|已有完备实验或初稿，直接写作修订| paper_writer
  novelty_critic -->|差异成立，进入实验| experiment_coder
  experiment_critic -->|可信负结果，回构思演化| idea_proposer
  experiment_critic -->|全集扎实且领先，进分析| analysis_coder
  analysis_critic -->|机制证伪，回构思重构| idea_proposer
  analysis_critic -->|发现改进点，回全集复验| experiment_coder
  analysis_critic -->|机制成立或补实验完成，进写作| paper_writer
  paper_editor -->|清晰可读且证据对齐，送审| peer_reviewer
  meta_reviewer -->|需修稿与逐条回应| paper_writer
  meta_reviewer -->|缺机制对照，回补分析| analysis_coder
  meta_reviewer -->|缺新基线或数据集，回补实验| experiment_coder
  meta_reviewer -->|无阻断争议，进入验收| release_packager
  release_auditor -->|数字引文或方法描述错配，回修稿| paper_writer
  release_auditor -->|代码或结果不可复现，回补测| experiment_coder
  release_auditor -->|四项一致性全通过，交付成果| outputs["论文 PDF、代码与复现说明"]
```

## 公共项目工作区与任务记录分工

所有 12 个角色共享**项目根目录 `./`** 作为统一工作区，将真实研究资产沉淀到可版本控制的项目目录，而非分散塞进隐藏目录：

- `./src/`：共享源码（锁定基线、评测脚手架、候选实现 `src/candidates/<idea_id>/` 与消融代码；并行改动公共模块时用 `orca worktree create` 隔离）。
- `./manuscript/`：共享论文工程（`paper.tex`、`references.bib`、`figures/`、`paper.pdf`），原地迭代，不再每轮整包复制。
- `./literature/`：共享文献与查新资料库（核读笔记、最接近工作表、目标场所历年对照样本），跨角色复用。
- `./logs/`：共享实验原始日志与输出（按 `logs/<run_id>/<task_id>/` 归档，互不覆盖）。
- `.research/runs/<run_id>/artifacts/<task_id>/`：仅存放本次任务的轻量交接凭证（`result.json`、评议报告与结构化 CSV 索引），通过项目根相对路径引用公共目录资产。

## 双 Agent 阶段博弈护栏

1. **阶段跃迁定权**：每个阶段的推进、本阶段打回或退回上游均由该阶段**裁判侧（反方）**依据可核查证据拍板；系统自动拦截同候选跨跳自审。
2. **证据筹码制**：反方打回必须列出可核查的证伪依据、具体位置与明确验收标准；正方回应必须落到实际代码、原始日志或修改后的正文，不靠口头辩解过关。
3. **轮次熔断**：系统在活跃任务上记录本阶段内部博弈轮次 `round`（进入新阶段归 1，阶段内裁判打回递增 1，默认上限 3 轮；可通过 `plan.json` 的 `max_stage_rounds` 调整）。达到上限后若仍未收敛，禁止继续在阶段内打转——必须退回上游重构，或先用 `wait` 将分歧交给用户裁决，获批后附 `round_override: true` 才可继续。

## 六个阶段怎样推进

### 01 构思：`idea_proposer` ⚔️ `novelty_critic`

入口角色 `idea_proposer`（默认 `Antigravity`）在 `t0` 首次启动时完成立项访谈，与用户确认研究目标、评测基准、投稿目标（如有）、可选人工确认节点（`checkpoints`）和交付范围，用 `brief` 写入 `plan.json`。从零起步时定位局限并提出 1–3 个带公式/伪代码和证伪条件的候选方案；若用户已有想法、实验或稿件，登记已有证据并直接路由至对应阶段。`novelty_critic`（默认 `Codex`）只检不提，深读最接近论文原文挑刺重合与贡献边界：差异成立则放行进入 02 实验；重合或假设模糊则打回重构。

### 02 实验：`experiment_coder` ⚔️ `experiment_critic`

`experiment_coder`（默认 `Claude`）在同一角色内连贯完成“锁定共享基线与划分 → 子集探针验证 → 全集验证 / 审稿补测”，避免子集升全集时冷启动重读代码。`experiment_critic`（默认 `Codex`）独立从 `./logs/` 重算指标、核查数据泄漏与公平性、横向比较本研究已有候选：
- 实现或测量有误 → 打回 `experiment_coder` 修复；
- 子集可靠且值得扩大 → 放行 `experiment_coder` 在本阶段升至全集（若启用 `before_fullset` 须先征求用户确认；正常子集升全集不消耗失败熔断）；
- 可信负结果 → 退回 01 `idea_proposer` 演化新方案；
- 全集结果扎实且在候选池中领先 → 放行进入 03 分析。

### 03 分析：`analysis_coder` ⚔️ `analysis_critic`

`analysis_coder`（默认 `Claude`）负责多候选收敛对照、设计并执行单变量消融、敏感性分析、反例剖析以及评审要求的补充机制实验。`analysis_critic`（默认 `Codex`）专门寻找竞争解释（参数量、算力、超参、交互效应）并核查控制变量：
- 对照不严或脚本有误 → 打回 `analysis_coder` 补测；
- 机制被证伪 → 退回 01 `idea_proposer` 重构；
- 发现有效改进方向 → 退回 02 `experiment_coder` 全集复验；
- 机制成立（或补实验完成） → 放行进入 04 `paper_writer`（首次动笔前若启用 `before_writing` 先征求用户确认）。

### 04 写作：`paper_writer` ⚔️ `paper_editor`

`paper_writer`（默认 `Claude`）直接在 `./manuscript/` 撰写可编译 LaTeX 成稿、绘制图表、编译 `paper.pdf`，并在评审退回后负责逐条回应与改稿。`paper_editor`（默认 `Antigravity`）以独立读者身份先盲读摘要引言并复述贡献，专查逻辑跳步、术语符号、图表自明性、去防御性措辞，以及评审意见是否真落进正文：仍有阅读障碍或证据未对齐则打回修改；清晰扎实后放行送审。

### 05 评审：`peer_reviewer` ⚔️ `meta_reviewer`

两者遵循 [SCORING.md](SCORING.md) 的分层评分规范（`venue_full` / `venue_delta` / `general`）。`peer_reviewer`（默认 `Codex`）独立盲审并给出技术与可读性问题清单及模拟分数；`meta_reviewer`（默认 `Antigravity`）作为领域主席，一方面审视同行评审的样本和论据是否公允（有硬伤可退回 `peer_reviewer` 重审），另一方面结合最新稿件和作者回应校准分数并裁决去向：需修稿与逐条回应回 04 `paper_writer`；缺机制对照回 03 `analysis_coder`；缺新基线/数据集回 02 `experiment_coder`（后两者受可选 `before_supplement` 确认节点约束）；无阻断争议则放行进入 06 交付。

### 06 交付：`release_packager` ⚔️ `release_auditor`

`release_packager`（默认 `Claude`）整理最终本地交付包（`manuscript/paper.pdf`、源码入口、`README` 复现说明、投稿合规检查与限制说明、`manifest.csv`）。`release_auditor`（默认 `Codex`）独立执行四项一致性审计——论文数字 vs `./logs/`、方法描述 vs `./src/`、引文与 BibTeX 完整度、复现命令可执行性：打包说明缺漏打回 `release_packager`；稿件/引文/数字错配退回 04 `paper_writer`；代码/结果不可复现退回 02 `experiment_coder`；四项全通过后 `deliver` 正式交付本地成果。未经用户授权不推送、发布或投稿。

## 编辑约定

协作图每行写一条箭头，保留英文角色标识，允许箭头带中文条件。研究启动时检查每个角色从用户入口可达，且至少有一条路径通向交付。箭头同时定义沟通和交接：两个角色之间有直接箭头即可互相咨询，正式交接只沿箭头正向进行。
