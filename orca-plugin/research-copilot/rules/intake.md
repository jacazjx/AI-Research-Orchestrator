# 立项契约（research_intake）

通过访谈或导入项目根目录 `problem.json`（`from_problem_file: "problem.json"`，自动剥离旧调度参数）确认契约后，用 `brief` 写入 `memory/problem.json` 与 `memory/plan.json`：

```json
{
  "rev": 1,
  "action": "brief",
  "task": "t0",
  "title": "低成本表格分类",
  "research_goal": "在 OpenML-CC18 上保持准确率持平并降低中位推理延迟",
  "problem": {
    "research_question": "在固定划分与单卡预算下，能否在不掉准确率前提下降低中位推理延迟？",
    "constraints": ["严禁改动评测划分与指标脚本", "禁止在测试集上调参", "单卡 4 小时预算上限"],
    "non_goals": ["不修改输入特征工程", "不引入额外外部预训练数据"],
    "deliverables": ["可复现源码", "消融分析", "论文 PDF"],
    "protocol": {
      "status": "draft",
      "target": {"subject":"OpenML-CC18 留出集", "metric":"median_latency_ms", "cutoff":"单卡 4 小时"},
      "baseline": "LightGBM 默认基线（待 02 锁定）",
      "immutable_paths": ["src/eval/metrics.py"],
      "metrics": ["accuracy（越高越好）", "median_latency_ms（越低越好）"],
      "acceptance": "准确率下降不超过 0.2%，中位延迟降低 >= 30%"
    }
  },
  "request": "进入 01 构思，基于基线瓶颈提出可验证候选方案。"
}
```

- 有明确主比较时，立项官从已确认的条件直接写入 `protocol.target`。subject 指最终测量对象，metric 指核心指标，cutoff 指何时判断。固定对照时另写 control。其余验收条件仍写入 constraints 或 acceptance，由裁判结合原件核对。以原问题为准，不能根据哪个分数更漂亮选指标。已有材料直入写作也遵守主比较约定。
- 纯理论或测量条件未定时可以省略 target，沿主张和反例推进。将来按原有用户确认流程锁定协议时再补齐，不能猜测。更新 target 时整项提交。
- 可选 `checkpoints`（`before_fullset`、`before_writing`、`before_supplement`）只在用户明确要求时启用。
- 读 WORKFLOW.md 选择最短有效入口：从零起步交构思，已有想法交查新，已有基线交实验，已有全集结果交分析，已有完备实验或初稿交写作。
- 直接交实验、分析或写作时按 `rules/claims.md` 登记 `data.questions`；直接交写作还要提交 `data.value`。
- 提交 `handoff` 后插件会自动启动接手角色，本角色随即退场，不再接收下游任务。

指定投稿目标时，review_target 写明 venue、edition、direction。期刊另填 `"type":"journal"`，edition 推荐用 YYYY-MM 指明评审基准月。会议可填 `"type":"conference"` 或省略 type。
