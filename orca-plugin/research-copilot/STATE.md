# 工作区共享记忆规范 v5（6 阶段双 Agent 博弈）

12 个角色（6 个阶段 × 每阶段正反双方）共享项目根目录公共工作区，并在 `.research/runs/<run_id>/` 下通过三层记忆按任务交接。**计划和状态只看现在，只有经验与教训按时间追加**。

| 文件 | 回答的问题 | 写入规则 |
| --- | --- | --- |
| `plan.json` | 要解决什么问题，现在要做什么？ | `title` 是题目，`research_goal` 是用户确认的研究目标，`review_target`（可选）是投稿目标，`checkpoints`（可选）是人工确认节点，`max_stage_rounds`（可选，默认 3）是阶段内博弈轮次上限，`steps` 只放未结束任务的最新要求。完成、移交或停止时移除对应待办，保留研究目标。取消整项研究时清空目标与待办。 |
| `state.json` | 现在进展如何？ | 保留当前状态、未结束任务（含当前阶段内博弈轮次 `round`）、认领关系、角色会话目录、待答问题、输入证据和有效成果位置。已解决的问题、旧负责人、失效的阻碍立即清除。 |
| `lessons.jsonl` | 哪些经验值得复用，哪些错误应避免？ | 每行一条经验或教训，按时间追加。只有明确提交 `learn` 时才写入。 |

不在计划或状态中写时间线、旧版本、已完成清单、变更原因、对话摘录或操作日志。

## 公共项目工作区与并行安全

- **统一项目根目录 `./`**：新建研究时自动确保存在以下四个公共目录（不覆盖已有文件），所有角色共享：
  - `./src/`：共享源码（基线、共享评测脚本、候选实现 `src/candidates/<idea_id>/` 与消融代码）。
  - `./manuscript/`：共享论文工程（`paper.tex`、`references.bib`、`figures/`、`paper.pdf`）。
  - `./literature/`：共享文献检索、查新对比与目标场所历年样本资料。
  - `./logs/`：共享实验原始日志与输出（按 `logs/<run_id>/<task_id>/` 归档）。
- **轻量任务目录 `.research/runs/<run_id>/`**：存放共享记忆（`memory/`）、工作流规范与各任务的轻量交接凭证（`artifacts/<task_id>/result.json`、评议报告、结构化 CSV 索引），通过项目根相对路径引用公共目录资产。
- **并发编码隔离**：默认所有角色在主项目工作区（`--worktree current`）协同。当多个实验/分析分支并行修改 `./src/` 中的公共模块时，使用 `orca worktree create` 为候选建立独立工作树（如 `rc/<run_short>-<idea_id>`），同时用绝对路径将日志写入 `./logs/<run_id>/<task_id>/` 并调用 `node <study_root>/state.mjs` 更新共享状态。

## 研究目标、投稿目标、确认节点与轮次熔断

入口角色（`idea_proposer`）与研究者确认研究方向、动机、benchmark、基线、成功标准、投稿目标、预算、交付物及可选确认节点后，用 `brief` 写入 `plan.json`：

```json
{"rev":1,"action":"brief","task":"t0","title":"低成本表格分类","research_goal":"面向在线表格分类，解决基线推理过慢的问题。在 OpenML-CC18 上比较现有基线，准确率持平时降低中位推理延迟。单卡预算，交付论文与复现代码。","checkpoints":["before_fullset","before_writing"],"request":"定位基线耗时瓶颈并提出可验证候选方案。"}
```

- **研究目标与投稿目标**：只有用户明确确认后，才在 `plan` 或 `answer` 中附 `user_confirmed: true` 变更 `research_goal`、`review_target`、`checkpoints` 或 `max_stage_rounds`。未定投稿场所时省略 `review_target`（评审自动允许使用 `SCORING.md` 的 `general` 模式）。
- **可选人工确认节点 `checkpoints`**：
  - `before_fullset`：`experiment_critic` 放行 `experiment_coder` 从子集升级到全集（在 `handoff` 标 `scale_to_fullset: true`）或 `analysis_critic` 交 `experiment_coder` 全集复验前，先征求用户确认。
  - `before_writing`：`analysis_critic` 首次交 `paper_writer` 动笔写论文前，先确认故事线与主张边界。
  - `before_supplement`：`meta_reviewer` 交 `analysis_coder` 或 `experiment_coder` 补实验前，先确认补测范围与预算。
  - 触发时先用 `wait` 询问，获批后 `answer`，再在 `handoff` 中附 `"checkpoint_approved": true`。
- **阶段内博弈轮次熔断**：
  - 每个未结束任务在 `state.json` 中带 `round`（进入新阶段为 `1`）。正方交本阶段裁判时保持当前 `round`；裁判打回本阶段正方时 `round` 加 1（在 02 实验阶段，若 `experiment_critic` 明确标注 `"scale_to_fullset": true` 表示子集通过正常升全集，不计入失败打回，`round` 重置为 `1`）。
  - 当阶段内已达 `max_stage_rounds`（默认 3）且裁判仍要打回本阶段正方时，系统拦截并要求**退回上游阶段重构**，或先用 `wait` 请用户裁决后再附 `"round_override": true` 继续。

## 独立评议隔离与证据校验

- **跨跳独立隔离**：系统在 `claim` 时不仅要求 `sender !== actor`，还通过 `role_sessions` 强制拦截同候选跨跳自审：
  - `novelty_critic` 不得复用同候选的 `idea_proposer` 会话；
  - `experiment_critic` 不得复用同候选的 `experiment_coder` 会话；
  - `analysis_critic` 不得复用同候选的 `analysis_coder` 会话；
  - `paper_editor` 不得复用同候选的 `paper_writer` 会话；
  - `peer_reviewer` 不得复用同候选的 `paper_writer` 或 `paper_editor` 会话；
  - `meta_reviewer` 不得复用同候选的 `paper_writer`、`paper_editor` 或 `peer_reviewer` 会话；
  - `release_auditor` 不得复用同候选的 `release_packager`、`paper_writer`、`experiment_coder` 或 `analysis_coder` 会话。
- **证据文件存在性校验**：`handoff` 与 `deliver` 提交的 `evidence` 必须是研究目录内已落盘的文件（`.json` 须合法解析）。

## 读取、认领与更新

进入研究目录（需 Node.js 18+），阅读本规范、`WORKFLOW.md`、`roles.json` 和 `prompts/common.md`：

1. `node state.mjs plan` 读当前目标、投稿目标、确认节点与待办；
2. `node state.mjs show` 读 `rev`、`status`、`tasks`（含 `round`）与 `role_sessions`；
3. 按需 `node state.mjs lessons`（全部用 `lessons all`）、`node state.mjs skills`、`node state.mjs contacts <role>`；
4. `node state.mjs claim <task_id> <role> <rev>` 认领成功后再执行；
5. 通过 `node state.mjs apply -`（UTF-8 JSON）提交状态更新：

| 操作 | 含义 |
| --- | --- |
| `brief` | 仅入口 `t0` 首次提交 `title`、`research_goal`、可选 `review_target`、`checkpoints`、`max_stage_rounds` 与 `request`。 |
| `plan` | 替换本任务 `request`；变更目标/投稿/确认节点/轮次上限须附 `user_confirmed: true`。 |
| `wait` / `answer` | 发起或解除用户等待。 |
| `learn` | 追加可复用 `experience` 或 `lesson` 到 `lessons.jsonl`。 |
| `compare` | `peer_reviewer` 与 `meta_reviewer` 评分前登记 `comparison.json`（`venue_full` / `venue_delta` / `general`）。 |
| `handoff` | 提交已落盘 `evidence` 与非空 `next`。子集正常升全集可附 `scale_to_fullset: true`；跨确认节点附 `checkpoint_approved: true`；用户批准破轮次上限附 `round_override: true`。 |
| `recover` | 确认原会话退出并提供 `evidence` 后释放认领。 |
| `stop` | 停止当前候选并清理其待办，不影响并行分支。 |
| `deliver` | 仅出口角色 `release_auditor` 在四项一致性核验通过后提交。 |
| `pause` / `resume` / `cancel` | 暂停、继续或取消整项研究。 |

## 角色会话与通知接手者

`memory/state.json` 的 `role_sessions` 为 12 个角色分别登记活跃和最近窗口。交接后由发出者运行 `node state.mjs prompt <新任务编号>` 获取提示，读取 `roles.json` 分工，通过 `orca agent launch --worktree current ...` 或 `orca agent send <会话ID> ...` 通知接手者。发出消息不代表认领；通知失败保留 `ready` 并向用户报告任务编号。

## 结束条件

任一任务 `waiting` 时面板显示等待用户，其他分支可继续。全部任务结束后，有交付为 `completed`，无交付为 `stopped`，用户取消为 `cancelled`。
