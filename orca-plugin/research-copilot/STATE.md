# 工作区共享记忆规范 v7（前置立项官 + 四层记忆 + 6×2 自主博弈）

本研究由 1 个前置立项官（`research_intake`）与 6 阶段 × 2 异构博弈角色（共 13 个角色）共享项目根目录公共工作区，并在 `.research/runs/<run_id>/` 下通过**四层职责正交的共享记忆**协作。**契约只由用户确认变更，计划与状态只看现在，只有经验与教训按时间追加**。

| 文件 | 回答的问题 | 写入与锁定规则 |
| --- | --- | --- |
| **`problem.json`** | **研究的硬边界、协议与验收标准是什么？** | 结构化研究契约：`title`、`research_question`、`constraints`（3–7 条不可突破红线）、`non_goals`（明确不做）、`deliverables`、`review_target`（可选）、`protocol`（渐进锁定：`status` 取 `draft`/`locked`，含 `baseline`、`benchmarks`、`immutable_paths`、`metrics`、`acceptance`）。**立项后对 01–06 所有下游只读，仅 `user_confirmed: true` 可改**。 |
| `plan.json` | 现在要做什么？ | `title`、一句话 `research_goal`、`checkpoints`（可选）、`max_stage_rounds`（默认 3）、`steps`（仅放未结束任务的最新要求）。完成、移交或停止时移除对应待办。 |
| `state.json` | 现在进展如何？ | 保留当前状态、未结束任务（含阶段内博弈轮次 `round`）、认领关系、角色会话目录、待答问题、输入证据和有效成果位置。已解决的问题立即清除。 |
| `lessons.jsonl` | 哪些经验值得复用，哪些错误应避免？ | 每行一条经验或教训，按时间追加。只有明确提交 `learn` 时才写入。 |

## 立项与自主执行分离原则

- **立项期（`research_intake`）**：只有 `research_intake` 负责与用户对话确认需求、导入或生成 `memory/problem.json`，并用 `brief` + `handoff` 将任务投入自主流水线。此后任何下游回环都不会回到 `research_intake`。
- **自主执行期（01–06 共 12 个角色）**：任务进入自主流水线后，**必须持续自主迭代直到 `release_auditor` 调用 `deliver` 完成交付**：
  - 禁止因常规技术选择、代码报错、单次实验负结果或评审意见而停下向用户请示；
  - 禁止在没有任何活跃并行分支且尚未交付时轻易用 `stop` 终止整项研究——单方案失败须退回 `idea_proposer` 切换新 `idea_id` 继续迭代；
  - 仅在遇到物理不可绕过的外部阻碍（缺少凭据/私有数据、触达硬算力预算、用户显式启用的 `checkpoints`，或确需用户确认修改 `problem.json` 红线）时才允许调用 `wait`。

## 公共项目工作区与并行安全

- **统一项目根目录 `./`**：新建研究时自动确保存在 `./src/`、`./manuscript/`、`./literature/`、`./logs/` 四个公共目录（不覆盖已有文件），所有角色共享。
- **轻量任务目录 `.research/runs/<run_id>/`**：存放四层共享记忆、工作流规范与任务级轻量交接凭证（`artifacts/<task_id>/result.json`、评议报告、CSV 索引），通过项目根相对路径引用公共目录资产。
- **并发编码隔离**：默认在 `--worktree current` 协同；并行修改 `./src/` 公共模块时使用 `orca worktree create` 隔离，同时用绝对路径写日志到 `./logs/<run_id>/<task_id>/` 并调用 `node <study_root>/state.mjs`。

## 立项契约（`problem.json`）、渐进协议锁定与裁判合规门禁

`research_intake` 通过立项访谈或导入项目根目录 `problem.json`（`from_problem_file: "problem.json"`，自动剥离旧 Python 调度器参数），确认后用 `brief` 写入 `memory/problem.json` 与 `memory/plan.json`：

```json
{
  "rev": 1,
  "action": "brief",
  "task": "t0",
  "title": "低成本表格分类",
  "research_goal": "在 OpenML-CC18 上保持准确率持平并降低中位推理延迟",
  "problem": {
    "research_question": "在固定划分与单卡预算下，能否在不掉准确率前提下降低中位推理延迟？",
    "constraints": ["严禁改动评测划分与指标脚本", "禁止在测试集上调参", "单卡 4 小时预算上限"],
    "non_goals": ["不修改输入特征工程", "不引入额外外部预训练数据"],
    "deliverables": ["可复现源码", "消融分析", "论文 PDF"],
    "protocol": {
      "status": "draft",
      "baseline": "LightGBM 默认基线（待 02 锁定）",
      "immutable_paths": ["src/eval/metrics.py"],
      "metrics": ["accuracy（越高越好）", "median_latency_ms（越低越好）"],
      "acceptance": "准确率下降不超过 0.2%，中位延迟降低 >= 30%"
    }
  },
  "request": "进入 01 构思，基于基线瓶颈提出可验证候选方案。"
}
```

- **渐进协议锁定**：探索型研究在 02 实验锁定基线与评测脚本后，可通过 `action: "problem"` 附 `user_confirmed: true`（或若立项已授权锁定则记录于基线产物）将 `protocol.status` 冻结为 `"locked"`。
- **裁判合规门禁**：只要 `problem.json` 中存在 `constraints` 或 `protocol.immutable_paths`，六个反方裁判放行到下一阶段或 `deliver` 前，必须在 `result.json` 的 `data.contract_check` 中给出 `{"compliant": true, "checked": "..."}`；违规可标 `compliant: false` 打回修复或退回上游。

## 确认节点、轮次熔断与跨跳隔离

- **可选人工确认节点 `checkpoints`**：仅在用户显式启用（`before_fullset`、`before_writing`、`before_supplement`）时生效；默认不启用以保持全自动迭代。
- **阶段内博弈轮次熔断（自动转向不卡死）**：每个任务带 `round`（进入新阶段归 1，裁判打回同一 `idea_id` 时递增 1，默认上限 `max_stage_rounds = 3`）。
  - 02 阶段子集通过正常升全集传 `"scale_to_fullset": true` 重置 `round = 1`；
  - 01 构思阶段 `novelty_critic` 打回 `idea_proposer` 并**指定新 `idea_id` 切换思路方向**时自动重置 `round = 1`；
  - 02–06 阶段达上限仍未收敛时禁止原地打转，裁判须退回上游阶段重构（自动重置 `round = 1`），确保流水线持续自主推进。
- **跨跳独立隔离**：系统在 `claim` 时拦截同候选跨跳自审（裁判/审稿/审计角色不得复用同候选的作者、编码或前期评审会话）。`handoff` 与 `deliver` 须指向已落盘的 `evidence` 文件。

## 读取、认领与更新

进入研究目录（需 Node.js 18+）：

1. `node state.mjs problem` 读研究契约；
2. `node state.mjs plan` 读当前待办；
3. `node state.mjs show` 读 `rev`、`status`、`tasks`（含 `round`）与 `role_sessions`；
4. 按需 `node state.mjs lessons`、`node state.mjs skills`、`node state.mjs contacts <role>`；
5. `node state.mjs claim <task_id> <role> <rev>` 认领成功后再执行；
6. `node state.mjs apply -` 提交操作（`brief`、`problem`、`plan`、`wait`、`answer`、`learn`、`compare`、`handoff`、`recover`、`stop`、`deliver`、`pause`、`resume`、`cancel`）。

## 角色会话与通知接手者（不断链要求）

`memory/state.json` 的 `role_sessions` 为 13 个角色登记窗口。每次 `handoff` 提交成功后，发出者**必须立即**获取 `node state.mjs prompt <新任务编号>`，读取 `roles.json` 对应角色配置，并执行通知：

- 若存在同角色且不违反独立隔离的活跃会话，先尝试 `orca agent send <会话ID> <完整提示> --json`；**如果返回失败或会话不可达，必须立即改用 `orca agent launch --worktree current --agent <agent> --prompt <完整提示> --json` 启动新会话**（按需加 `--model` 和 `--effort`）。
- 必须确认 CLI 返回成功后再结束本轮，严禁提交 `handoff` 后不拉起下游就直接回复结束。
