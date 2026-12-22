# ResearchCopilot

基于 **ScientistTwo: Pioneering the Human Knowledge Frontier with Autonomous AI**
（[arXiv:2609.19644](https://arxiv.org/abs/2609.19644)，项目页
[scientist-two.github.io](https://scientist-two.github.io/)）论文流程的独立 **Orca** 实现，不是官方移植。仓库同时内置与参考页面
[`#theory/Bandits (FVTG-CP)`](https://scientist-two.github.io/#theory/Bandits%20(FVTG-CP))
对应的示例问题包与离线可复现实验基准。

## 0.3.1 在 Orca 中开展研究

1. 点击「编辑工作流」查看或修改项目中的 `.research_copilot/WORKFLOW.md`。[默认工作流](orca-plugin/research-copilot/WORKFLOW.md)定义交接路径，[共享记忆规范](orca-plugin/research-copilot/STATE.md)定义如何认领任务、记录证据和处理分支。项目已有自定义工作流时保留原文件。协作图须按默认模板一行写一条箭头。
2. 选择负责立项官（`research_intake`）的 Agent，点击「开始研究」。插件只打开前置立项官；它一次性与你确认研究目标、硬约束与只读契约 `memory/problem.json`，单向投入自主流水线后即退场，不再接收下游回环。
3. 01–06 共 6 个阶段各配置 2 个异构 Agent（加上前置立项官共 13 个角色），共享项目根目录下的公共工作区（`./src/`、`./manuscript/`、`./literature/`、`./logs/`），在 `.research/runs/<id>/` 中通过“正方建构 ⚔️ 反方质疑与放行”持续自主迭代直到 `release_auditor` 完成最终交付。
4. 面板列出研究契约与红线、各分支任务、阶段内博弈轮次、认领会话、待答问题和交付物。页面刷新只读取状态，暂停或取消时还需由执行者停止在途计算。

| 阶段 | 正方（建构 / 执行） | 反方（博弈 / 裁决） | 数量 |
| --- | --- | --- | --- |
| 00 立项 | [立项官](prompts/roles/research_intake.md)（Antigravity，单向入口不回环） | — | 1 |
| 01 构思 | [方案构思者](prompts/roles/idea_proposer.md)（Antigravity） | [查新与立项裁判](prompts/roles/novelty_critic.md)（Codex） | 2 |
| 02 实验 | [实验工程师](prompts/roles/experiment_coder.md)（Claude） | [实验审计官](prompts/roles/experiment_critic.md)（Codex） | 2 |
| 03 分析 | [分析工程师](prompts/roles/analysis_coder.md)（Claude） | [机制质疑官](prompts/roles/analysis_critic.md)（Codex） | 2 |
| 04 写作 | [论文作者](prompts/roles/paper_writer.md)（Claude） | [独立读者编辑](prompts/roles/paper_editor.md)（Antigravity） | 2 |
| 05 评审 | [独立审稿人](prompts/roles/peer_reviewer.md)（Codex） | [元评审主席](prompts/roles/meta_reviewer.md)（Antigravity） | 2 |
| 06 交付 | [交付整理员](prompts/roles/release_packager.md)（Claude） | [一致性审计官](prompts/roles/release_auditor.md)（Codex） | 2 |

在 Dashboard 的「全局设置」中单击角色，可查看职责、输入、执行、交付、结果格式、可沟通角色、判断与交接、边界、经验教训和可选技能。项目侧栏的「设置」也提供同一份角色说明。选择「开始研究」时，插件确保项目根目录存在 `src/`、`manuscript/`、`literature/`、`logs/` 公共工作区目录，并将[共用规则](prompts/common.md)和 13 份角色文件保存到本次研究的 `prompts/`。接手者读取自己的角色文件和共享记忆，已有研究沿用创建时的版本。

修改 `prompts/roles/` 中的 Markdown 后，运行 `python scripts/gen_prompts.py` 更新独立安装包。开发目录直接读取 Markdown。

每次任务的交付入口为 `artifacts/<task_id>/result.json`。在设置页选择角色，展开「查看 result.json 格式」可看到具体字段与类型。角色说明同时列出附件路径、内容格式及可以咨询的角色。正式交接仍按工作流中的箭头进行。

当方案通过分析并进入写作时，框架把论文采用的实现和配置从 `src/candidates/<方案编号>/` 独立复制到 `src/final/<方案编号>/`，并生成 `SOLUTION.md`。侧边栏「当前计划」可直接打开正式方案，原始候选保留供对照。

新研究将每条主张与最强简化对照、反证条件和证据位置一起交接。分析后选择保留、调整论文中心、补证或重构，侧边栏可查每条结论。论文作者与编辑核对机制图和最关键的对照。同行与元评审各自提交初读，再查看上游意见。已放行稿的局部勘误可经作者和独立编辑确认后直接重新打包和验收。详见[决策与返工规则](orca-plugin/research-copilot/STATE.md)和[评审规则](orca-plugin/research-copilot/SCORING.md)。

角色的沟通对象由 WORKFLOW.md 自动生成。箭头两端可以互相咨询，正式交接只能沿箭头方向进行。非相邻角色通过共享材料了解结果。Dashboard 展示默认工作流，项目设置展示该项目的工作流。每次新建研究时保存一份副本，后续修改不会改变已启动的研究。

在研究目录运行 `node state.mjs contacts subset_critic` 可查看子集评议者的联系人、方向和已登记的 Orca 窗口。角色认领时更新 `state.json` 的 `role_sessions`，并行候选分别登记。空列表表示尚未登记窗口。角色文件中的 `{{workflow.contacts}}` 和 `{{workflow.handoffs}}` 由插件在展示和创建研究时展开，无需手动维护名单。

每项研究使用独立的 `.research/runs/agent-<id>/memory/`。在本次研究目录中使用 Node.js 18 或更新版本读取记忆。

| 文件 | 用途 | 查看命令 |
| --- | --- | --- |
| `problem.json` | 结构化研究契约（硬约束、`non_goals`、渐进锁定协议与 `immutable_paths`、验收与投稿目标），对下游只读 | `node state.mjs problem` |
| `plan.json` | 当前一句话 `research_goal`、确认节点、轮次上限和未结束任务的 `steps`。作废内容直接移除 | `node state.mjs plan` |
| `state.json` | 当前状态、博弈轮次、认领会话、未解决问题和有效成果位置 | `node state.mjs show` |
| `lessons.jsonl` | 经验与教训。只有角色主动提交 learn 时追加 | `node state.mjs lessons` |

当前计划将研究目标和眼前的任务分开显示。首次用 `brief` 记录研究目标、约束和成功标准。每次交接都带上目标和本任务的要求。只有用户明确同意改题后，才用 `plan` 或 `answer` 提交新的 `research_goal` 和 `user_confirmed: true`。完成时保留目标，取消整项研究时清空目标。

旧版 12 角色研究可直接查看。若要升级仍有任务的研究，先在研究目录用 `node state.mjs show` 读取版本号，再从 ResearchCopilot 源码根目录运行以下命令。契约文件使用上表中 `problem.json` 的格式，按已有目标和协议填写。

```bash
python -m research_copilot --research-root "<项目目录>/.research" migrate-study <研究编号> --rev <版本号> --problem "<契约文件>"
```

迁移会在项目的 `.research_copilot/backups/` 下备份被替换的文件，更新项目和本次研究的流程、角色说明及运行脚本。原任务、会话、实验记录和技能继续沿用，版本号增加 1。新增立项官不接管已开始的任务。

启用 `grill-me` 时，插件只将访谈正文和使用指南发给首次启动的 `t0` Agent，不写入研究的共享技能目录。补发、恢复任务或回退到提取局限角色时都不会重新分发。首个 Agent 先查看已有材料，再分轮确认研究方向、动机、benchmark、基线、成功标准、目标期刊或会议、资源与研究边界。研究者确认后，入口角色把有效摘要写入 `research_goal`。后续角色接手时不重复访谈。

所有角色可在研究目录运行 `node state.mjs skills` 查看已启用的技能和文件位置。Codex、Claude 和 Antigravity（agy）都可以直接按 UTF-8 读取研究目录下的 `skills/<id>/SKILL.md`。技能随研究保存，后续修改技能库只影响新研究。

撰写论文时可直接查阅 Zhuang Liu 写作指南的[中文原版](orca-plugin/research-copilot/skills/manuscript-writing/README_CN.md)和[英文原版](orca-plugin/research-copilot/skills/manuscript-writing/README.md)。`manuscript-writing` 的入口保留英文全文，跨 Agent 说明单独存放。

论文阶段可按需使用 [共享技能目录](orca-plugin/research-copilot/README.md#共享技能池) 中的 `paper-writing`、`paper-review`、`paper-policy`、`writing-quality-check`、`latex-citation-curator` 和 `paper-figures-tables`，分别处理整稿组织、内部评审、规则适用性、阅读障碍、引文和图表。

同行评审和元评审遵循 [论文评分规范](orca-plugin/research-copilot/SCORING.md) 的分层机制：已确认 `review_target` 的首次正式评审使用 `venue_full`（目标会议或期刊至少 10 篇跨年正式论文，同方向优先，不足时同场所其他方向补足）；同目标场所修稿复审或元评审仲裁可使用 `venue_delta` 复核并校准已有基线样本池；未定投稿场所或内部报告可使用 `general` 通用 1–5 模拟量表。先写 `comparison.json` 并提交 `compare`，再写带六项诊断分、总评及置信度的 `result.json`。

同行评审在 `review.md` 与 `result.json` 中单独报告可读性。评审者检查叙事、语言、符号与图表，在 `issues.csv` 标出阅读障碍的原文位置、影响、修改建议和复读标准。逐条回应和修订沿用同一编号，独立评审者重读修订稿后再判断问题是否解决。

计划和状态都不保留历史版本。旧记录留在磁盘上，不在插件中显示。

## 1. 旧版 Python 引擎与复现实验

以下固定阶段、预算和 CLI 命令适用于旧运行、手动使用 Python 的研究及离线示例。

| ScientistTwo 论文中的环节 | 本仓库实现 | Orca 平台适配方式 |
|---|---|---|
| Limitation Extractor ↔ Verifier（最多 16 轮） | `limitation_extractor` / `limitation_verifier` 角色 + 循环 | 任务通过 `agent launch` 交给分配的 Orca 代理（默认 Antigravity/Gemini） |
| Idea Generator + Novelty Checker（检索查新、按新颖性排序） | `idea_generator` / `novelty_checker` | 检索/浏览器能力由 Orca 代理自带工具完成；结果写入 `results/<task>.json` |
| Baseline Coding（子集复现） | `baseline_coding` | 使用 `orca worktree create` 创建**隔离 worktree**，再 `orca agent launch` 启动编码代理（默认 Claude） |
| Subset Coding → Critic（APPROVE / REFINE / DROP）→ Engineering（≤2 轮）→ Full-Set Coding/Critic/Engineering | `subset_*` / `fullset_*` 子状态机 | 编码类任务都在独立 Orca worktree 中执行；每个候选想法都有独立实现、指标和日志 |
| Idea Evolution（最多 4 轮，每轮 seed + evolved，达到 4 个成功想法提前停止） | `idea_evolver` + 轮次调度 + 探索/利用候选池 | 轨迹（成功 + 失败日志）作为上下文传给演化代理 |
| Selector 选择最优想法 | `selector` | 比较全集指标、约束与归因，写入 `best_idea` |
| Ablation Planner → Coding → Critic → 改进/比较（≤1 次改进） | `ablation_*` / `result_comparison` | 每个消融计划在独立 worktree 中运行，互不污染 |
| Initial Drafter → ScholarPeer 式 Reviewer（阈值 8）→ Rebuttal Planner → Rebuttal Coding → Paper Enhancer（≤2 轮评审） | `initial_drafter` / `peer_reviewer` / `rebuttal_*` / `paper_enhancer` | 评审代理可指定为不同的 Orca 代理（默认 Codex），形成跨代理独立评审 |
| Meta-Review Agent（ACCEPT/REFINE；REFINE 可触发深度想法改进并重跑） | `meta_reviewer` + `result_comparison` + 重跑消融/写作 | 所有决定和证据保留在同一条研究记录中 |
| **CoE 完整性审计**：分数复现、规范合规、参考文献核验、方法-代码对齐 + 修复代理 | `validation_filter` 在实验通过全集评审后立即校验并淘汰违规候选；`score_verifier` / `reference_verifier` / `code_auditor` 由 engine 独立交叉比对；四条审计结果写入 `final/integrity_report.json` | 复现命令真实重跑；四条审计结果写入 `final/integrity_report.json` |
| **不同 AI 做不同工作** | 问题包里的 `role_agents` 映射（默认：Antigravity 做想法/写作，Claude 做编码/审计，Codex 做独立评审） | 支持 `claude` / `codex` / `antigravity` / `cursor` / `copilot`；可随时改派后续任务 |
| **流程可见、可控** | `.research/runs/<run_id>/` 单一研究记录 + Orca 侧栏插件 | 面板显示阶段、任务、代理、原始指标、消融、审计；支持审批、暂停、取消、改派、在终端推进 |

预算默认值对齐论文 Appendix A.2：局限最多 16 轮、实验最多 4 轮且每轮 2 个候选、达到 4 个成功想法提前停止、子集/全集工程各最多 2 轮、消融改进最多 1 次、同行评审最多 2 轮（8 分通过）、元评审改进最多 1 次。可在问题包或 CLI `--budget key=value` 中覆盖（示例包为离线演示调小了轮次）。

---

## 2. 快速开始

环境要求：Python ≥ 3.10（仅标准库），Orca CLI 已在 PATH 或通过 `ORCA_CLI_COMMAND` 指定。
在仓库根目录执行：

```bash
python -m research_copilot doctor
```

### 2.1 离线端到端演示（Bandits / FVTG-CP）

`demo` 适配器是**脚本化角色回复 + 仓库内置 FVTG-CP 参考实现**，会真实运行基准、消融、答辩补充实验和分数复现，用于在不消耗 LLM/Orca 代理预算的情况下验证整条流水线与面板：

```bash
python -m research_copilot init \
  --problem examples/bandits_fvtg_cp/problem.json \
  --adapter demo --run-id bandits-fvtg-cp-demo

python -m research_copilot run bandits-fvtg-cp-demo
python -m research_copilot status bandits-fvtg-cp-demo
```

完成后在 `.research/runs/bandits-fvtg-cp-demo/` 可见：

- `final/report.md`、`final/summary.json`：研究总结
- `final/paper.md`、`final/paper.tex`：生成的会议格式稿件（含 rebuttal 章节；`paper.tex` 可用 `pdflatex` 编译）
- `final/integrity_report.json`：4/4 CoE 审计结果
- `artifacts/benchmarks/*.json`、`artifacts/rebuttal/*.json`：原始指标与补充实验数据
- `tasks/`、`prompts/`、`results/`、`events.jsonl`：每一步“谁在什么证据下做了什么决定”的可追溯记录

**说明**：`demo` 适配器的角色回复是脚本化的参考路径，不是一次新的自主发现；它仍会真实执行基准与复现命令，因此可用于验证系统与界面。真正的研究发现请用 `--adapter orca`。

### 2.2 真实 Orca 多代理运行

先确认 Orca 可用且已安装代理：

```bash
orca agent installed --json
python -m research_copilot init \
  --problem examples/bandits_fvtg_cp/problem.json \
  --adapter orca --orca-backend agent \
  --run-id bandits-orca
python -m research_copilot run bandits-orca
```

Orca 适配器默认使用 `agent` 后端：

- **隔离编码任务**：`orca worktree create --environment local --name sw-<task> --json` 建工作树 → 同步当前 Git 跟踪文件（包含这些文件的未提交修改）及交接清单指定的文件→ `orca agent launch --agent <agent> --worktree <id> --prompt <短指令> --json`。短指令让代理读取完整任务规范 `prompts/<task>.md`，并把结构化结果写到绝对路径 `results/<task>.json`。
- **分析类任务**：`orca agent launch --worktree current` 在当前工作区启动指定 Orca 代理。
- 每个角色的代理按优先级解析：项目内改派（`control ... reassign` / `--role-agent`）> Dashboard 全局分工（`~/.researchcopilot/global-agents.json`）> 问题包 `default_agent` / `role_agents`。
- **Continue with another agent / 交接续跑**：当 worker 终端退出、或 chat 会话结束但尚未写结果文件时（例如额度耗尽停在中途），适配器不会立刻判失败，而是通过 Orca `search`（按启动时记录的 pane key / 唯一结果文件名）或 `agent list` 检测 Orca「让其他 Agent 继续」新创建的交接会话，持续跟随该会话并等待结果文件写入；一旦结果文件出现即正常完成任务。未检测到交接时默认等待 `180s`（`adapter_options.handoff_grace_seconds` 或环境变量 `RESEARCH_COPILOT_HANDOFF_GRACE_SECONDS` 可调），随后才按无结果失败。
- 可选 `--orca-backend orchestration` 使用 Orca 受管 worker（`orchestration run-create` / `worker-start --spec-file` / `worker-show` / `worker-read` / `worker-stop`）；若当前进程没有绑定的 Orca Run 导致 `run-create` 失败，会自动回退到 `agent` 后端并记录警告。
- 运行过程可用 `python -m research_copilot status <run> --json` 或 Orca 面板查看；中途暂停后可用 `control <run> resume` 或面板/终端继续，所有状态都在磁盘上，进程重启不丢。

### 工作区交接与历史

默认 `agent` 后端为隔离任务创建工作树；源工作区及指定前序工作树只交接 Git 已跟踪的普通文件，以及根目录 `.research-copilot-handoff.json` 明确列出的新增源码。非 Git 目录要显式提供这份清单，例如：

```json
{"schema_version": 1, "files": ["src/method.py", "configs/run.json"]}
```

清单只列下一阶段确实需要的文件，不列目录、旧草稿、日志或缓存。运行记录仍写入 `.research/runs/<run_id>/`，中间产物写当前任务的 artifacts 目录。不删除历史工作树，不扫目录来猜当前版本；已跟踪但已过时的文件仍需项目维护者明确归档。新运行创建时保存问题包快照，继续运行使用原问题和协议。已有运行无快照时继续用原路径。默认后端的隔离任务校验失败后自动重试会使用新工作树和独立产物目录；人工续跑、非隔离分析及托管 `orchestration` 后端仍按原流程；分析角色的只读约束是任务指令，不是文件系统沙箱。

> 真实运行会按角色启动多个 LLM 代理，耗时和费用取决于问题包与预算；建议先在自建问题包上设置较小预算和人工 gate 验证角色分工。
> 本仓库的 Orca 适配器已用**假 Orca CLI** 做了命令构造、worktree 同步、结果轮询、超时/失败检测、orchestration 回退等单测；**本会话没有启动真实 LLM worker 跑完整发现流程**。

### 2.3 Orca 插件（项目工作台 + 全局 Dashboard）

插件位于 `orca-plugin/research-copilot/`，名称 **ResearchCopilot**，提供两个原生 HTML 面板（`src/panel.html`、`src/dashboard.html`）+ worker（`src/worker.ts`）：

**ResearchCopilot（项目科研工作台）** 跟随 Orca 当前聚焦项目。

- 启动后，研究选择框旁的「＋ 新研究」可以重新打开启动卡片。项目面板和 Dashboard 只列出 0.3 的共享记忆研究。旧版 Python 运行和结果留在原目录，不参与统计或改派。
- 「研究流程」按本次研究的 WORKFLOW.md 从左向右展示。实线表示推进，虚线表示反馈。活动节点的指示灯明暗交替，蓝色光点标记可选路径。检测到相邻步骤交接时，亮点沿连线移动，视图平滑跟随。等待回复和暂停时停止流动。
- 点「全图」查看研究目标、16 个角色、交付成果和全部连线。可以拖动画布、缩放或点击节点定位。点「跟随」恢复跟踪。并行时高亮所有当前任务，点击对应角色按钮进行定位。系统启用减少动态效果时保留静态高亮。
- 设置页使用 Agent 卡片。支持单选、多选、框选、拖动改派和齿轮设置模型与思考深度。研究开始前保存项目默认分工，开始后更新当前研究的 roles.json，下次交接生效。拖回「按需选择」可清除指定分工。只有未分配角色的 Agent 卡片右上角显示删除按钮。删除卡片不卸载 Agent，也不打断会话。

**Dashboard（全局科研工作台）**：应用下方的本地补丁后，从 Orca 左侧导航栏打开全屏页面。当前项目的 ResearchCopilot 面板仍在右侧。

- 列出所有 Orca 项目（长条卡片：名称、全局路径、类型、运行/问题包数量、最新运行状态）
- 项目标签设置：可标记为“科研项目”/“其他项目”；只有科研项目（用户标记或在 Dashboard 新建）正常展示，其余项目以折叠形式放在页面最底部“其他项目”
- 点击卡片通过 `workspace.open` 进入正常 Orca 项目页面
- 新建科研项目：创建文件夹项目、可选复制 Bandits (FVTG-CP) 示例包与内置 `research_copilot/`+`prompts/`，注册到 Orca 并自动标记科研项目
- 新建研究请在项目面板选择局限提取 Agent。普通项目不复制 Python 引擎，导入离线示例时才附带它。
- 全局设置（齿轮切换）：全局“跨代理分工”，按 Agent 卡片选择/拖动 Role 修改全局默认（同样支持单击、Ctrl/⌘ 增选、Shift 范围选择、鼠标框选与批量拖动；顶部“添加 Agent”按钮在浮动窗口中重复添加 Agent 卡片，卡片左上角设置按钮打开浮动窗口选择该卡片使用的模型与思考深度）；优先级 **项目内改派 > 全局设置 > 问题包默认**，保存在 `~/.researchcopilot/global-agents.json`，Python 引擎派发任务时实时读取

开发/验证命令：

```bash
cd orca-plugin/research-copilot
orca plugin validate . --json
orca plugin test . --json       # worker 测试（读取记录、控制操作、终端启动、项目列表/标签/打开、全局分工）
orca plugin check . --json      # 校验插件清单与 worker
orca plugin shot local.research-copilot --panel research-copilot --out panel.png --json
orca plugin shot local.research-copilot --panel dashboard --out dashboard.png --json
npx tsc -p . --noEmit
```

加载到 Orca 开发调试（会请求插件权限，确认后生效）：

```bash
orca plugin dev watch ./orca-plugin/research-copilot
# 或安装：orca plugin install ./orca-plugin/research-copilot --approve
```

Orca 默认把插件面板放在右侧。使用本地插件时，在仓库根目录运行 `python scripts/orca_dashboard_left_patch.py apply` 并重启 Orca，即可添加左侧 Dashboard 入口或更新旧入口，同时隐藏右侧重复标签。此脚本会修改本机 Orca 安装文件，原版保存在 `~/.researchcopilot/orca-patch/`。将 `apply` 换成 `status` 可查看绑定的插件，换成 `revert` 并重启可恢复原版。Orca 升级后可能需要重新应用。

插件能力：`workspace:read`（读取项目/工作区）、`workspace:write`（在 Orca 中打开项目）、`terminal:send`（在终端启动运行）、`agent:launch`（按 Orca 用户的 Chat | CLI 设置打开新对话，可选择 Agent、模型与思考深度，并发送入口角色的任务与共享状态规范）、`settings:own`（Python 命令/模块名）、`storage:own`（项目标签）、`notifications:show`。研究状态仍保存在项目 `.research/`；项目标签保存在插件存储；全局跨代理分工保存在 `~/.researchcopilot/global-agents.json`（可用 `RESEARCH_COPILOT_GLOBAL_AGENTS` 覆盖）。

---

## 3. 命令行参考

```text
python -m research_copilot init --problem <problem.json> [--adapter demo|orca|mock|module:Class]
    [--run-id ID] [--project-root DIR] [--gate after_ideas,...] [--budget k=v]
    [--role-agent role=agent] [--role-model role=model]
    [--orca-backend agent|orchestration] [--orca-bin PATH] [--no-sync-working-tree] [--json]

python -m research_copilot run [RUN_ID] [--adapter ...] [--max-steps N] [--poll-interval S] [--json]
python -m research_copilot step [RUN_ID] ...

python -m research_copilot status [RUN_ID] [--tail N] [--json]
python -m research_copilot list [--json]
python -m research_copilot events [RUN_ID] [--tail N] [--json]

python -m research_copilot control [RUN_ID] pause|resume|approve|reject|cancel|reassign|set-budget
    [--role R] [--agent A] [--model M] [--note TEXT] [--key K] [--value V] [--json]

python -m research_copilot doctor [--json]
```

控制语义：

- **pause**：停止派发新任务；已派发任务的结果仍会被收集，但不会继续推进，直到 `resume`。
- **approve / reject**：仅在 `waiting_approval` 的人工 gate 上有效；`reject` 会把运行置为 `cancelled`。
- **cancel**：不再派发新任务，且停止正在运行的 Orca worker（`worker-stop` / `terminal close`，取决于后端）；空闲时立即取消。
- **reassign**：修改后续任务的 `role -> 模型（及所属 Agent）` 映射（`--agent` 可选，`--model` 可指定模型；记录为项目/运行级 override，优先于全局分工），不影响已派发任务。
- **gate**：`after_limitations`、`after_ideas`、`after_baseline`、`after_selection`、`after_ablation`、`before_finalize`。问题包 `"gates": ["after_ideas", "before_finalize"]` 或 `init --gate ...` 开启。

研究根目录默认 `./.research`，可用环境变量 `RESEARCH_COPILOT_RESEARCH_ROOT` 或全局参数 `--research-root` 覆盖。

---

## 4. 研究记录与目录结构

```text
<project>/.research/runs/<run_id>/
├─ run.json                 # 唯一状态真相：阶段、控制位、限制、想法、候选、消融、评审、审计、最终产物
├─ events.jsonl             # 追加式时间线（每条含 event/phase/message/data）
├─ tasks/<task_id>.json     # 任务交接记录：角色、代理、工作区、状态、重试、结果摘要、Orca 元数据
├─ prompts/<task_id>.md     # 发给 worker 的完整规范（公共规则 + 角色提示 + 问题包 + 上下文 + 输出契约）
├─ results/<task_id>.json   # worker 写回的结构化结果（经校验/规范化）
├─ logs/<task_id>.log       # 失败日志/尾部输出（来自 Orca worker-read / agent read 等）
├─ artifacts/               # 基准输出、消融输出、答辩补充实验、草稿等
└─ final/                   # report.md / summary.json / paper.md / paper.tex / integrity_report.json
```

核心代码：

```text
research_copilot/
├─ engine.py        # 可恢复状态机：全部阶段、循环、预算、gate、重试、修复与定稿
├─ store.py         # 磁盘记录、控制操作、事件与详情视图
├─ roles.py         # 独立 Python CLI 的任务定义（隔离、超时、必需字段）
├─ validation.py    # worker 结果校验/容错
├─ prompts.py       # 旧版 Python 任务提示词组装
├─ config.py        # problem.json 加载与默认预算
├─ integrity.py     # CoE 四项审计聚合与报告
└─ adapters/
   ├─ mock.py       # 确定性离线适配器
   ├─ orca.py       # Orca worktree + agent / orchestration 适配器
   └─ base.py
prompts/            # Orca 工作流的公共规则与 16 个角色文件
examples/bandits_fvtg_cp/   # Bandits (FVTG-CP) 示例问题包、基准、参考实现、demo 适配器
orca-plugin/research-copilot/  # Orca 侧栏面板插件（HTML 面板 + TS worker + 测试）
tests/              # Python 单元/端到端测试 + 假 Orca CLI
```

### 新建自己的研究问题

在项目侧栏点击「开始研究」与局限提取角色对话。已有研究配置可交给该角色阅读，或手动通过旧版 CLI 执行。

以下内容适用于旧版 CLI。代码类角色会把任务说明交给隔离 worktree 中的编码代理；分析类角色读写 `.research` 产物并把结构化结果写入规定路径。

---

## 5. 示例：Bandits（FVTG-CP）

链接对应页面生成的论文 *Thermodynamically Stabilized Online Conformal Prediction: A Nosé–Hoover Approach to Bounded, Asymmetric Prediction Intervals*（FVTG-CP）。示例包位于 `examples/bandits_fvtg_cp/`：

- `problem.json` / `problem.md`：以 **UP-OCP（Liu et al., ICML 2026）** 为人类 SOTA 基线，研究目标为修复其（1）误覆盖突发下的乘性集合爆炸、（2）1/t 历史记忆惰性、（3）对偏斜残差的对称校准低效。
- `benchmark/`：纯标准库离线 OCP 基准（`streams.py` / `methods.py` / `metrics.py` / `run_benchmark.py`），实现 8 条 stream：4 条股票型序列（T=3020, burn-in 100）、电力需求（T=2000, burn-in 300）、3 类非平稳合成 score stream（T=3000, burn-in 300；全集 2 seeds）；基线 ACI、Decaying-ACI、KT-like、UP-OCP 与 FVTG-CP 参考实现（含 thermostat / asymmetric / tempered memory / local variance 消融开关）。
- `demo_adapter.py`：脚本化复刻论文路径（3 条局限 → 3 个种子想法 → 基线复现 → 1 个想法成功、1 个先 REFINE 后 DROP → 4 个消融 → 初稿 6.5 分 → 2 个补充实验 → 修稿 8.2 分 → 元评审 ACCEPT → 4/4 CoE 审计），所有指标来自真实执行基准与真实重跑复现命令。
- `reference_registry.json`：离线演示用参考文献核验表；真实 Orca 运行由 `reference_verifier` 代理使用搜索工具核验。

**如实说明**：离线基准使用确定性合成代理序列代替未再分发的第三方股票/电力原始数据，且简化版基线共用了一个因果 EWMA 尺度；因此绝对数值与论文不同。当前配置下 FVTG-CP 在该离线代理基准上达到 coverage≈0.9495、最长连续未覆盖 4（UP-OCP 为 7）、平均宽度 2.3015（UP-OCP 2.1807，处于问题包声明的 10% 宽度容忍内），消融显示移除 thermostat 或改用均匀 1/t 记忆会使宽度爆炸到 22–37。论文原报告的更强宽度优势需要在真实原始数据与官方基线实现上复验——这正是真实 `orca` 模式可以继续做的工作。

---

## 6. 测试

```bash
# Python 单元 + 端到端（含 demo 完整运行、假 Orca CLI 适配器测试）
python -m unittest discover -s tests -v

# Orca 插件
cd orca-plugin/research-copilot
orca plugin validate . --json
orca plugin test . --json
orca plugin check . --json
npx tsc -p . --noEmit
```

已验证：
- Python 测试覆盖状态机完整闭环、可恢复性、gate/暂停/取消/改派、REFINE/DROP 剪枝、无成功想法失败、实验后合规淘汰、分数/参考文献独立核验、无效结果真正重试、验收标准执行、CoE 修复重审、评审→rebuttal→元评审 REFINE→深度改进重跑、Orca 适配器命令/同步/失败/超时/终端存活检测/重试复用 worktree/前序代码库传递、CLI、示例基准与 demo 端到端。
- Orca 插件 `plugin test` 2/2 通过（worker 读取记录与通过 Python CLI 执行控制/创建、终端启动）；`plugin check` 通过；`tsc` 通过；HTML 面板已通过实时截图检查（含流程/证据/审计页签、主体卡片布局与大号彩色数字）。
- 示例生成的 `paper.tex` 已用本机 `pdflatex` 编译验证通过。

---

## 7. 参考

- ScientistTwo 论文：[arXiv:2609.19644](https://arxiv.org/abs/2609.19644)（HTML: [arxiv.org/html/2609.19644](https://arxiv.org/html/2609.19644)）
- 参考论文项目主页：[scientist-two.github.io](https://scientist-two.github.io/)
- 示例页面：[theory / Bandits (FVTG-CP)](https://scientist-two.github.io/#theory/Bandits%20(FVTG-CP))；PDF: [Bandits_FVTG-CP.pdf](https://scientist-two.github.io/generated-papers/theory/Bandits_FVTG-CP.pdf)
- Orca CLI 技能文档：`orca skills get orca-cli`、`orca skills get orchestration`、`orca skills get orca-plugin-authoring`
