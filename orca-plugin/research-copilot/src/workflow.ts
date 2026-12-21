// @ts-nocheck -- the plugin SDK does not include Node typings.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { randomUUID } from 'node:crypto'
import type { RunDetail } from './protocol'
import { current, readPlan, readProblem, readLessons, initialize, graphFor, roleProfile, taskPrompt, WORKFLOW_ROLES, WORKSPACE_DIRS } from './memory.mjs'

const template = fileURLToPath(new URL('../WORKFLOW.md', import.meta.url))

export { WORKFLOW_ROLES } from './memory.mjs'

// Development reads the editable Markdown. Standalone installs use the same
// files bundled by scripts/gen_prompts.py.
function promptFiles() {
  const root = path.resolve(path.dirname(template), '..', '..')
  const source = path.join(root, 'prompts')
  if (!fs.existsSync(path.join(root, 'research_copilot', '__init__.py'))) {
    return JSON.parse(fs.readFileSync(path.join(path.dirname(template), 'role-prompts.json'), 'utf8'))
  }
  const files = ['common.md', ...Object.keys(WORKFLOW_ROLES).map(id => 'roles/' + id + '.md')]
  return Object.fromEntries(files.map(name => [name, fs.readFileSync(path.join(source, name), 'utf8')]))
}

const LEGACY_ENTRY = /^\s*human\s*-->\s*(?:limitation_extractor|idea_proposer)\b/m

export function roleProfiles(project?: string) {
  const local = project && path.join(project, '.research_copilot', 'WORKFLOW.md')
  const useLocal = local && fs.existsSync(local) && !LEGACY_ENTRY.test(fs.readFileSync(local, 'utf8'))
  const source = useLocal ? local : template
  const files = promptFiles()
  const graph = graphFor(fs.readFileSync(source, 'utf8'))
  return Object.keys(WORKFLOW_ROLES).map(id => roleProfile(files['roles/' + id + '.md'], id, graph).profile)
}

function snapshotPrompts(root: string, roles: object, graph) {
  const files = promptFiles()
  const dest = path.join(root, 'prompts')
  fs.mkdirSync(path.join(dest, 'roles'), { recursive: true })
  fs.writeFileSync(path.join(dest, 'common.md'), files['common.md'])
  const roster = {}
  for (const id of Object.keys(WORKFLOW_ROLES)) {
    const { profile, markdown } = roleProfile(files['roles/' + id + '.md'], id, graph)
    const { label, group, prompt, contacts } = profile
    fs.writeFileSync(path.join(root, prompt), markdown)
    roster[id] = { ...roles[id], label, group, prompt, contacts }
  }
  fs.writeFileSync(path.join(root, 'roles.json'), JSON.stringify(roster, null, 2))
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

function snapshotSkills(root: string, pool: string, library: string) {
  const { skills } = JSON.parse(fs.readFileSync(path.join(pool, 'index.json'), 'utf8'))
  const overrides = fs.existsSync(library) ? JSON.parse(fs.readFileSync(library, 'utf8')).overrides : {}
  const builtins = new Map(skills.map(skill => [skill.id, skill]))
  const catalog = []
  let intake = ''
  const dest = path.join(root, 'skills')
  fs.mkdirSync(dest)
  for (const id of new Set([...builtins.keys(), ...Object.keys(overrides)])) {
    const patch = overrides[id] || {}
    if (patch.deleted || patch.enabled === false) continue
    const entry = patch.definition || builtins.get(id)
    if (!entry || !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(id)) continue
    const { body, resources: _ignored, ...metadata } = entry
    const resources = builtins.get(id)?.resources || []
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
  const content = fs.readFileSync(workflow, 'utf8')
  const graph = graphFor(content)
  const id = 'agent-' + randomUUID()
  const root = path.join(project, '.research', 'runs', id)
  fs.mkdirSync(root, { recursive: true })
  for (const dir of WORKSPACE_DIRS) fs.mkdirSync(path.join(project, dir), { recursive: true })
  const intake = snapshotSkills(root, pool, library)
  fs.writeFileSync(path.join(root, 'WORKFLOW.md'), content)
  for (const file of ['STATE.md', 'SCORING.md']) {
    fs.copyFileSync(path.join(path.dirname(template), file), path.join(root, file))
  }
  for (const file of ['memory.mjs', 'state.mjs', 'review.mjs']) {
    fs.copyFileSync(path.join(path.dirname(template), 'src', file), path.join(root, file))
  }
  snapshotPrompts(root, roles, graph)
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

export function studyDetail(dir: string, includeLessons = true): RunDetail | null {
  if (!isStudy(dir)) return null
  const state = current(dir), plan = readPlan(dir), problem = readProblem(dir)
  const graphFile = path.join(dir, 'WORKFLOW.md')
  const graph = includeLessons && fs.existsSync(graphFile) ? graphFor(fs.readFileSync(graphFile, 'utf8')) : null
  const roster = includeLessons && fs.existsSync(path.join(dir, 'roles.json')) ? readRoster(dir) : null
  const agents = roster && Object.fromEntries(Object.entries(WORKFLOW_ROLES).map(([role, label]) => {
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
    workflow: { roleLabels: WORKFLOW_ROLES, directory: dir, ...(graph && { graph }),
      problem, plan, tasks: state.tasks, outputs: state.outputs,
      ...(state.rev != null && { rev: state.rev }),
      ...(state.blocker && { blocker: state.blocker }),
      ...(state.role_sessions && { roleSessions: state.role_sessions }),
      lessons: includeLessons ? readLessons(dir) : [] },
    progress: {}, tasks: [], events: []
  }
}
