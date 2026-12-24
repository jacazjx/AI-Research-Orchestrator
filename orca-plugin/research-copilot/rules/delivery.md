# 研究成果包

交付给研究者的是能独立打开、修改和复算的完整目录。SOLUTION.md 解释方案，README.md 指导复现，任务 result.json 是内部凭证，三者都不能代替成果文件。

## 整理

交付整理员按任务提示在项目根目录创建 `deliverables/<run_id>/<打包任务ID>/`，例如 `deliverables/agent-…/t91-1/`。以当前候选和 approval.version 为准。新一轮打包用新任务目录，不覆盖历史交付。只复制当前版本所需的文件及依赖，不使用指向工作区的链接，不递归复制 deliverables、密钥、缓存或无权分发的材料。

- manuscript/ 放论文 PDF、完整 LaTeX 工程、所有子文件、文献库、本地模板和排版依赖。随稿带上全部论文用图、可编辑图源、绘图脚本、作图数据和表格源。内嵌表格注明所在的 TeX 文件。
- src/ 放正式实现、分析与复现脚本、配置和环境依赖，保持相对路径可用。按需要收录其他本地模块。只给代码仓库地址或方案说明不算交付。
- results/ 放机器可读的主结果表、分条件或逐次结果、消融、失败样本和必要统计量。带上复算依赖的日志、划分和索引。大体积或受限数据、模型权重按用户约定处理，写清获取方式和缺失时无法复现的步骤。
- README.md 写明入口、执行顺序、数据与资源需求、复现范围、限制。manifest.csv 列出全部交付文件、相对路径、版本和来源。可另在项目内提供同版 ZIP。缺少必要材料时返回对应角色补齐，不造占位文件。

在成果目录内写 delivery.json。以下 files 各项都是**相对于该目录的实际非空文件**。图源、插图、入口代码、配置和结果各选一个代表文件供面板直达，其余文件仍须随包提供并列入清单。下例中的前十项必填。replay、dependencies、supplement、statistics、diagram 按实际材料选填。若另有 ZIP，archive 填相对于项目根目录的路径，否则省略。

```json
{
  "idea_id": "A",
  "manuscript_version": "paper-v2",
  "files": {
    "pdf": "manuscript/paper.pdf",
    "latex": "manuscript/paper.tex",
    "bibliography": "manuscript/references.bib",
    "figure": "manuscript/figures/main.pdf",
    "figureSource": "manuscript/figures/plot.py",
    "code": "src/main.py",
    "config": "src/config.yaml",
    "results": "results/main.csv",
    "guide": "README.md",
    "manifest": "manifest.csv",
    "replay": "src/reproduce.py",
    "dependencies": "src/requirements.txt",
    "supplement": "results/ablation.csv"
  },
  "archive": "deliverables/study-A-paper-v2.zip"
}
```

## 验收

用同一候选、同一稿件版本交给审计官。审计官从任务 delivery 指向的目录独立检查。在独立临时副本中按说明编译论文、检查插图和引用、从交付的结果与日志核对主表及反例。检查正式实现和配置确实对应论文。如有 ZIP，检查解压后同样可用。只执行获准的步骤，区分已复算、已重训、仅提供说明的范围。交付程序只验证入口，不自动执行包内代码。

四项审计通过且无阻断时用本次审计任务的 result.json 执行 deliver。交付完成后向用户直接提供成果目录和有用的文件链接，说明已验证的范围和未包含的材料。包装不全退回 release_packager，修稿或补实验仍按原路径重新评审。
