// @ts-nocheck -- the plugin SDK does not include Node typings.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { randomUUID } from 'node:crypto'
import type { RunDetail } from './protocol'
import { current, readPlan, readLessons, initialize, graphFor, roleProfile, taskPrompt, WORKFLOW_ROLES } from './memory.mjs'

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

export function roleProfiles(project?: string) {
  const local = project && path.join(project, '.research_copilot', 'WORKFLOW.md')
  const source = local && fs.existsSync(local) ? local : template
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
  if (!fs.existsSync(file)) fs.copyFileSync(template, file, fs.constants.COPYFILE_EXCL)
  return file
}

// Keep the active Markdown catalog with the study, including user edits.
function snapshotSkills(root: string, pool: string, library: string) {
  const { skills } = JSON.parse(fs.readFileSync(path.join(pool, 'index.json'), 'utf8'))
  const overrides = fs.existsSync(library) ? JSON.parse(fs.readFileSync(library, 'utf8')).overrides : {}
  const builtins = new Map(skills.map(skill => [skill.id, skill]))
  const catalog = []
  const dest = path.join(root, 'skills')
  fs.mkdirSync(dest)
  for (const id of new Set([...builtins.keys(), ...Object.keys(overrides)])) {
    const patch = overrides[id] || {}
    if (patch.deleted || patch.enabled === false) continue
    const entry = patch.definition || builtins.get(id)
    if (!entry || !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(id)) continue
    const { body, ...metadata } = entry
    const file = id + '/SKILL.md'
    fs.mkdirSync(path.join(dest, id))
    fs.writeFileSync(path.join(dest, file), body ?? fs.readFileSync(path.join(pool, file), 'utf8'))
    catalog.push({ ...metadata, id, path: file })
  }
  fs.writeFileSync(path.join(dest, 'index.json'), JSON.stringify({ schema_version: 1, skills: catalog }, null, 2))
}

export function prepareStudy(project: string, roles: object, pool: string, library: string) {
  const workflow = projectWorkflow(project)
  const content = fs.readFileSync(workflow, 'utf8')
  const graph = graphFor(content)
  const id = 'agent-' + randomUUID()
  const root = path.join(project, '.research', 'runs', id)
  fs.mkdirSync(root, { recursive: true })
  snapshotSkills(root, pool, library)
  fs.writeFileSync(path.join(root, 'WORKFLOW.md'), content)
  fs.copyFileSync(path.join(path.dirname(template), 'STATE.md'), path.join(root, 'STATE.md'))
  for (const file of ['memory.mjs', 'state.mjs']) {
    fs.copyFileSync(path.join(path.dirname(template), 'src', file), path.join(root, file))
  }
  snapshotPrompts(root, roles, graph)
  const memory = initialize(root, graph.routes)
  return { id, root, prompt: taskPrompt(root, memory.tasks[0]) }
}

export function isStudy(dir: string): boolean {
  return fs.existsSync(path.join(dir, 'memory', 'state.json')) ||
    fs.existsSync(path.join(dir, 'memory', '0000000000.json')) || fs.existsSync(path.join(dir, 'coordinator.json'))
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
  if (role?.startsWith('subset_') || role?.startsWith('fullset_')) return 'experimentation'
  if (role?.startsWith('ablation_')) return 'ablation'
  if (role?.startsWith('meta_')) return 'meta_review'
  if (['initial_drafter', 'paper_enhancer'].includes(role)) return 'drafting'
  if (['peer_reviewer', 'rebuttal_planner'].includes(role)) return 'review'
  return 'ideas'
}

// Only project the effective values of previous formats. Never reinterpret
// routine operations as research lessons or modify an existing study.
function previousStudy(dir: string) {
  const memory = path.join(dir, 'memory')
  if (fs.existsSync(path.join(memory, '0000000000.json'))) {
    const last = fs.readdirSync(memory).filter(name => /^\d+\.json$/.test(name)).sort().at(-1)
    const old = JSON.parse(fs.readFileSync(path.join(memory, last), 'utf8'))
    const steps = Object.fromEntries(old.tasks.map(t => [t.id, t.request]))
    const tasks = old.tasks.map(({ request, context, parent, ...currentTask }) => currentTask)
    const outputs = Object.fromEntries(old.deliveries.map(d => [d.idea_id, d.evidence]))
    return { plan: { title: old.title, goal: old.brief, steps },
      state: { status: old.status, created_at: old.created_at, updated_at: old.updated_at, tasks, outputs } }
  }
  const record = JSON.parse(fs.readFileSync(path.join(dir, 'coordinator.json'), 'utf8'))
  const file = path.join(dir, 'decisions.jsonl')
  let last = {}
  if (fs.existsSync(file)) {
    for (const line of fs.readFileSync(file, 'utf8').trim().split(/\r?\n/).reverse()) {
      try { last = JSON.parse(line); break } catch { /* incomplete final line */ }
    }
  }
  return { plan: { title: last.title || '旧研究对话', goal: '', steps: {} },
    state: { created_at: record.created_at, updated_at: last.ts || record.created_at, status: last.status || 'initialized',
      tasks: [], outputs: {}, phase: last.phase, blocker: last.next || last.message } }
}

export function studyDetail(dir: string, includeLessons = true): RunDetail | null {
  if (!isStudy(dir)) return null
  const layered = fs.existsSync(path.join(dir, 'memory', 'state.json'))
  const { state, plan } = layered ? { state: current(dir), plan: readPlan(dir) } : previousStudy(dir)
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
    plan.goal && focus ? studyPhase(focus.role) : 'conversation')
  const summary = {
    run_id: path.basename(dir), adapter: 'agent', problem_id: null, title: plan.title,
    phase, status: state.status, created_at: state.created_at, updated_at: state.updated_at,
    active_tasks: state.tasks.filter(t => t.state === 'active').length,
    error: state.status === 'failed' ? state.blocker ?? null : null,
    pending_gate: state.status === 'waiting_approval' ? { id: waiting?.id || 'conversation', message: waiting?.question || state.blocker || '等待用户回复' } : null
  }
  return {
    summary, run: { ...summary, outcome: null, research_question: plan.goal || null, ...(agents && { agents }) },
    workflow: { roleLabels: WORKFLOW_ROLES, directory: dir, ...(graph && { graph }),
      plan, tasks: state.tasks, outputs: state.outputs,
      ...(state.rev != null && { rev: state.rev }),
      ...(state.blocker && { blocker: state.blocker }),
      ...(state.role_sessions && { roleSessions: state.role_sessions }),
      lessons: layered && includeLessons ? readLessons(dir) : [] },
    progress: {}, tasks: [], events: []
  }
}
