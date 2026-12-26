# PaperDraw 在 ResearchCopilot 中的用法

先读本页，再读原版 [SKILL.md](SKILL.md)。研究中由现有的故事大纲作者、图表设计师和正文执笔人协作。默认使用同目录的设计指南和本地工具，模型由 Orca 分配。原版入口关于安装外部模型、另起会话和等待作者逐图选择的说明只适用于独立运行 PaperDraw。

## 何时使用

- 整篇 LaTeX 论文需要统筹首图、解释图、实测图表和附录，或者需要比较构图、检查印刷尺寸、查看多页排版时，使用 PaperDraw。
- 只改已有 PPTX 中的箭头或机制图，优先使用已启用的 `paper-architecture-diagram`。只画一张数据图、修改误差条或表注，优先使用 `paper-figures-tables`。只改文字时无需启动绘图流程。

## 在已有写作阶段中使用

1. **规划**。故事大纲作者参考 [planner](roles/planner.md)，把每张图表回答的问题、证据来源、栏宽和正文或附录去向写入已有的 `manuscript/blueprint.md`。首图已定时沿用它的配色与术语。未成稿时依据蓝图、正式方案和实际数据，不虚构正文。重复表达的结果留下最清楚的一处。
2. **出图和选稿**。图表设计师读 [STANDARDS.md](STANDARDS.md) 和 [artist](roles/artist.md)，按需选择[首图](kinds/first-figure/guide.md)、[解释图](kinds/explanatory/guide.md)、[实测图](kinds/experiment/guide.md)、[表格](kinds/table/guide.md)或[附录](kinds/appendix/guide.md)。模板、研究契约和作者已确认的源图优先。首图可以用实测对照，页码、字体和候选数量按实际需要决定。方案难分时，在现有预算内比较构图；先核对科学含义，再比较栏宽下的可读性。自主选定并将理由写入 `manuscript/writing-notes.md`。只有用户明确要求选稿时才等待。
3. **复查和交付**。按 [proofreader](roles/proofreader.md) 从图上逐一追查箭头、标签、数值、单位与原始记录。实测图表沿用 `src/eval/comparisons.json`，保留原始数据和可编辑源。把定稿放在 `manuscript/figures/`，按现有写作规则登记 `figures_index.csv` 和 `visual_check`。正文执笔人编译实际稿件后查看图文所在页。复现脚本依赖的工具、字体与许可证随交付材料带走。不要改变独立初读、盲排或交接规则。

## 本地工具

从研究目录定位 `skills/paperdraw/`。指南可直接阅读。工具使用 Python 3.10+ 和 [requirements.txt](requirements.txt) 中的依赖。若已有独立环境，Windows 可使用 `~/.researchcopilot/tools/paperdraw/v1.1/Scripts/python.exe`。在技能目录外保存工作文件。下例从研究目录运行，文件名和尺寸替换成实际值。

```sh
python skills/paperdraw/scripts/figcheck.py figure.pdf --width 240
python skills/paperdraw/scripts/sheet.py grid compare.png A=a.png B=b.png
python skills/paperdraw/scripts/sheet.py pages paper.pdf pages.png --pages 2 4
```

用 [figkit](references/plots.md) 按成稿尺寸生成矢量图。用 [表格指南](references/tables.md) 设计 LaTeX 表格。需要时用 `scripts/printpage.py` 预览可信的本地源文件，HTML 需要 Chrome 或 Chromium，表格需要 LaTeX。检查脚本只报告版面问题，仍需看图和核对证据。缺少依赖时使用现有绘图工具，说明哪些步骤未验证。

## 独立运行与来源

只有明确要求启用原版并行画手且模型、预算和材料共享范围均获授权时，才在独立目录按 [INSTALL.md](INSTALL.md) 和 [ORGANIZER.md](ORGANIZER.md) 配置。完整调度脚本使用 Unix 文件锁，Windows 需 WSL。默认不生成 `interface/installed.py`，不运行模型检测、派发脚本或发送稿件。研究启动时只复制本包，不安装软件。

原件来自 [xzx34/PaperDraw v1.1](https://github.com/xzx34/PaperDraw/tree/v1.1)，沿用 [Apache 2.0](LICENSE)。本页为 ResearchCopilot 适配说明。原始入口、指南、脚本和示例保持原样，未复制仓库级指令或 Git 配置。[TrustGen 参考图](kinds/first-figure/pool/README.md) 由 Y. Huang 等人提供，沿用 CC BY 4.0 及上游裁切说明。[Lexend 和 Roboto Serif](fonts/README.md) 遵循各自的 SIL OFL 1.1。PyMuPDF 是独立安装的依赖，未随插件分发。
