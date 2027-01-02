# 评审规范（peer_reviewer、blind_ranker 与 meta_reviewer）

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
| `venue_full` | 已确认 `review_target`，且本研究还没有该目标的对照样本 | 查目标场所官方评审规则；**会议**核读至少 10 篇跨至少 2 个发表年份的正式论文（OpenReview 会议建议另加 3–5 篇公开被拒稿件并附 `review_score`）；**期刊**（`type: "journal"`）核读近 24 个月内同方向至少 10 篇正式论文，并填写 `desk_review` 与 `open_review_benchmark`。所有论文及候选稿均须附脱敏摘要卡 `dossier` |
| `venue_delta` | 本研究已有同一 `review_target` 的 `venue_full`（任何评审者建立的都算） | 用 `base_comparison` 引用它，复核样本资格，按需 `added_papers` 增补，更新新版 `candidate_dossier`（稿件版本变化时必填），在 `delta_summary` 写本稿相对样本的差距变化 |
| `general` | 未设置 `review_target` | 1–5 通用量表，可列最接近的相关工作；附 2 篇以上带 `dossier` 的参考工作和 `candidate_dossier` 时同样执行盲排 |

- 只要本研究已有同目标的 `venue_full`，系统会拒绝再建一份，必须用 `venue_delta`。建好的样本可同时沉淀到 `./literature/` 供写作参考。
- 已设置 `review_target` 时不得降级为 `general`。`review_target` 变更后旧样本失效，重新建 `venue_full`。
- 每篇样本核读方法、关键结果、实验条件和限制，记录题名、年份、正式来源链接、可用 DOI、原文定位、可比理由和脱敏摘要卡 `dossier`。只看标题或摘要不计入。跨方向样本不用于判断技术创新性。
- 会议可标 `outcome`（`accepted` / `rejected`，默认 `accepted`）和 `tier`（`award` / `oral` / `spotlight` / `regular`；被拒标 `rejected`）。10 篇最低数量**只计 `accepted` 正式论文**，公开被拒稿件单独计入并必须附真实 `review_score`（允许 `published: false`）。能确认等级的已录用论文请务必标 `tier`（普通录用填 `regular`），否则不会参与盲排等级一致性检验。
- **期刊模式**（`review_target.type = "journal"`）：
  - 参照池取同方向至少 10 篇已发表论文。以目标月（最晚为当前月）和前 23 个自然月为窗口，不强制跨年份。若仅凭年份不能确定论文落在窗口内，须补 `published_date`（YYYY-MM 或 YYYY-MM-DD），且与 year 一致。被拒案例只放在公开审稿记录中；等级用 `award` / `editors_choice` / `highly_cited` / `regular`（`highly_cited` 须在 `match` 说明按发表时长归一化的依据）。
  - 必填 `desk_review`（编辑初审风险）：`scope_fit`（`high`/`medium`/`low`）、`article_type_fit`（布尔）、`risk`（`low`/`medium`/`high`）与 `rationale`（引用 Aims & Scope 或近期选题依据）。`scope_fit` 为 `low` 或 `article_type_fit` 为 `false` 时 `risk` 必须为 `high`；`risk` 为 `high` 时不得建议 `accept` / `release` 或标为 `ready`。
  - 必填 `open_review_benchmark`（公开审稿记录标尺）：目标期刊或同领域有公开审稿记录时（如 Nature 系列、eLife、EMBO、BMJ、PLOS、F1000Research、Copernicus/EGU、TMLR 等）填 `status: "available"`、`source_type`（`same_journal` / `same_field`）和 `cases`（每条含 `title`、`url`、`outcome`：`accepted_after_revision`/`rejected`/`not_passed`、`first_round_issues`、`resolution_summary`、`locator`），用来判断本稿重大问题是否属于“录用论文第一轮也出现过、可在一轮修改内解决”。确实查无公开记录时填 `status: "unavailable"`，写明 `checked_sources` 与 `reason`，并在 `confidence` 中说明局限。
  - 官方录用率若有公开来源，可填在 `rubric.official_accept_rate`（0–1 小数）作背景说明，**禁止换算为录用概率**。
- 资料不足以完成 `venue_full` 时，用 `wait` 说明找到多少篇和缺什么，不得虚构来源。

### 摘要卡（`dossier` 与 `candidate_dossier`）

为了消除模型绝对打分的系统性偏差和身份偏袒，`peer_reviewer` 须按**完全相同的五个字段**为候选稿（`candidate_dossier`）和每篇参照论文（`papers[].dossier`）编写客观中性的摘要卡：

- `problem`：核心研究问题与动机
- `contribution`：声称的核心贡献与相对前人的增量
- `method`：方法、理论或系统设计要点
- `experiments`：实验设置、基线、数据集与关键定量结果
- `limitations`：明确的技术局限、缺失对照、有效性威胁与清晰度问题

编写要求：所有卡片字数接近（候选稿不得偏离参照卡片中位数超过 2.5 倍或低于 0.4 倍），严禁出现论文题名、作者、机构、目标场所名称、发表年份、URL、DOI、录用状态或“本稿 / 候选稿 / this submission / our submission”等身份线索。系统在交接给 `blind_ranker` 时只输出五个字段与匿名编号，并检查已知题名、场所、链接、DOI 和部分自指词。措辞、研究细节等仍可能暴露身份，制卡人须复核。

## 二（附）、独立盲排与等级一致性（`blind_ranker`）

1. `peer_reviewer` 交接给 `blind_ranker` 时，系统自动把候选稿与参照摘要卡混合、随机编号为 `P01..PN`，生成 **3 组不同随机顺序**写入 `artifacts/<blind_task_id>/blind-packet.json`，并将映射表私有存放在 `memory/blind/<blind_task_id>.json`。
2. `blind_ranker` 始终在**全新独立会话**中运行，按任务提示用 blind 查询版本，claim 认领，rank 提交。评审材料只能读取 `blind-packet.json`，不得读取 `manuscript/`、`literature/`、`problem.json`、`plan.json`、`memory/blind/` 或任何上游评审意见。
3. 对 3 趟展示顺序，`blind_ranker` 分别按两个正交维度将全部卡片从强（第 1）到弱（第 N）完整排序并写出 `artifacts/<blind_task_id>/ranking.json`：
   - **科学价值（`value`）**：假设结论成立，我们能做到或理解哪些过去做不到、想不明白的事？
   - **可信度（`credibility`）**：给出的证明、实验和对照，能多大程度支撑其核心结论？
   若发现某张卡片明显泄露身份或写法失衡，填入 `suspected_leaks`。
4. `blind_ranker` 交接给 `meta_reviewer` 时，系统自动按私有映射还原排名，写出 `ranking-summary.json`：
   - 候选稿相对**已录用参照论文**的 `value` / `credibility` / `combined` 百分位（0–1，1 为最强）和跨 3 趟名次标准差；
   - 若有被拒样本，列出候选稿排在多少篇被拒样本之前/之后；
   - 所在档位 `band`（`above_top_tier` / `upper_accepted` / `lower_accepted` / `borderline` / `below_rejected` / `below_accepted_pool`）——**只输出档位，不换算为录用概率**；
   - **等级一致性（`concordance`）**：参照池存在至少 4 对不同等级论文对时计算正确排序比例 $C_{\text{tier}}$：`< 0.35` 为 `failed`（严重倒挂，**禁止 `meta_reviewer` 直接 `release`**，应退回 `peer_reviewer` 重建或调整参照池），`0.35–0.55` 为 `warning`，`>= 0.55` 为 `passed`，不足 4 对为 `insufficient_tiers`。

盲排依靠独立会话和受限的命令输出。所有角色共享同一工作区，文件系统权限没有隔离。元评审在提交 first_read 后才查看还原结果。

`venue_full` 结构示例（仅展示一篇参照，实际须满足数量与年份要求）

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
  "candidate_dossier": {"problem":"研究困难","contribution":"新增发现","method":"方法","experiments":"证据","limitations":"限制"},
  "papers": [{
    "title": "论文完整题名", "venue": "会议 A", "direction": "小样本表格分类", "year": 2025,
    "published": true, "url": "https://example.org/proceedings/paper-1", "doi": null,
    "match": "同方向相关性或跨方向可比理由", "locator": "方法章节、实验表格、局限所在页",
    "comparison": "本稿和该文的具体差异与质量判断",
    "dossier": {"problem":"研究困难","contribution":"新增发现","method":"方法","experiments":"证据","limitations":"限制"}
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
  "candidate_dossier": {"problem":"研究困难","contribution":"修订后的发现","method":"方法","experiments":"新增证据","limitations":"限制"},
  "delta_summary": "新增配对基线缩小了与 Reference 2、5 的证据差距，长尾稳定性仍弱于 Reference 7。"
}
```

同版元评审的增量比较沿用本轮同行交给盲排员的参照、摘要卡、初审风险和公开审稿材料。只列出自己新增的论文，不重复附上同行刚补的样本。

`general` 模式的 `rubric.mode` 用 `simulation`，`rubric.reason` 说明未定投稿场所，`scale` 为 `"1"`–`"5"`。官方只给定性标准时同样用 `simulation` 并写 `reason`。

## 三、提交 compare 与结果

1. 写好 `artifacts/<task_id>/comparison.json`，`node state.mjs show` 取 `rev`，提交 `{"action":"compare","rev":<rev>,"task":"<task_id>"}`。重新比较前先移走旧的 `result.json`。
2. 在 `review.md` / `meta-review.md` 与 `result.json` 中写：

| 字段 | 内容 |
| --- | --- |
| `issues` | 问题清单。每条 `id`、`category`（technical / readability）、`severity`（major 为阻断，minor 为建议，档位见第四节）、`location`、`concern`、`resolution_test`（复读或核查时如何判断已解决）。复审沿用原编号 |
| `resolved_issues` | 本轮确认已解决的旧重大问题，每项 `id` 与 `evidence`，见第五节 |
| `scientific_value` | 相对最强简单对照仍成立的贡献及其意义。文笔不能提高科学证据强度 |
| `readability` | 独立评价表达。verdict 取 clear 或 needs_revision。同行 accept、元评审 release 前必须为 clear。写明成稿位置与判断理由，区分写作缺口与研究缺口 |
| `objection_resolution` | 初读反例的核查结果和证据位置 |
| `readiness` | `ready`、`revise`、`more_evidence`、`rethink` |
| `recommendation` | 同行：`accept`、`revise`、`reject`；元评审：`release`、`rereview`、`revise`、`supplement_analysis`、`supplement_experiment`、`stop` |
| `confidence` | 置信度来源和证据局限 |
| `assessment` | 价值与证据分级（**期刊必填**，会议建议填写）：`significance`（`landmark`/`fundamental`/`important`/`valuable`/`useful`）、`evidence_strength`（`exceptional`/`compelling`/`convincing`/`solid`/`incomplete`/`inadequate`）与 `basis`。`evidence_strength` 为 `incomplete` 或 `inadequate` 时不得建议 `accept` / `release` 或标为 `ready` |
| `first_round_prediction` | 期刊模式必填：`outcome`（`reject`/`major_revision`/`minor_revision`）、`revisable_in_one_round`（布尔）与 `rationale`。为 `reject` 时不得建议 `accept` / `release` 或标为 `ready` |
| `scoring`（可选） | 若给分：`comparison`、`mode`、`overall`（量表中的键）、`rationale`、`confidence_level`，以及可选的六项 `dimensions`（novelty、soundness、experiments、significance、readability、reproducibility，各 1–5 分附 `basis`） |

元评审另写 `response_assessment`（逐项说明作者回应、实际修改位置和未解决分歧）和 `blocking_ids`（仍未解决的 major 问题编号）。

## 四、问题严重程度

按问题对科学判断的影响定级，不按修改工作量定级。下表是默认档位。偏离默认时在 `concern` 中说明理由。

| 默认 | 问题 | 类别 |
| --- | --- | --- |
| major | 结论超出实验样品、模型设置或参数范围；把相关写成因果；未做检验却称“显著” | technical |
| major | 缺少与最强简化方案或最接近前人工作的公平对照；系统整体收益被归给单个部件 | technical |
| major | 推导、实现或统计有错，或关键假设未声明 | technical |
| major | 讨论只复述结果，没有与前人对比、解释差异或分析局限 | technical |
| major | 读完标题、摘要和引言仍说不出本文回答的科学问题；结果堆砌、主线断裂 | readability |
| major | 篇幅集中在领域共识，真正的新贡献（场景结果、关键推导或新增改动）交代不清 | readability |
| minor | 图型与所答问题不匹配、图注缺单位或样本量 | readability |
| minor | 术语不统一、缩写未定义、句子冗余、语态混乱 | readability |
| minor | 不符合目标场所模板或格式前后不一致 | readability |

三类 minor 问题导致读者误读结论、无法核对数字，或违反场所的硬性格式要求会被直接拒稿时，升为 major。纯风格偏好不列入问题清单。

## 五、重大问题随稿件流转

同行提交时仍列为 major 的问题，系统记入接手任务的 `open_majors`，并随作者、编辑返修一直传到下一次评审。元评审交接时，只有列入 `blocking_ids` 的问题继续流转。

- `open_majors` 中的每一项都要有结论。已解决的写入 `resolved_issues`：`[{"id":"R1","evidence":"正文修改位置或核查依据"}]`。未解决的，同行沿用原编号作为 major 列在 `issues`，元评审列入 `blocking_ids`。漏掉任何一项都不能交接。
- 元评审自己提出的 major 问题必须列入 `blocking_ids`。`blocking_ids` 只能引用已登记的重大问题。
- 元评审要核实同行写入 `resolved_issues` 的结论，不认可时继续列入 `blocking_ids`。

## 六、结论字段不得自相矛盾

| 角色 | `recommendation` | 允许的 `readiness` |
| --- | --- | --- |
| 同行 | `accept` | `ready`，且 `readability.verdict` 为 `clear` |
| 同行 | `revise` | `revise`、`more_evidence` |
| 同行 | `reject` | `more_evidence`、`rethink` |
| 元评审 | `release` | `ready`，且 `readability.verdict` 为 `clear` |
| 元评审 | `revise` | `revise` |
| 元评审 | `supplement_analysis`、`supplement_experiment` | `more_evidence` |
| 元评审 | `stop` | `rethink` |
| 元评审 | `rereview` | 任意，表示审稿本身需要重做 |

问题清单中仍有 major 或 blocking_ids 非空时，`readiness` 不能是 `ready`。

## 七、放行条件

即使问题清单清零，也要问：把最强对照移到首页后，这篇稿件是否仍值得发表。只有元评审 `readiness` 为 `ready`、`recommendation` 为 `release`、`blocking_ids` 为空，且盲排等级一致性不是 `failed` 时才能进入打包。技术和可读性问题都按第四节定级。当前仍列为 major 的问题未解决时，同行不能建议 `accept`，元评审不能建议 `release`。交接必须引用本任务的 `artifacts/<task_id>/result.json`。
