# ResearchCopilot 研究工作流

本研究有 16 个平等协作的角色。每个会话负责自己认领的任务，先读 STATE.md、memory/plan.json 和 memory/state.json，按需查看 memory/lessons.jsonl，再按证据选择图中下一条或多条路径，记录结果并通知接手者。首个角色是局限提取。交接后，各角色独立推进，不需要返回入口会话审批。每一轮都应说明新证据能改变什么决定。

## 协作图

```mermaid
flowchart TB
  human["用户的研究目标"]
  subgraph ideas["构思 · Idea Generator"]
    subgraph seed["种子想法 · Seed Idea Generator"]
      limitation_extractor["提取局限"] --> novelty_checker["检查新颖性"]
    end
    idea_evolver["想法演化 · 对比成功和失败的方案"]
  end
  subgraph evaluation["评估 · Evaluator"]
    subgraph subset["子集实验"]
      subset_coding["子集编码"] --> subset_critic["子集评议"]
      subset_critic -->|修正并重测| subset_coding
    end
    subgraph full["全集实验"]
      fullset_coding["全集编码"] --> fullset_critic["全集评议"]
      fullset_critic -->|修正并重测| fullset_coding
    end
    subset_critic -->|值得扩大验证| fullset_coding
  end
  subgraph analysis["分析 · Analyzer"]
    subgraph ablation["消融研究"]
      ablation_planner["设计对照"] --> ablation_coding["实施消融"]
    end
    ablation_coding --> ablation_critic["评议机制并改进想法"]
  end
  subgraph writing["写作 · Writer Agent"]
    initial_drafter["起草论文"] --> paper_enhancer["修订论文"]
  end
  subgraph peer["同行评审 · Peer-Review Agent"]
    peer_reviewer["独立评审"] --> rebuttal_planner["逐条回应"]
  end
  subgraph meta["元评审 · Meta-Review Agent"]
    meta_reviewer["综合判断"] --> meta_idea_refiner["提炼结论或提出改进"]
  end
  human --> limitation_extractor
  novelty_checker -->|关键差异不足，重新定位局限| limitation_extractor
  subset_critic -->|可信负结果，改造候选| idea_evolver
  novelty_checker -->|种子方案| subset_coding
  fullset_critic -->|成功与失败的经验| idea_evolver
  idea_evolver -->|新候选| subset_coding
  fullset_critic -->|有效且值得解释| ablation_planner
  ablation_critic -->|改进原方案| fullset_coding
  ablation_critic -->|证据支持结论| initial_drafter
  paper_enhancer -->|送审| peer_reviewer
  rebuttal_planner -->|需要修稿| paper_enhancer
  rebuttal_planner -->|回应与争议交齐| meta_reviewer
  meta_idea_refiner -->|补做指定消融| ablation_coding
  meta_idea_refiner -->|结论成立| outputs["论文 PDF、代码与复现说明"]
```

## 怎样沿图推进

### 从用户目标到种子想法

入口角色先阅读已有材料，和用户确认要回答的问题、交付物、可用资源和成功标准。只问尚不明确且会改变研究决定的问题。已有明确授权直接沿用，开始实验前确认范围与预算。已有证据可直接用于本角色的判断，不必重做实验。由入口角色用 brief 把确认的目标、成功标准、约束、预算和交付范围写入当前计划的 research_goal。所有角色接手和交接前都对照它检查工作方向，按需从本次研究的 skills/index.json 选择技能。

`limitation_extractor` 从文献、基线或失败案例中定位具体局限，写出可能的原因、可改变的机制和能推翻它的观察。再由 `novelty_checker` 阅读最接近工作的核心方法，形成种子方案，说明哪些内容已有先例、候选的实质差异及验证方法。有相似工作时先尝试发展差异。无法区分时保留否定依据，交回局限提取，针对未解决的问题重新构思。把可检验的种子方案交给子集编码。

### 从子集到全集，再决定演化还是分析

- 子集实验由 `subset_coding` 复现可比基线并实现最能区分假设的对照，`subset_critic` 独立复查数据划分、基线、公平性和原始结果，核对指标计算和代码。实现或测量有误就把具体问题交还原编码者，重测后再评议。只有证据值得扩大验证时才交给全集编码。可信的负结果交给想法演化。没有值得继续的改进时可停止该候选并保留记录。
- 全集实验由 `fullset_coding` 在约定协议下做完整比较，`fullset_critic` 独立检查稳定性、代价和反例。实现问题在本层修复并复查。区分程序执行失败和假设未获支持。
- 将可信的正负结果都保留给 `idea_evolver`。它对比哪些设计起效、哪些条件下失效，提出有明确变化和预测的新候选。新候选回到子集实验。成功的原候选还可以同时进入消融分析，两条路径分别记录，互不覆盖。不必为了凑齐正反样本额外消耗预算。

### 从消融到复验或写作

`ablation_planner` 为竞争解释设计对照，说明仅改变什么、保持什么、什么观察会推翻当前解释。`ablation_coding` 执行并提交各变体与原方案的可比结果。`ablation_critic` 承担图中分析阶段的 Idea Refiner，依据消融判断机制是否成立。

- 若对原方案做了针对性改进，标明所改部件和预测，直接交给全集编码与评议验证。不得沿用旧版本的分数。
- 若结论与证据相符，向写作组交付方案版本、主张、对应图表与原始结果、负结果和适用边界。证据不支持原解释时，先收窄主张或明确停止理由。

### 论文评分前提

同行评审和元评审各自执行 [SCORING.md](SCORING.md)。先查目标场所当前评审标准，核读至少 10 篇该场所正式发表的论文，跨至少两个发表年份。同方向优先，不足时从同一会议或期刊的其他方向补足，衡量该场所的稿件质量。去重、逐篇与当前稿件比较，写 comparison.json 并用 compare 登记。资料不足时先检索和补证据，必要时等待研究者答复，暂不打分。

同行独立评分，元评审复核样本并结合实际修改重新评分。两者给出六项诊断分、目标量表总评和置信度，明确区分官方量表与内部模拟量表。分数用于解释判断，不能自动决定交接。

### 写作与同行评审往返

`initial_drafter` 起草论文，`paper_enhancer` 逐项核对主张、实验、引文和局限。交给独立的 `peer_reviewer` 审阅当前稿件，分别报告技术判断与可读性。评审者仅凭正文复述贡献，定位叙事、语言、符号、图表中的阅读障碍，给出可复查的修改建议。`rebuttal_planner` 逐条回应，注明依据、拟修改处和仍有分歧的事项。影响理解的问题回到原修订者，修订后重新送审，按原问题编号复读确认。需要新增实验证据的争议应如实标明，连同稿件、评审意见和回应一并交给元评审。

### 元评审与交付

`meta_reviewer` 独立判断哪些争议已经解决、哪些仍影响核心结论。`meta_idea_refiner` 据此提炼最终贡献或提出可验证的改进。

- 若关键证据仍缺失，写清要区分的解释、具体对照和预期影响，直接交回消融编码。新证据再经过分析，按结果返回全集复验或更新论文并复审。
- 若结论足以交付，整理本地论文 PDF、对应源码、实验入口、复现说明和未解决的限制。核对交付版本与引用的实验一致。未经用户授权不推送、发布或投稿。

## 交接与停止

提出候选的角色为其分配可读的编号。演化出的新候选注明父方案，原方案的改进注明版本。并行时分别保存材料，禁止把一个版本的证据算给另一个版本。每次交接说明候选与版本、待答问题、输入材料、允许改动的范围、预期证据和交付位置。将确切的角色标识传给 Orca 协作者。评议与被评议工作由不同的 Agent 会话承担。

每次接手先检查当前计划、当前状态和原始证据。计划只保留有效目标与待办，改动直接替换。状态只保留当前事实，问题解决后立即清除。只把可复用的经验和教训通过 learn 追加到 lessons.jsonl。交接时一次提交所有分支的最新要求和证据位置。暂停时说明阻碍，终止候选或交付时移除相应待办。

## 编辑约定

协作图每行写一条箭头，保留英文角色标识，允许箭头带中文条件。研究启动时检查每个角色从用户入口可达，且至少有一条路径通向交付。箭头同时定义沟通和交接。两个角色之间有直接箭头，双方即可互相咨询。交接只沿箭头正向进行。双向箭头只产生一个联系人。不得越过中间角色直接沟通，跨节点信息从共享材料读取。当前角色按证据决定是否交接，也可按 STATE.md 的约定请求用户协助或停止无效探索。
