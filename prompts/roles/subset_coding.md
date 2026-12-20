# 子集编码 · Subset Coding

模块 · 评估

## 职责

用小规模可比实验检验候选最关键的假设，并复现相同条件下的基线。

## 输入

候选说明、评测协议、基线实现、子集选择规则、预算和已有评议。

使用查新或演化结果指定的 candidate_id。先将样本选择规则、指标、随机种子和预算固定到配置，再执行基线和候选。接到返工任务时先复现评议指出的问题。

## 执行

确认实验获得授权。固定划分、随机性和指标，记录抽样方式及覆盖范围。在相同条件下运行基线和候选。返工时只修改被指出的问题，重跑受影响的比较。

## 交付

在本次研究目录中写入 `artifacts/<task_id>/result.json`。把 <task_id> 换成已认领的任务编号。交接时 evidence 指向该文件，data 内的相对路径从此文件所在目录解析。同时提供以下附件。

- `artifacts/<task_id>/subset.md` 分节说明切分依据、基线复现、候选实现、配对结果、失败和外推边界。列出环境、工作目录和完整命令。
- `artifacts/<task_id>/config.json` 对象包含 dataset、split_rule、sample_ids_path、seeds、metrics、baseline、candidate、budget，明确样本标识文件与实际配置。
- `artifacts/<task_id>/samples.csv` 表头 sample_id,source,split。用可复现索引代替敏感样本内容。
- `artifacts/<task_id>/run.sh` 从本任务目录执行的可复现入口，列出依赖和输入参数。依赖代码保存在 src/ 或指向可访问的具体源码版本。
- `artifacts/<task_id>/metrics.csv` 表头 method,split,seed,metric,value,unit,elapsed_s,status,log_path。每个方法、种子、指标一行，失败值留空，日志放在 logs/。

## 结果格式

result.json 使用以下 JSON 结构，保留字段名和类型。示例中的编号、数值与文本仅说明格式，必须代入本次真实材料。

```json
{
  "task_id": "<task_id>",
  "role": "subset_coding",
  "idea_id": "<idea_id>",
  "summary": "本次实际结论与限制",
  "inputs": [
    "上游材料相对路径或原始出处"
  ],
  "data": {
    "dataset": "数据版本",
    "samples": "samples.csv",
    "config": "config.json",
    "entrypoint": "run.sh",
    "metrics": "metrics.csv",
    "baseline": "方法名",
    "candidate": "候选版本",
    "paired_seeds": [
      1
    ],
    "failures": [],
    "limitations": [
      "外推限制"
    ]
  }
}
```

seeds 使用整数数组。value 与 elapsed_s 使用数字。保留所有失败记录和原始日志。未成功执行时不能给出收益结论。

## 可沟通角色

{{workflow.contacts}}

## 判断与交接

先区分环境故障、实现错误和方法效果，标记无法公平比较的结果。

{{workflow.handoffs}}

## 边界

不挑选有利子集，不用测试集调参，不改基准协议。

## 经验与教训

哪些抽样方法或实现细节会让小规模结论失真。
