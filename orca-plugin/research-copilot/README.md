# ResearchCopilot（Orca 插件）

ResearchCopilot 的 Orca 插件，包含两个原生 HTML/CSS/JS 面板 + Orca worker（`src/worker.ts`）：

- **ResearchCopilot（项目科研工作台）**：右侧栏项目面板，展示并控制当前 Orca 项目中的研究运行。标题“科研工作台”右侧显示与 Orca 项目同名的项目名，下面以小字显示项目全局绝对地址。研究记录保存在项目 `.research/runs/<run_id>/`，面板只读取/操作同一份记录，关闭后重新打开不会丢失状态。
- **Dashboard（全局科研工作台）**：应用本地补丁后，从 Orca 左侧导航栏打开全屏页面，显示跨项目的统计、列表和全局设置。

## 0.15.0 在 Orca 中开展研究

### 任务无人认领时

在右侧 **科研工作台 → 待认领任务** 找到对应角色和候选，选择本工作区已启用的 Agent。可以沿用默认设置，也可以选择具体模型和该模型支持的思考深度。点击 **指定认领** 即刻启动新会话，无需等待自动重试。配置只对本任务生效。切换 Agent 时清空原模型，切换模型时清空原思考深度。其他分支与后续角色分工不变。

「已指定，等待认领」表示已发出任务。新会话实际认领后卡片消失，当前任务显示接手的 Agent。手动指定后不再自动重派该任务，10 分钟仍未认领会通知你。启动失败或等待过久可再次指定。旧会话不会被强行关闭，但不能再认领该任务。已有人认领、正在等回复或研究暂停时不显示此入口。

如果之前看到 `ENAMETOOLONG: name too long, uv_spawn`，更新后在原任务上重新指定即可。长任务说明保存在本次研究的 `memory/dispatch-prompts/` 中，仅把读取说明与文件位置传给 Orca。自动派发、手动认领和复用会话都保留完整内容。超长立项访谈单独使用本机临时文件，不放入共享研究目录。

### 研究与写作

[范文引导写作](skills/reference-guided-writing/SKILL.md) 从同领域和目标会议或期刊的论文中，选择适合当前稿件的论证方法。比如参考原文如何用相同输入排除另一种解释，先确认本研究真的固定了输入。若条件不同，就注明两次测量的差别。参考图也需要对照图注和首次引用它的正文。没有适用范文时，可直接依照研究证据写作。

写作蓝图按章节区分主要证据、机制解释和适用边界。范文记录只说明从哪里学到写法，主结果的依据来自本研究对应的发现。全文编辑先从实际成稿复述各节和决定性比较，才查看源材料与写作笔记。读者找不到已有的条件或对照时退修稿件，收窄后仍无法回答核心问题才回到分析。同行和元评审分别判断科研价值与可读性。详见[写作规则](rules/writing.md)。

这项能力参考 [PaperSpine V6 的范文学习方法](https://github.com/WUBING2023/PaperSpine/tree/main/paperspine5/core/01_PaperSpine4/src/skill-editions/paper-spine-followwriting)，由 ResearchCopilot 独立实现。没有引入其运行环境、服务或工作流。原有 16 个角色、资料授权范围和人工确认设置保持不变。

写作阶段先试写引言和方法的核心论证。独立编辑从稿件中复述研究贡献与关键设计的依据。若只能复述排名或操作步骤，先重构论证再继续。详见[写作规则](rules/writing.md)。

角色需要技能时，先查本次研究的推荐技能与启用清单。遇到同名或用途相同的宿主平台技能，优先使用研究目录中的版本。只有缺少相应能力或用户明确指定时，才选用宿主平台技能。独立初读角色先提交判断，盲排员始终只读匿名材料。

插件升级后会自动替换本机旧工程中的框架文件。研究流程图标题显示实际安装版本和角色数。新版本保留旧任务的认领关系、实验记录和交付物。详见[工程自动升级](#工程自动升级)。

工作台暂时无法读取完整详情时，会从磁盘读取当前计划、任务和研究方向。如果两次读取都失败，面板会标明正在显示上次成功读取的记录，并保留当时的更新时间。下次刷新成功后自动恢复完整视图。

立项后，右侧「研究方向」按分支列出原问题、当前任务、已有读数与对照。用「只看事实」隐藏判断，展开「依据与范围」查看记录位置。研究中出现负结果和实测对象不符时，面板会区分这两种情况。日常修正由角色自主处理，用户不需要守着面板。

立项官从明确的测量约定提取 [protocol.target](rules/intake.md)。程序会核对登记的测量对象、指标、截止点与指定对照，并把短程读数和正式复验一起交分析。程序按比较文件的字段值核对，实际执行是否符合记录仍由角色查原件。没有明确测量标准的研究沿用问题、对照和反例。升级不会补造旧运行中没有的判断。

1. 打开 Dashboard 的「全局设置 → 研究流程」，选择全局默认流程或具体科研项目，点击「修改工作流文件」。也可以在项目右侧点击「编辑工作流」查看或修改项目中的 `.research_copilot/WORKFLOW.md`。[默认工作流](WORKFLOW.md)定义交接路径，[共享记忆规范](STATE.md)定义如何认领任务、记录证据和处理分支。项目升级时保留自定义职责和连线，原文件另存备份。协作图须按默认模板一行写一条箭头。
2. 选择负责立项官（`research_intake`）的 Agent，点击「开始研究」。插件只打开前置立项官；它一次性与你确认研究目标、硬约束与只读契约 `memory/problem.json`，单向投入自主流水线后即退场，不再接收下游回环。
3. 内置流程包含 1 个前置立项官、6 个科研阶段（其中 04 写作阶段为「故事大纲作者 + 图表设计师 + 正文执笔人」三作者协作组对阵独立读者编辑）与 1 个独立盲排员（共 16 个角色），共享项目根目录下的公共工作区（`./src/`、`./manuscript/`、`./literature/`、`./logs/`），在 `.research/runs/<id>/` 中通过“正方建构 ⚔️ 反方质疑与放行”持续自主迭代直到 `release_auditor` 完成最终交付。
4. 右侧研究流程图用蓝线和光点标出当前角色的可选路径。鼠标指向流程图时，按住 Shift 滚动滚轮可以左右移动。面板列出研究契约与红线、各分支任务、阶段内博弈轮次、认领会话、待答问题和交付物。页面刷新只读取状态，暂停或取消时还需由执行者停止在途计算。

| 阶段 | 正方（建构 / 执行） | 反方（博弈 / 裁决） | 数量 |
| --- | --- | --- | --- |
| 00 立项 | [立项官](../../prompts/roles/research_intake.md)（Antigravity，单向入口不回环） | — | 1 |
| 01 构思 | [方案构思者](../../prompts/roles/idea_proposer.md)（Antigravity） | [查新与立项裁判](../../prompts/roles/novelty_critic.md)（Codex） | 2 |
| 02 实验 | [实验工程师](../../prompts/roles/experiment_coder.md)（Claude） | [实验审计官](../../prompts/roles/experiment_critic.md)（Codex） | 2 |
| 03 分析 | [分析工程师](../../prompts/roles/analysis_coder.md)（Claude） | [机制质疑官](../../prompts/roles/analysis_critic.md)（Codex） | 2 |
| 04 写作 | [故事大纲作者](../../prompts/roles/story_architect.md)（Gemini Carbon）+ [图表设计师](../../prompts/roles/figure_designer.md)（Gemini Neon）+ [正文执笔人](../../prompts/roles/paper_writer.md)（Gemini Helium） | [独立读者编辑](../../prompts/roles/paper_editor.md)（Codex GPT-6.3-Astra） | 4 |
| 05 评审 | [独立审稿人](../../prompts/roles/peer_reviewer.md)（Codex） | [盲排员](../../prompts/roles/blind_ranker.md)（Claude）→ [元评审主席](../../prompts/roles/meta_reviewer.md)（Antigravity） | 3 |
| 06 交付 | [交付整理员](../../prompts/roles/release_packager.md)（Claude） | [一致性审计官](../../prompts/roles/release_auditor.md)（Codex） | 2 |

全局设置中的角色分工支持单击查看角色说明，拖动仍可改派。项目设置按项目工作流列出可改派的角色。

开发版读取仓库 `prompts/common.md` 与 `prompts/roles/*.md`。每次修改后在仓库根目录运行 `python scripts/gen_prompts.py` 更新独立安装使用的 `role-prompts.json`。新建和升级研究时，插件写入本次研究使用的提示词副本。

每次任务的交付入口为 `artifacts/<task_id>/result.json`。在设置页选择角色，展开「查看 result.json 格式」可看到具体字段与类型。角色说明同时列出附件路径、内容格式及可以咨询的角色。正式交接仍按工作流中的箭头进行。

角色的沟通对象由 WORKFLOW.md 自动生成。箭头两端可以互相咨询，正式交接只能沿箭头方向进行。非相邻角色通过共享材料了解结果。Dashboard 的流程图可切换全局默认流程与本地科研项目。每次新建研究时保存一份副本，后续修改不会改变已启动的研究。

### 研究探索树

工作台「研究方向」下方按候选显示「研究探索树」。展开「困难与解决办法」查看同一困难有哪些尝试、哪些尚待验证。展开候选可追溯原始预测、实测、判断、复验条件及记录路径。蓝色标出当前任务。多来源方案在第一条已记录的父方案下展示，详情列出其他来源。切换「只看事实」可隐藏解释和裁决。

- 先从原始观察定位影响目标的困难，再选择能区分解释的低成本验证。实验复核可以继续、暂存、重构或关闭。暂存时记录重启条件，其他分支继续工作。关闭限于经过复核的正式负结果。阶段轮次限制仍然有效，轮次用尽不代表假设被推翻。
- 构思、实验、分析阶段自动获得与当前方案、父方案、相同机制和相近问题相关的记录。方案用已有名称登记，重试同一机制需解释变化。系统按登记的名称匹配，别名和实质等价由构思与查新角色核对。
- 工程调优留在原候选下，实验前的预测随交接保存。分析时对照原预测与观测，明确哪些解释需要撤回。阶段结果可单独查阅，独立初读和盲排不注入探索记录。

研究目录运行 `node state.mjs exploration` 查看所有记录。格式见[主张规则](rules/claims.md)。记录由已有交接历史生成，不回填升级前没有登记的预测。方法参考 [AgentTeams4Eng](https://github.com/zxy239/AgentTeams4Eng) 的探索树、研究方向管理与经验检索，保留 ResearchCopilot 的 16 个角色，无新增服务或运行依赖。

### 构思与查新

构思者先核对旧论文中的困难是否仍影响当前目标，再从已有发现推导候选，区分原文证据和自己的猜想。查新裁判独立追查同一问题的后续解法，也按机制和旧称检索相邻领域。若多篇论文各有一部分，先判断直接组合能否解决问题。保留有意义的范围、解释或证据增量。

正式放行时，框架按候选传递[原文位置、重合处、预期增量、意义与区分办法](rules/claims.md)。在研究工作台的「研究方向」里查看预期，展开「依据与范围」对照原文线索和实际结果。预期与实测分开显示。点击「只看事实」隐藏判断。字段检查验证交接材料是否齐全，文献与科学判断由研究角色核实。

构思与查新方法参考 [InsightPro 论文](https://arxiv.org/abs/2611.40962)。仅用已有获准文献来源，未接入该项目的服务或打包其数据、代码及提示词。

### Zotero MCP 文献来源

在 **Dashboard → 全局设置 → 文献来源** 打开 Zotero MCP，点击「检查连接」。开关默认关闭，所有本机工程共用。检查只报告连接结果，文献库内容不会展示在设置页。关闭后不再发起新查询。已进入 Agent 会话的内容不会随之删除。

使用本机 [zotero-mcp-server](https://github.com/54yyyu/zotero-mcp) 的标准输入输出接口。先安装 Zotero 并同步本地文献库。使用 uv 的用户可运行 `uv tool install zotero-mcp-server`。插件查找用户目录下的 `.local/bin/zotero-mcp` 或 PATH 中的命令，也可用环境变量 `RESEARCH_COPILOT_ZOTERO_BIN` 指定可执行文件。若无法读取本地数据库，请打开 Zotero 并检查本地 API 设置。插件不安装服务，不托管 API 密钥。

设置保存在 `~/.researchcopilot/zotero.json`，只保存启用状态。新派发的文献相关任务会得到查询说明，已认领的任务也可按 [研究目录命令](STATE.md#可选文献来源) 使用。研究角色可以搜索、读条目和可用全文、取 BibTeX。检索结果会进入对应 Agent 的上下文，请只在允许使用该资料的环境中开启。盲排和独立初读保持隔离。

### 工程自动升级

启动时检查 Orca 登记的本机项目和工作区，打开工程、派发前再次检查。插件按 `orca-plugin.json` 的版本，分别更新工程的 `.research_copilot/WORKFLOW.md` 和各次研究目录内的工作流、运行脚本、规则、角色、提示词与技能。已完成的研究一同升级，但不会重新执行。已有角色保留原分工，新增角色使用当前项目设置。新版画布标有 `%% rc-workflow 2`，以区分主动删除角色和早期版本缺少角色。

工程和每次研究的 `framework-version.json` 记录安装版本及可用的备份位置。没有版本标记的共享记忆工程首次升级时补记。同版跳过，高版本不降级。备份位于 `.research_copilot/backups/project/` 和 `.research_copilot/backups/<run_id>/`。插件先准备新文件，再替换旧副本，写入时报错会撤回本次替换。升级期间不改动 `memory/`、`artifacts/`、实验日志、稿件和交付物。没有共享记忆运行脚本的早期 Python 结果保持原样。

### 编辑工作流

拖动角色可以调整位置。选中角色后点击「连接到…」，再点目标角色即可连线。点击已有连线可以编辑交接条件、删除连线或插入新角色。新角色需要填写名称和职责。删除角色会移除相关连线，保存前请把路径接通。立项官和一致性审计官分别负责入口和最终交付，必须保留。内置角色原有的证据和评审要求仍然适用。

保存全局默认流程会写入 `~/.researchcopilot/WORKFLOW.md`，新项目会复制这份文件。选择具体项目则写入该项目的 `.research_copilot/WORKFLOW.md`。保存会重建 Mermaid 协作图，保留图外文字。图中的 `%% rc-nodes` 注释记录角色位置和自定义职责，手动编辑时请保留。

在研究目录运行 `node state.mjs contacts experiment_critic` 可查看实验审计官的联系人、方向和已登记的 Orca 窗口。角色认领时更新 `state.json` 的 `role_sessions`，并行候选分别登记。空列表表示尚未登记窗口。角色文件中的 `{{workflow.contacts}}` 和 `{{workflow.handoffs}}` 由插件在展示和创建研究时展开，无需手动维护名单。

每项研究使用独立的 `.research/runs/agent-<id>/memory/`。在本次研究目录中使用 Node.js 18 或更新版本读取记忆。

| 文件 | 用途 | 查看命令 |
| --- | --- | --- |
| `problem.json` | 结构化研究契约（硬约束、`non_goals`、渐进锁定协议与 `immutable_paths`、验收与投稿目标），对下游只读 | `node state.mjs problem` |
| `plan.json` | 当前一句话 `research_goal`、确认节点、轮次上限和未结束任务的 `steps`。作废内容直接移除 | `node state.mjs plan` |
| `state.json` | 当前状态、博弈轮次、认领会话、未解决问题和有效成果位置 | `node state.mjs show` |
| `lessons.jsonl` | 经验与教训。只有角色主动提交 learn 时追加 | `node state.mjs lessons` |

当前计划将研究目标和眼前的任务分开显示。首次用 `brief` 记录研究目标、约束和成功标准。每次交接都带上目标和本任务的要求。只有用户明确同意改题后，才用 `plan` 或 `answer` 提交新的 `research_goal` 和 `user_confirmed: true`。完成时保留目标，取消整项研究时清空目标。

启用 `grill-me` 时，插件只将访谈正文和使用指南发给首次启动的 `t0` Agent，不写入研究的共享技能目录。补发、恢复任务或回退到提取局限角色时都不会重新分发。首个 Agent 先查看已有材料，再分轮确认研究方向、动机、benchmark、基线、成功标准、目标期刊或会议、资源与研究边界。研究者确认后，入口角色把有效摘要写入 `research_goal`。后续角色接手时不重复访谈。

除盲排员外，各角色可在研究目录运行 `node state.mjs skills` 查看已启用的技能和文件位置。Codex、Claude 和 Antigravity（agy）都可以直接按 UTF-8 读取研究目录下的 `skills/<id>/SKILL.md`。技能随研究保存，后续修改技能库只影响新研究。

**正式方案** 在写作放行时生成，路径为 `src/final/<方案编号>/`，保留实际实现、配置和方案说明。候选版本和旧论文的正式版继续保留。侧边栏的「当前计划」优先显示待确认问题和当前任务，点击正式方案可打开 SOLUTION.md。

新版研究在 [STATE.md](STATE.md) 中定义主张、简化对照、反证条件与价值裁决。侧边栏随任务展示每条主张的证据与处理结果。实现错误与科学方案分开计轮；仅已放行稿的局部勘误可经独立编辑确认后重新打包。旧研究升级后使用新版脚本和迁移后的流程。

同行评审和元评审遵循 [论文评分规范](SCORING.md) 的分层机制：已确认 `review_target` 的首次正式评审使用 `venue_full`（目标会议或期刊至少 10 篇跨年正式论文，同方向优先，不足时同场所其他方向补足）；同目标场所修稿复审或元评审仲裁可使用 `venue_delta` 复核并校准已有 `venue_full` 样本池；未定投稿场所或内部报告可使用 `general` 通用 1–5 模拟量表。先各自提交 `first_read`，再写 `comparison.json` 并提交 `compare`，再写带六项诊断分、总评及置信度的 `result.json`。

同行评审在 `review.md` 与 `result.json` 中单独报告可读性。评审者检查叙事、语言、符号与图表，在 `issues.csv` 标出阅读障碍的原文位置、影响、修改建议和复读标准。逐条回应和修订沿用同一编号，独立评审者重读修订稿后再判断问题是否解决。

计划和状态都不保留历史版本。

## 项目面板

「当前状态 → 角色会话」按候选列出 Agent 图标、名称、模型与会话编号。点击整行可以回到当前工作区中的原会话。切换只定位已有窗口，不发送消息，也不新建或恢复会话。已关闭的窗口显示为不可用。

右侧面板每次刷新都会核对当前任务对应的 Orca 会话。Agent 本轮结束但任务还没有交接时，流程图停止流动，任务显示「Agent 已停止」。如果需要继续，点击「当前状态 → 角色会话」中的原会话并发送继续指令。等待输入、会话断开和状态未知会分别显示。面板不会自动重启 Agent、解除任务认领或改写研究记录。

会话信息来自本机 Orca 附带的运行时客户端。聊天模型取自该会话的当前选项，最多缓存 30 秒。终端没有报告模型时显示「模型未报告」。这些值不从角色默认配置推测。此功能依赖 Orca 桌面客户端的内部接口，版本变更时可能需要适配。

- 启动后，研究选择框旁的「＋ 新研究」可以重新打开启动卡片。项目面板和 Dashboard 只列出 0.3 的共享记忆研究。旧版 Python 运行和结果留在原目录，不参与统计或改派。
- 「研究流程」按本次研究的 WORKFLOW.md 从左向右展示。实线表示推进，虚线表示反馈。活动节点的指示灯明暗交替，蓝色光点标记可选路径。检测到相邻步骤交接时，亮点沿连线移动，视图平滑跟随。等待回复和暂停时停止流动。
- 点「全图」查看研究目标、前置立项官、12 个博弈角色、独立盲排员、交付成果和全部连线。可以拖动画布、缩放或点击节点定位。点「跟随」恢复跟踪。并行时高亮所有当前任务，点击对应角色按钮进行定位。系统启用减少动态效果时保留静态高亮。
- 设置页使用 Agent 卡片。支持单选、多选、框选、拖动改派和齿轮设置模型与思考深度。研究开始前保存项目默认分工，开始后更新当前研究的 roles.json，下次交接生效。拖回「按需选择」可清除指定分工。只有未分配角色的 Agent 卡片右上角显示删除按钮。删除卡片不卸载 Agent，也不打断会话。
- **投稿进度跟踪（项目内设置）**：跟踪本项目的**投稿全生命周期**（与研究运行进度无关）：准备中 → 初稿完成 → 已投稿 → 审稿中 → 修回 → 已录用 → 已发表，可标记“被拒”并重新开始或清除记录；点击阶段节点即保存，另可填写投稿目标（期刊/会议）、稿件标题与备注。记录（含阶段历史）保存在插件存储中，Dashboard 只读取并展示汇总统计。是否在侧边栏主页面显示该卡片由设置页的“面板显示”开关决定（默认显示，设置保存在 `localStorage`）。

## Dashboard 功能

- **全屏宽版布局**：Dashboard 是左侧导航栏打开的全屏全局页面，宽屏自适应（顶部标题栏与“新建科研项目”按钮、宽屏多列卡片网格、窄屏自动降为单列）。
- **顶部仪表盘（只读统计）**：页面顶部展示统计卡片——项目总数（科研/其他）、科研项目、研究运行总数、活跃运行（运行中/等待审批/已暂停）、已完成（失败/已取消）、投稿中、已录用/发表；以及只读的“研究阶段分布”和“投稿进度分布”进度条。Dashboard 只做统计展示，投稿进度在右侧栏项目面板中设置。
- **新建科研项目（弹窗）**：点击页面顶部主按钮“+ 新建科研项目”打开弹窗选择项目文件夹：可点击“浏览文件夹…”拉起系统文件选择器（Windows 使用系统文件夹对话框，macOS 使用 Finder 选择器，Linux 使用 zenity/kdialog），也可直接输入或粘贴路径。项目名称可选：**留空时直接使用所选文件夹并以文件夹名作为项目名**；填写名称时在所选文件夹内创建同名子文件夹作为项目目录。目标目录必须为空或尚未创建。插件写入默认工作流，通过 `orca repo add --kind folder` 注册为文件夹/工作区项目并自动标记为科研项目。支持 Esc / 点击遮罩关闭，输入框按 Enter 直接创建。
- **科研项目列表与自定义分组**：通过 `project.list` / `workspace.list` 列出所有 Orca 项目，科研项目卡片按分组展示，名称、全局路径、类型（Git/文件夹）、运行数量、最新运行状态与投稿阶段徽章。第一组固定为 **“运行中”**（带“自动”标记）：只要项目存在活跃运行（运行中 / 等待审批 / 正在取消）就自动归入该组，运行结束后自动回到原分组。其余项目由用户自定义分组：点击“+ 新建分组”创建分组名称，分组标题右侧可重命名或删除（两步确认，删除后项目移至“未分组”）；卡片可拖到其他分组，也可通过卡片右侧的分组下拉菜单将项目移到自定义分组或“未分组”。分组仅用于 Dashboard 归类显示，不移动磁盘文件夹。
- **拖动排序、跨组拖动与分组内置顶**：项目卡片支持按住拖动：在同一分组内拖动可调整顺序（显示高亮插入位置线），拖到其他分组（自定义分组或“未分组”）的卡片或空白区域即可把项目移动到该分组，松手后自动保存；卡片右上角图钉按钮在本组内置顶/取消置顶（置顶卡片带金色边框与“已置顶”徽章并排在本组最前）。**置顶只在每个分组内生效，不同分组互不影响**；“运行中”为自动分组，其中的卡片不可拖动、也不接收拖入。排序、分组、分组内置顶、成员归属与归档状态保存在插件存储 `projectLayout` 中。
- **项目归档**：卡片右上角归档按钮可将项目移入“已归档项目”折叠分区（归档卡片不可拖动、不参与运行中自动分组与统计计数，仍可点击打开项目）；在归档分区点击“恢复”即可还原到原分组/运行中分组。
- **动效与动画**：首次加载与切换视图时统计卡片、分组与项目卡片依次交错淡入，进度条从左展开，运行中分组的指示点带脉冲效果；卡片/按钮悬停轻微上浮并高亮边框；置顶图钉回弹、拖动落位卡片弹出提示；弹窗带遮罩淡入与弹入动画；支持系统 `prefers-reduced-motion`（减少动态效果时自动关闭动画）。
- **项目标签**：卡片右侧可切换“科研项目”/“其他项目”（再次点击当前标签可清除）。只有标记为“科研项目”或在 Dashboard 中新建的科研项目会正常显示在“科研项目”分区；其余项目以折叠形式放在页面最下方“其他项目”。
- **打开项目**：点击项目卡片调用 `workspace.open` 进入正常 Orca 项目页面（不再只是切换插件内容）。
- **投稿进度分布（只读）**：仪表盘汇总所有科研项目的投稿阶段分布、投稿中 / 已录用发表 / 被拒数量，并提示在各项目的右侧栏面板中设置投稿进度。
- **全局设置**：顶部齿轮按钮切换 Dashboard 与全局设置页，包含：
  - **页面个性化**：Dashboard 页面背景色（预设色板 + 自定义取色 + 跟随 Orca 主题）、强调色（预设 + 自定义 + 跟随主题）、卡片不透明度（45%–100%），修改立即预览并保存到 `~/.researchcopilot/personalization.json`（可用 `RESEARCH_COPILOT_PERSONALIZATION` 覆盖），可一键恢复默认外观。
  - **跨代理分工（Agent 卡片 + 每卡模型）**：沿用原有按 Agent 卡片拖动 Role 的方式，并支持单击选中、Ctrl/⌘ 增选、Shift 按顺序范围选择、在卡片空白处按住鼠标拖动框选，以及拖动任意已选角色批量改派/修改全局默认；卡片区顶部“＋ 添加 Agent”按钮在浮动窗口中选择 Agent，按 Orca `agent installed` 规则读取可用 Agent 列表（当前项目传入 `--worktree path:<project>`，全局设置读取宿主目录），可重复添加相同 Agent 卡片；每张 Agent 卡片左上角有设置按钮，点击后弹出浮动设置窗口，可从按 Orca `agent models` 规则读取的该 Agent 模型列表中选择本卡片使用的模型（或 Agent 默认模型），并在下方进度条中选择思考深度（模型无思考深度选项时显示提示）；把 Role 拖到卡片即使用该卡片的 Agent + 模型，重复添加同一 Agent 并设置不同模型即可让不同角色使用不同模型。优先级为：**项目内改派 > Dashboard 全局设置 > 问题包默认**。全局设置保存在 `~/.researchcopilot/global-agents.json`（可用 `RESEARCH_COPILOT_GLOBAL_AGENTS` 覆盖），Python 引擎在派发每个任务时读取并合并，因此已有项目也会生效（除非该项目内已改派）。支持“恢复全局默认”。

首页在首屏显示核心统计、待处理事项、研究及投稿阶段分布。待处理按审批、失败、暂停排序；点击进入项目，不会在全局面板直接批准或重启。窄栏时统计卡和面板自动换行。

新项目在右侧面板点击「开始研究」后创建研究记录。

## 研究成果

完成的研究在侧边栏顶部显示成果目录、论文 PDF、LaTeX 源稿、图表源文件、代码目录、实验结果和复现说明。点击流程图的交付节点可以回到成果区。已提供 ZIP 的版本可以定位压缩包。打包和终验会分别核对实际文件，详见[交付规则](rules/delivery.md)。

每次打包使用 `deliverables/<run_id>/<打包任务ID>/`。历史研究可将原验收包解到同一结构下的终验任务 ID 目录，按交付规则补充 delivery.json。另存的后续稿可以放在同一运行的 working/ 下并提供同格式索引，面板单独标注为未复审。历史状态、审计凭证和论文原稿不会被面板改写。

## 共享技能池

新增、修改或移除内置技能前，先读[技能维护规范](skills/CONTRIBUTING.md)。

在 Dashboard 点齿轮进入 **全局设置 → 技能管理**：可以查看来源和版本、新增或编辑 Markdown、
启用、停用、移除，并从已移除列表恢复。此处写入本机技能库，不修改安装包里的内置文件。
移除可逆；恢复时沿用原启用状态。新增 ID 已存在时不会覆盖原技能。

插件在 `skills/index.json` 登记 23 项内置技能。其中 `grill-me` 仅首个 Agent 可用，其余 22 项启用后由各角色共享。关闭 `grill-me` 后，新研究仍可通过入口角色的基本问题确认目标。

| 任务 | 可选技能 | 预期产出 |
| --- | --- | --- |
| 明确研究者要做什么，哪些条件不能变 | `grill-me` | 研究者确认的目标与边界 |
| 从系统问题到论文主线 | [good-paper-taste](skills/good-paper-taste/SKILL.md) | 最强替代解释、值得继续的关键比较、读者能带走的发现，以及全文的问题主线、篇幅重点、结果限定、讨论深度、图型、术语与期刊格式 |
| 把宽泛方向变成可执行研究 | `clarify-research-idea` | 任务、假设、验证方法和框架草案 |
| 判断候选的贡献能否成立 | `research-novelty-positioning` | 最强反例、差异定位与保留或修改建议 |
| 精修已有文字中的重复辩解 | `anti-defensive-writing` | 保留证据边界的精简稿或修订建议 |

全文编辑与同行各自先读成稿并提交 `first_read`，再对照作者说明与证据。退修时用 `fix` 写出具体误读和复读通过条件，下一版编辑按原问题核对正文。示例见[写作规则](rules/writing.md)。代码检查交接顺序、版本和必填项，论文的实际论证仍由读者结合原始材料判断。版本升级时，框架脚本、提示词和技能的原始副本会移入工程备份目录。

内置的 GoodPaperTaste 1.6.0 由 ResearchCopilot 独立编写。启用后，新研究中每个角色都会收到与职责对应的系统问题。立项和查新确认最终目标与瓶颈，实验和分析把竞争解释变成可核查的预测，写作和评审检验读者能否理解方法、反例与适用条件，交付时复核关键证据。自定义角色使用通用问题。判断写入原有产物。盲排员只收到不含项目线索的通用判断要求，不能读取技能文件或其他研究材料。停用后不分发该技能。

写作从两个或三个有不同发现的故事开始。编辑选定后，作者只交试读首页和实测图、机制图或推导。编辑提交独立阅读感受后，可交回修改、扩写或退回分析。完整流程和结果字段见 [STATE.md](STATE.md#写作与首页试读)。正式图由可编辑源导出，生图只探索构图，不能替代实验数据。

论文任务按产出选择技能。

| 任务 | 技能 | 交付依据 |
| --- | --- | --- |
| 学习范文怎样说服读者 | `reference-guided-writing` | 还原具体段落或图表的推理，判断哪些条件能迁移，核实修改后的稿件 |
| 组织整稿、跨章节修订 | `paper-writing` | 主张、原始证据、方法和结论相互对应。单段改写可用 `manuscript-writing` |
| 模拟评审、自查整篇论证 | `paper-review` | 按严重性排序的问题和解决条件。逐条回应与承诺核对使用 `revision-closure` |
| 定位具体阅读障碍 | `writing-quality-check` | 位置、可能误读、修改建议与复读问题 |
| 缺引与 BibTeX | `latex-citation-curator` | 分别记录书目字段和原文支持程度。通用数值与事实核对使用 `evidence-audit` |
| 全文图表规划与校对 | [PaperDraw](skills/paperdraw/ORCA.md) | 统筹首图、正文和附录，比较候选，检查印刷尺寸及整页排版 |
| 概念图与机制示意 | [paper-architecture-diagram](skills/paper-architecture-diagram/ORCA.md) | 生图构思、可编辑 PPTX、论文用 PDF/SVG，保持原构图简洁 |
| 数据图表和图注 | `paper-figures-tables` | 可编辑来源、数值口径、成稿尺寸和版面检查 |
| 判断规则的适用条件 | `paper-policy` | 来源、版本、稿件阶段、现有证据和人工待确认项 |

技能管理中可展开「配套文件」查看每个内置技能的文件清单。新研究保留所选共享技能的入口、参考资料、规则、示例与脚本。编辑内置技能覆盖入口正文，仍保留其登记的附件。停用后整包不进入新研究。选用技能时先读该目录的 `ORCA.md`（如有），再读 `SKILL.md` 和本次所需的原始资料。

- `paper-writing`、`paper-review` 和 `paper-policy` 保留 DELONG-L 的原目录及 MIT 声明。规则脚本的依赖见 requirements-policy.txt。同级技能若被停用，依赖它的检查应如实标注缺口。
- `latex-citation-curator` 含字段核验、评分、中文检索说明与原工具。没有运行校验器时不能报告自动验证通过。该技能、`clarify-research-idea` 和 `research-novelty-positioning` 来自用户本地目录，未见单独的再分发许可。对外发布前需先确认许可。
- `writing-quality-check` 含 Cheng-I Wu 的完整写作质量清单及缩写检查工具，遵循 [CC BY-NC 4.0](https://creativecommons.org/licenses/by-nc/4.0/)，限非商业使用。`paper-figures-tables` 中的中英文指南来自 Zhuang Liu，遵循 CC BY 4.0。六幅引自其他论文的图保留上游链接，示例页所需的 cvpr.sty 从官方模板取得。
- `grill-me` 的原始入口、访谈方法和说明在 upstream/ 下。`anti-defensive-writing` 保留 Kiterlin 的原文和三个示例。两者附 MIT 许可。

检索新文献 → `literature-discovery`；拿已找到的论文核对机制 → `literature-comparison`。
从现有观测估计效应和不确定性 → `statistical-analysis`；核对目标 venue 的官方要求 →
`submission-preflight`。项目专属的指标或规则不写入内置通用技能。
整理已有成果的复现材料 → `reproducibility-handoff`；架构图、方法流程图和机制示意图 → `paper-architecture-diagram`。

早期目录沿用原来的技能 ID。以下文件可直接查阅。

- [manuscript-writing](skills/manuscript-writing/SKILL.md) 收录 Zhuang Liu 的[完整英文写作指南](skills/manuscript-writing/README.md)与[中文原版](skills/manuscript-writing/README_CN.md)。入口只补充技能头，保留原章节、示例和 LaTeX 命令。许可为 CC BY 4.0。
- [literature-discovery](skills/literature-discovery/SKILL.md) 保留 Google DeepMind 的 OpenAlex 说明、实体索引、命令工具及 uv 和 credentials 前置说明（Apache 2.0）。[statistical-analysis](skills/statistical-analysis/SKILL.md) 保留 K-Dense 的统计分析技能、五份参考资料及假设检查脚本（MIT）。
- [reproducibility-handoff](skills/reproducibility-handoff/SKILL.md) 收录 Orchestra Research 的三个 ARA 子技能（MIT）和 Yuan1z 的 nature-data（Apache 2.0）。[revision-closure](skills/revision-closure/SKILL.md) 与 [submission-preflight](skills/submission-preflight/SKILL.md) 保留项目原有用法，附上 DELONG-L 对应的完整参考资料（MIT）。
- [PaperDraw v1.1](https://github.com/xzx34/PaperDraw/tree/v1.1) 来自 xzx34，遵循 Apache 2.0，TrustGen 参考图和字体的许可见[适配说明](skills/paperdraw/ORCA.md)。默认由现有角色选稿，不额外调用外部模型。新研究不会自动安装 Python 依赖。
- [paper-architecture-diagram](skills/paper-architecture-diagram/SKILL.md) 采用 plbbl 的完整说明。因上游明确将图像排除在 MIT 许可之外，[参考图索引](skills/paper-architecture-diagram/references/README.md)与[示例索引](skills/paper-architecture-diagram/examples/README.md)链接到上游素材，需要联网查看。

添加技能：创建 `skills/<id>/SKILL.md`，在索引填入
`id`、`title`、`description`、`version`、`path`、`source`、`license`。
路径必须是 `<id>/SKILL.md`，同一 ID 只能出现一次。先审查第三方内容与许可证，
附属文件逐项登记在 `resources` 中，路径相对该技能目录。创建研究不执行脚本、不自动联网更新，
技能也不会增加宿主权限或改变研究问题与角色输出契约。

新研究把启用的技能清单与 Markdown 正文保存到 `.research/runs/<run_id>/skills/`，包括用户的自定义修改。
修改插件目录只影响之后新建的运行，旧运行不会回读新版；已有且没有技能快照的运行也不会被自动补装。
有必要时 CLI 可明确设置 `RESEARCH_COPILOT_SKILL_POOL` 指向已审查的兼容内置目录，
用 `RESEARCH_COPILOT_SKILL_LIBRARY` 指定本机用户技能库文件。

## 权限（capabilities）

- `workspace:read`：读取项目/工作区、定位当前项目、订阅工作区变化
- `workspace:write`：在 Orca 中打开项目工作区（`workspace.open`）
- `terminal:send`：在 Orca 终端启动 `python -m research_copilot run`
- `agent:launch`：按 Orca 用户的 Chat | CLI 设置打开新对话（聊天窗口或终端），支持选择 Agent、模型与思考深度（`--model` / `--effort`），并发送工作流和协作说明
- `settings:own`：配置 Python 命令与 CLI 模块名（默认 `python` / `research_copilot`）
- `storage:own`：保存项目标签等插件数据
- `notifications:show`

## 开发和验证

```bash
cd orca-plugin/research-copilot
orca plugin validate . --json
orca plugin test . --json
orca plugin check . --json
npx tsc -p . --noEmit

# 实时截图
orca plugin shot local.research-copilot --panel research-copilot --out panel.png --json
orca plugin shot local.research-copilot --panel dashboard --out dashboard.png --json
```

- `orca plugin test` 运行 `src/worker.test.ts`（读取 `.research` 与问题包、读取 Orca 项目名、通过 Python CLI 执行 pause/resume/reassign、向任意项目创建运行、启动终端、项目列表/标签/投稿进度、排序与分组内置顶、自定义分组与组成员校验、项目归档、创建空问题包模板与就绪检测、启动 Agent 填写问题包、工作区初始化、复制示例问题包、项目文件夹选择器接口、打开项目工作区、全局分工与项目优先级、页面个性化设置的校验/持久化/重置）。
- 创建科研项目时写入工作流文件、README 和 .gitignore。

## 加载到 Orca

直接使用请[下载预编译安装包](https://github.com/jacazjx/AI-Research-Orchestrator/releases/latest/download/ResearchCopilot.zip)。解压后，Windows 用户双击 `Install-Windows.cmd`，macOS 和 Linux 用户运行 `node install.mjs`。以下命令供使用源码的开发者参考。

```bash
# 开发调试（每次保存自动重载）
orca plugin dev watch ./orca-plugin/research-copilot

# 或安装
orca plugin install ./orca-plugin/research-copilot
```

Orca 默认将两个面板放在右侧。可按[仓库安装说明](../../README.md#安装说明)把 Dashboard 移至左侧竖栏，项目工作台仍在右侧。此方式直接修改本机安装文件，入口与全屏视图共用插件原有页面，不会注册额外的项目。

Windows 用户可用 `python scripts/orca_dashboard_left_patch.py enable` 开启更新恢复。插件启动时短暂显示检查状态，普通启动不写安装文件。升级后检测到入口丢失时才恢复。成功后先记录已处理版本，再在启动的前 90 秒内重启一次。等待 5 秒仍未关闭时会强制退出，可能中断未保存的工作。结构不匹配时保留原文件并提示。运行 `disable` 停用自动恢复，`revert` 同时还原当前版本。无需系统启动项或常驻进程。

## 命令行配置

使用 `research-copilot` 或 `python -m research_copilot` 运行 Python CLI。环境变量统一使用 `RESEARCH_COPILOT_*`，工作区文件交接使用 `.research-copilot-handoff.json`。
