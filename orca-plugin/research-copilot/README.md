# ResearchCopilot（Orca 插件）

ResearchCopilot 的 Orca 插件，包含两个原生 HTML/CSS/JS 面板 + Orca worker（`src/worker.ts`）：

- **ResearchCopilot（项目科研工作台）**：右侧栏项目面板，展示并控制当前 Orca 项目中的研究运行。标题“科研工作台”右侧显示与 Orca 项目同名的项目名，下面以小字显示项目全局绝对地址。研究记录保存在项目 `.research/runs/<run_id>/`，面板只读取/操作同一份记录，关闭后重新打开不会丢失状态。
- **Dashboard（全局科研工作台）**：从 Orca 右侧栏打开，显示跨项目的只读统计、列表和全局设置。

## 项目面板功能

- 卡片式布局、清晰边框；统计卡片（局限/想法/实验轮次/评审与审计、证据指标、审计检查）不折叠且内容居中、状态标吸底居中；其余内容卡片点击标题折叠/展开，折叠状态保存在 `localStorage`。
- 文字与数字全部为原生文本渲染（清晰锐利）；主数字 44px 粗体（证据指标 29px），颜色与状态徽章一致并跟随 Orca 亮/暗主题。
- 跟随 Orca 聚焦工作区自动切换项目；监听 `workspace.changed` 并每 3 秒自动刷新（输入时暂停重绘），支持手动刷新。
- 查看运行列表、阶段进度、活动任务、最近事件、任务记录、最优想法、候选 vs 基线指标、消融结果、稿件/代码/报告路径、CoE 四项审计结果。
- 控制：人工 gate 审批/拒绝、暂停/继续、取消、“在终端推进”、意外终止后顶部状态卡片的“继续”按钮（保留进度并重新拉起流程）、运行中脉冲进度条、设置页按 Agent 卡片选择/拖动 Role 改派（支持单击、Ctrl/⌘ 增选、Shift 范围选择、空白处鼠标框选与批量拖动；顶部“添加 Agent”按钮通过浮动窗口选择 Agent 并允许重复添加；卡片左上角设置按钮打开浮动窗口，可为该卡片选择模型并通过进度条选择思考深度；项目内改派优先级高于 Dashboard 全局设置；只影响之后派发的任务）。
- 顶部设置按钮为切换开关：点击进入设置页，再点一次返回主面板（无单独返回按钮）。
- **创建空问题包（初始化工作区）**：项目还没有问题包时，侧边栏主页面不显示“开始研究运行”，而是显示引导卡片：点击“创建空问题包并初始化工作区”会在用户项目根目录生成 `problem.json` 与 `problem.md`（`title` 与 `research_question` 留空，`problem.md` 含“Agent 填写指引”）并补齐 `research_copilot/` 引擎与 `prompts/` 提示词；ResearchCopilot 开发仓库自身仍沿用 `examples/` 下的问题包布局；也可一键复制内置 Bandits (FVTG-CP) 示例问题包（`problem.json` / `problem.md` 放在项目根目录，基准与适配器文件放在 `examples/bandits_fvtg_cp/`）。空问题包创建后卡片切换为“完善问题包（与 Agent 对话）”：可选择 Agent、模型与思考深度（模型目录来自 `orca agent models`，会随所选 Agent 动态刷新），并点击“启动 Agent 对话填写问题包”；插件通过 Orca CLI `orca agent launch`（不传 `--surface`，按需传 `--model` / `--effort`）遵循用户在 Orca 中为该 Agent 设置的 Chat | CLI 新对话偏好（聊天窗口或终端）打开新对话，并自动发送预设的引导提示词，让 Agent 主动向用户提问；用户回答后由 Agent 写回 `problem.json`/`problem.md`。补全非空的 `title` 与 `research_question` 后问题包变为就绪状态，卡片自动切换为“开始研究运行”。
- **顶部“开始研究运行”**：仅在项目已存在**已完善的问题包**且**尚未创建任何研究运行**时显示（已经开始研究的项目不再显示该卡片）。可选择当前项目的问题包、执行适配器（orca/demo/mock）与可选运行 ID，可勾选创建后在 Orca 终端启动；创建后自动切换到新运行。
- **投稿进度跟踪（项目内设置）**：跟踪本项目的**投稿全生命周期**（与研究运行进度无关）：准备中 → 初稿完成 → 已投稿 → 审稿中 → 修回 → 已录用 → 已发表，可标记“被拒”并重新开始或清除记录；点击阶段节点即保存，另可填写投稿目标（期刊/会议）、稿件标题与备注。记录（含阶段历史）保存在插件存储中，Dashboard 只读取并展示汇总统计。是否在侧边栏主页面显示该卡片由设置页的“面板显示”开关决定（默认显示，设置保存在 `localStorage`）。

## Dashboard 功能

- **全屏宽版布局**：Dashboard 是左侧导航栏打开的全屏全局页面，宽屏自适应（顶部标题栏与“新建科研项目”按钮、宽屏多列卡片网格、窄屏自动降为单列）。
- **顶部仪表盘（只读统计）**：页面顶部展示统计卡片——项目总数（科研/其他）、科研项目、研究运行总数、活跃运行（运行中/等待审批/已暂停）、已完成（失败/已取消）、投稿中、已录用/发表；以及只读的“研究阶段分布”和“投稿进度分布”进度条。Dashboard 只做统计展示，投稿进度在右侧栏项目面板中设置。
- **新建科研项目（弹窗）**：点击页面顶部主按钮“+ 新建科研项目”打开弹窗选择项目文件夹：可点击“浏览文件夹…”拉起系统文件选择器（Windows 使用系统文件夹对话框，macOS 使用 Finder 选择器，Linux 使用 zenity/kdialog），也可直接输入或粘贴路径。项目名称可选：**留空时直接使用所选文件夹并以文件夹名作为项目名**；填写名称时在所选文件夹内创建同名子文件夹作为项目目录。可选复制 Bandits (FVTG-CP) 示例问题包、内置 `research_copilot/` 与 `prompts/`，通过 `orca repo add --kind folder` 注册为文件夹/工作区项目并自动标记为科研项目。支持 Esc / 点击遮罩关闭，输入框按 Enter 直接创建。
- **科研项目列表与自定义分组**：通过 `project.list` / `workspace.list` 列出所有 Orca 项目，科研项目卡片按分组展示，名称、全局路径、类型（Git/文件夹）、运行/问题包数量、最新运行状态与投稿阶段徽章。第一组固定为 **“运行中”**（带“自动”标记）：只要项目存在活跃运行（运行中 / 等待审批 / 正在取消）就自动归入该组，运行结束后自动回到原分组。其余项目由用户自定义分组：点击“+ 新建分组”创建分组名称，分组标题右侧可重命名或删除（两步确认，删除后项目移至“未分组”）；卡片可拖到其他分组，也可通过卡片右侧的分组下拉菜单将项目移到自定义分组或“未分组”。分组仅用于 Dashboard 归类显示，不移动磁盘文件夹。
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

空白项目和空问题包不会创建 `examples/`；只有显式导入内置示例时才复制其示例代码。

## 共享技能池

新增、修改或移除内置技能前，先读[技能维护规范](skills/CONTRIBUTING.md)。

在 Dashboard 点齿轮进入 **全局设置 → 技能管理**：可以查看来源和版本、新增或编辑 Markdown、
启用、停用、移除，并从已移除列表恢复。此处写入本机技能库，不修改安装包里的内置文件。
移除可逆；恢复时沿用原启用状态。新增 ID 已存在时不会覆盖原技能。

默认的内置入口是插件目录的 `skills/index.json`。所有 Role 收到同一个清单的位置，
根据任务自行选择零个、一个或多个技能；不设置固定 Role → Skill 映射。
角色只需读取选中的 `skills/<id>/SKILL.md`，在结果的 `skills_used` 里填写实际使用的 ID。

每项能力只保留一个内置入口，按产出区分：论文写作与改写 → `manuscript-writing`；数据图表 →
`paper-figures-tables`；逐条回复审稿意见和核对改动 → `revision-closure`。数字、引文与论断的证据核验
仍由 `evidence-audit` 承担。新来源与已有能力重叠时，更新原技能，不新增同义条目。

检索新文献 → `literature-discovery`；拿已找到的论文核对机制 → `literature-comparison`。
从现有观测估计效应和不确定性 → `statistical-analysis`；核对目标 venue 的官方要求 →
`submission-preflight`。项目专属的指标或规则不写入内置通用技能。
整理已有成果的复现材料 → `reproducibility-handoff`；架构图、方法流程图和机制示意图 → `paper-architecture-diagram`。

添加技能：创建 `skills/<id>/SKILL.md`，在索引填入
`id`、`title`、`description`、`version`、`path`、`source`、`license`。
路径必须是 `<id>/SKILL.md`，同一 ID 只能出现一次。先审查第三方内容与许可证，
再显式登记。当前只快照 UTF-8 Markdown，不导入或运行脚本、不自动联网更新，
技能也不会增加宿主权限或改变研究问题与角色输出契约。

新运行把当次目录中的已登记技能和内容指纹冻结到自己的 `.research/runs/<run_id>/skills/`。
修改插件目录只影响之后新建的运行，旧运行不会回读新版；已有且没有技能快照的运行也不会被自动补装。
有必要时 CLI 可明确设置 `RESEARCH_COPILOT_SKILL_POOL` 指向已审查的兼容内置目录，
用 `RESEARCH_COPILOT_SKILL_LIBRARY` 指定本机用户技能库文件。

## 权限（capabilities）

- `workspace:read`：读取项目/工作区、定位当前项目、订阅工作区变化
- `workspace:write`：在 Orca 中打开项目工作区（`workspace.open`）
- `terminal:send`：在 Orca 终端启动 `python -m research_copilot run`
- `agent:launch`：按 Orca 用户的 Chat | CLI 设置打开新对话（聊天窗口或终端），支持选择 Agent、模型与思考深度（`--model` / `--effort`），并自动发送填写问题包的引导提示词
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
- worker 通过 `python -m research_copilot` 调用控制/创建命令；在仓库内开发时会自动把仓库根目录加入 `PYTHONPATH`。若作为独立插件安装到其他项目，请在项目里安装 `research-copilot` 包（`pip install -e <repo>`），或在插件设置里把 `pythonCommand` / `cliModule` 指向可用的环境。通过 Dashboard 新建的科研项目会自带 `research_copilot/` 与 `prompts/`。

## 加载到 Orca

```bash
# 开发调试（每次保存自动重载）
orca plugin dev watch ./orca-plugin/research-copilot

# 或安装
orca plugin install ./orca-plugin/research-copilot --approve
```

安装后从 Orca 右侧栏打开 **ResearchCopilot** 或 **Dashboard**。


## 从旧名称升级

- Orca 把 `local.research-copilot` 当成新的插件 ID。重新加载或安装此目录，并在需要时批准权限。先确认新插件可用，再在 Orca 中停用旧插件；不要为了改名删除旧目录或研究记录。
- 项目的 `.research/` 运行、技能快照、以及 `~/.researchcopilot/` 下的技能库、全局分工与外观文件不改路径。旧插件 ID 隔离的设置（例如自定义 CLI、项目标签、分组、排序与投稿条目）不会自动转移；按需在新插件里重设。
- 安装新版 Python 包后，用 `research-copilot` 或 `python -m research_copilot`。旧命令和旧的 `python -m scientist_two` 仍可调用新版 CLI。环境变量优先使用 `RESEARCH_COPILOT_*`；旧的 `SCIENTIST_TWO_*` 是回退。已有项目如果只含旧版引擎，在该项目使用的 Python 环境安装新版即可，不必删掉旧副本。
- 新交接清单是 `.research-copilot-handoff.json`。没有新清单时仍读旧清单；两个都存在时以新清单为准。不要手工改旧运行已冻结的技能或历史记录。
- 旧左侧 Dashboard 入口不随插件 ID 迁移。新版支持的是右侧栏面板。
