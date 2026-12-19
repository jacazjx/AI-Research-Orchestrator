# ResearchCopilot · ScientistTwo（Orca 适配版）

基于 **ScientistTwo: Pioneering the Human Knowledge Frontier with Autonomous AI**
（[arXiv:2609.19644](https://arxiv.org/abs/2609.19644)，项目页
[scientist-two.github.io](https://scientist-two.github.io/)）复刻的多代理自动化科研系统，
面向 **Orca 多平台 Agent 聚合框架** 做了完整的平台适配。仓库同时内置与参考页面
[`#theory/Bandits (FVTG-CP)`](https://scientist-two.github.io/#theory/Bandits%20(FVTG-CP))
对应的示例问题包与离线可复现实验基准。

> 一句话：**ScientistTwo 的科研闭环（局限 → 想法 → 基线/实验 → 演化 → 消融 → 写作/评审/答辩/元评审 → CoE 完整性审计）+ Orca 的工作区、代理调度与可见可控的侧栏面板。**

---

## 1. 这版复刻了什么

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
| Meta-Review Agent（ACCEPT/REJECT；REJECT 可触发深度想法改进并重跑） | `meta_reviewer` + `result_comparison` + 重跑消融/写作 | 所有决定和证据保留在同一条研究记录中 |
| **CoE 完整性审计**：分数复现、规范合规、参考文献核验、方法-代码对齐 + 修复代理 | `validation_filter` / `reference_verifier` / `code_auditor` / `score_verifier` + 自动修复重审 | 复现命令真实重跑；四条审计结果写入 `final/integrity_report.json` |
| **不同 AI 做不同工作** | 问题包里的 `role_agents` 映射（默认：Antigravity 做想法/写作，Claude 做编码/审计，Codex 做独立评审） | 支持 `claude` / `codex` / `antigravity` / `cursor` / `copilot`；可随时改派后续任务 |
| **流程可见、可控** | `.research/runs/<run_id>/` 单一研究记录 + Orca 侧栏插件 | 面板显示阶段、任务、代理、原始指标、消融、审计；支持审批、暂停、取消、改派、在终端推进 |

预算默认值对齐论文 Appendix A.2：局限最多 16 轮、实验最多 4 轮且每轮 2 个候选、达到 4 个成功想法提前停止、子集/全集工程各最多 2 轮、消融改进最多 1 次、同行评审最多 2 轮（8 分通过）、元评审改进最多 1 次。可在问题包或 CLI `--budget key=value` 中覆盖（示例包为离线演示调小了轮次）。

---

## 2. 快速开始

环境要求：Python ≥ 3.10（仅标准库），Orca CLI 已在 PATH 或通过 `ORCA_CLI_COMMAND` 指定。
在仓库根目录执行：

```bash
python -m scientist_two doctor
```

### 2.1 离线端到端演示（Bandits / FVTG-CP）

`demo` 适配器是**脚本化角色回复 + 仓库内置 FVTG-CP 参考实现**，会真实运行基准、消融、答辩补充实验和分数复现，用于在不消耗 LLM/Orca 代理预算的情况下验证整条流水线与面板：

```bash
python -m scientist_two init \
  --problem examples/bandits_fvtg_cp/problem.json \
  --adapter demo --run-id bandits-fvtg-cp-demo

python -m scientist_two run bandits-fvtg-cp-demo
python -m scientist_two status bandits-fvtg-cp-demo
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
python -m scientist_two init \
  --problem examples/bandits_fvtg_cp/problem.json \
  --adapter orca --orca-backend agent \
  --run-id bandits-orca
python -m scientist_two run bandits-orca
```

Orca 适配器默认使用 `agent` 后端：

- **隔离编码任务**：`orca worktree create --environment local --name sw-<task> --json` 建工作树 → 自动同步当前工作区（含未提交/未跟踪但未忽略的文件）→ `orca agent launch --agent <agent> --worktree <id> --prompt <短指令> --json`。短指令让代理读取完整任务规范 `prompts/<task>.md`，并把结构化结果写到绝对路径 `results/<task>.json`。
- **分析类任务**：`orca agent launch --worktree current` 在当前工作区启动指定 Orca 代理。
- 每个角色的代理来自问题包的 `default_agent` + `role_agents`，也可用 `--role-agent role=agent` 或运行中 `control ... reassign` 修改。
- 可选 `--orca-backend orchestration` 使用 Orca 受管 worker（`orchestration run-create` / `worker-start --spec-file` / `worker-show` / `worker-read` / `worker-stop`）；若当前进程没有绑定的 Orca Run 导致 `run-create` 失败，会自动回退到 `agent` 后端并记录警告。
- 运行过程可用 `python -m scientist_two status <run> --json` 或 Orca 面板查看；中途暂停后可用 `control <run> resume` 或面板/终端继续，所有状态都在磁盘上，进程重启不丢。

> 真实运行会按角色启动多个 LLM 代理，耗时和费用取决于问题包与预算；建议先在自建问题包上设置较小预算和人工 gate 验证角色分工。
> 本仓库的 Orca 适配器已用**假 Orca CLI** 做了命令构造、worktree 同步、结果轮询、超时/失败检测、orchestration 回退等单测；**本会话没有启动真实 LLM worker 跑完整发现流程**。

### 2.3 Orca 侧栏插件（流程可见、可控）

插件位于 `orca-plugin/scientist-two/`，提供右侧栏 **ScientistTwo 科研控制台**：

- 查看运行列表、阶段进度、当前/历史任务（角色、代理、状态、是否隔离 worktree）、最近事件
- 查看证据：最优想法、基线 vs 候选全集指标、消融结果、稿件与代码路径
- 查看 CoE 审计：四项检查 PASS/FAIL
- 控制：审批/拒绝人工 gate（可填备注）、暂停/继续、取消运行、“在终端推进”（在 Orca 终端执行 `scientist-two run`）、改派角色代理、从 `examples/*/problem.json` 创建新运行

开发/验证命令：

```bash
cd orca-plugin/scientist-two
orca plugin validate . --json
orca plugin test . --json       # 5 个测试（面板 + worker）
orca plugin check . --json      # 4 个场景渲染检查（empty/running/gate/completed）
npx tsc -p . --noEmit
```

加载到 Orca 开发调试（会请求插件权限，确认后生效）：

```bash
orca plugin dev watch ./orca-plugin/scientist-two
# 或安装：orca plugin install ./orca-plugin/scientist-two --approve
```

插件只申请最小能力：`workspace:read`（定位当前工作区与路径）、`terminal:send`（在终端启动运行）、`settings:own`（配置 python 命令/模块名）、`storage:own`、`notifications:show`。面板本身不保存研究状态——它始终读取项目里的 `.research/` 记录，因此随时可以关闭重开。

---

## 3. 命令行参考

```text
python -m scientist_two init --problem <problem.json> [--adapter demo|orca|mock|module:Class]
    [--run-id ID] [--project-root DIR] [--gate after_ideas,...] [--budget k=v]
    [--role-agent role=agent] [--role-model role=model]
    [--orca-backend agent|orchestration] [--orca-bin PATH] [--no-sync-working-tree] [--json]

python -m scientist_two run [RUN_ID] [--adapter ...] [--max-steps N] [--poll-interval S] [--json]
python -m scientist_two step [RUN_ID] ...

python -m scientist_two status [RUN_ID] [--tail N] [--json]
python -m scientist_two list [--json]
python -m scientist_two events [RUN_ID] [--tail N] [--json]

python -m scientist_two control [RUN_ID] pause|resume|approve|reject|cancel|reassign|set-budget
    [--role R] [--agent A] [--model M] [--note TEXT] [--key K] [--value V] [--json]

python -m scientist_two doctor [--json]
```

控制语义：

- **pause**：停止派发新任务；已派发任务的结果仍会被收集，但不会继续推进，直到 `resume`。
- **approve / reject**：仅在 `waiting_approval` 的人工 gate 上有效；`reject` 会把运行置为 `cancelled`。
- **cancel**：不再派发新任务，且停止正在运行的 Orca worker（`worker-stop` / `terminal close`，取决于后端）；空闲时立即取消。
- **reassign**：修改后续任务的 `role -> agent` 映射，不影响已派发任务。
- **gate**：`after_limitations`、`after_ideas`、`after_baseline`、`after_selection`、`after_ablation`、`before_finalize`。问题包 `"gates": ["after_ideas", "before_finalize"]` 或 `init --gate ...` 开启。

研究根目录默认 `./.research`，可用环境变量 `SCIENTIST_TWO_RESEARCH_ROOT` 或全局参数 `--research-root` 覆盖。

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
scientist_two/
├─ engine.py        # 可恢复状态机：全部阶段、循环、预算、gate、重试、修复与定稿
├─ store.py         # 磁盘记录、控制操作、事件与详情视图
├─ roles.py         # 27 个角色定义（提示文件、是否隔离、超时、必需字段）
├─ validation.py    # worker 结果校验/容错
├─ prompts.py       # 提示词组装（prompts/common.md + prompts/roles/*.md）
├─ config.py        # problem.json 加载与默认预算
├─ integrity.py     # CoE 四项审计聚合与报告
└─ adapters/
   ├─ mock.py       # 确定性离线适配器
   ├─ orca.py       # Orca worktree + agent / orchestration 适配器
   └─ base.py
prompts/            # 公共规则 + 27 个角色提示
examples/bandits_fvtg_cp/   # Bandits (FVTG-CP) 示例问题包、基准、参考实现、demo 适配器
orca-plugin/scientist-two/  # Orca 侧栏面板插件（TSX 面板 + TS worker + 测试）
tests/              # Python 单元/端到端测试 + 假 Orca CLI
```

### 新建自己的研究问题

在 `examples/<your_problem>/problem.json` 提供：

- `research_question`、`baseline`（论文/仓库/入口）、`benchmarks`（子集/全集、指标、数据协议）
- `metrics`、`constraints`（例如禁止改评测协议/数据/指标）、`deliverables`、`acceptance`
- `role_agents`（可选：不同角色用不同 Orca 代理）、`budgets`（可选覆盖默认预算）、`gates`（可选人工审批点）

代码类角色会把任务说明交给隔离 worktree 中的编码代理；分析类角色读写 `.research` 产物并把结构化结果写入规定路径。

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
cd orca-plugin/scientist-two
orca plugin validate . --json
orca plugin test . --json
orca plugin check . --json
npx tsc -p . --noEmit
```

已验证：
- Python 测试覆盖状态机完整闭环、可恢复性、gate/暂停/取消/改派、REFINE/DROP 剪枝、无成功想法失败、CoE 修复重审、评审→rebuttal→元评审拒绝→深度改进重跑、Orca 适配器命令/同步/失败/超时/orchestration/回退、CLI、示例基准与 demo 端到端。
- Orca 插件 `plugin test` 5/5 通过，`plugin check` 4 个场景无渲染问题，`tsc` 通过。
- 示例生成的 `paper.tex` 已用本机 `pdflatex` 编译验证通过。

---

## 7. 参考

- ScientistTwo 论文：[arXiv:2609.19644](https://arxiv.org/abs/2609.19644)（HTML: [arxiv.org/html/2609.19644](https://arxiv.org/html/2609.19644)）
- 项目主页：[scientist-two.github.io](https://scientist-two.github.io/)
- 示例页面：[theory / Bandits (FVTG-CP)](https://scientist-two.github.io/#theory/Bandits%20(FVTG-CP))；PDF: [Bandits_FVTG-CP.pdf](https://scientist-two.github.io/generated-papers/theory/Bandits_FVTG-CP.pdf)
- Orca CLI 技能文档：`orca skills get orca-cli`、`orca skills get orchestration`、`orca skills get orca-plugin-authoring`
