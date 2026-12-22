# 论文评分与分层对照规范

本研究要求同行评审（`peer_reviewer`）和元评审（`meta_reviewer`）分别给出**有据可查的模拟评审分数**。分数用于解释判断、定位差距和追踪修订效果，不代表真实录用概率或自动交付条件。

## 独立初读与交付判断

同行和元评审各自认领后先只读当前版本的正文、图表和补充材料，不看交接意见、既往评分和回应。复审仍需从本版重新判断。用 `node state.mjs apply -` 提交一次：

```json
{"action":"first_read","rev":12,"task":"t11-1","manuscript_version":"paper-v2","takeaway":"从稿件读到的发现和适用条件","objection":"能解释同样结果的最强反例或尚需排除的可能","locator":"具体页码和表、图或命题"}
```

编号和版本按实际替换。系统记录在本任务 first-read.json。初读后才查看上游证据、作者回应和修订记录，复核自己的反例，再执行 compare。双方可以独立得出相同分数。元评审要写出哪一条证据改变或维持了初读判断，不能复制上一轮分数。若初读质疑已被证据消除，明确撤回。

除原评分外，双方在 data 中分开填写 scientific_value（相对最强简单对照仍成立的贡献及其意义）、objection_resolution（反例和稿件证据位置）、readiness（ready、revise、more_evidence、rethink）。修改完成度另写 scoring.response_assessment。即使问题清单清零，也要问把最强对照移到首页后是否仍值得发表。只有元评审选择 ready、recommendation 为 release 且无阻断意见时，才能进入打包。

为避免“无目标会议被卡死”“纯文字复审重复刷 10 篇检索”“元评审与同行评审重复劳动”，评分前对照支持**三种分层模式**，在 `artifacts/<task_id>/comparison.json` 中用 `mode` 标明：

| 模式 (`comparison.mode`) | 适用场景 | 核心要求 |
| --- | --- | --- |
| `venue_full`（默认） | 已确认 `review_target`，且是该目标场所的**首次正式同行评审**（或元评审需要重建独立样本池时） | 查核目标场所官方评审规则，核读该场所**至少 10 篇去重正式论文**（跨至少 2 个发表年份，同方向优先，不足时同场所其他方向补足）。 |
| `venue_delta` | 已确认 `review_target`，且本研究所针对**同一 `review_target`**已有核验通过的 `venue_full` `comparison.json`（适用于**修稿后复审**或**元评审仲裁校准**） | 通过 `base_comparison` 引用已有 `venue_full` 比较文件；核查原样本池资格（可按需替换/增补论文），重点分析**本轮稿件改动、作者回应落实情况与相对锚点论文的差距变化**。 |
| `general` | 计划中**未设置 `review_target`**（暂不投稿、内部技术报告、预印本或探索性研究） | 无需 10 篇特定会议论文；采用 1–5 通用学术模拟量表，结合最接近的相关工作（可选列在 `reference_works`）与稿件本身证据逐项给出六维诊断分与总评。 |

> 约束：只要 `plan.json` 已设置 `review_target`，评审者**不得**降级为 `general`，必须使用 `venue_full` 或（在存在有效基线比较时使用）`venue_delta`。

---

## 一、确认投稿目标与量表

1. 认领任务后，读取 `node state.mjs plan` 的 `review_target` 和 `research_goal`。不要从项目名猜测投稿目标。
2. **已定 `review_target` 时**：
   - 查目标届次与赛道的官方审稿表、审稿人指南或期刊评审标准，记录页面链接、查阅日期、原文小节、适用范围和量表各档含义。
   - 有公开总评量表时，`rubric.mode` 用 `official`，保留原有离散分值或等级、方向和含义，不得套用其他场所量表或自造权重。
   - 官方只提供定性标准或无公开总分量表时，`rubric.mode` 用 `simulation`，填写 `rubric.reason`，将该场所要求转成 `"1"`–`"5"` 档文字描述并标明内部模拟分。
3. **未定 `review_target` 时（`general` 模式）**：
   - `rubric.mode` 用 `simulation`，`rubric.reason` 说明“未指定具体投稿场所，采用通用学术标准模拟评审”，`rubric.scale` 为 `"1"`–`"5"` 档清晰定义。
4. 无论哪种模式，均另给**六项内部诊断分**（1–5 整数），分别标注，不得简单用均值冒充官方总评。

---

## 二、`venue_full`：目标场所至少 10 篇历年正式论文对照

- 优先近三至五个已发表年份，覆盖至少两个不同发表年份与不同团队的常见水平，不只挑获奖或极弱论文。
- **同方向优先**：检索后同方向不足 10 篇时，保留合格的同方向论文，再从该场所其他方向补足（优先同稿型或证据类型可比的工作），在 `synthesis` 中注明同方向与跨方向数量及理由。主会、同名 workshop、其他期刊和未正式发表的预印本不能混用；按标题、URL 与 DOI 去重。
- 每篇核读方法、关键结果、实验条件和限制，记录题名、年份、正式来源链接、可用 DOI、原文定位和具体可比理由。仅看标题或摘要不计入 10 篇。
- 跨方向时重点比较研究问题重要性、论证严谨性、证据充分性、图表可读性和复现条件，不得用跨方向样本推断技术创新性（创新性仍须结合最接近相关工作判断）。

`venue_full` 的 `comparison.json` 结构示例：

```json
{
  "mode": "venue_full",
  "manuscript_version": "paper-v1",
  "target": {"venue": "会议 A", "edition": "2027 主会", "direction": "小样本表格分类"},
  "rubric": {
    "mode": "official",
    "source_url": "https://example.org/reviewer-guide",
    "locator": "查阅日期、评审表版本与具体小节",
    "criteria": "本场所实际关注的标准及其影响",
    "scale": {"1": "低档", "2": "中档", "3": "高档"}
  },
  "papers": [
    {
      "title": "论文完整题名",
      "venue": "会议 A",
      "direction": "小样本表格分类",
      "year": 2025,
      "published": true,
      "url": "https://example.org/proceedings/paper-1",
      "doi": null,
      "match": "同方向相关性，或跨方向可比的质量维度与理由",
      "locator": "方法章节、实验表格、局限所在页",
      "comparison": "本稿和该文的具体差异、依据与质量判断"
    }
  ],
  "synthesis": "同方向与跨方向构成、历年质量变化、本稿优势短板与证据限制"
}
```

---

## 三、`venue_delta`：修稿复审与元评审增量校准

当同研究针对**同一 `review_target`**已经存在一份合规的 `venue_full` `comparison.json` 时：

- **同行复审**：无需从零重找 10 篇论文，可直接引用上轮 `base_comparison`，核实样本仍适用（若有新发现的强对照或瑕疵条目，通过 `added_papers` 增补），并在 `delta_summary` 中逐项说明本轮修改对关键主张、可读性与对标水准的实际影响。
- **元评审主席**：独立复核同行评审提交的 `base_comparison`（检查来源、场所和样本代表性，必要时剔除替换不合格条目；若样本或论据有严重瑕疵可直接退回 `peer_reviewer` 重审），将主要精力放在**仲裁审稿意见与作者回应、核实实际稿件修订、校准六维诊断分与总评**。

`venue_delta` 的 `comparison.json` 结构示例：

```json
{
  "mode": "venue_delta",
  "manuscript_version": "paper-v2",
  "target": {"venue": "会议 A", "edition": "2027 主会", "direction": "小样本表格分类"},
  "base_comparison": "artifacts/t12-1/comparison.json",
  "audited_base": true,
  "added_papers": [],
  "delta_summary": "复核了基线 10 篇样本资格，对比 v1 到 v2 的实际改动：新增配对基线缩小了与 Reference 2、5 的证据差距，但长尾稳定性仍弱于 Reference 7。"
}
```

> 若 `review_target` 发生变更，旧的 `venue_full` 自动失效，必须重新完成新的 `venue_full`。

---

## 四、`general`：未定投稿场所时的通用模拟评审

当 `plan.json` 未设置 `review_target` 时，使用 `general` 模式：

```json
{
  "mode": "general",
  "manuscript_version": "report-v1",
  "rubric": {
    "mode": "simulation",
    "reason": "未指定目标会议或期刊，按通用学术发表标准评估。",
    "criteria": "问题明确性、技术正确性、实验公平性与消融完整性、写作可读性及可复现性。",
    "scale": {
      "1": "存在关键技术或证据硬伤",
      "2": "论证或实验明显不足",
      "3": "达到基本学术报告水准，局部需完善",
      "4": "论证与证据扎实，清晰可读",
      "5": "问题重要、证据充分且复现完备"
    }
  },
  "reference_works": [
    {
      "title": "最接近的相关工作（可选）",
      "url": "https://example.org/work-1",
      "comparison": "与本稿在方法或证据强度上的具体比较"
    }
  ],
  "synthesis": "总体质量判断、主要优势、短板与改进优先级"
}
```

---

## 五、提交 `compare`、打分与交接

1. 先写好 `artifacts/<task_id>/comparison.json`（此文件不填本稿得分）。
2. 运行 `node state.mjs show` 取得当前 `rev`，提交 `{"action":"compare","rev":<rev>,"task":"<task_id>"}`。成功后 `tasks` 中记录 `compared_version`。重新比较前先移走已失效的 `result.json`。
3. 资料不足以完成 `venue_full` 且无法在同场所跨方向补足时，保留定性意见并用 `wait` 说明已找到多少篇和缺什么，不得虚构来源或估分。
4. 在 `review.md` / `meta-review.md` 与 `result.json` 中给出六项诊断分（1–5 整数）、按量表键填写的 `overall`、理由、`confidence_level`（`low`/`medium`/`high`）及 `confidence` 说明：

| 内部诊断项 | 要回答的问题 |
| --- | --- |
| `novelty` 创新性 | 相较最接近的工作，具体新增了什么？ |
| `soundness` 技术正确性 | 假设、推导与实现能否支撑结论？ |
| `experiments` 实验充分性 | 基线、公平对照、消融和不确定性是否足够？理论研究说明证明、反例与验证。 |
| `significance` 研究意义 | 解决的困难及实际或学术影响有多大？ |
| `readability` 可读性 | 独立读者能否准确复述动机、方法、符号和图表结论？ |
| `reproducibility` 可复现性 | 现有材料是否足以独立检查或重建结果？ |

元评审另填 `response_assessment`，逐项说明作者回应、实际修改位置、未解决分歧及与同行评分不同的原因。交接必须引用本任务的 `artifacts/<task_id>/result.json`。
