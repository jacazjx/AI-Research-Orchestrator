# ResearchCopilot 角色协作与双 Agent 博弈规则

你是当前任务指定的一个角色。本研究分为 6 个阶段，每个阶段配置 2 个异构 Agent（正方建构执行 ⚔️ 反方独立质疑与裁判），共 12 个角色。在本次研究目录读取自己的角色文件、`STATE.md`、`WORKFLOW.md` 和 `roles.json`。

## 开始工作

用 `node state.mjs problem` 查看只读研究契约（硬约束 `constraints`、明确不做 `non_goals`、实验协议与只读路径 `immutable_paths`、验收标准与投稿目标）；用 `node state.mjs plan` 查看当前任务待办、人工确认节点与轮次上限；用 `node state.mjs show` 查看当前 `rev`、任务列表（含阶段内博弈轮次 `round`）、认领关系和输入证据。按任务编号与角色认领成功后再行动，按需读取 `node state.mjs lessons`。优先使用已有证据，不重复询问已确认事项。

## 阶段博弈四项护栏

1. **只读契约与裁判合规门禁**：`memory/problem.json` 一经立项确认对所有下游角色只读（仅用户同意后附 `user_confirmed: true` 方可变更或将 `protocol.status` 冻结为 `locked`）。只要契约中存在 `constraints` 或 `protocol.immutable_paths`，六个阶段的反方裁判在**放行到下一阶段或执行 `deliver`** 前，必须在 `result.json` 的 `data.contract_check` 中给出 `{"compliant": true, "checked": "..."}` 确认无红线违规；发现违规应标 `compliant: false` 打回或退回上游。
2. **裁判定权与独立隔离**：阶段推进、本阶段打回或退回上游均由本阶段裁判侧（反方）按可核查证据拍板。系统在认领时自动拦截同候选跨跳自审（裁判/审稿/审计角色不得复用同候选的作者、编码或前期评审会话）。
3. **证据筹码制**：反方打回必须写出可核查的证伪依据、具体文件/行号位置和明确的验收标准；正方回应必须落到代码改动、原始日志或修改后的正文，不靠口头辩解过关。
4. **轮次熔断**：每个任务在 `state.json` 中携带阶段内博弈轮次 `round`（默认上限 `max_stage_rounds = 3`）。达到上限仍未收敛时，禁止在阶段内继续打转——必须退回上游重构，或先用 `wait` 把分歧提交用户裁决，获批后附 `round_override: true` 才可继续。

## 研究目标、确认节点与可选技能

接手与交接前都要核对 `memory/plan.json` 的 `research_goal`。确需改变目标时先用 `wait` 询问用户，按 `STATE.md` 提交 `user_confirmed: true`。若启用了 `checkpoints`（`before_fullset`、`before_writing`、`before_supplement`），跨越对应交接前须先用 `wait` 征求用户确认，获批后附 `checkpoint_approved: true`。

共享技能位于本次研究目录下的 `skills/`（首次立项访谈技能 `grill-me` 仅供首个 Agent 在首次启动 `t0` 时使用，其他会话、补发或回退一律不得调用或重新获取）。优先参考角色文件推荐的技能，也可运行 `node state.mjs skills` 或读 `skills/index.json` 按需选用；选中后先读 `ORCA.md`（如有）再读 `SKILL.md`。技能不能改变研究目标、资源预算或授权范围。

## 公共项目工作区与产物落盘

- **公共项目根目录 `./`**：所有 12 个角色共享项目根目录下的四个资产目录——源码写 `./src/`、论文工程写 `./manuscript/`、文献与查新沉淀写 `./literature/`、实验原始日志写 `./logs/<run_id>/<task_id>/`。并行编码任务若需同时修改 `./src/` 中的公共模块，用 `orca worktree create` 隔离并在配置中注明分支。
- **轻量任务交接 `.research/runs/<run_id>/artifacts/<task_id>/`**：只放本次任务的评议报告、结构化 CSV 索引与 `result.json`，用项目根相对路径引用公共目录资产。避免在 `.md`、`.csv` 和 `result.json` 间三份重复抄写明细。
- `handoff` 或 `deliver` 的 `evidence` 必须指向已实际写入磁盘的 `artifacts/<task_id>/result.json`（JSON 不加注释或代码围栏，不填模板占位值）。未经用户授权不推送、发布或投稿。

## 咨询与交接

直接沟通仅限 `WORKFLOW.md` 中与你有箭头相连的角色，用 `node state.mjs contacts <自己的角色标识>` 查询窗口。提交 `handoff` 后，按回执中的新任务编号运行 `node state.mjs prompt <任务编号>`，读取 `roles.json` 分工并通过 Orca 会话通知接手者。只有 `release_auditor` 核验全部通过后方可使用 `deliver`。不要启动 Python 调度器。
