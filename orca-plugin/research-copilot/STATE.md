# 工作区共享记忆规范 v3

16 个角色在同一工作区按任务交接。每项研究有独立的 `memory/` 目录。共享记忆分三层，**计划和状态只看现在，只有经验与教训按时间追加**。

| 文件 | 回答的问题 | 写入规则 |
| --- | --- | --- |
| `plan.json` | 要解决什么问题，现在要做什么？ | title 是题目，research_goal 是用户确认的研究目标，steps 只放未结束任务的最新要求。完成、移交或停止时移除对应待办，保留研究目标。取消整项研究时清空目标与待办。 |
| `state.json` | 现在进展如何？ | 保留当前状态、未结束任务、认领关系、待答问题、输入证据和有效成果位置。已解决的问题、旧负责人、失效的阻碍立即清除。 |
| `lessons.jsonl` | 哪些经验值得复用，哪些错误应避免？ | 每行一条经验或教训，按时间追加。记录观察、建议、证据及适用的角色和候选。只有明确提交 learn 时才写入。 |

不在计划或状态中写时间线、旧版本、已完成清单、变更原因、对话摘录或操作日志。不得用“原计划……现改为……”保留废案。直接把仍然有效的要求写成完整句子。例如将“使用全部数据”改为“只比较公开子集”，计划里只留下后一句。

研究材料放在 `artifacts/<任务编号>/`，记忆里只引用当前需要的证据位置。图中的可选方向由 `WORKFLOW.md` 定义，分工由 `roles.json` 定义。不得把整张协作图、所有角色或完整实验记录复制进记忆。

## 研究目标

入口角色与研究者确认方向、动机、目标、benchmark、基线、指标与成功标准、目标期刊或会议、资源约束、研究边界和交付物，用 brief 将有效摘要写入唯一的 `research_goal`。尚未确定或不适用的项目据实标注。`request` 单独描述眼前工作，后续交接只改变待办。以下是示例，目标和预算以用户实际要求为准。

```json
{"rev":1,"action":"brief","task":"t0","title":"低成本表格分类","research_goal":"面向在线表格分类，解决基线推理过慢的问题。在 OpenML-CC18 上比较现有基线，准确率持平时降低中位推理延迟。固定划分和硬件，单卡预算，不改变输入特征。目标会议待定，交付论文与复现代码。","request":"从现有基线中定位最耗时的步骤。"}
```

每位角色认领和交接前都要用 `node state.mjs plan` 重读目标，说明当前证据如何回答研究问题。若拟议任务偏离目标，先向上游澄清，必要时 wait 询问用户。只有用户明确更改目标，才在 plan 或 answer 中同时提交完整的 `research_goal` 和 `user_confirmed: true`。此标记由提交者据实填写。旧目标直接替换，不保留变更记录。

运行 `node state.mjs skills` 查看当前研究启用的技能和相对研究目录的文件位置。此清单只包含共享技能。首次启动的立项访谈技能只供首个 Agent 在 t0 任务使用，不得传给其他会话。

## 投稿目标和评审

投稿目标明确时，在 brief 中附 `"review_target":{"venue":"会议 A","edition":"2027 主会","direction":"小样本表格分类"}`。venue 使用稳定的会议或期刊名，edition 写届次和赛道，期刊写当前年份和文章类型。direction 填本稿的研究方向，供优先筛选同类论文。数量不足时可以用同一场所其他方向的论文补足，不改变本稿方向。暂未决定时省略这个字段。后续用 plan 或 answer 补充或修改时一并给出 user_confirmed 为 true，保持 research_goal 与之相符。变更后正在进行的比较需要重做。

同行评审和元评审分别遵循 [SCORING.md](SCORING.md)。先写本任务 comparison.json，提交 `{"action":"compare","task":"t9-1","rev":12}`（换成当前任务和版本）。成功后才写带评分的 result.json 并交接。评分报告与对照论文存放在任务目录，不写进共享计划或状态的历史记录。

## 读取和认领

进入本次研究目录，阅读本规范、WORKFLOW.md、roles.json 和 prompts/common.md。按当前任务的角色标识读取 roles.json 中 prompt 指向的文件。以本次研究保存的角色说明为准。需要 Node.js 18 或更新版本。

1. 运行 `node state.mjs plan`，读取 title、research_goal 和 steps。steps 用任务编号对应当前要求。research_goal 包含用户确认的目标、范围、预算、授权和交付标准。
2. 运行 `node state.mjs show`，读取当前 rev、status 和 tasks。按编号找到自己的任务，核对 role、idea_id、state 和 evidence。rev 仅用于防止并发覆盖。outputs 按候选版本保存当前成果位置。
3. 按需运行 `node state.mjs lessons` 查看最近 30 条经验与教训。需要完整内容时使用 `node state.mjs lessons all`。以当前计划和状态为准，旧经验不会自动改变计划。
4. 只认领发给自己且仍为 ready 的任务。例如 show 返回 rev 为 1 时使用 `node state.mjs claim t0 limitation_extractor 1`，参数依次是任务编号、角色和刚读到的 rev。身份优先取 ORCA_AGENT_SESSION_ID，其次取 ORCA_TERMINAL_HANDLE。两者均不可用时，核实自己的 Orca 会话标识再设置 RESEARCH_COPILOT_ACTOR。不得借用别人的身份。
5. 认领成功后再执行。独立评议与被评议工作由不同会话承担。并行任务使用各自的产物目录。更新前重读当前计划和状态。若其他角色先提交，重新判断后再更新，不重复发起已完成的交接。

## 更新

以 UTF-8 JSON 向 `node state.mjs apply -` 传入操作，或用 `node state.mjs apply <文件路径>` 读取自己的临时请求。请求文件不放进 memory。不要手工修改记忆或其他角色的材料。每次提交填写 action 和 rev。任务操作另填 task。工具只接受已认领角色对本任务的更新，认领和恢复除外。

| 操作 | 含义 |
| --- | --- |
| brief | 仅入口任务首次提交 title、research_goal 和当前 request。确认后才可交接。 |
| plan | 用 request 完整替换自己的任务要求，不影响并行分支。可同时更新题目 title。变更研究目标遵循上面的确认规则。 |
| wait / answer | wait 的 message 只写当前待答问题。answer 清除问题，若答复改变工作内容，用 request 替换当前要求。用户明确改变研究目标时按上述规则更新 research_goal。 |
| learn | 在交接或停止前，按需提交 kind、observation、takeaway、evidence。经验用 experience，教训用 lesson。说明什么条件下观察到了什么、以后怎么做、依据在哪里。不记录普通认领、切换或等待。 |
| compare | 两位评审在评分前分别登记本稿与历年论文的比较。成功后当前任务仅增加 compared_version，表示可以对这个版本评分。 |
| handoff | 提供 evidence 和非空 next。每项写 role、idea_id 和完整 request，可分别指定 evidence。移除原任务及其计划，创建接手任务及相应计划。 |
| recover | 先确认原会话停止或明确放弃，提供 evidence。解除原认领并保留当前要求、输入和待答问题。超时和沉默不能证明退出。 |
| stop | 结束本候选并移除它的计划，不影响其他分支。值得保留的负结果先写入研究材料，可复用的教训用 learn 记录。 |
| deliver | 到达工作流出口并核实成果后提交 evidence。同一候选只保留最新交付位置。 |
| pause / resume | 暂停时用 message 写明当前阻碍，继续时清除。暂停期间只接受继续或取消。 |
| cancel | 用户明确要求取消整项研究时执行。清空所有待办与失效目标。 |

例如，以下操作分别表示替换当前计划、记录一条教训、交接给下一个角色。请使用真实编号、版本和证据。

```json
{"rev":4,"action":"plan","task":"t3-1","request":"在公开子集上复现基线，按来源拆分训练集和评测集。"}
```

```json
{"rev":5,"action":"learn","task":"t3-1","kind":"lesson","observation":"按行随机拆分时，同一来源的样本出现在训练集和评测集。","takeaway":"先按来源分组，再分配数据集。","evidence":"artifacts/t3-1/split.md"}
```

```json
{"rev":6,"action":"handoff","task":"t3-1","evidence":"artifacts/t3-1/result.json","next":[{"role":"subset_critic","idea_id":"A.1","request":"独立核对子集划分与基线可比性，判断是否值得做全集实验。"}]}
```

并行交接时在同一个 next 数组中列出各分支。用可读的候选编号和版本区分研究材料。每条 request 应能独立说明待答问题、工作范围和需要的证据。

## 角色会话目录

`memory/state.json` 中的 `role_sessions` 为 16 个角色各保留一项。未登记时为空数组。窗口以候选版本和任务区分，同一角色可以并行服务多个候选。下例展示其中两项，尖括号中的内容由 Orca 实际提供。

```json
{
  "role_sessions": {
    "subset_coding": [
      {"idea_id": "A.1", "session_id": "<Orca 会话 ID>"},
      {"idea_id": "B.1", "task_id": "t8-2", "session_id": "<另一会话 ID>", "terminal_handle": "<终端句柄>"}
    ],
    "subset_critic": []
  }
}
```

- 入口窗口由插件根据 Orca 的启动回执登记。新角色认领时自动登记自己的窗口。session_id 使用 Orca 的会话编号，不使用模型供应商的线程号或桌面窗口号。仅有终端句柄时 session_id 为 null。首次登记可能改变 rev，认领前读取 show。
- task_id 表示该窗口正在处理或等待认领的任务。交接或结束该任务后移除 task_id，保留当前候选的联系地址供下游咨询。返工时新认领的窗口替换同一候选的旧联系地址。recover 移除被释放的窗口，cancel 清空目录。这里不保存消息正文、通信历史或会话更换记录。
- `node state.mjs contacts subset_critic` 显示子集评议者可以咨询的角色及窗口。使用自己角色的英文标识替换 subset_critic。可咨询对象按本次研究 WORKFLOW.md 的直接入边和出边合并去重，排除用户、交付物和自己。upstream 表示可回问，downstream 表示可交接。两者均为 true 时仍只显示一次。非相邻角色通过共享材料获取信息，不直接发消息。roles.json 中的 contacts 是创建研究时生成的副本。若有多个窗口，核对 idea_id 和 task_id，不要群发。不论能否咨询，正式交接都受工作流约束。
- 对聊天窗口先用 `orca agent show orca_session_id:<ID> --json` 确认会话仍在目标工作区，再用 `orca agent send orca_session_id:<ID> <问题> --json`。对终端使用当前有效的 terminal_handle 和 `orca orchestration send --to <终端句柄> --type question --subject <主题> --body-file <文件> --json`。终端句柄在 Orca 重启后可能失效。找不到窗口时不要猜号或重复发送。
- 确认某个空闲地址失效时，使用 apply 提交 action 为 forget，附 rev、role、idea_id、session_id 或 terminal_handle，以及确认依据 evidence。仍被认领的任务要按 recover 处理，不能只清除地址。

## 如何通知接手者

每次交接后，发出者负责通知本次回执 next 中的每个任务。先查看 role_sessions 中有无适合该候选的现有会话。只使用回执返回的新任务编号。调用 `node state.mjs prompt <任务编号>` 获取交接提示。读取 roles.json 对应角色的 agent、model、effort。有明确分工按分工执行，未指定时用当前可用的 Orca Agent。指定配置不可用时询问用户。使用本机 Orca CLI 指南，下面 orca 代表 ORCA_CLI_COMMAND 指定的可执行文件。

- 新会话使用 `orca agent launch --worktree current --agent <agent> --prompt <完整提示> --json`。按需加 --model 和 --effort。命令在原共享工作区运行。不要为每个角色创建不同的研究目录。
- 已有合适的同角色聊天会话时，使用 `orca agent send <会话ID> <完整提示> --json`。终端会话使用 `orca orchestration send --to <终端句柄> --type handoff --subject <任务编号> --body-file <提示文件> --json`。不要向终端模拟输入。
- 发出消息不代表认领。认领提交成功才改变 owner。发出者通知完各分支即可结束本轮，无需等下游回报。交接失败时 ready 仍在共享记录，向用户报告任务编号。任何参与者恢复时可检查未认领任务。先查 Orca 现有会话与启动回执，核实未送达再按原编号补发，不能再创建同一任务。丢失启动回执时遵守 Orca 的 retry-launch 规则。
- 每次开始实验、通知下一位或交付前重新检查状态与资源。暂停或取消时通知在途会话，分别确认外部计算已安全停止。状态文件不会强行中止进程。不得自行发布、推送或投稿。

## 结束条件

任何 waiting 任务使面板显示等待用户，其他可执行分支仍可继续。只要还有未结束的任务，整项研究就不能宣布完成。所有任务结束后，有交付物为 completed，全部停止且无交付为 stopped。用户取消为 cancelled。无进展时写明阻碍，选择等待用户、停止当前候选或按授权暂停，不机械重复。任务连通只能证明路径存在，不能保证研究一定成功。
