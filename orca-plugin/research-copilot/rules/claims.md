# 主张、对照和研究价值

以下字段写入当前 `artifacts/<task_id>/result.json` 的 `data`。主张随任务保存在 `tasks[].inquiry`，用 show 查看，按分支传递。交付后用 `conclusions[idea_id]` 查阅。编号在同一分支保持稳定，重构回到 01 后重新登记。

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

实验审计官升全集和交分析时填写 `data.control_check`，说明简化对照是否公平、结果位置或缺口及其影响。核对各个决策实际取值的分布，若一个变量很少变化，优先和固定它的方案比。未测不能写成已经排除。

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
