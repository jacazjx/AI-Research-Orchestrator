# 在 ResearchCopilot 中使用

从本次研究目录的 SKILL.md 了解怎样从目标找到限制、推出可检验的预测，再用证据决定取舍。按当前任务应用，遵守 STATE.md 的交接格式和角色阅读范围。系统视角贯穿全部阶段，不要求每个角色重复分析或写论文。没有足够材料时说明还不能判断什么。

- 立项官把场景、最终目标与约束落进 research_question 和 protocol。构思者从限制推出最小干预，说明局部行动如何影响最终结果。
- 查新角色把最强替代解释、对照和可推翻的条件放入 data.questions。核查外部工作的实质差异时用 research-novelty-positioning。
- 实验工程师按同一样本记录决策时可见的信息、动作、结果与代价。实验审计官按 control_check 核对比较条件和原始测量，区分科学失败与实现错误。
- 分析工程师用 variants.csv 和 analysis.md 连接假设、预测、观测与反例。机制质疑官检查预测是否能区分解释，把成立范围和剩余疑问落入 value.findings。纯统计估计交 statistical-analysis。
- 故事大纲作者在 pitch 阶段提炼不同的冲突故事，在 blueprint 阶段从已有日志挖出贯穿案例、逐节悬念链、正附录裁切清单与唯一术语表，并在 integrate 阶段总装把关。编辑在 select 阶段说明取舍。
- 图表设计师在 opening_figure 阶段审阅蓝图并可反建议拆图，视觉先行制作可编辑首图（概念图交 paper-architecture-diagram，数据图交 paper-figures-tables），首读通过后再在 figures 阶段出齐全部主图与关键表。
- 正文执笔人在 opening 阶段配合首图制作试读首页，在 draft 阶段看图按蓝图展开全文（遇到逻辑断点或图表缺漏可直接回商大纲或画图），在 sync_figures 与局部退修时精准更新正文与回应。
- 编辑在 read 阶段先合上蓝图只读首页与首图并提交 page_read，再核对蓝图与图源；全文编辑先执行只看图表测试（figure_skim）再通读全文提交 first_read，之后用 node state.mjs show 对照 story、blueprint 和 inquiry.value.findings，排查技术报告味并按根因分流（story / figure / writing / erratum）。
- 同行与元评审先各自提交 first_read，再根据最有辨别力的证据复核初读判断。指出即使作者修完全部文字问题，仍会影响研究价值的疑问。
- 盲排员只按专用提示里内嵌的通用问题判断卡片价值与可信度，不读取本文件、技能库或原稿。不得把排序当作机制验证。
- 交付整理员在原有清单中标明主结论和反例的复算路径。一致性审计官从包内证据独立核对一项关键判断，检查正文中的范围、计量单位与实现前提。

只有本次启用的技能可供调用。已有结果不足时保留疑问，不代替研究者更改目标或授权。
