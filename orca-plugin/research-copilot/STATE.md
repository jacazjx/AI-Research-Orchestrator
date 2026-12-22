# 工作区共享记忆规范 v8（前置立项官 + 四层记忆 + 6×2 自主博弈）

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
  - 科学方案的反复修改计轮。可定位的实现错误、分析计算错误、文字勘误和打包缺件按下文 fix 处理，不消耗科学轮次。
- **跨跳独立隔离**：系统在 `claim` 时拦截同候选跨跳自审（裁判/审稿/审计角色不得复用同候选的作者、编码或前期评审会话）。`handoff` 与 `deliver` 须指向已落盘的 `evidence` 文件。

## 读取、认领与更新

进入研究目录（需 Node.js 18+）：

1. `node state.mjs problem` 读研究契约；
2. `node state.mjs plan` 读当前待办；
3. `node state.mjs show` 读 `rev`、`status`、`tasks`（含 `round`）与 `role_sessions`；
4. 按需 `node state.mjs lessons`、`node state.mjs skills`、`node state.mjs contacts <role>`；
5. `node state.mjs claim <task_id> <role> <rev>` 认领成功后再执行；
6. `node state.mjs apply -` 提交操作（`brief`、`problem`、`plan`、`wait`、`answer`、`learn`、`page_read`、`first_read`、`compare`、`handoff`、`recover`、`stop`、`deliver`、`pause`、`resume`、`cancel`）。

## 写作与首页试读

新研究从分析或立项交作者时，从 pitch 起步。按当前任务 writing.phase 执行，每一步照常 claim、写 artifacts/<task_id>/result.json、handoff 给指定角色。下表为 data 内字段。只填写本步需要的字段，完整稿才用角色文件中的全文示例。选择和扩写不消耗返工轮次；实质退修计轮。普通编辑返修、审稿返修与局部勘误直接处理全文。补实验后重新确认故事。

| 阶段 | 当前角色和本步工作 | 交接 |
|---|---|---|
| pitch | 作者用同一批证据试讲 2–3 个不同故事。每条写 angle（切入点）、hook（具体悬念）、comparison（最强对照及证据位置）、takeaway（读者学到什么）、claim_ids（已通过的主张编号），组成 options 数组。 | 仅交编辑，不写全文 |
| select | 编辑比较读者收获和实证，写 choice（照抄选定 angle）及 reason，说明为什么舍弃其他故事。仅需重想可写 verdict=revise 和 reason。 | 回作者制首页或重新试讲 |
| opening | 作者只写标题、摘要、引言开场和第一幅机制图，输出独立可读的 page，如 manuscript/opening.pdf 或 manuscript/opening.md。图须可从试读页直接看到。 | 仅交编辑，通知只写试读页位置与认领方式，优先新读者会话 |
| read | 编辑先提交 page_read，再查看作者材料、实际试改图源，写 edit_check、reason 和 verdict（expand 通过，revise 改首页）。 | 回作者扩写或修改首页，不直接送审 |
| full | 作者用选定故事与反馈扩写正文，保留核心编号，填写 story、manuscript_version、preview（实际成稿路径，通常是 manuscript/paper.pdf）。 | 交编辑复读全文，之后才可送同行 |

首页试读由编辑在认领后、查看上游说明前通过 node state.mjs apply 提交，例如：

```json
{"action":"page_read","rev":12,"task":"t11-1","hook":"最想继续读的具体位置与理由","lost":"首次读不下去的地方，或未遇到","remembered":"合页后仍记得什么","objection":"最强反驳","cut":"最想删减的内容与理由"}
```

如果启用 before_supplement，编辑退回分析前须先获确认。编辑在任何写作环节都可以带 objection 和 missing_evidence 交 analysis_coder，说明哪项观察值得再解释、缺什么证据会改变决定。仅有失败且读者学不到东西，回到研究问题，不能把失败包装成贡献。判断需重构或换方向时由分析裁判交构思者。

首页作者在 data.figure 写下图源。草图只用于探索构图；缺生图能力或不允许调用时，用 fallback 说明原因并直接制作原生 PPTX。全文默认沿用试读图，更新时或后续返修时提供当前 figure。纯理论等确实无需机制图的成果可仅写 figure.derivation，指明替代图示的可读推导或例子位置及理由，不能用于规避制作图源。

```json
{"page":"manuscript/opening.pdf","figure":{"draft":"manuscript/figures/concept.png","source":"manuscript/figures/mechanism.pptx","preview":"manuscript/figures/mechanism.pdf"}}
```

每幅概念图交付可编辑 PPTX 和论文所用 PDF/SVG，草图另存。对照在编辑器中实际打开的对象与论文导出稿，全文编辑放行时也在 data.edit_check 记录试改及核对结果。数据图保留原数据和绘图入口，不让生图模型生成证据。每次返修保持图源和导出版同步。

## 主张、对照和研究价值

以下字段写入当前 `artifacts/<task_id>/result.json` 的 `data`。照常提交 handoff，引用这份 result.json。主张随任务保存在 `tasks[].inquiry`，用 show 查看，按分支传递。交付后用 `conclusions[idea_id]` 查阅。编号在同一分支保持稳定。重构回到 01 后重新登记。

**实验前。** 查新裁判交实验时登记 questions。立项直接交实验、分析或已有稿件时由立项官登记。每条主张指定能解释同一现象的更简单方案，给它相同的信息、预算和调参机会。写清什么观测会让你改变判断。理论工作可用更弱假设或直接证明作对照。

```json
{
  "questions": [{
    "id": "C1", "claim": "自适应搜索能缩短完成时间",
    "alternative": "固定常用配置就能取得同样收益",
    "control": "同预算、同候选池，固定最常用配置，保留其他步骤",
    "falsifier": "配对差异小于事前确定的实际收益门槛"
  }]
}
```

实验审计官升全集和交分析时填写 `data.control_check`，说明简化对照是否公平、结果位置或缺口及其影响。核对各个决策实际取值的分布。若一个变量很少变化，优先和固定它的方案比。未测不能写成已经排除。旧研究迁移后若任务尚无 inquiry，由首次升全集、交分析或价值裁决的角色按现有证据补录 questions。

**动笔前。** 机制质疑官核实每个编号，按下面的 value 裁决。不得修改研究契约来迎合结果。直接从立项交已有稿件时也须根据已有证据完成同样判断；证据不足就先交分析。证据路径从研究目录算起，可引用指向项目公共数据的对照表或索引，locator 精确到行、列、图或命题。

```json
{
  "value": {
    "decision": "reframe",
    "headline": "仅在高负载条件下观察到耗时改善",
    "strongest_objection": "低负载下固定配置已足够",
    "findings": [{
      "id": "C1", "status": "narrow", "tested": true,
      "observation": "高负载配对耗时下降，低负载方向不稳定",
      "control_result": "固定配置在低负载下达到相近表现",
      "conclusion": "只报告高负载下的配对收益",
      "evidence": "artifacts/t12-1/ablation.csv", "locator": "C1 的两种负载，耗时列"
    }]
  }
}
```

- 每条原主张恰好一次。keep 保留，narrow 收窄，drop 撤回，open 待证。keep、narrow 要写 conclusion。未做简化对照填 tested=false，必须撤回、待证或仅保留能独立支持的更窄结论并写 limitation。负结果也可成为新发现。遇到不确定性，不能把未检出差异写成等效。
- retain 保留主线、reframe 重定中心 → 作者；不得留 open，至少一条 keep 或 narrow。supplement → 分析或实验工程师，只补能改变判断的比较。rethink → 方案构思者。分析计算错误走下文的 fix。补测后重新裁决。每次都用最不利的对照回答“读者为何还需要这个方法”。
- 作者使用 `data.story` 绑定稿件与可写编号，独立编辑核对成稿。字段见各自角色说明。若从旧版写作任务直接迁入且尚无 inquiry，作者须从已有材料补录 questions 与 value。价值判断不得引用自己的 result.json 作为证据。同行与元评审分别按 SCORING.md 先提交 first_read，之后才 compare 和评分。

## 论文采用的正式方案

立项官或机制质疑官把已核实的方案交给 paper_writer 时，交接程序自动将 `src/candidates/<方案编号>/` 的实现和配置复制到 `src/final/<方案编号>/`，生成 `SOLUTION.md` 和 `solution.json`。方案编号优先使用本次 result.json 的 `data.selected_candidate`，其次沿用分析工程师的选择，最后采用写作任务的 idea_id。若入口不在常规位置，填写 `data.solution_entry`，例如 `formal/run.sh`，相对于方案根目录。复制前整理好依赖与复现说明，原始日志、模型权重和环境不要放进候选目录。方案中不可使用链接或占用上述两个说明文件名。

正式方案保留候选目录的相对布局。普通修稿沿用原版；补实验后重新放行时生成新版本（同名目录追加 -v2 等），不覆盖旧稿。参与者用 show 查看 task.solution，交付后查看 solutions。没有候选源码的纯理论研究生成正式方案说明。代码研究应在交写作前就备齐可执行实现。

## 按问题原因返工

在 handoff 的对应 `next[]` 项中附 `"fix":{"kind":"implementation","issue":"加载器重复映射行号","verify":"从实际读入行还原样本归属"}`。说明具体错误和通过条件。issue、verify 不能空。无需另写报告。

| kind | 接手者 | 如何处理 |
|---|---|---|
| implementation / design | experiment_coder | 实现偏离协议 / 对照设计不足。实验裁判交回工程师必须选其一，正常升全集只用 scale_to_fullset |
| analysis | analysis_coder | 原始数据有效，修正计算或解释。若新增实验，改用 supplement 裁决 |
| hypothesis | idea_proposer | 正确实现下的证据推翻假设 |
| writing / erratum | paper_writer | 论证或实质修稿 / 不改变方法、对照、数据和结论的局部勘误 |
| review / packaging | peer_reviewer / release_packager | 复审依据不当 / 清单或打包缺漏 |

只沿 WORKFLOW.md 已允许的方向交接。implementation、analysis、erratum、packaging 在对应阶段的局部修复保持 round，设计变化照常计轮。重复出现同一错误时改变修复方法，复用有效结果，只重算受影响项。

**已放行稿的勘误。** 交付审计官以 erratum 退作者，保留原候选和放行依据。作者递增稿件版本并声明 data.local_only=true，独立编辑核对实际差异和受影响位置，写 data.local_only=true 与 data.verified_diff 后可直交 release_packager，重新打包再交独立审计。任何科学内容改变或范围不明，改走同行和元评审。普通初稿不能直交打包。

## 角色会话与通知接手者（不断链要求）

`memory/state.json` 的 `role_sessions` 为 13 个角色登记窗口。每次 `handoff` 提交成功后，发出者**必须立即**获取 `node state.mjs prompt <新任务编号>`，读取 `roles.json` 对应角色配置，并执行通知：

- 首页试读优先为编辑开独立会话，仅发送试读提示。其他任务若存在同角色且不违反独立隔离的活跃会话，先尝试 `orca agent send <会话ID> <完整提示> --json`；**如果返回失败或会话不可达，必须立即改用 `orca agent launch --worktree current --agent <agent> --prompt <完整提示> --json` 启动新会话**（按需加 `--model` 和 `--effort`）。
- 必须确认 CLI 返回成功后再结束本轮，严禁提交 `handoff` 后不拉起下游就直接回复结束。
