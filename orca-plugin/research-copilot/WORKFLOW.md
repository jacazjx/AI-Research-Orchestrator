# ResearchCopilot 研究工作流（前置立项官 + 6 阶段异构博弈 + 三作者写作组 + 盲排员）

本研究由 **1 个前置立项官**、**6 个科研阶段（其中 04 写作阶段为「故事大纲作者 + 图表设计师 + 正文执笔人」三作者协作组对阵独立读者编辑，其余阶段为双 Agent 博弈）** 与 **1 个独立盲排员（共 16 个角色）** 组成：

- **00 立项（`research_intake`）**：唯一面向用户的立项对话入口，负责确认目标、锁定只读研究契约 `memory/problem.json`，并将任务路由进自主流水线。**一旦交出任务，任何下游回环都不会返回立项官**。
- **01–06 自主博弈流水线（15 角色）**：彻底脱离用户聊天上下文，建构与执行侧按证据推进，反方裁判负责独立质疑、契约合规核验与阶段放行。任务交出后，各角色依托项目根目录公共工作区与共享记忆**持续自主迭代、按证据演化与纠偏，直到 `release_auditor` 完成最终 `deliver` 交付**，不得因常规研究抉择或单次失败停下来等待用户指令。

## 协作图

```mermaid
flowchart TB
  human["用户的研究目标"]
  subgraph intake["立项 · Research Intake"]
    research_intake["立项官"]
  end
  subgraph ideas["构思 · Framing & Ideation"]
    idea_proposer["方案构思者"] -->|提交方案，独立查新| novelty_critic["查新与立项裁判"]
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
    story_architect["故事大纲作者"] -->|故事候选或蓝图总装，交编辑把关| paper_editor["独立读者编辑"]
    story_architect -->|故事蓝图与图表规划，先做核心图| figure_designer["图表设计师"]
    story_architect -->|按定稿蓝图执笔或结构改写| paper_writer["正文执笔人"]
    figure_designer -->|视觉反建议或拆图调整，回商蓝图| story_architect
    figure_designer -->|首图与定稿图表就绪，看图执笔| paper_writer
    paper_writer -->|逻辑跳步或结构断点，回商蓝图| story_architect
    paper_writer -->|图表缺对照或标注不足，退回改图| figure_designer
    paper_writer -->|成稿或局部勘误，交编辑复读| paper_editor
    paper_editor -->|选定故事、重构大纲或大修统筹| story_architect
    paper_editor -->|仅图表可读性或图源缺陷，退回重绘| figure_designer
    paper_editor -->|局部文字修订或勘误复核打回| paper_writer
  end
  subgraph review["评审 · Review & Arbitration"]
    peer_reviewer["独立审稿人"] -->|摘要卡与参照池就绪，盲排校准| blind_ranker["盲排员"]
    blind_ranker -->|提交盲排结果与一致性检验| meta_reviewer["元评审主席"]
    meta_reviewer -->|样本或论据不足，退回重审| peer_reviewer
  end
  subgraph release["交付 · Release & Audit"]
    release_packager["交付整理员"] --> release_auditor["一致性审计官"]
    release_auditor -->|打包或说明缺漏，打回补齐| release_packager
  end
  human --> research_intake
  research_intake -->|从零起步，进入构思| idea_proposer
  research_intake -->|已有想法，直接查新| novelty_critic
  research_intake -->|已有基线或方案，直接进实验| experiment_coder
  research_intake -->|已有全集结果，直接进分析| analysis_coder
  research_intake -->|已有完备实验或初稿，进入故事与写作| story_architect
  novelty_critic -->|差异成立，进入实验| experiment_coder
  experiment_critic -->|可信负结果，回构思演化| idea_proposer
  experiment_critic -->|结果可信，含负结果，进分析| analysis_coder
  analysis_critic -->|机制证伪，回构思重构| idea_proposer
  analysis_critic -->|发现改进点，回全集复验| experiment_coder
  analysis_critic -->|复核主张并确定论文中心，进写作| story_architect
  paper_editor -->|缺乏值得成文的发现或关键证据，回分析| analysis_coder
  paper_editor -->|清晰可读且证据对齐，送审| peer_reviewer
  paper_editor -->|仅限已放行稿的局部勘误复核，重新打包| release_packager
  meta_reviewer -->|需重构故事、大修主线或重组回应| story_architect
  meta_reviewer -->|仅需重绘或修正图表| figure_designer
  meta_reviewer -->|局部文字修订与逐条回应| paper_writer
  meta_reviewer -->|缺机制对照，回补分析| analysis_coder
  meta_reviewer -->|缺新基线或数据集，回补实验| experiment_coder
  meta_reviewer -->|无阻断争议，进入验收| release_packager
  release_auditor -->|方法、结论或主线错配，回重构修稿| story_architect
  release_auditor -->|图表数据、图源或标注错配，回重绘图表| figure_designer
  release_auditor -->|局部错配或已放行稿勘误，回执笔修订| paper_writer
  release_auditor -->|代码或结果不可复现，回补测| experiment_coder
  release_auditor -->|四项一致性全通过，交付成果| outputs["论文 PDF、代码与复现说明"]
```

## 怎样决定下一步

从 01 开始按主张编号登记替代解释、最强简化对照和推翻条件。02 先确认比较公平，03 核对证据后选择保留、调整中心、补证或重构，允许负结果改变原故事。04 采用**视觉先行 + 有界回退**的三作者协作：故事大纲作者（`story_architect`）先提炼 2–3 个故事候选交编辑盲选，再产出完整故事蓝图、贯穿例子、术语表与附录删减清单；图表设计师（`figure_designer`）审阅蓝图并可反建议拆图，先做出真实首图交正文执笔人（`paper_writer`）拼出开篇试读页过编辑首轮闸门；通过后先由图表设计师出齐剩余定稿图表，执笔人看图按蓝图写全文（遇到断点可退回大纲或画图），再由故事大纲作者做总装叙事把关后提交独立读者编辑（`paper_editor`）做含“只看图表测试”的盲读；退修按根因自动分流至大纲、画图或执笔。05 两位评审各自先读成稿，再看上游结论。修改完成度、科学价值与交付准备度分别判断。执行格式见 STATE.md 与 SCORING.md。

## 公共项目工作区与任务记录分工

所有 16 个角色共享**项目根目录 `./`** 作为统一工作区（`blind_ranker` 除外，仅允许读取系统生成的脱敏盲排包），将真实研究资产沉淀到可版本控制的项目目录：

- `./src/`：共享源码（锁定基线、评测脚手架、候选实现 `src/candidates/<idea_id>/`、写作放行时生成的正式方案 `src/final/<方案编号>/` 与消融代码；并行改动公共模块时用 `orca worktree create` 隔离）。
- `./manuscript/`：共享论文工程（`blueprint.md`、`writing-notes.md`、`paper.tex`、`references.bib`、`figures/`、`paper.pdf`），原地迭代。
- `./literature/`：共享文献与查新资料库（核读笔记、最接近工作表、目标场所历年对照样本），跨角色复用。
- `./logs/`：共享实验原始日志与输出（按 `logs/<run_id>/<task_id>/` 归档）。
- `.research/runs/<run_id>/artifacts/<task_id>/`：仅存放本次任务的轻量交接凭证（`result.json`、评议报告与结构化 CSV 索引），通过项目根相对路径引用公共目录资产。

## 自主迭代与双 Agent 博弈护栏

1. **立项与执行彻底解耦（不半路停下问用户）**：只有 `research_intake` 在立项阶段与用户多轮对齐目标与 `memory/problem.json`。一旦任务交入 01–06 自主流水线，所有下游角色均以**“持续自主迭代直到 `deliver`”**为默认契约：常规研究决策（怎么改方案、怎么修 bug、负结果后怎么演化、怎么补实验、怎么改论文）一律由角色依据 `problem.json` 和实测证据自主推进，**不要停下来向用户请示下一步**。仅当遇到物理不可解的外部阻碍（缺凭据/私有数据、触达硬算力上限、用户显式启用的 `checkpoints`，或确实需要用户确认放宽 `problem.json` 红线）时才可使用 `wait`。
2. **只读契约与裁判合规门禁**：`memory/problem.json` 对 01–06 所有角色只读（仅 `user_confirmed: true` 可改）。存在 `constraints` 或 `protocol.immutable_paths` 时，六个反方裁判放行到下一阶段或 `deliver` 前必须在 `result.json` 中填写 `data.contract_check`（`compliant: true`）。
3. **按原因返工**：科学方案达轮次上限时重新选择假设，01 换新 idea_id。实现错误、分析计算错误、局部勘误和打包缺件只修受影响部分；写作退修按根因分流到故事大纲、图表设计或正文执笔，并在重构故事时新开干净会话。交付后发现的局部勘误须保留原放行依据，经执笔、编辑、打包和审计；若改变科学内容，重新评审。
4. **自动派发交接**：提交 `handoff` 后即可结束本轮，插件会自动按 `roles.json` 启动接手角色并在超时无人认领时重试和通知用户。角色不要自己运行 `orca agent send` 或 `orca agent launch`。

## 阶段职责概览

- **00 立项**：`research_intake`（Antigravity）完成访谈或导入项目 `problem.json`，写入 `brief` 并路由入场后即退场。
- **01 构思**：`idea_proposer`（Antigravity）负责局限定位、种子构思与失败演化（永不与用户闲聊等待）；`novelty_critic`（Codex）独立原文查新与放行。
- **02 实验**：`experiment_coder`（Claude）锁基线、跑子集探针与全集验证；`experiment_critic`（Codex）独立复算、查公平泄漏、放行升全集或退回演化。
- **03 分析**：`analysis_coder`（Claude）多候选收敛、设计并执行消融与敏感性分析；`analysis_critic`（Codex）专找替代解释、检验因果归因。
- **04 写作**：`story_architect`（Antigravity · Gemini Carbon）提炼冲突故事、贯穿例子、故事蓝图与总装把关；`figure_designer`（Antigravity · Gemini Neon）审蓝图并视觉先行完成可编辑核心图与数据图；`paper_writer`（Antigravity · Gemini Helium）看图按蓝图写学术正文、编译 LaTeX 与执行局部修订；`paper_editor`（Codex · GPT-6.3-Astra）独立盲读、执行只看图表测试、排查技术报告味并按根因分流退修。
- **05 评审**：`peer_reviewer`（Codex）按 `SCORING.md` 分层对照盲审并准备脱敏摘要卡；`blind_ranker`（Claude）在隔离会话中只读乱序摘要卡完成三趟盲排；`meta_reviewer`（Antigravity）结合盲排结果与一致性检验校验评审公允性，并裁决重审、按根因退修、补实验或放行验收。
- **06 交付**：`release_packager`（Claude）整理本地交付包与复现说明；`release_auditor`（Codex）执行四项一致性独立审计，通过后 `deliver`。未经用户授权不推送、发布或投稿。

## 编辑约定

协作图每行写一条箭头，保留英文角色标识，允许箭头带中文条件。研究启动时检查每个角色从用户入口可达，且至少有一条路径通向交付。箭头同时定义沟通和交接：两个角色之间有直接箭头即可互相咨询，正式交接只沿箭头正向进行。
