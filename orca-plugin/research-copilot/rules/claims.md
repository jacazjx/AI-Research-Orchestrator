# 主张、对照和研究价值

以下字段写入当前 `artifacts/<task_id>/result.json` 的 `data`。主张随任务保存在 `tasks[].inquiry`，用 show 查看，按分支传递。交付后用 `conclusions[idea_id]` 查阅。编号在同一分支保持稳定，重构回到 01 后重新登记。

## 保留探索过程

先用 `node state.mjs exploration` 看已经尝试的机制和待查问题。读取最相关记录的 evidence，核实原始材料。分清别人已发表的先例、本研究的实测、尚未测试的推测。候选从最影响研究目标的困难出发。识别新问题时，优先用已有记录估计能改善的范围。理论工作可用反例或假设强弱比较。

构思交查新时，data 中的 parents 列直接继承的候选编号，起点用 ["baseline"]。expected 写可被推翻的预期，包括条件、变化方向和必要时的量级。route.problem 写困难，mechanism 写起作用的动作，change 写这次改变和理由，alternatives 列仍有意义的其他机制或空数组。已有相同困难和机制时沿用名称，检查不同术语是否指同一件事。修改已退回的方案或重新尝试同一办法时，route.retry 须写原编号、新证据或已改变的条件。同一编号修订原机制，改机制用新编号。同批多个候选各自写在 data.candidates[idea_id]，每项都带 candidate_id。只调参时沿用原编号，在工程师的 data.tuning 简记参数选择、资源代价和效果，没有调优留空。

实验审计官把下列 assessment 与 scope、outcome 同放在 data。actual 简述实测和依据，reason 解释哪项认识改变，下一步是否值得花费剩余预算。先对照当初的 expected，不能在看到结果后改预测。

```json
{
  "scope": "subset",
  "outcome": "inconclusive",
  "assessment": {
    "basis": "truncated",
    "actual": "只完成前两轮，见训练日志末行",
    "match": "unknown",
    "action": "hold",
    "reason": "没到能区分两种解释的时点，先验证另一个低成本候选",
    "revisit": "取得相同预算下的完整训练记录时复查"
  }
}
```

- 实现错误 bug、比较偏差 mismatch 对应 invalid，不能判方法无效。修复分别用 implementation、design。被迫中断 truncated、证据不足 uncertain 对应 inconclusive。上述四类 match 填 unknown。有效比较 valid 对应 supported 或 negative，match 记录 aligned、opposite、mixed 或 unknown（符合、相反、部分符合、无法判断）。
- continue 交实验修复、复验或交分析。先说清新证据能区分哪两种解释。比较差距与实际波动，结果可能改变取舍时才在获准预算内追加复验。重复调参没有新信息时停止调参。
- hold 暂存并填写 revisit，说明什么新证据会使它值得再试。redesign 基于有效比较把原困难和反例交回构思。close 只能针对已在相同约定条件下完成并复核的正式全集负结果，说明否定范围。优先把能改变判断的负结果交分析。轮次上限只限制反复交接，不证明假设错误。
- 暂存或关闭时用新的 idea_id 交构思者继续原研究。已有其他活跃分支或交付结果时，也可用 stop 附本任务 result.json 结束冗余分支。暂存不等待用户，构思者在满足重启条件时主动复查。多个方向可以并行，判断只适用于当前候选。

## 实验前登记

查新裁判交实验时登记 questions。立项直接交实验、分析或已有稿件时由立项官登记。每条主张指定能解释同一现象的更简单方案，给它相同的信息、预算和调参机会，写清什么观测会让你改变判断。理论工作可用更弱假设或直接证明作对照。

```json
{
  "questions": [{
    "id": "C1", "claim": "自适应搜索能缩短完成时间",
    "alternative": "固定常用配置就能取得同样收益",
    "control": "同预算、同候选池，固定最常用配置，保留其他步骤",
    "falsifier": "配对差异小于事前确定的实际收益门槛"
  }]
}
```

查新裁判正式放行时，另在 data 填写下列字段。将最接近原文与本次预期写在一起，让实验可以检验真正有分歧的一步。下例为假设场景，使用时换成自己核读的原文和具体定位。

```json
{
  "verdict": "approve",
  "closest_work": "W1 论文名与年份",
  "locator": "第 3 节公式 2，表 4",
  "overlap": "已有方法按任务规模选择固定配置",
  "difference": "规模相同时再根据排队长度改变选择",
  "significance": "帮助调度者判断何时值得付出实时测量的开销",
  "distinguishing_test": "任务规模相同而队列变长时，旧方法保持配置，候选应切换配置并缩短含测量开销的完成时间"
}
```

单个候选的 candidate_id 应与交接的 idea_id 一致。若一次正式放行多个不同候选，将各自的 candidate_id、verdict、上述六项比较与 questions 分别写在 `data.candidates[idea_id]`，共用的 contract_check 仍放在 data。不得把一个候选的结论套给其他候选。

框架将比较内容随本分支传到 inquiry.novelty，保留在研究方向面板。查新时的预期不随实测改写。打回重构后重新查新。立项直接进入实验等阶段时无需虚构查新记录。

实验审计官升全集和交分析时填写 `data.control_check`，说明简化对照是否公平、结果位置或缺口及其影响。核对各个决策实际取值的分布，若一个变量很少变化，优先和固定它的方案比。未测不能写成已经排除。

## 比较是否回答了原问题

有 `problem.protocol.target` 时，实验开始前把主比较登记到项目的 `src/eval/comparisons.json`。每行除原有字段外写 subject，和主问题使用相同的指标、对象与截止点名称。不同对象、时间窗或对照使用不同编号。先核对实际配置和日志，再填实际值。固定的 control 也要对应。

- 实验工程师交审时，把本次读数写在 result.json 的 data 内。例如 `"reading":{"comparison":"K30","observation":"第 26–30 轮领先 1.43 个百分点","evidence":"artifacts/t4-1/paired.csv","locator":"第 2 行，配对差"}`。引用已落盘的实验表或原始记录索引，不引用本次 result.json。探索比较也如实写，单独标出统计量来源、最后一次有效更新与可复测范围。
- 实验审计官独立核对原件。若对象、指标或约定对照不符，按原协议退回修正，或保留为诊断并另做主比较。若仅截止点不同，允许用 `scale_to_fullset:true` 交完整复验，在 data 中用 `"final_comparison":"K200"` 指向已登记的正式比较。不要覆盖 K30。交分析前须有正式结果。control_check 写明对照的实测结果和最强反例。即使分数下降也可放行。
- 交写作时（含立项直入），在回答原问题的 keep 或 narrow 的 finding 上另填 `"comparison":"K200"`。经过实验阶段就沿用审计过的正式编号。辅助解释、证明和其他条件另列，勿给它们冒用主比较编号。若原先的正向预测落空，可收窄为有证据的负向观察。故事大纲作者每个故事候选与蓝图、以及全文都要引用至少一条这样的主结果。缺证据就补测，不重命名旧结果。

## 用证据检验机制

对所有研究，在替换方法或扩大实验前先查最不利的证据。若同一发现可以有两种解释，优先利用原日志、固定终点替换或关闭学习后的状态重放来区分。两项操作共同影响同一个量时，必要时交叉比较四种组合。记录探索能排除什么，什么发现会让你改判。

沿原编号把问题从立项带到分析。claim 指出最终效果和约束，alternative 给出另一种解释，control 写清改变和保持不变的量，falsifier 说明什么观测可以推翻解释。已有初稿直接进入写作时也先区分实测结果、理论推论和尚待验证的原因。

分析时先从已有记录挑一个最能区分解释的问题。例如，并行任务中只加速最慢一项能省多少时间？固定其他耗时后，由最慢与次慢的差得到上限。用同一批次核对实际节省是否越过上限，检查资源共享会不会破坏前提。把预测、证据位置和反例写入 analysis.md 和既有比较表。由结果启发的新解释标为事后探索，固定轨迹上的推算不冒充新实验。无法识别原因时保留现象并说明还缺什么，不能为了写出机制而硬凑定理。

## 动笔前裁决

机制质疑官核实每个编号，按下面的 value 裁决，不得修改研究契约来迎合结果。证据路径从研究目录算起，locator 精确到行、列、图或命题。

```json
{
  "value": {
    "decision": "reframe",
    "headline": "仅在高负载条件下观察到耗时改善",
    "strongest_objection": "低负载下固定配置已足够",
    "findings": [{
      "id": "C1", "status": "narrow", "tested": true,
      "observation": "高负载配对耗时下降，低负载方向不稳定",
      "control_result": "固定配置在低负载下达到相近表现",
      "conclusion": "只报告高负载下的配对收益",
      "evidence": "artifacts/t12-1/ablation.csv", "locator": "C1 的两种负载，耗时列"
    }]
  }
}
```

- 每条原主张恰好一次。keep 保留，narrow 收窄，drop 撤回，open 待证。keep、narrow 要写 conclusion。未做简化对照填 tested=false，只能撤回、待证或仅保留能独立支持的更窄结论并写 limitation。负结果也可成为新发现，不能把未检出差异写成等效。
- retain 保留主线、reframe 重定中心 → 作者，不得留 open，至少一条 keep 或 narrow。supplement → 分析或实验工程师，只补能改变判断的比较。rethink → 方案构思者。补测后重新裁决。
- 每次都用最不利的对照回答“读者为何还需要这个方法”。价值判断不得引用本次 result.json 作为证据。
- 作者用 `data.story` 绑定稿件与可写编号，独立编辑核对成稿。
