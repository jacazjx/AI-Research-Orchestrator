# ResearchCopilot

基于 **ScientistTwo: Pioneering the Human Knowledge Frontier with Autonomous AI**（[arXiv:2609.19644](https://arxiv.org/abs/2609.19644)）思路构建的 **Orca** 多 Agent 自主科研插件与工作流。

## 架构概览

1. **前置立项 + 6 阶段双 Agent 博弈（13 个角色）**：
   - **00 立项（`research_intake`）**：唯一面向用户的入口，确认研究目标、硬约束与只读契约 `memory/problem.json` 后单向交入自主流水线并退场。
   - **01–06 自主流水线（12 个角色）**：每阶段由“正方建构/执行”与“反方质疑/放行”两个异构 Agent 组成，共享项目根目录工作区（`./src/`、`./manuscript/`、`./literature/`、`./logs/`）。
2. **插件自动派发交接（`dispatch.mjs`）**：角色提交 `handoff` 后即可结束，插件 worker 按 `roles.json` 自动启动接手角色（同分支已有空闲会话的角色继续沿用原会话，评审和首页试读新开会话）；10 分钟无人认领自动重试一次，仍无人认领时发桌面通知。
3. **追加式交接日志（`memory/events.jsonl`）**：`state.json` 只反映当前状态，每次 `apply` 和自动派发同时追加写入 `memory/events.jsonl`，记录任务、角色、会话、决定与证据路径，可在侧边栏“交接记录”卡片或 `node state.mjs events` 回看。
4. **已知答案样例与统一比较定义（`rules/experiments.md`）**：升全集或交分析前，实验审计官须独立重跑贯穿加载、计算、保存与汇总的小样例，并核对共享的 `src/eval/comparisons.json`。
5. **以问题清单与投稿准备度为主的评审（`SCORING.md`）**：同一投稿目标的 10 篇对照样本（`venue_full`）每项研究只建一次，后续复审与元评审统一用 `venue_delta` 引用；评审输出以阻断问题清单和 `readiness` 为主，六维分数降为可选。
6. **按角色裁剪规则**：`STATE.md` 只保留所有角色必读的通用规则，专项规则拆在 `rules/`（`intake.md`、`claims.md`、`experiments.md`、`writing.md`、`solution.md`）与 `SCORING.md`，任务提示只注入当前角色相关的文件。

| 阶段 | 正方（建构 / 执行） | 反方（博弈 / 裁决） |
| --- | --- | --- |
| 00 立项 | [立项官](prompts/roles/research_intake.md) | — |
| 01 构思 | [方案构思者](prompts/roles/idea_proposer.md) | [查新与立项裁判](prompts/roles/novelty_critic.md) |
| 02 实验 | [实验工程师](prompts/roles/experiment_coder.md) | [实验审计官](prompts/roles/experiment_critic.md) |
| 03 分析 | [分析工程师](prompts/roles/analysis_coder.md) | [机制质疑官](prompts/roles/analysis_critic.md) |
| 04 写作 | [论文作者](prompts/roles/paper_writer.md) | [独立读者编辑](prompts/roles/paper_editor.md) |
| 05 评审 | [独立审稿人](prompts/roles/peer_reviewer.md) | [元评审主席](prompts/roles/meta_reviewer.md) |
| 06 交付 | [交付整理员](prompts/roles/release_packager.md) | [一致性审计官](prompts/roles/release_auditor.md) |

## 共享记忆与研究目录

每项研究位于 `.research/runs/agent-<id>/`，使用 Node.js 18+ 操作：

| 文件 | 用途 | 查看命令 |
| --- | --- | --- |
| `memory/problem.json` | 只读研究契约（硬约束、`non_goals`、协议与验收标准） | `node state.mjs problem` |
| `memory/plan.json` | 当前一句话 `research_goal`、确认节点、轮次上限与待办 | `node state.mjs plan` |
| `memory/state.json` | 当前任务、轮次、认领会话与有效成果位置 | `node state.mjs show` |
| `memory/events.jsonl` | 追加式交接与派发日志 | `node state.mjs events` |
| `memory/lessons.jsonl` | 角色通过 `learn` 追加的经验与教训 | `node state.mjs lessons` |

## 开发与验证

插件位于 `orca-plugin/research-copilot/`：

```bash
# 修改 prompts/ 后更新独立打包的角色提示词
python scripts/gen_prompts.py

# 校验与测试插件
cd orca-plugin/research-copilot
node --test src/
orca plugin validate . --json
orca plugin test . --json
orca plugin check . --json
npx tsc -p . --noEmit
```

加载到 Orca 开发调试：

```bash
orca plugin dev watch ./orca-plugin/research-copilot
# 或安装：orca plugin install ./orca-plugin/research-copilot --approve
```

可选左侧导航栏 Dashboard 补丁：在仓库根目录运行 `python scripts/orca_dashboard_left_patch.py apply` 并重启 Orca（`status` 查看状态，`revert` 恢复原版）。
