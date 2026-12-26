# 实验：已知答案样例与比较定义

FGCS 研究里，正式训练前连续 5 次审计都没有放行，错误依次出在样本行号、实际加载、匹配、容差和报表上；分析阶段又发现 3548 个消融差值方向反了。每个环节各错一次，是因为没有一个贯穿全流程的检查。以下两条规则用来让这类错误在第一次运行时就暴露。

## 已知答案样例

每个候选第一次升全集前，实验工程师在 `src/checks/<idea_id>/` 准备一个小样例：

- 数据量小到可以手算，或者答案由构造决定（例如两个方法输出已知、配对差值已知）；
- 走正式运行用的同一套代码，不另写简化版。至少经过加载、核心计算或判定、保存或冻结、汇总出表这几个环节；
- `expected.json` 写手算结果，`run` 命令一键输出实际结果并逐项比对。

result.json 写 `data.known_answer`：

```json
{"fixture": "src/checks/A.1/", "command": "python src/checks/A.1/run.py", "stages": ["load", "decide", "freeze", "aggregate", "report"], "passed": true}
```

实验审计官独立重跑同一命令，升全集（`scale_to_fullset`）或交分析前在 result.json 写 `data.known_answer_check`，`rerun: true` 且 `passed: true`，系统会检查样例目录和比较定义文件是否存在：

```json
{"fixture": "src/checks/A.1/", "command": "python src/checks/A.1/run.py", "stages": ["load", "decide", "freeze", "aggregate", "report"], "rerun": true, "passed": true, "comparisons": "src/eval/comparisons.json"}
```

实现修复后先重跑样例再重跑实验。若错误出在样例没有覆盖的环节，把这个环节加进样例。纯理论工作用一个手算数值例子代替。

## 比较定义

所有报告的比较写进一个共享文件 `src/eval/comparisons.json`，表格、数据图、分析报告和正文都引用其中的编号：

```json
{"comparisons": [{
  "id": "K1", "treatment": "Joint+Half", "control": "Joint+Whole",
  "metric": "首次达标时间（模拟秒）", "difference": "treatment - control，负数表示更快",
  "cutoff": "预算末轮 420 秒", "denominator": "无", "aggregation": "先逐对求差，再对 24 对等权平均",
  "pairing": "数据集 × 估时方式 × 种子"
}]}
```

比率类指标写清分母和先求比还是先求和。新增或修改比较时只改这个文件，不在代码或正文里另行定义。

## 协议锁定与外部扰动

有主比较时先读 [主张规则](claims.md) 的测量约定。开跑前明确复算需要保留什么。依赖历史的算法，已知答案样例要覆盖最可能出错的状态变化，如首次参与、缺席后重返或恢复。

对手异常低分时主动查同源实现。分母错误就从原记录重算。权重完整且只改评估统计时做同权配对复测。缺失目标对象且无法恢复，或训练路径改变，才重训受影响项。低分可复现且协议正确时保留它。重排实验预算时只扣除还没有执行的部分。

- 探索型研究在 02 锁定基线与评测脚本后，可在获用户确认后用 `action: "problem"` 附 `user_confirmed: true` 把 `protocol.status` 设为 `locked`。
- 原始日志只读保存，执行可续接。显卡被占用等外部扰动只复核受影响的记录，不重跑全部实验。
