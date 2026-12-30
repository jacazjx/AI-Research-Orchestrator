# 从研究问题到论文论证

故事大纲作者确定要回答的问题和关键洞见，图表设计师把困难或证据画清楚，正文执笔人由问题推导方法并展开论证。编辑先独立阅读，确认论文自己能讲清重要的判断。三位作者共用蓝图和写作笔记，内部核查材料留在研究目录。

## 一、作者协作与独立试读

新研究或补实验后进入 04 写作时，从 `story_architect` 的 `pitch` 起步。按当前任务 `writing.phase` 执行，每一步照常 `claim`、写 `artifacts/<task_id>/result.json`、`handoff` 给指定角色。三作者之间的正常推进与有界内部回退不消耗编辑博弈轮次，但每个写作子阶段（开篇共创 / 全文生产）内部回退上限为 **2 轮**，超限后须收敛交编辑裁决。

| 阶段 (`writing.phase`) | 责任角色 | 本步核心产出与协作动作 | 允许交接 |
|---|---|---|---|
| `pitch` | `story_architect` | 从最接近的工作和证据中提出 2–3 个角度。每个角度说明已有认识遗漏什么、本文能回答什么、哪项证据会改变判断。 | 交编辑选题 |
| `select` | `paper_editor` | 选择既能回答研究问题又能让同行改变认识的论点。保留其他角度中有用的解释。若只剩排名、实验设置或工作清单，退回。 | 交大纲作者拟稿或重选 |
| `blueprint` | `story_architect` | 在 manuscript/blueprint.md 先写引言和方法的核心段落，再按论证需要规划各节、图表、术语和附录。 | 交图表设计师，纯推导可直交执笔人 |
| `opening_figure` | `figure_designer` | 审阅蓝图与图表规划。若发现首图塞入过多概念、应拆图或某段文字更适合用实测对比图表达，将具体视觉建议写入 `manuscript/writing-notes.md` 并带 `verdict=revise_blueprint` 回商 `story_architect`（有界 ≤ 2 轮）。达成一致后，**做出真实可编辑首图**（含矢量导出版与栏宽自检 `visual_check`），锁定全篇方法配色与视觉规范（`visual_palette`）。 | 交 `paper_writer`（`opening`）或回商 `story_architect`（`blueprint`） |
| `opening` | `paper_writer` | 写出标题、摘要、引言的关键论证和首图或推导，附拟用于方法章的核心段落。试读稿可以跨页。 | 交编辑试读，有断点先回商 |
| `read` | `paper_editor` | 不看蓝图和作者说明，先提交独立复述 page_read。若无法解释问题或设计，先退回重构。 | 论证清楚后交图表设计师，纯推导交执笔人；缺证据回分析 |
| `figures` | `figure_designer` | 按试读通过的论证补齐主图与关键数据表（所有数据图绑定 `src/eval/comparisons.json`，概念图附可编辑源与矢量导出版，逐图在栏宽下实际看图核对 `visual_check`），输出 `figures_index.csv` 交给执笔人。若某图数据无法支持预期对比，回商 `story_architect` 调整蓝图。 | 交 `paper_writer`（`draft`）或回商 `story_architect`（`revise_plan`） |
| `draft` | `paper_writer` | 从读者已经理解的核心判断展开全文。按论证需要安排图表，公式先给出要解决的困难。 | 编译通过交总装，需改结构或图表时回商 |
| `integrate` | `story_architect` | 从论文还原推理，检查最强对照、关键选择与实际结论。若原蓝图有误，在本轮提交修订后的 data.blueprint、verdict=revise_blueprint 和 feedback。 | 重排后交执笔人新会话重写或先改图，通过后才交编辑 |

### 共享协作板（`manuscript/writing-notes.md`）

三作者通过追加式笔记 `manuscript/writing-notes.md` 记录结构讨论、拆图建议、术语变更和断点退回理由（每条注明角色、阶段、针对蓝图/图号的具体异议与结论），不靠空泛附和来回传话。

## 二、动笔前先试写两段

大纲作者在 blueprint 和 revise_plan 阶段将两段可直接交给同行阅读的原文写入 manuscript/blueprint.md 和 data.blueprint。用稿件语言写成完整段落。不要交“本节介绍方法”之类的写作计划。

**引言段（insight）**。从最接近的已有办法入手。它依据什么作判断？在什么条件下，这项依据不足以区分两个结果？用一个能改变判断的事实、推导或反例引出本文的回答。评价指标决定如何检验，不能代替科学问题。负结果也要说清哪项通行预期因此需要收窄。

**方法段（design_rationale）**。挑出最关键的设计决定。读者先知道目标、可用信息与限制，再看到最自然的做法卡在哪一步。明确哪些性质必然成立，哪些来自额外假设或偏好，哪项预测能区别一个更简单的方案。若有多个做法都符合约束，说明选择依据，不能把作者取舍写成唯一解。纯理论稿解释关键假设如何使推理成立；测量或否证类论文解释为什么该比较能排除一个可信解释。不要为形式添加算法或定理。

按读者需要建立的认识排列 sections，每节用 answer 写明能确立的判断。章节数量、贯穿案例和过渡方式随研究而定。对照主张编号保留最不利的证据。影响判断的条件留在结论附近；只有复现时才需要的参数放进实验设置或附录，内部修复日志不进入稿件。

以下为说明格式的推导例子，结论只对固定其他完成时间的条件成立。

```json
{
  "blueprint": {
    "file": "manuscript/blueprint.md",
    "conflict": "同步训练等待所有参与者。缩短最慢设备的上传究竟能省下多少时间？",
    "insight": "A synchronous round ends when its last reply arrives. If two devices finish together, speeding up either one alone leaves the completion time unchanged. Even with a unique last arrival, the gap between the last two arrivals limits the saving.",
    "design_rationale": "To finish a round by a given deadline, every reply must arrive by that time. We therefore consider all devices whose predicted completion times exceed the deadline. Prediction error can change which devices belong to this set, so the rule needs a separate evaluation under uncertain link rates.",
    "sections": [
      {"title":"Introduction","question":"只加速最慢者的局限是什么？","answer":"固定其他到达时刻时，次慢者决定节时上限。"},
      {"title":"Design","question":"应考虑哪些设备？","answer":"要赶上同一截止点，所有预计超时的回复都需要处理。"},
      {"title":"Analysis","question":"什么时候无法靠一台设备节时？","answer":"两台设备并列最后到达时，单独加速一台的收益为零。"}
    ],
    "appendix_cuts": ["逐轮配置移入附录，调试记录仅留在项目内"],
    "lexicon": [{"term":"deadline","symbol":"D","meaning":"目标完成时刻"}],
    "figures": [
      {"id":"Fig. 1","role":"opening","kind":"mechanism","question":"两台设备同时完成时，缩短其中一台的上传能否节时？"}
    ],
    "claim_ids": ["C1"]
  }
}
```

## 三、首页试读与全文盲读（含“只看图表测试”）

### 首页试读（`page_read`）

编辑认领 read 后只读试读稿。先独立复述科学问题和方法依据，再看作者说明。两次初读都填写 argument_gap。problem 表示看不出原有认识的局限或本文的新回答，design 表示只知道步骤却读不出设计依据，both 表示两者都缺，none 表示均能从稿件中还原。把具体缺口和位置写入 objection 与 lost 或 locator。无需复述作者的术语。

```json
{"action":"page_read","rev":12,"task":"t11-1","hook":"最慢设备并列时会怎样","lost":"方法首段","remembered":"另一台设备仍会拖慢整轮，但我只读到了排序和截断步骤。","argument_gap":"design","objection":"为什么取前两台而不处理所有超时者？","cut":"第一段的求解器配置"}
```

出现缺口时，不放行补图、送审或打包。开篇用 verdict=revise 退回 story_architect 改蓝图，全文用 verdict=revise 与 fix.kind=story 退回重构。修改后重新试读。若现有证据不足，改交 analysis_coder 并写 objection 和 missing_evidence。常规图文小修仍按原路径处理。

### 全文盲读（`first_read` + `figure_skim`）

初稿、返修稿和勘误稿都从本版成稿开始。编辑在新会话认领后只读任务指定的 `preview`：

1. **先做只看图表测试（`figure_skim`）**：在读正文段落之前，先只看**标题、摘要、全部图与表及其图注**，写下自己光靠图表能读出的核心冲突、机制和结论（以及哪张图看不懂）。
2. **再通读全文**：记下从正文读到的发现与范围（`takeaway`），找出最有可能推翻主线的反例或技术报告式堆积（`objection`、`locator`）。
3. 写 `result.json` 前提交 `first_read`（全文编辑必填 `figure_skim`）：

```json
{"action":"first_read","rev":16,"task":"t15-1","manuscript_version":"paper-v1","figure_skim":"并列完成图清楚展示单台提速的上限。","takeaway":"同步完成时间取最大值，因此要在截止前结束就必须处理每个超时回复。","argument_gap":"none","objection":"预测误差可能改变超时设备集合。","locator":"方法第 2 段和图 1"}
```

提交后再查看作者蓝图、主张、图表原件与修订说明。比较初读和作者意图。若必须看作者说明才知道贡献、方法理由或关键前提，就把漏掉的推理写回正文。独立判断不能由作者自评替代。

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
