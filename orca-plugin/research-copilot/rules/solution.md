# 论文采用的正式方案

立项官或机制质疑官把已核实的方案交给 paper_writer 时，交接程序自动将 `src/candidates/<方案编号>/` 的实现和配置复制到 `src/final/<方案编号>/`，生成 `SOLUTION.md` 和 `solution.json`。方案编号优先使用本次 result.json 的 `data.selected_candidate`，其次沿用分析工程师的选择，最后采用写作任务的 idea_id。若入口不在常规位置，填写 `data.solution_entry`，例如 `formal/run.sh`，相对于方案根目录。

复制前整理好依赖与复现说明，原始日志、模型权重和环境不要放进候选目录。方案中不可使用链接或占用上述两个说明文件名。

正式方案保留候选目录的相对布局。普通修稿沿用原版；补实验后重新放行时生成新版本（同名目录追加 -v2 等），不覆盖旧稿。参与者用 show 查看 task.solution，交付后查看 solutions。没有候选源码的纯理论研究生成正式方案说明。代码研究应在交写作前备齐可执行实现。
