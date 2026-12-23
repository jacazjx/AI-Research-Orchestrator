# 评审规范（peer_reviewer 与 meta_reviewer）

评审的主要产出是两样东西：**阻断性问题清单**和**是否可以投稿的判断**。分数只是可选的辅助说明，不代表录用概率，也不决定流程走向。FGCS 研究中每轮两位评审六项分数完全相同，真正推动改稿的是文字意见，所以本规范把精力放在问题和证据上。

## 一、独立初读

认领后先只读当前版本的正文、图表和补充材料，不看交接意见、既往评审和作者回应。复审也从本版重新判断。提交一次：

```json
{"action":"first_read","rev":12,"task":"t11-1","manuscript_version":"paper-v2","takeaway":"从稿件读到的发现和适用条件","objection":"能解释同样结果的最强反例或尚需排除的可能","locator":"具体页码和表、图或命题"}
```

初读后才查看上游证据、作者回应和修订记录。元评审要写出哪条证据改变或维持了初读判断。若初读质疑已被证据消除，明确撤回。

## 二、对照样本：每个投稿目标只建一次

| `comparison.mode` | 何时使用 | 要求 |
| --- | --- | --- |
| `venue_full` | 已确认 `review_target`，且本研究还没有该目标的对照样本 | 查目标场所官方评审规则；核读该场所至少 10 篇去重正式论文，跨至少 2 个发表年份，同方向优先，不足时用同场所其他方向补足 |
| `venue_delta` | 本研究已有同一 `review_target` 的 `venue_full`（任何评审者建立的都算） | 用 `base_comparison` 引用它，复核样本资格，按需 `added_papers` 增补，在 `delta_summary` 写本稿相对样本的差距变化 |
| `general` | 未设置 `review_target` | 1–5 通用量表，可列最接近的相关工作 |

- 只要本研究已有同目标的 `venue_full`，系统会拒绝再建一份，必须用 `venue_delta`。建好的样本可同时沉淀到 `./literature/` 供写作参考。
- 已设置 `review_target` 时不得降级为 `general`。`review_target` 变更后旧样本失效，重新建 `venue_full`。
- 每篇样本核读方法、关键结果、实验条件和限制，记录题名、年份、正式来源链接、可用 DOI、原文定位和可比理由。只看标题或摘要不计入。跨方向样本不用于判断技术创新性。
- 资料不足以完成 `venue_full` 时，用 `wait` 说明找到多少篇和缺什么，不得虚构来源。

`venue_full` 示例：

```json
{
  "mode": "venue_full",
  "manuscript_version": "paper-v1",
  "target": {"venue": "会议 A", "edition": "2027 主会", "direction": "小样本表格分类"},
  "rubric": {
    "mode": "official",
    "source_url": "https://example.org/reviewer-guide",
    "locator": "查阅日期、评审表版本与具体小节",
    "criteria": "本场所实际关注的标准",
    "scale": {"1": "低档", "2": "中档", "3": "高档"}
  },
  "papers": [{
    "title": "论文完整题名", "venue": "会议 A", "direction": "小样本表格分类", "year": 2025,
    "published": true, "url": "https://example.org/proceedings/paper-1", "doi": null,
    "match": "同方向相关性或跨方向可比理由", "locator": "方法章节、实验表格、局限所在页",
    "comparison": "本稿和该文的具体差异与质量判断"
  }],
  "synthesis": "同方向与跨方向构成、本稿优势短板与证据限制"
}
```

`venue_delta` 示例：

```json
{
  "mode": "venue_delta",
  "manuscript_version": "paper-v2",
  "target": {"venue": "会议 A", "edition": "2027 主会", "direction": "小样本表格分类"},
  "base_comparison": "artifacts/t12-1/comparison.json",
  "audited_base": true,
  "added_papers": [],
  "delta_summary": "新增配对基线缩小了与 Reference 2、5 的证据差距，长尾稳定性仍弱于 Reference 7。"
}
```

`general` 模式的 `rubric.mode` 用 `simulation`，`rubric.reason` 说明未定投稿场所，`scale` 为 `"1"`–`"5"`。官方只给定性标准时同样用 `simulation` 并写 `reason`。

## 三、提交 compare 与结果

1. 写好 `artifacts/<task_id>/comparison.json`，`node state.mjs show` 取 `rev`，提交 `{"action":"compare","rev":<rev>,"task":"<task_id>"}`。重新比较前先移走旧的 `result.json`。
2. 在 `review.md` / `meta-review.md` 与 `result.json` 中写：

| 字段 | 内容 |
| --- | --- |
| `issues` | 问题清单。每条 `id`、`category`（technical / readability）、`severity`（major 为阻断，minor 为建议）、`location`、`concern`、`resolution_test`（复读或核查时如何判断已解决）。复审沿用原编号 |
| `scientific_value` | 相对最强简单对照仍成立的贡献及其意义 |
| `objection_resolution` | 初读反例的核查结果和证据位置 |
| `readiness` | `ready`、`revise`、`more_evidence`、`rethink` |
| `recommendation` | 同行：`accept`、`revise`、`reject`；元评审：`release`、`rereview`、`revise`、`supplement_analysis`、`supplement_experiment`、`stop` |
| `confidence` | 置信度来源和证据局限 |
| `scoring`（可选） | 若给分：`comparison`、`mode`、`overall`（量表中的键）、`rationale`、`confidence_level`，以及可选的六项 `dimensions`（novelty、soundness、experiments、significance、readability、reproducibility，各 1–5 分附 `basis`） |

元评审另写 `response_assessment`（逐项说明作者回应、实际修改位置和未解决分歧）和 `blocking_ids`（仍未解决的 major 问题编号）。

即使问题清单清零，也要问：把最强对照移到首页后，这篇稿件是否仍值得发表。只有元评审 `readiness` 为 `ready`、`recommendation` 为 `release` 且 `blocking_ids` 为空时才能进入打包。技术和可读性问题都按影响定级。会改变关键判断或妨碍验证的问题为 major，纯风格偏好不阻断。当前仍列为 major 的问题未解决时，同行不能建议 `accept`，元评审不能建议 `release`。交接必须引用本任务的 `artifacts/<task_id>/result.json`。
