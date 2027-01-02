<p align="center">
  <img src="assets/logo.svg" alt="ResearchCopilot — Autonomous Multi-Agent Research on Orca" width="760" />
</p>

<p align="center">
  <strong>把一个研究想法，交给一支有分工、会互相质疑、且每一步都留痕的 AI 科研团队。</strong>
</p>

<p align="center">
  <a href="https://github.com/jacazjx/AI-Research-Orchestrator/releases/latest/download/ResearchCopilot.zip"><strong>下载最新版安装包（ZIP）</strong></a> ·
  <a href="https://github.com/jacazjx/AI-Research-Orchestrator/releases/latest">版本说明</a> ·
  <a href="#页面示例展示">页面展示</a> ·
  <a href="#核心功能">核心功能</a> ·
  <a href="#安装说明">安装说明</a> ·
  <a href="#使用说明">使用说明</a> ·
  <a href="#开发与验证">开发与验证</a>
</p>

---

**ResearchCopilot** 是构建在 [Orca](https://orca.so/) 多 Agent 平台上的自主科研插件与协作框架（受 [ScientistTwo (arXiv:2609.19644)](https://arxiv.org/abs/2609.19644) 启发）。

不同于把整个科研流程塞进单个聊天窗口的做法，ResearchCopilot 将科研拆解为 **1 个立项官 + 6 个科研阶段（04 写作阶段为「故事大纲作者 + 图表设计师 + 正文执笔人」三作者协作组对阵独立读者编辑，其余阶段为双 Agent 博弈）+ 1 个独立盲排员（共 16 个角色）**：由不同 Agent 与模型分别担任建构者、盲排员与裁判，在统一的项目工作区与共享记忆账本上**全自主迭代**——从立项、查新、实验、消融、视觉先行的三作者协作写作、盲排校准与仲裁，直到四项一致性审计通过并交付论文 PDF 与可复现源码。

---

## 页面示例展示

### 全局科研总览（Dashboard）

跨项目查看所有科研课题的运行阶段、待处理审批、投稿进度分布与全局 Agent 分工，一键新建科研项目或直达任意工作区。

<p align="center">
  <img src="assets/dashboard-preview.png" alt="ResearchCopilot 全局科研总览 Dashboard" width="90%" />
</p>

### 项目科研工作台（Sidebar Panel）

[研究探索树](orca-plugin/research-copilot/README.md#研究探索树) 按困难与机制整理候选，突出当前分支。展开候选可比较事前预测和实际结果，查看调优、暂存原因与复验条件。

实时跟随当前研究的可视化 6×2 博弈流程图，集中展示研究契约、核心主张与证据状态、实验协议锁定情况、活跃会话以及追加式交接记录。

<p align="center">
  <img src="assets/panel-preview.png" alt="ResearchCopilot 项目科研工作台" width="480" />
</p>

---

## 核心功能

### 1. 6 阶段异构博弈 + 三作者视觉先行写作组（正方建构 ⚔️ 反方放行）

立项官（`research_intake`）一次性与你确认研究目标、硬约束与只读契约后即退场；下游 15 个角色在 6 个阶段中协作博弈，其中 04 写作阶段将论文作者拆分为**故事大纲作者 + 图表设计师 + 正文执笔人**三作者协作组（视觉先行、有界回退、大纲总装）对阵独立读者编辑，评审阶段另由盲排员独立排序。系统在认领时自动拦截同候选跨跳自审（写作三人组均不能兼任编辑、审稿人或审计官）。

| 阶段 | 正方（建构 / 执行） | 反方（独立质疑 / 裁决） | 阶段把关重点 |
| --- | --- | --- | --- |
| **00 立项** | [立项官](prompts/roles/research_intake.md) | — | 访谈或导入 `problem.json`，锁定只读契约，选择最短入场节点 |
| **01 构思** | [方案构思者](prompts/roles/idea_proposer.md) | [查新与立项裁判](prompts/roles/novelty_critic.md) | 按问题与机制分别查新，[核对已有工作、预期贡献及验证办法](orca-plugin/research-copilot/README.md#构思与查新) |
| **02 实验** | [实验工程师](prompts/roles/experiment_coder.md) | [实验审计官](prompts/roles/experiment_critic.md) | 锁定基线与划分，重跑已知答案样例，独立复算原始日志 |
| **03 分析** | [分析工程师](prompts/roles/analysis_coder.md) | [机制质疑官](prompts/roles/analysis_critic.md) | 单变量消融与替代解释排查，裁决保留、收窄、补证或重构 |
| **04 写作** | [故事大纲作者](prompts/roles/story_architect.md) + [图表设计师](prompts/roles/figure_designer.md) + [正文执笔人](prompts/roles/paper_writer.md) | [独立读者编辑](prompts/roles/paper_editor.md) | 先写清科学问题和方法依据，再用首图与核心段落试读。编辑独立复述论证，通过后展开全文并复读 |
| **05 评审** | [独立审稿人](prompts/roles/peer_reviewer.md) | [盲排员](prompts/roles/blind_ranker.md) → [元评审主席](prompts/roles/meta_reviewer.md) | 独立初读、分层对标目标会议或期刊、三趟脱敏盲排与等级一致性检验，输出阻断问题清单与投稿判断 |
| **06 交付** | [交付整理员](prompts/roles/release_packager.md) | [一致性审计官](prompts/roles/release_auditor.md) | 整理可独立使用的完整成果包，核验论文、图表、代码和实验结果 |

### 2. 插件自动派发，流水线不断链

- 角色提交 `handoff` 后即可结束本轮，插件后台每 20 秒自动扫描未认领任务，按 `roles.json` 分配的 Agent、模型与思考深度自动派发。
- 同一分支已有空闲会话的角色优先通过 `orca agent send` 延续上下文；评审与首页试读始终新开独立会话，保持客观盲读。
- 超过 10 分钟无人认领自动重试一次，再过 10 分钟仍未认领时发送桌面通知。无需等到超时，在右侧 **科研工作台 → 待认领任务** 选择 Agent，可按需选择模型及思考深度，点击 **指定认领** 立即重新派发此任务。

### 3. 四层共享记忆 + 追加式交接账本

所有研究资产沉淀在项目根目录（`./src/`、`./manuscript/`、`./literature/`、`./logs/`），协作状态保存在 `.research/runs/agent-<id>/memory/`：

- **`problem.json`**：只读研究契约（硬约束、`non_goals`、评测协议与不可修改路径），仅经用户确认才可变更。
- **`plan.json` & `state.json`**：只反映当前待办、博弈轮次、认领会话与最新成果，不被历史噪声污染。
- **`events.jsonl`**：追加式交接与派发账本，完整记录“谁在什么证据下做了什么决定”，可在侧边栏或命令行随时回溯。
- **`lessons.jsonl`**：角色主动沉淀的可复用经验与避坑教训。

### 4. 已知答案样例 + 统一比较口径

- 实验审计官在放行全集或进入分析前，必须独立重跑贯穿**加载 → 计算/判定 → 保存 → 汇总出表**的小型已知答案样例（`src/checks/<idea_id>/`），把样本行号、分母顺序、差值方向等低级错误挡在全集训练之前。
- 所有实验与分析共享一份 `src/eval/comparisons.json`，明确谁减谁、截止点、分母和聚合顺序，表格、数据图与正文统一引用。

### 5. 去水化评审与按角色裁剪规则

- 同一投稿目标的 10 篇正式论文对照池（`venue_full`）每项研究只建立一次，后续复审与元评审强制使用 `venue_delta` 增量复核；评审以**阻断性问题清单**与 **投稿准备度（`readiness`）** 为核心，分数降为可选。
- 规则拆分为通用必读的 [STATE.md](orca-plugin/research-copilot/STATE.md) 与按阶段按需注入的 `rules/`（`intake`、`claims`、`experiments`、`writing`、`solution`）和 [SCORING.md](orca-plugin/research-copilot/SCORING.md)，避免无关长文本稀释关键约束。
- [范文引导写作](orca-plugin/research-copilot/skills/reference-guided-writing/SKILL.md) 帮助作者从真实论文学习论证和图表组织方式，主结论单独关联本研究证据。编辑只读成稿，先还原主要比较，再对照原件。
- [GoodPaperTaste](orca-plugin/research-copilot/skills/good-paper-taste/SKILL.md) 贯穿 16 个角色，从系统约束推出可检验的预测，用对照、反例和代价组织论文。盲排员只依据匿名卡片判断。
- 内置可自定义的共享技能库（`skills/`），支持在 Dashboard 中一键启停、编辑与新增，新建研究时自动快照隔离。
- [Zotero MCP](orca-plugin/research-copilot/README.md#zotero-mcp-文献来源) 可作为本机补充文献来源。到 **Dashboard → 全局设置 → 文献来源** 启用并检查连接。默认关闭，仅提供检索、条目与全文读取、BibTeX 导出。
- [PaperDraw](orca-plugin/research-copilot/skills/paperdraw/ORCA.md) 帮助故事大纲作者和图表设计师统筹首图、正文图表与附录，在成稿尺寸下比较候选并校对排版。默认沿用当前研究的角色与预算。

---

## 安装说明

### 环境要求

- **Orca Desktop**：`>= 1.4.248`（已安装并登录至少一个支持的 Agent，如 `claude`、`codex`、`antigravity`）
- **Node.js**：`>= 18`（用于研究目录内的 `state.mjs` 共享记忆命令行）
- **Python 3**（可选）：用于重新生成角色提示词，以及安装和恢复可选的左侧仪表盘入口

### 1. 下载安装包

[直接下载 ResearchCopilot.zip](https://github.com/jacazjx/AI-Research-Orchestrator/releases/latest/download/ResearchCopilot.zip) 或在 [Releases 页面](https://github.com/jacazjx/AI-Research-Orchestrator/releases) 选择版本。请下载 **ResearchCopilot.zip**，完整解压后再安装。`Source code` 是 GitHub 自动生成的源码归档。

### 2. 安装到 Orca

启动 Orca Desktop，在解压后的目录中操作。安装包已编译，无需克隆仓库、安装 Git 或自行构建。

| 系统 | 安装方式 |
|---|---|
| Windows | 双击 `Install-Windows.cmd` |
| macOS / Linux | 在解压目录打开终端，运行 `node install.mjs` |

安装程序会显示 Orca 请求的权限。核对来源和权限后输入 `y` 并回车，直接回车可取消。安装完成后，从 Orca 右侧打开 **ResearchCopilot** 或 **Dashboard**。更新时下载新版安装包并重新安装，无需先卸载。

也可以从解压目录运行 `orca plugin install ./research-copilot`，Linux 使用 `orca-ide`。如果 Orca 要求授权，请核对后执行它在本机给出的完整命令。

<details>
<summary>开发者从源码安装或使用热加载</summary>

```bash
git clone https://github.com/jacazjx/AI-Research-Orchestrator.git
cd AI-Research-Orchestrator
```

从源码目录安装：

```bash
orca plugin install ./orca-plugin/research-copilot
```

**开发热加载模式**（修改插件源码实时生效）：

```bash
orca plugin dev watch ./orca-plugin/research-copilot
```

</details>

### 3. 可选的左侧科研总览与更新恢复

默认安装在右侧提供两个面板。Windows 桌面版可以把 Dashboard 移到左侧竖栏，点击后在全屏页面打开。项目科研工作台仍在右侧，不创建额外的项目或工作区。

以下命令会修改本机 Orca 的界面文件。请在解压目录用 PowerShell 运行。源码安装时，改在仓库根目录使用 `scripts/orca_dashboard_left_patch.py`。首次安装时将 Electron 打包工具放在用户目录，日常启动不下载依赖。

```powershell
npm install --prefix "$HOME/.researchcopilot/orca-patch/tools" --ignore-scripts --save-exact @electron/asar@3.4.1
python ./research-copilot/tools/orca_dashboard_left_patch.py enable
```

第一次应用后重启 Orca。以后，插件启动时检查版本。版本变化后，如果本机 Orca 尚未就绪，插件会依次等待 1 秒、2.5 秒和 5 秒重试状态查询。确认运行版本与安装版本一致且入口丢失后，才会写入一次补丁。写入成功后，若 Orca 启动尚未超过 90 秒，插件会请求关闭并重新启动一次。5 秒内未退出时会强制关闭，未保存的操作可能中断。超过 90 秒后只更新文件，并提示保存工作后正常重启 Orca。重启前可从右侧打开 Dashboard。

原始页面按版本文件名保存在 `~/.researchcopilot/orca-patch/`。若新版界面结构不再匹配，插件会提示并保留原版，可继续使用右侧 Dashboard。入口依赖本机安装的 Python、Node.js 和已启用的插件。

```powershell
python ./research-copilot/tools/orca_dashboard_left_patch.py status    # 查看当前状态
python ./research-copilot/tools/orca_dashboard_left_patch.py disable   # 关闭自动恢复，保留左侧入口
python ./research-copilot/tools/orca_dashboard_left_patch.py revert    # 关闭自动恢复并还原本版本页面，重启生效
```

---

## 使用说明

### 第一步：准备科研项目与 Agent 分工

1. 打开 **Dashboard（科研总览）**，点击右上角 **「+ 新建科研项目」** 创建项目目录并自动注册到 Orca，或将已有项目标记为「科研项目」。
2. 点击右上角齿轮进入 **全局设置**，拖动各角色到对应的 Agent 卡片（支持为不同卡片独立配置模型与思考深度）。推荐让不同模型分别担任正方与反方，形成真正的异构交叉审视。

在 **全局设置 → 研究流程** 中选择默认流程或具体项目，点击 **「修改工作流文件」**。拖动角色调整位置，点选连线可以编辑条件或插入新角色。默认流程用于新项目，修改项目流程只影响之后启动的研究。右侧流程图用蓝线标出可选路径，按住 Shift 滚动滚轮可以左右移动。

**升级插件时**，ResearchCopilot 自动备份并替换旧工程及各次研究中的框架文件，保留任务认领、实验记录、稿件和交付结果。流程图标题显示实际安装版本，原文件保存在工程的 `.research_copilot/backups/`。详见[工程自动升级](orca-plugin/research-copilot/README.md#工程自动升级)。

### 第二步：启动立项官，锁定研究契约

1. 进入项目工作区，打开右侧 **ResearchCopilot** 面板。
2. 如需自定义阶段流转路径，可点击 **「编辑工作流」** 修改项目内的 `.research_copilot/WORKFLOW.md`。
3. 选择 **立项官（`research_intake`）** 使用的 Agent 与模型，点击 **「开始研究」**。
4. 在打开的立项对话中说明你的研究想法（如果项目根目录已有 `problem.json`，立项官会自动读取并与你快速核对），确认研究问题、硬约束、评测协议和目标期刊/会议。

### 第三步：全自主迭代与实时监控

立项官锁定 `memory/problem.json` 并交接给下游后，研究自动进入 **01–06 全自主博弈流水线**：

- **查看研究方向**：流程图上方按分支展示原问题、当前任务、约定与实测、反例和下一步。点击「只看事实」可隐藏角色判断。对已登记主比较的实验，框架在扩大投入和采纳结论前核对测量对象、指标、终点与指定对照。详见[主张与比较规则](orca-plugin/research-copilot/rules/claims.md)。
- **随时查看进展**：在侧边栏查看流程图高亮节点、当前计划、主张验证状态、交接记录和经验教训；点击「全图」可缩放浏览全部 14 个角色与并行分支。
- **直达任意角色会话**：在「角色会话」列表中点击即可切换到对应 Agent 的实时聊天窗口。
- **动态改派分工**：研究进行中可随时在项目设置页调整任意角色的 Agent/模型，修改将在下一次交接自动生效，不打断当前在途任务。
- **按需介入**：默认全程免打扰运行；仅在缺凭据/私有数据、触达硬预算或你显式开启 `checkpoints` 时，任务会进入「等你回复」状态并弹出桌面通知。

### 第四步：查看正式方案与交付成果

通过分析后，正式实现保存在 `src/final/<方案编号>/`，其中的 SOLUTION.md 仅用于解释方案。终验通过后，在侧边栏「研究成果」打开本次独立的 [成果目录](orca-plugin/research-copilot/rules/delivery.md) `deliverables/<run_id>/<打包任务ID>/`。

- 论文 PDF、可编译的 LaTeX 工程、参考文献、图表及可编辑源文件
- 正式代码、配置、环境依赖、实验结果、必要日志和复现入口
- 复现说明、文件清单及可选的同版 ZIP。已有交付和后续工作稿分开显示
- 内部交接与证据链仍保存在 `.research/runs/<run_id>/memory/events.jsonl`

### 常用研究目录命令（CLI）

在任意研究目录（`.research/runs/agent-<id>/`）下，可直接用 Node.js 检查共享记忆：

```bash
node state.mjs problem          # 查看只读研究契约与硬约束
node state.mjs plan             # 查看当前研究目标与未结束待办
node state.mjs show             # 查看当前版本号、任务与角色会话
node state.mjs events           # 查看最近 50 条交接与派发日志（加 all 查看全部）
node state.mjs lessons          # 查看沉淀的经验与教训
node state.mjs skills           # 查看本研究启用的共享技能
node state.mjs contacts <role>  # 查看指定角色的上下游联系人与会话地址
```

---

## 开发与验证

修改 `prompts/common.md` 或 `prompts/roles/*.md` 后，重新生成独立打包的角色提示词：

```bash
python scripts/gen_prompts.py
```

在 `orca-plugin/research-copilot/` 目录下运行类型检查、插件清单校验与全部自动化测试：

```bash
cd orca-plugin/research-copilot
npx tsc -p . --noEmit
node --test src/
orca plugin validate . --json
orca plugin check . --json
orca plugin test . --json
```

### 构建与发布安装包

维护者在仓库根目录运行 `python scripts/release.py`。需要 Python 3.10+、Node.js、TypeScript 编译器 `tsc` 和 Orca CLI。脚本编译插件，装入面板、角色提示、技能和运行时文件，再解压验证。产物为 `dist/ResearchCopilot.zip`。

发布新版时，更新 `orca-plugin.json` 的版本并编写 `scripts/release/vX.Y.Z.md`，提交并推送到 `main`。使用有发布权限的 Git 和 GitHub CLI 账号运行 `python scripts/release.py --publish`，脚本会构建、推送版本标签并上传安装包。首页的下载地址会跟随最新正式版。
