import fs from 'node:fs'
import path from 'node:path'

// Paths in delivery.json are relative to this edition, never to the mutable workspace.
const required = {
  pdf: ['论文 PDF', /\.pdf$/i],
  latex: ['LaTeX 源稿', /\.tex$/i],
  bibliography: ['参考文献', /\.(bib|bbl)$/i],
  figure: ['论文插图', /\.(pdf|png|svg|eps|jpe?g)$/i],
  figureSource: ['可编辑图源', /\.(tex|tikz|py|r|m|jl|ipynb|pptx|svg|drawio|xlsx|ai|gp)$/i],
  code: ['代码入口', /\.(py|sh|r|m|js|ts|mjs|jl|ipynb|cpp|c|java|rs|go|ps1|bat|cu|lua|scala|smk)$/i],
  config: ['实验配置', /\.(json|toml|ya?ml|ini|cfg|txt|py|sh|xml|r)$/i],
  results: ['实验结果', /\.(csv|tsv|jsonl?|parquet|xlsx|npz|h5|mat|arrow)$/i],
  guide: ['复现说明', /\.(md|txt|pdf|html)$/i],
  manifest: ['交付清单', /\.csv$/i]
}
const extra = ['supplement','diagram','statistics','replay','dependencies']

function localFile(root, relative) {
  if (typeof relative !== 'string' || !relative || path.isAbsolute(relative)) return null
  const full = path.resolve(root,relative)
  if (!full.startsWith(root + path.sep)) return null
  const stat = fs.statSync(full,{throwIfNoEntry:false})
  if (!stat?.isFile() || !stat.size || fs.realpathSync(full) !== full) return null
  return full
}

export function readDelivery(project, run, edition, idea, version) {
  if (path.basename(run) !== run || /^\.{1,2}$/.test(run) || !/^(t\d+-\d+|working)$/.test(edition)) {
    throw new Error('交付目录无效')
  }
  const base = fs.realpathSync(project)
  const directory = 'deliverables/' + run + '/' + edition
  const root = path.join(base,directory)
  const index = localFile(root,'delivery.json')
  if (!index) throw new Error('缺少 ' + directory + '/delivery.json')
  const record = JSON.parse(fs.readFileSync(index,'utf8'))
  if (record.idea_id !== idea || !record.manuscript_version || (version && version !== record.manuscript_version)) {
    throw new Error('成果包与放行候选或稿件版本不一致')
  }
  const files = {}
  for (const [key,[label,extension]] of Object.entries(required)) {
    const relative = record.files?.[key]
    if (!localFile(root,relative) || !extension.test(relative)) throw new Error('成果包缺少有效的' + label + '（' + key + '）')
    files[key] = relative
  }
  if (files.figure === files.figureSource) throw new Error('请分开提供插图和可编辑图源')
  for (const key of extra) {
    if (localFile(root,record.files[key])) files[key] = record.files[key]
  }
  const archive = /\.zip$/i.test(record.archive) && localFile(base,record.archive) ? record.archive : null
  return { idea, edition, version:record.manuscript_version, directory, files, archive }
}

export function approvedDelivery(project,run,task,evidence,root) {
  if (task.role !== 'release_auditor' || !task.delivery || !task.approval ||
      evidence !== 'artifacts/' + task.id + '/result.json') throw new Error('交付须引用本次审计任务的 result.json 与已放行成果包')
  const row = JSON.parse(fs.readFileSync(path.join(root,evidence),'utf8'))
  const data = row.data
  if (row.task_id !== task.id || row.idea_id !== task.idea_id || row.role !== task.role ||
      data?.manuscript_version !== task.approval.version) throw new Error('终验任务、候选或版本与放行稿不一致')
  const checks = ['numbers_match_logs','method_matches_code','citations_complete','reproducibility_ready']
  if (data.decision !== 'deliver' || !checks.every(key => data.checks?.[key] === true) ||
      !Array.isArray(data.blocking_issues) || data.blocking_issues.length) throw new Error('终验四项须全部通过、无阻断项且明确裁决 deliver')
  const delivery = readDelivery(project,run,task.delivery.edition,task.idea_id,task.approval.version)
  if (JSON.stringify(delivery) !== JSON.stringify(task.delivery)) throw new Error('交付入口已变更，请重新打包核验')
  return delivery
}

// Historical runs may have a locally unpacked edition beside their original ZIP.
// Never infer a reviewed draft from the workspace's current manuscript/paper.pdf.
export function studyDeliveries(dir, state) {
  const project = path.resolve(dir,'../../..')
  const run = path.basename(dir)
  const rows = []
  for (const [idea,evidence] of Object.entries(state.outputs || {})) {
    const saved = state.deliveries?.[idea]
    try {
      const prior = saved ? null : localFile(fs.realpathSync(dir),evidence)
      const result = prior && JSON.parse(fs.readFileSync(prior,'utf8'))
      const edition = saved?.edition || result?.task_id
      const version = saved?.version || result?.data?.manuscript_version
      if (!edition || !version || edition === 'working') continue
      rows.push(readDelivery(project,run,edition,idea,version))
    } catch (error) {
      if (saved) rows.push({idea,edition:saved.edition,version:saved.version,error:error.message})
    }
  }
  const working = path.join(project,'deliverables',run,'working','delivery.json')
  if (fs.existsSync(working)) {
    for (const idea of Object.keys(state.outputs || {})) {
      try {
        rows.push(readDelivery(project,run,'working',idea))
        break
      } catch { /* A working copy is optional and may belong to a different candidate. */ }
    }
  }
  return rows
}
