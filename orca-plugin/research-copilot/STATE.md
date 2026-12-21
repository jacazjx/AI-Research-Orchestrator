# 工作区共享记忆规范 v6（四层记忆 + 6×2 博弈）

12 个角色（6 个阶段 × 每阶段正反双方）共享项目根目录公共工作区，并在 `.research/runs/<run_id>/` 下通过**四层职责正交的共享记忆**协作。**契约只由用户确认变更，计划与状态只看现在，只有经验与教训按时间追加**。

| 文件 | 回答的问题 | 写入与锁定规则 |
| --- | --- | --- |
| **`problem.json`** | **研究的硬边界、协议与验收标准是什么？** | 结构化研究契约：`title`、`research_question`、`constraints`（3–7 条不可突破红线）、`non_goals`（明确不做）、`deliverables`、`review_target`（可选）、`protocol`（渐进锁定：`status` 取 `draft`/`locked`，含 `baseline`、`benchmarks`、`immutable_paths`、`metrics`、`acceptance`）。**立项后对所有下游只读，仅 `user_confirmed: true` 可改**。 |
| `plan.json` | 现在要做什么？ | `title`、一句话 `research_goal`、`checkpoints`（可选）、`max_stage_rounds`（默认 3）、`steps`（仅放未结束任务的最新要求）。完成、移交或停止时移除对应待办。 |
| `state.json` | 现在进展如何？ | 保留当前状态、未结束任务（含阶段内博弈轮次 `round`）、认领关系、角色会话目录、待答问题、输入证据和有效成果位置。已解决的问题立即清除。 |
| `lessons.jsonl` | 哪些经验值得复用，哪些错误应避免？ | 每行一条经验或教训，按时间追加。只有明确提交 `learn` 时才写入。 |

不在契约、计划或状态中写时间线、旧版本、已完成清单、对话摘录或操作日志。

## 公共项目工作区与并行安全

- **统一项目根目录 `./`**：新建研究时自动确保存在以下四个公共目录（不覆盖已有文件），所有角色共享：
  - `./src/`：共享源码（基线、共享评测脚本、候选实现 `src/candidates/<idea_id>/` 与消融代码）。
  - `./manuscript/`：共享论文工程（`paper.tex`、`references.bib`、`figures/`、`paper.pdf`）。
  - `./literature/`：共享文献检索、查新对比与目标场所历年样本资料。
  - `./logs/`：共享实验原始日志与输出（按 `logs/<run_id>/<task_id>/` 归档）。
- **轻量任务目录 `.research/runs/<run_id>/`**：存放四层共享记忆（`memory/`）、工作流规范与各任务的轻量交接凭证（`artifacts/<task_id>/result.json`、评议报告、结构化 CSV 索引），通过项目根相对路径引用公共目录资产。
- **并发编码隔离**：默认所有角色在主项目工作区（`--worktree current`）协同。当多个实验/分析分支并行修改 `./src/` 中的公共模块时，使用 `orca worktree create` 为候选建立独立工作树（如 `rc/<run_short>-<idea_id>`），同时用绝对路径将日志写入 `./logs/<run_id>/<task_id>/` 并调用 `node <study_root>/state.mjs` 更新共享状态。

## 立项契约（`problem.json`）、渐进协议锁定与裁判合规门禁

入口角色（`idea_proposer`）通过立项访谈或直接读取项目根目录已有的 `problem.json`，与用户确认后通过 `brief` 一次性写入 `memory/problem.json` 与 `memory/plan.json`：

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
  "checkpoints": ["before_fullset", "before_writing"],
  "request": "定位基线耗时瓶颈并提出可验证候选方案。"
}
```

- **直接导入现成问题包**：若项目根目录已有类似 `examples/bandits_fvtg_cp/problem.json` 的文件，可在 `brief` 中传 `"from_problem_file": "problem.json"`（可同时用 `problem` 局部覆盖），系统自动只提取纯科学契约字段，过滤旧版 Python 调度器参数（`role_agents`、`budgets`、`demo_adapter`、`gates`）。
- **渐进协议锁定**：命题明确型研究可在 `brief` 直接设 `protocol.status = "locked"`；探索型研究可先设为 `"draft"`，待 02 实验锁定基线与评测脚本后，通过 `wait` 请用户确认，再以 `action: "problem"` 附 `user_confirmed: true` 将 `protocol.status` 冻结为 `"locked"`。此后 02–06 全程只读。
- **裁判合规门禁（让约束“长牙齿”）**：只要 `problem.json` 中存在 `constraints` 或 `protocol.immutable_paths`，六个阶段的反方裁判（`novelty_critic`、`experiment_critic`、`analysis_critic`、`paper_editor`、`meta_reviewer`、`release_auditor`）在**放行到下一阶段或执行 `deliver`** 时，必须在 `result.json` 的 `data.contract_check` 中给出 `{"compliant": true, "checked": "..."}`，明确已逐条核对硬约束与只读协议路径；若发现违规，允许标 `compliant: false` 打回本阶段修复或退回上游重构，但禁止带病放行。

## 确认节点、轮次熔断与跨跳隔离

- **可选人工确认节点 `checkpoints`**：支持 `before_fullset`、`before_writing`、`before_supplement`；跨越时先 `wait` 获批后 `answer`，再在 `handoff` 附 `"checkpoint_approved": true`。
- **阶段内博弈轮次熔断**：每个任务带 `round`（进入新阶段归 1，裁判阶段内打回递增 1，默认上限 `max_stage_rounds = 3`；02 阶段子集正常升全集传 `"scale_to_fullset": true` 重置为 1）。达上限仍未收敛时禁止继续阶段内打转，须退回上游重构或经用户裁决后附 `"round_override": true`。
- **跨跳独立隔离**：系统在 `claim` 时拦截同候选跨跳自审（裁判/审稿/审计角色不得复用同候选的作者、编码或前期评审会话）。`handoff` 与 `deliver` 须指向已落盘的 `evidence` 文件。

## 读取、认领与更新

进入研究目录（需 Node.js 18+），阅读本规范、`WORKFLOW.md`、`roles.json` 和 `prompts/common.md`：

1. `node state.mjs problem` 读研究契约、硬约束、不做事项、锁定协议与投稿目标；
2. `node state.mjs plan` 读当前待办、确认节点与轮次上限；
3. `node state.mjs show` 读 `rev`、`status`、`tasks`（含 `round`）与 `role_sessions`；
4. 按需 `node state.mjs lessons`、`node state.mjs skills`、`node state.mjs contacts <role>`；
5. `node state.mjs claim <task_id> <role> <rev>` 认领成功后再执行；
6. 通过 `node state.mjs apply -`（UTF-8 JSON）提交状态更新：

| 操作 | 含义 |
| --- | --- |
| `brief` | 仅入口 `t0` 首次提交 `title`、`research_goal`、结构化 `problem`（或 `from_problem_file`）、可选 `review_target`、`checkpoints`、`max_stage_rounds` 与 `request`。 |
| `problem` | 更新 `memory/problem.json`（如冻结 `protocol.status: "locked"`、修改红线/指标/投稿目标），**必须附 `user_confirmed: true`**。 |
| `plan` | 替换本任务 `request`；附带变更目标/契约/确认节点/轮次上限须 `user_confirmed: true`。 |
| `wait` / `answer` | 发起或解除用户等待。 |
| `learn` | 追加可复用 `experience` 或 `lesson` 到 `lessons.jsonl`。 |
| `compare` | `peer_reviewer` 与 `meta_reviewer` 评分前登记 `comparison.json`（`venue_full` / `venue_delta` / `general`）。 |
| `handoff` | 提交已落盘 `evidence` 与非空 `next`。裁判跨阶段放行须在 `result.json` 填写 `data.contract_check`。 |
| `recover` | 确认原会话退出并提供 `evidence` 后释放认领。 |
| `stop` | 停止当前候选并清理其待办，不影响并行分支。 |
| `deliver` | 仅出口角色 `release_auditor` 在四项一致性与 `contract_check` 全通过后提交。 |
| `pause` / `resume` / `cancel` | 暂停、继续或取消整项研究。 |

## 角色会话与通知接手者

`memory/state.json` 的 `role_sessions` 为 12 个角色分别登记活跃和最近窗口。交接后由发出者运行 `node state.mjs prompt <新任务编号>` 获取提示，读取 `roles.json` 分工，通过 `orca agent launch --worktree current ...` 或 `orca agent send <会话ID> ...` 通知接手者。发出消息不代表认领；通知失败保留 `ready` 并向用户报告任务编号。

## 结束条件

任一任务 `waiting` 时面板显示等待用户，其他分支可继续。全部任务结束后，有交付为 `completed`，无交付为 `stopped`，用户取消为 `cancelled`。
