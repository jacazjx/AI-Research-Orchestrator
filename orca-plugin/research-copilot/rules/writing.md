# 写作、视觉先行协作、蓝图总装与勘误

04 写作阶段由三作者协作组（`story_architect` 故事大纲作者、`figure_designer` 图表设计师、`paper_writer` 正文执笔人）与独立反方 `paper_editor`（独立读者编辑）共同完成。三作者围绕同一份**故事蓝图**和**写作协作板**分工合作，先立骨架和核心图，再看图执笔，最后总装把关；编辑在两个闸门独立盲读，防止论文滑向技术报告。

## 一、三作者视觉先行协作流

新研究或补实验后进入 04 写作时，从 `story_architect` 的 `pitch` 起步。按当前任务 `writing.phase` 执行，每一步照常 `claim`、写 `artifacts/<task_id>/result.json`、`handoff` 给指定角色。三作者之间的正常推进与有界内部回退不消耗编辑博弈轮次，但每个写作子阶段（开篇共创 / 全文生产）内部回退上限为 **2 轮**，超限后须收敛交编辑裁决。

| 阶段 (`writing.phase`) | 责任角色 | 本步核心产出与协作动作 | 允许交接 |
|---|---|---|---|
| `pitch` | `story_architect` | 从已有结论、`./logs/` 与 `./src/final/` 中提炼 2–3 个有真实冲突的故事候选（`options`），各自交代切入点、具体悬念、最强对照与读者收获，**不起草正文**。 | 仅交 `paper_editor`（`select`） |
| `select` | `paper_editor` | 新开独立会话，盲选最有吸引力且证据成立的故事（`choice` 与 `reason`），说明为何放弃其余方案；若都站不住写 `verdict=revise`。 | 回 `story_architect`（`blueprint` 或重做 `pitch`） |
| `blueprint` | `story_architect` | 产出完整**故事蓝图** `manuscript/blueprint.md` 与结构化 `data.blueprint`：核心冲突、贯穿全篇的具体例子、逐节“问题 → 节尾悬念”推进链、**正文/附录/舍弃分流清单**、唯一**术语与符号表**、以及每张图只答一问的图表规划。必要时将已有日志的轻量派生统计落盘解释机制（不得重训）。 | 交 `figure_designer`（`opening_figure`）；若纯推导无图且 `figure.derivation` 明确，可直接交 `paper_writer`（`opening`） |
| `opening_figure` | `figure_designer` | 审阅蓝图与图表规划。若发现首图塞入过多概念、应拆图或某段文字更适合用实测对比图表达，将具体视觉建议写入 `manuscript/writing-notes.md` 并带 `verdict=revise_blueprint` 回商 `story_architect`（有界 ≤ 2 轮）。达成一致后，**做出真实可编辑首图**（含矢量导出版与栏宽自检 `visual_check`），锁定全篇方法配色与视觉规范（`visual_palette`）。 | 交 `paper_writer`（`opening`）或回商 `story_architect`（`blueprint`） |
| `opening` | `paper_writer` | 按蓝图与真实首图写出独立可读的开篇试读页 `manuscript/opening.pdf`（或 `.md`，含标题、摘要、引言开场与嵌入首图）。若开篇与首图接不上或逻辑跳步，可写明具体断点退回 `story_architect` 或 `figure_designer`（计入内部回退上限）。 | 交 `paper_editor`（`read`），或回商 `story_architect` / `figure_designer` |
| `read` | `paper_editor` | 新开独立会话，**先只读试读页与首图提交 `page_read`**，再查阅故事蓝图与首图源文件/原数据完成 `edit_check`。通过写 `verdict=expand`（视觉先行交 `figure_designer` 出齐剩余图表；纯推导无后续图表时可直交 `paper_writer`）；不通过写 `verdict=revise`，按原因退回 `story_architect`（骨架）、`figure_designer`（首图）或 `paper_writer`（开篇文字）。 | 交 `figure_designer`（`figures`）、`paper_writer`（`draft` 或 `opening`）、`story_architect`（`blueprint`）或退 `analysis_coder` |
| `figures` | `figure_designer` | 视觉先行补齐蓝图规划的全部主图与关键数据表（所有数据图绑定 `src/eval/comparisons.json`，概念图附可编辑源与矢量导出版，逐图在栏宽下实际看图核对 `visual_check`），输出 `figures_index.csv` 交给执笔人。若某图数据无法支持预期对比，回商 `story_architect` 调整蓝图。 | 交 `paper_writer`（`draft`）或回商 `story_architect`（`revise_plan`） |
| `draft` | `paper_writer` | **看图按蓝图写全文**：在 `./manuscript/` 编写 `paper.tex`、`references.bib` 并编译 `paper.pdf`，严格遵守蓝图里的每段单一论点、统一术语和附录删减清单。写稿中遇到节间逻辑断层可退回 `story_architect`，遇到图表漏对照或符号不一致可退回 `figure_designer`（有界 ≤ 2 轮）。编译自检通过后交大纲作者总装。 | 交 `story_architect`（`integrate`），或回商 `story_architect` / `figure_designer` |
| `integrate` | `story_architect` | **叙事总装把关**：通读编译后的 `paper.pdf` 与全套图表，对照 `blueprint.md` 检查：① 故事主线是否清晰，有无滑回技术报告；② 移入附录或舍弃的内容是否又溜回正文；③ 文、图、表术语与数字是否一致；④ 节间逻辑链是否连贯。发现图表硬伤退 `figure_designer`，发现文字偏航或废话堆积退 `paper_writer`；通过则填写完整 `data.story` 与 `data.cohesion_check` 交编辑全文盲读。 | 交 `paper_editor`（全文盲读），或退 `figure_designer` / `paper_writer` |

### 共享协作板（`manuscript/writing-notes.md`）

三作者通过追加式笔记 `manuscript/writing-notes.md` 记录结构讨论、拆图建议、术语变更和断点退回理由（每条注明角色、阶段、针对蓝图/图号的具体异议与结论），不靠空泛附和来回传话。

## 二、故事蓝图（`manuscript/blueprint.md` 与 `data.blueprint`）

`story_architect` 在 `blueprint` 与 `revise_plan` 阶段落盘 `manuscript/blueprint.md`，并在 `result.json` 中提供结构化 `data.blueprint`：

```json
{
  "blueprint": {
    "file": "manuscript/blueprint.md",
    "conflict": "最窄子模型已无法再缩，但同步轮次里上传仍占 55%–82%，且只加速最慢一台很快被次慢设备卡住",
    "running_example": "Round 7 同步客户端计时轨迹（logs/.../rounds.jsonl），贯穿引言、方法与图 2",
    "sections": [
      {"title": "Introduction", "question": "为什么子模型缩到最窄后仍慢？", "next_hook": "单改最慢一台的理论上限是多少？"},
      {"title": "Bottleneck & Mechanism", "question": "多台何时值得少传一半？", "next_hook": "不同网络估计质量下该机制是否稳定？"},
      {"title": "Evaluation", "question": "相对强简化固定规则何时占优、何时持平？", "next_hook": "读者在实际部署中应如何选型？"}
    ],
    "appendix_cuts": ["逐轮越界编号清单移入附录 B", "历次工程排错与校准回退细节移入附录 C"],
    "lexicon": [{"term": "sub-floor split", "symbol": "h_i", "meaning": "在最窄宽度上仅回传半片梯度"}],
    "figures": [
      {"id": "Fig. 1", "role": "opening", "kind": "data", "question": "最窄宽度下上传是否仍是主瓶颈？"},
      {"id": "Fig. 2", "role": "mechanism", "kind": "mechanism", "question": "同一轮里整组与半片回传如何改变最慢与次慢完成时刻？"}
    ],
    "claim_ids": ["C1"]
  }
}
```

## 三、首页试读与全文盲读（含“只看图表测试”）

### 首页试读（`page_read`）

编辑认领 `read` 任务后、查看蓝图和作者说明前，只读试读页与首图并提交 `page_read`：

```json
{"action":"page_read","rev":12,"task":"t11-1","hook":"最想继续读的具体位置与理由","lost":"首次读不下去的地方，或未遇到","remembered":"合页后仍记得什么","objection":"最强反驳","cut":"最想删减的内容与理由"}
```

编辑在任何写作环节都可以带 `objection` 和 `missing_evidence` 交 `analysis_coder`，说明哪项观察值得再解释、缺什么证据会改变决定。启用 `before_supplement` 时先获确认。

### 全文盲读（`first_read` + `figure_skim`）

初稿、返修稿和勘误稿都从本版成稿开始。编辑在新会话认领后只读任务指定的 `preview`：

1. **先做只看图表测试（`figure_skim`）**：在读正文段落之前，先只看**标题、摘要、全部图与表及其图注**，写下自己光靠图表能读出的核心冲突、机制和结论（以及哪张图看不懂）。
2. **再通读全文**：记下从正文读到的发现与范围（`takeaway`），找出最有可能推翻主线的反例或技术报告式堆积（`objection`、`locator`）。
3. 写 `result.json` 前提交 `first_read`（全文编辑必填 `figure_skim`）：

```json
{"action":"first_read","rev":16,"task":"t15-1","manuscript_version":"paper-v1","figure_skim":"仅看标题、摘要与图 1–4 可看出瓶颈与对比，但图 2 挤入过多求解步骤看不出核心改动","takeaway":"摘要称缓存策略能在高峰期降低延迟","objection":"对照同时改变容量，增益也可能来自容量增加","locator":"摘要末句和表 2 的容量列"}
```

提交后用 `node state.mjs show` 读 `story`、`blueprint`、`inquiry.value.findings`、`revision`（如有）和交接依据。除逐项核对 `difficulty`、`emphasis`、`implication`、`discussion` 和 `claim_check` 外，重点排查三项**技术报告味红线**并记入 `report_smell_check`：
- 主线是否按“上节留问 → 下节作答”推进，而非孤立模块与实验表的流水账；
- 是否混入内部任务编号、审计核对清单、或堆砌在引言里的防御性免责声明；
- 与主线无关的次要消融或实现细节是否已按蓝图移入附录。

## 四、退修按根因自动分流（防止补丁毁故事）

编辑、元评审主席或一致性审计官退修时，严禁把所有问题一锅端塞给写正文的人打补丁，必须按根因通过 `next[].fix` 分流：

| 问题根因 | `fix.kind` | 接手角色 | 流转方式与会话策略 |
|---|---|---|---|
| 故事主线不清、技术报告味重、审稿大修、需重组正附录或补实验后重写 | `story` | `story_architect` | **自动新开干净会话**（`writing.phase=revise_plan`）。大纲作者先修订 `blueprint.md` 决定哪些进正文、哪些移附录、是否需重画图，再派给 `figure_designer`（如需改图）和 `paper_writer`（改文与写 `response.md`），经 `story_architect`（`integrate`）总装后交 `paper_editor`。 |
| 纯图表可读性、图型不当、图源错标、坐标字号或图注缺陷 | `figure` | `figure_designer` | 进入 `writing.phase=figures` 修订图源与矢量导出并自检，交 `paper_writer`（`sync_figures`）更新版号与重编 `paper.pdf` 后交 `paper_editor`。 |
| 局部正文措辞、引文、符号对齐或审稿小修 | `writing` | `paper_writer` | 快速通道：原地修订正文、递增 `manuscript_version`、重编 `paper.pdf`（审稿退回附 `response.md`），直交 `paper_editor`。 |
| 已放行稿的局部勘误（不改变方法、对照、数据和结论） | `erratum` | `paper_writer` | 保留原放行依据，递增版本并写 `data.local_only=true` → `paper_editor` 复核 `data.local_only=true` 与 `data.verified_diff` → 直交 `release_packager` 重新打包。 |

```json
{"kind":"story","issue":"E1 第 4–6 节逐项复述十张消融表，主线断裂且未回应固定规则对照","verify":"复读全文时，仅保留能区分解释的三组主比较，其余细节移入附录，节间因果链清晰"}
```

修稿完成后必须递增稿件版本号。复读编辑重新提交 `first_read` 后，对照 `revision.version`、`revision.feedback` 和 `revision.verify` 逐项查验。本版正文与图表已能避免误读且不再滑向技术报告才放行；初读意见和核查结果留在研究记录里，不把检查清单抄入论文。

## 五、首图、全套图表与可编辑源

用最能引出读者疑问的第一幅图。实测图已有数据时优先展示真实瓶颈，随后再讲方法。`data.figure` 的 `kind` 为 `data` 时，`source` 是 `manuscript/` 下的绘图脚本（`.py`、`.R` 或 `.tex`），`data` 是项目内非空的数据表或数据索引，`preview` 是论文用 PDF 或 SVG。编辑提交初读后再核对原数据、图例与一处关键差异，把结果记入 `edit_check`。绘图入口不由交接程序执行。

```json
{"figure":{"kind":"data","source":"manuscript/figures/plot.py","data":"manuscript/figures/times.csv","preview":"manuscript/figures/times.pdf"}}
```

机制图可用可编辑的 LaTeX/TikZ 源文件（`source` 为 `.tex`，`preview` 为 `.pdf` 或 `.svg`）或 PowerPoint 方式（`source` 为 `.pptx`，`preview` 为 `.pdf` 或 `.svg`，探索草图填 `draft` 或缺生图权限时填 `fallback`）。纯理论等确实无需机制图的成果可仅写 `figure.derivation`，指明替代图示的推导或例子位置。

每幅概念图交付可编辑源和论文所用 PDF/SVG；数据图保留原数据和绘图脚本，严禁让生图模型生成实验数据。所有表格、数据图与正文中的比较数字统一绑定 `src/eval/comparisons.json` 编号，不在正文里重新定义谁减谁或分母。
