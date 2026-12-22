import fs from 'node:fs'
import path from 'node:path'

const ignored = new Set(['.git', '.venv', 'node_modules', '__pycache__', '.pytest_cache', '.env'])
const entries = ['formal/run.sh', 'run.sh', 'main.py', 'run.py', 'src/main.py', 'README.md', 'METHOD.md']

function candidateName(id) {
  if (!/^[\p{L}\p{N}_-][\p{L}\p{N}_.-]*$/u.test(id) || id.endsWith('.')) {
    throw new Error('请指定 src/candidates 下的方案目录名')
  }
  return id
}

export function solutionPath(project, directory) {
  const root = path.join(project, 'src', 'final')
  const folder = path.join(root, candidateName(directory))
  if (fs.existsSync(folder) && fs.realpathSync(folder) !== path.join(fs.realpathSync(project), 'src', 'final', directory)) {
    throw new Error('正式方案目录不能为链接')
  }
  return folder
}

// Install only once the complete snapshot is ready. Never rename a candidate or
// replace an existing edition, even when a second study chooses the same name.
export function publishSolution(project, {run, task, idea, candidate = idea, title, inquiry, entry, include}) {
  const source = path.join(project, 'src', 'candidates', candidateName(candidate))
  const parent = path.join(project, 'src', 'final')
  const hasCode = fs.existsSync(source)
  if (!hasCode && (entry || fs.existsSync(path.dirname(source)))) {
    throw new Error('未找到选定方案 src/candidates/' + candidate + '，请核对 selected_candidate')
  }
  fs.mkdirSync(parent, {recursive:true})
  if (fs.realpathSync(parent) !== path.join(fs.realpathSync(project), 'src', 'final')) throw new Error('正式方案目录不能为链接')
  let directory = candidate, serial = 1
  while (fs.existsSync(path.join(parent, directory))) {
    const record = path.join(solutionPath(project, directory), 'solution.json')
    if (fs.existsSync(record)) {
      const prior = JSON.parse(fs.readFileSync(record, 'utf8'))
      if (prior.run === run && prior.task === task && prior.idea === idea) return prior
    }
    directory = candidate + '-v' + (++serial)
  }
  const stage = fs.mkdtempSync(path.join(parent, '.prepare-'))
  try {
    if (hasCode) {
      if (fs.realpathSync(source) !== path.join(fs.realpathSync(project), 'src', 'candidates', candidate)) throw new Error('候选目录不能为链接')
      const filter = file => {
        const name = path.basename(file)
        if (ignored.has(name) || name.endsWith('.pyc') || name.startsWith('.env.')) return false
        if (fs.lstatSync(file).isSymbolicLink()) throw new Error('请将链接依赖整理为实际文件：' + file)
        return true
      }
      for (const name of fs.readdirSync(source)) {
        if (!include || include.includes(name)) {
          fs.cpSync(path.join(source,name),path.join(stage,name),{recursive:true,filter})
        }
      }
    }
    const start = entry || entries.find(file => fs.existsSync(path.join(stage,file)))
    if (start && (!path.resolve(stage,start).startsWith(stage + path.sep) ||
      !fs.statSync(path.join(stage,start), {throwIfNoEntry:false})?.isFile())) throw new Error('请指定方案内的有效入口文件')
    const record = {run, task, idea, candidate, directory, title, entry:start || null,
      source:hasCode ? 'src/candidates/' + candidate : null, assessment:inquiry.assessment}
    const lines = ['# ' + title, '', inquiry.value.headline, '',
      '## 正式方案', '', '- 方案编号：' + candidate,
      start ? '- 运行或阅读入口：[' + start + '](./' + encodeURI(start) + ')' : '',
      record.source ? '- 候选来源：' + record.source : '- 本方案仅包含研究说明。',
      '- 研究记录：.research/runs/' + run + '/', '- 定稿依据：' + inquiry.assessment, '',
      '## 结论与依据', '']
    for (const finding of inquiry.value.findings) {
      if (finding.status === 'drop') continue
      lines.push('### ' + finding.id + ' · ' + finding.conclusion, '', finding.observation, '',
        finding.control_result, '', finding.limitation || '', '依据：' + finding.evidence + ' · ' + finding.locator, '')
    }
    lines.push('## 适用边界', '', inquiry.value.strongest_objection, '')
    fs.writeFileSync(path.join(stage,'SOLUTION.md'),lines.join('\n'),{flag:'wx'})
    fs.writeFileSync(path.join(stage,'solution.json'),JSON.stringify(record,null,2),{flag:'wx'})
    fs.renameSync(stage,path.join(parent,directory))
    return record
  } catch (error) {
    fs.rmSync(stage,{recursive:true,force:true})
    throw error
  }
}
