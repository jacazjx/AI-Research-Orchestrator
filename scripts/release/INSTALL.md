# ResearchCopilot 安装指南

先打开 Orca Desktop（1.4.248 或更新版本），安装 Node.js 18 或更高版本，并登录至少一个受支持的 Agent。请完整解压 ZIP，保留安装脚本和 `research-copilot` 文件夹的相对位置。无需 Git、TypeScript 或 Python 即可安装。

## Windows

双击 `Install-Windows.cmd`。查看 Orca 列出的来源和权限，确认后输入 `y` 并回车。直接回车取消。

## macOS 和 Linux

在解压后的目录打开终端，运行 `node install.mjs`。安装脚本在 macOS 使用 `orca`，在 Linux 使用 `orca-ide`。如果命令不在 PATH 中，可设置环境变量 `ORCA_CLI_COMMAND` 指向 Orca CLI 的完整路径。

## 手动安装

也可以在本目录运行 `orca plugin install ./research-copilot`（Linux 使用 `orca-ide`）。如果 Orca 要求授权，核对权限后执行它在本机给出的完整命令。

## 开始使用与更新

安装后，在 Orca 右侧打开 ResearchCopilot，选择立项官，点击「开始研究」。Dashboard 默认也在右侧。Windows 左侧入口属于可选功能，需要 Python 和 Electron 打包工具，见[安装说明](https://github.com/jacazjx/AI-Research-Orchestrator#安装说明)。

以后从 [Releases](https://github.com/jacazjx/AI-Research-Orchestrator/releases/latest) 下载新版并重新安装即可。保留旧插件的数据，无需先卸载。0.8.0 起，插件升级时会备份并替换已登记本机研究工程中的框架文件，保留任务、实验记录与论文。
