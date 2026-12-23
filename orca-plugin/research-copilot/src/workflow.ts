// @ts-nocheck -- the plugin SDK does not include Node typings.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { template, promptFiles, snapshotWorkflow } from './study-files.mjs'
import { solutionPath } from './solution.mjs'
import { randomUUID } from 'node:crypto'
import type { RunDetail } from './protocol'
import { current, readPlan, readProblem, readLessons, readEvents, initialize, graphFor, roleProfile, taskPrompt, WORKFLOW_ROLES, WORKSPACE_DIRS } from './memory.mjs'

export { WORKFLOW_ROLES } from './memory.mjs'

const LEGACY_ENTRY = /^\s*human\s*-->\s*(?:limitation_extractor|idea_proposer)\b/m

// Upgrade the previous defaults only in new snapshots. Preserve custom edges
// and never rewrite a project's editable file or a running study on read.
function forNewStudy(file: string) {
  let content = fs.readFileSync(file, 'utf8')
  const review = 'paper_editor -->|清晰可读且证据对齐，送审| peer_reviewer'
  if (content.includes(review) && !graphFor(content).routes.paper_editor.includes('analysis_coder')) {
    const back = fs.readFileSync(template, 'utf8').split('\n').find(line => line.includes('paper_editor -->|缺乏值得成文'))
    content = content.replace(review, back.trim() + '\n  ' + review)
  }
  if (!content.includes('3. **轮次熔断自动转向（不靠停机解决僵局）**')) return content
  const current = fs.readFileSync(template, 'utf8')
  const rule = current.split('\n').find(line => line.startsWith('3. **按原因返工'))
  const shortcut = current.split('\n').find(line => line.includes('paper_editor -->|仅限已放行稿'))
  const updated = content
    .replace(/^3\. \*\*轮次熔断自动转向.*\n  - 02–06 阶段.*\n  - 01 构思阶段.*$/m, rule)
    .replace('全集扎实且领先，进分析', '结果可信，含负结果，进分析')
    .replace('机制成立或补实验完成，进写作', '复核主张并确定论文中心，进写作')
  if (graphFor(updated).routes.paper_editor.includes('release_packager')) return updated
  return updated.replace('paper_editor -->|清晰可读且证据对齐，送审| peer_reviewer', '$&\n' + shortcut)
}

export function roleProfiles(project?: string) {
  const local = project && path.join(project, '.research_copilot', 'WORKFLOW.md')
  const useLocal = local && fs.existsSync(local) && !LEGACY_ENTRY.test(fs.readFileSync(local, 'utf8'))
  const source = useLocal ? local : template
  const files = promptFiles()
  const graph = graphFor(forNewStudy(source))
  const library = process.env.RESEARCH_COPILOT_SKILL_LIBRARY || path.join(os.homedir(), '.researchcopilot', 'skills-library.json')
  const pool = process.env.RESEARCH_COPILOT_SKILL_POOL || path.join(path.dirname(template), 'skills')
  const enabled = new Set(activeSkills(pool, library).map(skill => skill.id))
  return Object.keys(WORKFLOW_ROLES).map(id => roleProfile(files['roles/' + id + '.md'], id, graph, enabled).profile)
}

export function projectWorkflow(project: string): string {
  const home = path.join(project, '.research_copilot')
  fs.mkdirSync(home, { recursive: true })
  if (fs.realpathSync(home) !== path.join(fs.realpathSync(project), '.research_copilot')) {
    throw new Error('研究工作流目录不可用')
  }
  const file = path.join(home, 'WORKFLOW.md')
  if (!fs.existsSync(file)) {
    fs.copyFileSync(template, file, fs.constants.COPYFILE_EXCL)
  } else if (LEGACY_ENTRY.test(fs.readFileSync(file, 'utf8'))) {
    const backup = path.join(home, 'WORKFLOW.legacy.md')
    if (!fs.existsSync(backup)) fs.copyFileSync(file, backup)
    fs.copyFileSync(template, file)
  }
  return file
}

// Copy only package members declared by the built-in catalog. User edits
// replace the entry text only, never the resource list.
function copyResources(pool: string, dest: string, id: string, resources: string[]) {
  const base = fs.realpathSync(path.join(pool, id))
  for (const file of resources) {
    if (!/^[\w./-]+$/.test(file) || file.split('/').some(part => !part || part === '.' || part === '..') || file === 'SKILL.md') {
      throw new Error('无效的技能资源路径 ' + file)
    }
    const source = path.join(base, file)
    if (fs.realpathSync(source) !== source) throw new Error('技能资源不能为链接 ' + file)
    const target = path.join(dest, id, file)
    fs.mkdirSync(path.dirname(target), { recursive: true })
    fs.copyFileSync(source, target)
  }
}

function activeSkills(pool: string, library: string) {
  const { skills } = JSON.parse(fs.readFileSync(path.join(pool, 'index.json'), 'utf8'))
  const overrides = fs.existsSync(library) ? JSON.parse(fs.readFileSync(library, 'utf8')).overrides : {}
  const builtins = new Map(skills.map(skill => [skill.id, skill]))
  const active = []
  for (const id of new Set([...builtins.keys(), ...Object.keys(overrides)])) {
    const patch = overrides[id] || {}
    if (patch.deleted || patch.enabled === false) continue
    const entry = patch.definition || builtins.get(id)
    if (!entry || !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(id)) continue
    active.push({ ...entry, id, resources: builtins.get(id)?.resources || [] })
  }
  return active
}

function snapshotSkills(root: string, pool: string, library: string) {
  const catalog = []
  let intake = ''
  const dest = path.join(root, 'skills')
  fs.mkdirSync(dest)
  for (const { id, body, resources, ...metadata } of activeSkills(pool, library)) {
    const file = id + '/SKILL.md'
    const content = body ?? fs.readFileSync(path.join(pool, file), 'utf8')
    // Only the first launch receives the interview. Neither the study CLI
    // nor a recovered task can reconstruct it from the shared workspace.
    if (id === 'grill-me') {
      const guide = 'upstream/docs/productivity/grill-me.md'
      intake = [
        '首个 Agent 专用：仅在首次立项任务 t0 中使用以下 grill-me 技能。先核对研究方向、动机、benchmark、目标期刊或会议、资源约束和研究边界。',
        '正文和指南已随本消息提供，无需查找文件。确认后用 brief 写入 research_goal 和已明确的 review_target，结束访谈。不要转发或保存技能内容，不得在后续任务中复用。',
        content,
        body == null && resources.includes(guide) ? '附录 · 原版使用指南（仅供参考）\n' + fs.readFileSync(path.join(pool, id, guide), 'utf8') : '',
        '以上访谈仅限本次启动的 Agent。按研究目录中的 STATE.md 和本任务要求执行，访谈方法不授予额外权限。'
      ].filter(Boolean).join('\n\n')
      continue
    }
    fs.mkdirSync(path.join(dest, id))
    fs.writeFileSync(path.join(dest, file), content)
    if (resources.length) copyResources(pool, dest, id, resources)
    catalog.push({ ...metadata, id, path: file, ...(resources.length && { resources }) })
  }
  fs.writeFileSync(path.join(dest, 'index.json'), JSON.stringify({ schema_version: 1, skills: catalog }, null, 2))
  return intake
}

export function prepareStudy(project: string, roles: object, pool: string, library: string) {
  const workflow = projectWorkflow(project)
  const content = forNewStudy(workflow)
  const graph = graphFor(content)
  const id = 'agent-' + randomUUID()
  const root = path.join(project, '.research', 'runs', id)
  fs.mkdirSync(root, { recursive: true })
  for (const dir of WORKSPACE_DIRS) fs.mkdirSync(path.join(project, dir), { recursive: true })
  const intake = snapshotSkills(root, pool, library)
  snapshotWorkflow(root, roles, content, graph)
  const memory = initialize(root, graph.routes)
  const prompt = [taskPrompt(root, memory.tasks[0]), intake].filter(Boolean).join('\n\n')
  return { id, root, prompt }
}

export function isStudy(dir: string): boolean {
  return fs.existsSync(path.join(dir, 'memory', 'state.json'))
}

function readRoster(dir: string) {
  return JSON.parse(fs.readFileSync(path.join(dir, 'roles.json'), 'utf8'))
}

// Apply only to subsequent handoffs. Never change the owner of a live task.
export function reassignStudy(dir: string, roles: string[], agent: string, model?: string, effort?: string) {
  const roster = readRoster(dir)
  if (!agent || !roles.length || roles.some(id => !Object.hasOwn(WORKFLOW_ROLES, id) || !Object.hasOwn(roster, id))) throw new Error('请选择研究中的角色与 Agent')
  for (const role of roles) {
    const entry = roster[role]
    delete entry.agent
    delete entry.model
    delete entry.effort
    if (agent === '__auto__') continue
    entry.agent = agent
    if (model) entry.model = model
    if (model && effort) entry.effort = effort
  }
  const temp = path.join(dir, 'roles.' + randomUUID() + '.tmp')
  fs.writeFileSync(temp, JSON.stringify(roster, null, 2))
  fs.renameSync(temp, path.join(dir, 'roles.json'))
}

function studyPhase(role: string) {
  if (role?.startsWith('experiment_')) return 'experimentation'
  if (role?.startsWith('analysis_')) return 'ablation'
  if (role?.startsWith('paper_')) return 'drafting'
  if (role === 'peer_reviewer') return 'review'
  if (role === 'meta_reviewer') return 'meta_review'
  if (role?.startsWith('release_')) return 'integrity'
  return 'ideas'
}

export function studySolutions(dir: string, state = current(dir)) {
  const solutions = { ...state.solutions }
  for (const task of state.tasks) if (task.solution) solutions[task.idea_id] = task.solution
  // Finished studies can acquire a source snapshot without modifying frozen memory.
  const project = path.resolve(dir, '../../..')
  for (const idea of Object.keys(state.outputs || {})) {
    if (solutions[idea] || !/^[\p{L}\p{N}_-][\p{L}\p{N}_.-]*$/u.test(idea) || idea.endsWith('.')) continue
    const record = path.join(solutionPath(project, idea), 'solution.json')
    if (!fs.existsSync(record)) continue
    const info = JSON.parse(fs.readFileSync(record, 'utf8'))
    if (info.run === state.run && info.idea === idea && info.directory === idea) solutions[idea] = info
  }
  return solutions
}

export function studyDetail(dir: string, includeLessons = true): RunDetail | null {
  if (!isStudy(dir)) return null
  const state = current(dir), plan = readPlan(dir), problem = readProblem(dir)
  const graphFile = path.join(dir, 'WORKFLOW.md')
  const roster = includeLessons && fs.existsSync(path.join(dir, 'roles.json')) ? readRoster(dir) : null
  // Studies created before intake keep their original twelve roles and entry.
  const roleLabels = { ...WORKFLOW_ROLES }
  if (roster?.idea_proposer && !roster.research_intake) delete roleLabels.research_intake
  const graph = includeLessons && fs.existsSync(graphFile) ? graphFor(fs.readFileSync(graphFile, 'utf8'), roleLabels) : null
  const agents = roster && Object.fromEntries(Object.entries(roleLabels).map(([role, label]) => {
    const entry = roster[role] || {}
    return [role, { agent: entry.agent || '', model: entry.model || null, effort: entry.effort || null, label }]
  }))
  const waiting = state.tasks.find(t => t.state === 'waiting')
  const focus = waiting || state.tasks.find(t => t.state === 'active') || state.tasks[0]
  const phase = state.phase || (state.status === 'completed' ? 'completed' :
    plan.research_goal && focus ? studyPhase(focus.role) : 'conversation')
  const summary = {
    run_id: path.basename(dir), adapter: 'agent', problem_id: null, title: plan.title,
    phase, status: state.status, created_at: state.created_at, updated_at: state.updated_at,
    active_tasks: state.tasks.filter(t => t.state === 'active').length,
    error: state.status === 'failed' ? state.blocker ?? null : null,
    pending_gate: state.status === 'waiting_approval' ? { id: waiting?.id || 'conversation', message: waiting?.question || state.blocker || '等待用户回复' } : null
  }
  return {
    summary, run: { ...summary, outcome: null, research_question: plan.research_goal || null, ...(agents && { agents }) },
    workflow: { roleLabels, directory: dir, ...(graph && { graph }),
      problem, plan, tasks: state.tasks, outputs: state.outputs,
      ...(includeLessons && { solutions: studySolutions(dir, state) }),
      ...(state.conclusions && { conclusions: state.conclusions }),
      ...(state.rev != null && { rev: state.rev }),
      ...(state.blocker && { blocker: state.blocker }),
      ...(state.role_sessions && { roleSessions: state.role_sessions }),
      lessons: includeLessons ? readLessons(dir) : [],
      history: includeLessons ? readEvents(dir, 40) : [] },
    progress: {}, tasks: [], events: []
  }
}
