# ScientistTwo 科研控制台（Orca 插件）

右侧栏插件，用于查看与控制项目中的 ScientistTwo（Orca 适配版）研究运行。研究记录保存在
项目 `.research/runs/<run_id>/`，面板只是读取/操作同一份记录，关闭后重新打开不会丢失状态。

## 功能

- **流程可见**：运行列表、阶段徽章（局限/想法/基线/实验/消融/写作评审/审计/完成）、当前活动任务、最近事件。
- **证据可追溯**：任务列表（角色 → 代理、是否隔离 worktree、结果摘要/错误）、最优想法、基线 vs 候选全集指标、消融结果、稿件/代码/报告路径。
- **审计结果**：CoE 四项检查（分数复现、规范合规、参考文献核验、方法-代码对齐）PASS/FAIL。
- **流程可控**：
  - 人工 gate 审批/拒绝（可填备注）
  - 暂停/继续（停止派发新任务）
  - 取消运行（停止派发并停止运行中的 worker）
  - 在 Orca 终端推进运行（`python -m scientist_two run <runId>`，在聚焦工作区的 Orca 终端中启动）
  - 改派角色代理（claude / codex / antigravity / cursor / copilot），只影响后续任务
  - 从项目的 `examples/*/problem.json` 创建新运行（orca / demo / mock 适配器）

## 权限（capabilities）

- `workspace:read`：定位当前工作区项目路径
- `terminal:send`：在 Orca 终端启动 `scientist-two run`
- `settings:own`：配置 Python 命令与 CLI 模块名（默认 `python` / `scientist_two`）
- `storage:own`、`notifications:show`

## 开发和验证

```bash
orca plugin validate . --json
orca plugin test . --json
orca plugin check . --json
npx tsc -p . --noEmit
```

- `orca plugin test` 会运行 `src/panel.test.tsx` 与 `src/worker.test.ts`（面板交互、gate 审批、worker 读写 `.research`、通过 Python CLI 执行 pause/resume/reassign/create、在终端启动运行）。
- `orca plugin check` 会按 `src/panel.check.ts` 的四个场景（empty / running / gate / complete）用 `fixtures/` 里的示例项目渲染面板。
- worker 通过 `python -m scientist_two` 调用控制/创建命令；在仓库内开发时会自动把仓库根目录加入 `PYTHONPATH`。若作为独立插件安装到其他项目，请在项目里安装 `scientist-two-orca` 包（`pip install -e <repo>`），或在插件设置里把 `pythonCommand` / `cliModule` 指向可用的环境。

## 加载到 Orca

```bash
# 开发调试（每次保存自动重载）
orca plugin dev watch ./orca-plugin/scientist-two

# 或安装
orca plugin install ./orca-plugin/scientist-two --approve
```

安装后打开右侧栏 **ScientistTwo** 面板。
