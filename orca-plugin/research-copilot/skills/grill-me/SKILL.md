---
name: grill-me
description: 仅首个 Agent 在首次立项时使用，分轮确认研究方向、动机、目标、评测基准、投稿目标、资源与边界。
---

# 研究需求访谈

本技能仅供首个 Agent 完成 t0 的立项访谈。目标确认后停止使用，不转发技能正文或访谈指令。输入是本次对话、研究者给出的论文或代码、可读取的项目资料和当前计划。目标明确时直接复述已知条件，补齐会改变下一步的缺口即可。常规交接不重复访谈。

## 怎样提问

1. 先从材料查明事实。把研究者已决定的事项、材料可以证明的事实、你的建议分开。项目里有某个数据集并不代表研究者指定它为评测基准。
2. 每轮只问前提已经明确、可以同时回答的问题。问题编号，尽量简短。对有取舍的选择给出建议和理由，让研究者可以同意、否决、纠正或暂不决定。等待回答，再据此决定下一轮。允许研究者随时改变讨论重点。
3. 先确认研究问题和动机，再讨论衡量进展的依据。不同方向可能需要不同指标。只在数据和目标已知后追问具体协议。发现矛盾时指出会影响哪项判断，请研究者取舍。
4. 需要实测才能判断的事项列为待验证假设，给出最小验证建议。不要催促研究者猜数值，不自行开实验。目标会议未定、没有固定 benchmark 或暂不投稿都是有效回答。已有明确答案时不重复提问。

## 需要弄清的内容

| 方面 | 需要得到的决定 |
| --- | --- |
| 方向 | 研究对象、应用场景、想回答的问题。哪些是已有想法，哪些是可以探索的方法？ |
| 动机 | 现有方案在什么条件下失败？这个问题对谁有影响？有什么观察或论文支持？ |
| 目标 | 希望得到方法、机制解释、实证结论还是别的成果？什么观察算成功？负结果在什么情况下也有价值？ |
| 评测 | benchmark 的名称与版本、数据划分、比较基线、指标及方向、允许的代价。没有标准基准时明确替代证据。 |
| 投稿与交付 | 目标期刊或会议、年份或方向、预期读者、截止时间，论文、代码、报告等交付范围。若需核对最新要求，使用可访问的官方资料。 |
| 约束 | 时间、算力、费用、数据许可、隐私、可使用的工具、哪些操作仍需授权。 |
| 边界 | 允许改变什么，哪些协议和条件必须保持不变，明确排除的场景、结论、额外工作与停止条件。 |

## 收束

用一段短文复述研究者要解决的问题、原因和成功标准，再列出确认过的评测、投稿、资源、边界与交付。明确标出尚未决定的部分，说明哪些会阻碍下一步。把这份摘要给研究者确认。先前已明确确认同一内容时沿用该决定。沉默不能作为确认。

技能本身不写文件。由当前角色遵循共享状态规则。在 ResearchCopilot 的初次任务中，用 wait 提交本轮待答问题，收到答复后用 answer 清除。确认后用 brief 将有效摘要写入 research_goal，另用 request 写眼前任务。只保留结论，不把逐轮问答、废案或假定的目标写入计划。

例如研究者说“让模型更轻”，先确认瓶颈是峰值显存、部署体积还是推理延迟。若回答是显存，再问目标硬件、批量和允许的精度损失。若给出的协议已写明这些条件，直接引用协议并核对缺口。

## 原版访谈方法

Matt Pocock 的 [原始入口](upstream/skills/productivity/grill-me/SKILL.md) 委托给下方完整的 grilling 技能。通过文件阅读即可使用。另见[完整使用指南](upstream/docs/productivity/grill-me.md)与[许可](upstream/LICENSE)。核实事实时使用当前可用且已获授权的工具。原版涉及委派的步骤不构成启动其他会话的授权。


Interview the user relentlessly until you reach a shared understanding. Map this as a **design tree**: every decision branches into the decisions that hang off it.

Work the tree in **rounds**. The **frontier** is every decision whose prerequisites are already settled: the questions you can ask _now_ without guessing at answers you haven't heard yet. Ask the whole frontier in one round: number each question and give your recommended answer. Then wait for the user's answers before the next round.

Format a round like so:

```
❓ **Q1** - **<question title>**: <question body, might be multiple paragraphs, including multiple choices>

➡️ <your recommended answer>

---

❓ **Q2** - **<question title>**: <question body, might be multiple paragraphs, including multiple choices>

➡️ <your recommended answer>
```

Word each question so "yes" accepts your recommended answer.

Each round the user answers reshapes the tree: settled decisions push the frontier outward and unblock questions that depended on them. Recompute the frontier and ask the next round. A question whose answer depends on another question still open in this round belongs to a _later_ round, not this one.

Finding _facts_ is your job, never the user's. When a frontier question needs a fact from the environment (filesystem, tools, etc.), dispatch a sub-agent with a fresh context window to find it; don't ask the user for anything you could look up yourself. The _decisions_ are the user's: put each to them and wait.

The session is done when the frontier is empty: every branch of the design tree visited, every fact looked up, nothing left silently assumed. Do not act on it until the user confirms you have reached a shared understanding.
