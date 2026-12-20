# Bandits (FVTG-CP) — ResearchCopilot 示例问题包

参考页面：<https://scientist-two.github.io/#theory/Bandits%20(FVTG-CP)>
参考生成论文：[Bandits_FVTG-CP.pdf](https://scientist-two.github.io/generated-papers/theory/Bandits_FVTG-CP.pdf)

该问题包把参考页面中的生成论文作为“参考路径”，把 **UP-OCP（Online Conformal Prediction via Universal Portfolio Algorithms, Liu et al., ICML 2026）** 作为人类 SOTA 基线，供 ResearchCopilot 闭环发现新的在线共形预测方法。

## 文件

- `problem.json`：结构化问题规范（研究问题、基线、基准协议、指标、约束、验收标准、角色代理映射、预算）
- `problem.md`：人类可读说明
- `benchmark/`：离线确定性基准
  - `streams.py`：8 条 stream（4 股票代理 + 1 电力代理 + 3 类非平稳合成 score stream；全集 2 seeds）
  - `methods.py`：ACI / Decaying-ACI / KT-like / UP-OCP 基线 + FVTG-CP 参考实现（含 4 个消融开关）
  - `metrics.py`：coverage / avg_width / longest_error_run / max_width
  - `run_benchmark.py`：CLI 入口与协议哈希
- `demo_adapter.py`：脚本化参考路径演示适配器（真实执行基准/消融/答辩实验/分数复现）
- `reference_registry.json`：离线参考文献核验表（真实 Orca 运行用搜索代理实时核验）

## 直接运行基准

```bash
python -m examples.bandits_fvtg_cp.benchmark.run_benchmark --method up_ocp --split subset
python -m examples.bandits_fvtg_cp.benchmark.run_benchmark --method fvtg_cp --split full
python -m examples.bandits_fvtg_cp.benchmark.run_benchmark --method fvtg_cp --split full --no-thermostat
```

## 运行 ResearchCopilot 演示

```bash
python -m research_copilot init --problem examples/bandits_fvtg_cp/problem.json --adapter demo --run-id bandits-fvtg-cp-demo
python -m research_copilot run bandits-fvtg-cp-demo
python -m research_copilot status bandits-fvtg-cp-demo
```

真实 Orca 多代理运行：

```bash
python -m research_copilot init --problem examples/bandits_fvtg_cp/problem.json --adapter orca --run-id bandits-orca
python -m research_copilot run bandits-orca
```

## 诚实说明

- 离线基准使用确定性合成序列代替未再分发的第三方股票/电力原始数据；简化基线共用因果 EWMA 尺度。绝对数字与论文不同，但协议、指标与非平稳/偏斜/突发结构保持可比。
- `demo` 适配器是脚本化的参考路径，不是新的自主发现；它仍真实执行基准、消融、补充实验与分数复现，用于验证系统机制和 Orca 面板。真实自主研究请使用 `--adapter orca`。
