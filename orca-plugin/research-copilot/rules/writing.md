# 写作、首页试读与勘误

## 分步写作

新研究从分析或立项交作者时，从 pitch 起步。按当前任务 writing.phase 执行，每一步照常 claim、写 `artifacts/<task_id>/result.json`、handoff 给指定角色。选择和扩写不消耗返工轮次，实质退修计轮。普通编辑返修、审稿返修与局部勘误直接处理全文。补实验后重新确认故事。

| 阶段 | 当前角色和本步工作 | 交接 |
|---|---|---|
| pitch | 作者用同一批证据试讲 2–3 个不同故事。每条写 angle（切入点）、hook（具体悬念）、comparison（最强对照及证据位置）、takeaway（读者学到什么）、claim_ids（已通过的主张编号），组成 options 数组。 | 仅交编辑，不写全文 |
| select | 编辑比较读者收获和实证，写 choice（照抄选定 angle）及 reason，说明为什么舍弃其他故事。仅需重想可写 verdict=revise 和 reason。 | 回作者制首页或重新试讲 |
| opening | 作者只写标题、摘要、引言开场和第一幅机制图，输出独立可读的 page，如 manuscript/opening.pdf 或 manuscript/opening.md。 | 仅交编辑 |
| read | 编辑先提交 page_read，再查看作者材料、实际试改图源，写 edit_check、reason 和 verdict（expand 通过，revise 改首页）。 | 回作者扩写或修改首页，不直接送审 |
| full | 作者用选定故事与反馈扩写正文，保留核心编号，按作者角色说明组织全文，填写 story（含 difficulty、implication、emphasis、discussion）、manuscript_version、preview（实际成稿路径，通常是 manuscript/paper.pdf）。 | 交编辑复读全文，之后才可送同行 |

首页试读由编辑在认领后、查看上游说明前提交：

```json
{"action":"page_read","rev":12,"task":"t11-1","hook":"最想继续读的具体位置与理由","lost":"首次读不下去的地方，或未遇到","remembered":"合页后仍记得什么","objection":"最强反驳","cut":"最想删减的内容与理由"}
```

编辑在任何写作环节都可以带 objection 和 missing_evidence 交 analysis_coder，说明哪项观察值得再解释、缺什么证据会改变决定。启用 before_supplement 时先获确认。仅有失败且读者学不到东西时回到研究问题，不能把失败包装成贡献。

## 全文独立初读与退修

初稿、返修稿和勘误稿都从本版正文开始。编辑认领后只读任务指定的 preview。先记下从开头读到的发现和范围，再通读全文，找出最强反例或最需要核实的解释。写 result.json 前提交一次独立初读，版本必须对应当前任务。

```json
{"action":"first_read","rev":16,"task":"t15-1","manuscript_version":"paper-v1","takeaway":"摘要称缓存策略能在高峰期降低延迟","objection":"对照同时改变容量，增益也可能来自容量增加","locator":"摘要末句和表 2 的容量列"}
```

提交后用 `node state.mjs show` 读 story、inquiry.value.findings、revision（如有）和交接依据。逐项核对作者提交的四项信息。

- difficulty 指向最强替代方案遇到的困难。emphasis 说明读者应在哪里核实新贡献。
- implication 要与原始结果、最强对照及收窄条件相符。discussion 指明解释、反例和适用范围在正文哪里。可选的 template 只记录已核实的模板或 generic。

把核查结果写入现有 claim_check。优先找能消除疑问的正文或附录证据，已解决就撤回。需要修改的意见写入 edit-issues.csv，按实际影响分类。会改变科学判断或令关键证据无法理解的为 major，轻微措辞和不影响判断的版式建议为 minor。图例颠倒、单位错误同样可能是重大问题。

若现有证据足以修订，写本版 manuscript_version、verdict=revise，在 handoff 的 next 项中附上 fix。下例说明如何写明问题和复读条件。若必须补证，按上文退回分析。

```json
{"kind":"writing","issue":"E1 摘要末句把表 2 中不同容量的差异归给缓存策略","verify":"复读摘要和表 2，读者能区分系统比较与等容量下的策略增益"}
```

作者修稿后更新版本。复读编辑重新提交 first_read 后，对照 revision.version、revision.feedback 和 revision.verify 逐项查验。本版正文已能避免误读才放行。初读意见和核查结果留在研究记录里，不把检查清单抄入论文。

## 机制图

首页作者在 data.figure 写下图源。缺生图能力时用 fallback 说明原因并直接制作原生 PPTX。纯理论等确实无需机制图的成果可仅写 figure.derivation，指明替代图示的推导或例子位置。

```json
{"page":"manuscript/opening.pdf","figure":{"draft":"manuscript/figures/concept.png","source":"manuscript/figures/mechanism.pptx","preview":"manuscript/figures/mechanism.pdf"}}
```

每幅概念图交付可编辑 PPTX 和论文所用 PDF/SVG。数据图保留原数据和绘图入口，不让生图模型生成证据。表格、数据图和正文中的比较数字引用 `src/eval/comparisons.json` 的编号（见 `rules/experiments.md`），不要在正文里重新定义谁减谁或分母。

## 已放行稿的勘误

交付审计官以 erratum 退作者，保留原候选和放行依据。作者递增稿件版本并声明 data.local_only=true，独立编辑核对实际差异和受影响位置，写 data.local_only=true 与 data.verified_diff 后可直交 release_packager，重新打包再交独立审计。任何科学内容改变或范围不明，改走同行和元评审。普通初稿不能直交打包。
