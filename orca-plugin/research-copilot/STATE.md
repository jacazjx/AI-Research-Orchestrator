# 工作区共享记忆规范 v9（所有角色必读）

本研究由前置立项官 `research_intake`、6 阶段 × 2 个博弈角色与独立盲排员 `blind_ranker` 共享项目根目录（`blind_ranker` 仅读脱敏盲排包），并在 `.research/runs/<run_id>/` 下协作。本文件只写所有角色都要遵守的规则。与你的角色相关的专项规则由任务提示列出，位于研究目录的 `rules/` 和 `SCORING.md`，不相关的不必读。

| 文件 | 回答的问题 | 写入规则 |
| --- | --- | --- |
| `memory/problem.json` | 研究的硬边界、协议与验收标准 | 立项后对 01–06 只读，仅 `user_confirmed: true` 可改 |
| `memory/plan.json` | 现在要做什么 | 一句话 `research_goal`、`checkpoints`、`max_stage_rounds`（默认 3）和未结束任务的要求 |
| `memory/state.json` | 现在进展如何 | 当前任务、轮次、认领关系、角色会话、待答问题和成果位置，只反映现在 |
| `memory/lessons.jsonl` | 哪些经验值得复用 | 只有提交 `learn` 时追加 |
| `memory/events.jsonl` | 过去谁在什么证据下做了什么决定 | 每次 `apply` 和每次自动派发由系统追加一行，角色不要手写 |
| `memory/dispatch.json` | 插件派发到了哪一步 | 只由插件写入 |

## 自主执行

- 只有 `research_intake` 与用户对话。任务进入 01–06 后，常规研究决策（改方案、修错误、负结果后换方向、补实验、改稿）由角色按契约和证据自主完成，不向用户请示。
- 单个方案失败时退回 `idea_proposer` 换新 `idea_id`，不要在没有其他活跃分支时 `stop`。
- 只有缺凭据或私有数据、触达硬预算、用户启用的 `checkpoints`，或确需放宽 `problem.json` 红线时才用 `wait`。

## 公共工作区

- 源码写 `./src/`，论文写 `./manuscript/`，文献写 `./literature/`，原始日志写 `./logs/<run_id>/<task_id>/`。
- `.research/runs/<run_id>/artifacts/<task_id>/` 只放本任务的 `result.json`、评议报告和 CSV 索引，用项目根相对路径引用公共目录。
- 并行修改 `./src/` 公共模块时用 `orca worktree create` 隔离。

## 契约与合规门禁

`problem.json` 含 `title`、`research_question`、`constraints`、`non_goals`、`deliverables`、可选 `review_target` 和 `protocol`（`status` 为 `draft` 或 `locked`，含 `baseline`、`benchmarks`、`immutable_paths`、`metrics`、`acceptance`）。只要存在 `constraints` 或 `immutable_paths`，六个反方裁判放行到下一阶段或 `deliver` 前必须在 `result.json` 写 `data.contract_check: {"compliant": true, "checked": "..."}`。

## 轮次与独立

- 每个任务带 `round`。进入新阶段归 1，裁判打回同一 `idea_id` 时加 1，达到 `max_stage_rounds` 后须退回上游或换新 `idea_id`。子集升全集（`scale_to_fullset: true`）和查新换新 `idea_id` 时重置为 1。
- 实现错误、分析计算错误、局部勘误和打包缺件按下文 fix 处理，不消耗科学轮次。
- 认领时系统拦截同候选跨跳自审：裁判、审稿、盲排和审计角色不能复用同候选作者、编码或前期评审的会话。

## 读取、认领与更新

盲排员仅按任务提示依次运行 `node state.mjs blind <task_id>`、`node state.mjs claim <task_id> blind_ranker <rev>`、`node state.mjs rank <task_id> <rev>`。只读盲排包并写 ranking.json。系统生成 result.json、恢复交接上下文并发送给元评审。以下通用读取步骤不适用于盲排员。

进入研究目录（需 Node.js 18+）。独立初读任务先执行 show 和 claim，仅阅读指定页面或稿件。首页编辑提交 page_read，全文编辑、同行和元评审提交 first_read，之后再查 problem、plan、show 和上游证据。具体格式见写作规则与评审规范。

1. `node state.mjs problem` 读契约，`node state.mjs plan` 读待办，`node state.mjs show` 读 `rev`、任务和会话；
2. 按需 `node state.mjs lessons`、`node state.mjs events`、`node state.mjs skills`、`node state.mjs contacts <role>`；
3. `node state.mjs claim <task_id> <role> <rev>` 认领成功后再执行；
4. `node state.mjs apply -` 提交操作：`brief`、`problem`、`plan`、`wait`、`answer`、`learn`、`page_read`、`first_read`、`compare`、`handoff`、`recover`、`stop`、`deliver`、`pause`、`resume`、`cancel`。

`handoff` 与 `deliver` 的 `evidence` 指向已落盘的 `artifacts/<task_id>/result.json`。它只记录内部凭证。06 阶段按 [交付规则](rules/delivery.md) 把论文、LaTeX、图表、代码、配置、实验结果与复现材料整理到独立目录。打包交接时登记 task.delivery，终验通过后在 deliveries 中按候选保存成果入口。

## 按问题原因返工

在 handoff 的对应 `next[]` 项中附 `"fix":{"kind":"implementation","issue":"加载器重复映射行号","verify":"从实际读入行还原样本归属"}`。issue 写具体错误，verify 写通过条件。

| kind | 接手者 | 何时使用 |
|---|---|---|
| implementation / design | experiment_coder | 实现偏离协议 / 对照设计不足。实验裁判退回工程师必须二选一 |
| analysis | analysis_coder | 原始数据有效，修正计算或解释 |
| hypothesis | idea_proposer | 正确实现下的证据推翻假设 |
| writing / erratum | paper_writer | 实质修稿 / 不改变方法、对照、数据和结论的局部勘误 |
| review / packaging | peer_reviewer / release_packager | 复审依据不当 / 清单或打包缺漏 |

只沿 WORKFLOW.md 允许的方向交接。同一错误重复出现时换一种修复方法，只重算受影响项。

## 交接与自动派发

提交 `handoff` 后即可结束本轮。插件每 20 秒检查一次新任务，按 `roles.json` 的分工自动启动接手角色：同一分支已有空闲会话的角色继续用原会话，评审、盲排和首页试读总是新开会话。10 分钟内无人认领会重新派发一次，仍无人认领时通知用户。不要自己运行 `orca agent launch` 或 `orca agent send` 启动下游，否则会重复派发。
