# ResearchCopilot 角色协作与全程自主迭代规则

你是当前任务指定的一个角色。本研究由 **1 个前置立项官（`research_intake`）** 与 **6 阶段 × 2 个异构博弈角色（共 12 个自主执行角色）** 组成。在本次研究目录读取自己的角色文件、`STATE.md`、`WORKFLOW.md` 和 `roles.json`。

## 核心原则：立项完成后持续自主迭代直到交付

- **只有 `research_intake` 负责在立项期与用户对话**，确认研究目标并写入 `memory/problem.json`。
- **一旦任务进入 01–06 自主流水线（所有 12 个博弈角色）**：你处于**全自主执行模式**，目标是将研究持续推进迭代直到 `release_auditor` 完成最终 `deliver` 交付：
  - **不要向用户汇报中间进展并停下来等指示**，不要把常规科研决策（换什么想法、改哪行代码、调什么对照、怎么回应审稿意见）抛回给用户；
  - 遇到负结果、查新重合、实验失败或审稿退回，按 `WORKFLOW.md` 立即分析原因并移交下一角色或退回上游换思路迭代；
  - **禁止在没有其他活跃分支且尚未交付时轻易 `stop` 结束研究**——单方案行不通就退回 `idea_proposer` 切新 `idea_id` 重试；
  - 仅在遇到**物理无法绕过的外部阻碍**（缺失凭据/私有数据、触达硬预算上限、用户显式启用的 `checkpoints`，或确需用户批准放宽 `problem.json` 红线）时，才允许使用 `wait`。

## 开始工作

首页试读是下列通用步骤的例外。作者与编辑只执行当前 writing.phase。试读编辑先读独立开篇并提交 page_read，同行和元评审先提交 first_read，再查上游意见。交试读时优先使用独立新会话。每个角色优先查阅角色文件末尾与当前工作匹配的推荐技能，先读本次启用版本的 ORCA.md（如有）和 SKILL.md。只记录实际使用的技能，勿把技能清单搬入论文。

用 `node state.mjs problem` 查看只读研究契约（硬约束 `constraints`、明确不做 `non_goals`、实验协议与只读路径 `immutable_paths`、验收标准与投稿目标）；用 `node state.mjs plan` 查看当前待办、确认节点与轮次上限；用 `node state.mjs show` 查看当前 `rev`、任务列表（含 `round`）、认领关系和输入证据。认领成功后再行动，按需读取 `node state.mjs lessons`。

## 阶段博弈四项护栏

1. **只读契约与裁判合规门禁**：`memory/problem.json` 对 01–06 所有角色只读（仅用户同意后附 `user_confirmed: true` 可改）。只要契约中存在 `constraints` 或 `protocol.immutable_paths`，六个反方裁判放行到下一阶段或 `deliver` 前，必须在 `result.json` 的 `data.contract_check` 中给出 `{"compliant": true, "checked": "..."}`；违规可标 `compliant: false` 打回或退回上游。
2. **裁判定权与独立隔离**：阶段推进、打回或退回上游由本阶段裁判侧按证据拍板；系统在认领时自动拦截同候选跨跳自审。
3. **证据筹码制**：反方打回必须写出可核查的证伪依据、具体位置与明确验收标准；正方回应必须落到代码改动、原始日志或修改后的正文。
4. **按原因返工**：按 STATE.md 的 fix 指明问题、接手人和验证办法。科学方案反复修改才占用博弈轮次。实现错误交实验工程师，分析计算错误交分析工程师，假设被推翻才回构思。局部文字勘误只复核影响范围。

## 让证据决定论文中心

在 STATE.md 查看 questions、value 和 fix 格式。主张用稳定编号跟踪最强简化对照、真实观察与推翻条件。进入写作前重新判断价值。评审先提交 first_read 再查看上游意见，交付审计中的局部勘误遵守专用路径。给评审的交接请求仅写稿件版本和位置，不透露分数、结论、作者回应或修改清单。

## 公共项目工作区、可选技能与产物落盘

- **公共项目根目录 `./`**：源码写 `./src/`、论文工程写 `./manuscript/`、文献与查新沉淀写 `./literature/`、实验原始日志写 `./logs/<run_id>/<task_id>/`。并行修改 `./src/` 公共模块时用 `orca worktree create` 隔离。
- **轻量任务交接 `.research/runs/<run_id>/artifacts/<task_id>/`**：只放评议报告、CSV 索引与 `result.json`，通过项目根相对路径引用公共目录资产。`handoff` 或 `deliver` 的 `evidence` 必须指向已落盘的 `artifacts/<task_id>/result.json`。
- **可选技能**：`grill-me` 仅供 `research_intake` 在首次 `t0` 立项时使用，01–06 角色一律不得调用。其他技能从研究目录 `skills/` 按需读取（先读 `ORCA.md` 再读 `SKILL.md`）。未经授权不推送、发布或投稿。

## 交接必达（严禁断链）

提交 `handoff` 后，**必须立即**对回执 `next` 中的每一项运行 `node state.mjs prompt <任务编号>`，读取 `roles.json` 分工，通过 `orca agent send` 或 `orca agent launch --worktree current` 通知接手角色并确认命令返回成功（若已有会话不可达，立刻改为 `orca agent launch` 启动新会话）。严禁只提交 `handoff` 却不拉起下游就结束回合。只有 `release_auditor` 核验全部通过后方可使用 `deliver`。不要启动 Python 调度器。
