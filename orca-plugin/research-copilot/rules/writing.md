# 写作、首页试读与勘误

## 分步写作

新研究从分析或立项交作者时，从 pitch 起步。按当前任务 writing.phase 执行，每一步照常 claim、写 `artifacts/<task_id>/result.json`、handoff 给指定角色。选择和扩写不消耗返工轮次，实质退修计轮。普通编辑返修、审稿返修与局部勘误直接处理全文。补实验后重新确认故事。

| 阶段 | 当前角色和本步工作 | 交接 |
|---|---|---|
| pitch | 作者用同一批证据试讲 2–3 个不同故事。每条写 angle（切入点）、hook（具体悬念）、comparison（最强对照及证据位置）、takeaway（读者学到什么）、claim_ids（已通过的主张编号），组成 options 数组。 | 仅交编辑，不写全文 |
| select | 编辑比较读者收获和实证，写 choice（照抄选定 angle）及 reason，说明为什么舍弃其他故事。仅需重想可写 verdict=revise 和 reason。 | 回作者制首页或重新试讲 |
| opening | 作者只写标题、摘要、引言开场和第一幅机制图，输出独立可读的 page，如 manuscript/opening.pdf 或 manuscript/opening.md。 | 仅交编辑 |
| read | 编辑先提交 page_read，再查看作者材料、实际试改图源，写 edit_check、reason 和 verdict（expand 通过，revise 改首页）。 | 回作者扩写或修改首页，不直接送审 |
| full | 作者用选定故事与反馈扩写正文，保留核心编号，填写 story、manuscript_version、preview（实际成稿路径，通常是 manuscript/paper.pdf）。 | 交编辑复读全文，之后才可送同行 |

首页试读由编辑在认领后、查看上游说明前提交：

```json
{"action":"page_read","rev":12,"task":"t11-1","hook":"最想继续读的具体位置与理由","lost":"首次读不下去的地方，或未遇到","remembered":"合页后仍记得什么","objection":"最强反驳","cut":"最想删减的内容与理由"}
```

编辑在任何写作环节都可以带 objection 和 missing_evidence 交 analysis_coder，说明哪项观察值得再解释、缺什么证据会改变决定。启用 before_supplement 时先获确认。仅有失败且读者学不到东西时回到研究问题，不能把失败包装成贡献。

## 机制图

首页作者在 data.figure 写下图源。缺生图能力时用 fallback 说明原因并直接制作原生 PPTX。纯理论等确实无需机制图的成果可仅写 figure.derivation，指明替代图示的推导或例子位置。

```json
{"page":"manuscript/opening.pdf","figure":{"draft":"manuscript/figures/concept.png","source":"manuscript/figures/mechanism.pptx","preview":"manuscript/figures/mechanism.pdf"}}
```

每幅概念图交付可编辑 PPTX 和论文所用 PDF/SVG。数据图保留原数据和绘图入口，不让生图模型生成证据。表格、数据图和正文中的比较数字引用 `src/eval/comparisons.json` 的编号（见 `rules/experiments.md`），不要在正文里重新定义谁减谁或分母。

## 已放行稿的勘误

交付审计官以 erratum 退作者，保留原候选和放行依据。作者递增稿件版本并声明 data.local_only=true，独立编辑核对实际差异和受影响位置，写 data.local_only=true 与 data.verified_diff 后可直交 release_packager，重新打包再交独立审计。任何科学内容改变或范围不明，改走同行和元评审。普通初稿不能直交打包。
