// @ts-nocheck -- the plugin SDK does not include Node typings.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { template, promptFiles, snapshotWorkflow } from './study-files.mjs'
import { installFramework, installedVersion, needsUpgrade, stamp } from './upgrade.mjs'
import { writeMemory } from './memory.mjs'
import { studyDeliveries } from './delivery.mjs'
import { solutionPath } from './solution.mjs'
import { randomUUID } from 'node:crypto'
import type { RunDetail } from './protocol'
import { pendingDispatches } from './dispatch.mjs'
import { exploration } from './exploration.mjs'
import { current, readPlan, readProblem, readLessons, readEvents, initialize, graphFor, workflowNodes, workflowLabels, roleIds, roleProfile, taskPrompt, WORKFLOW_ROLES, WORKSPACE_DIRS } from './memory.mjs'

export { WORKFLOW_ROLES } from './memory.mjs'

const LEGACY_ENTRY = /^\s*human\s*-->\s*limitation_extractor\b/m
const CANVAS_SCHEMA = '%% rc-workflow 2'

// Decode a historical graph against its own roles, never today's full roster.
function savedGraph(content: string) {
  const mermaid = content.split('```mermaid')[1]?.split('```')[0] || ''
  const roles = { ...WORKFLOW_ROLES }
  for (const id of ['research_intake','blind_ranker','story_architect','figure_designer']) {
    const edge = new RegExp('\\b' + id + '(?:\\[[^\\]]*\\])?\\s*-->|-->\\s*(?:\\|[^|]+\\|\\s*)?' + id + '\\b')
    if (!edge.test(mermaid)) delete roles[id]
  }
  return graphFor(content, roles)
}

// Convert old project and run graphs before installing the current runtime.
function upgradedWorkflow(file: string) {
  let content = fs.readFileSync(file, 'utf8')
  // The old writing instructions also occur outside the diagram in saved canvases.
  content = content.replace('首图与定稿图表就绪，看图执笔', '图表就绪，按论证展开正文')
  if (content.includes('贯穿例子')) {
    const lines = fs.readFileSync(template,'utf8').split(/\r?\n/)
    for (const prefix of ['从 01 开始按主张编号登记', '- **04 写作**：`story_architect`']) {
      const updated = lines.find(line => line.startsWith(prefix))
      if (updated) content = content.split('\n').map(line =>
        line.startsWith(prefix) && line.includes('贯穿例子') ? updated : line).join('\n')
    }
  }
  // A role absent from a canvas saved with this schema was removed intentionally.
  if (content.split('```mermaid')[1]?.split('```')[0].includes(CANVAS_SCHEMA)) return content
  const {routes, conditions, layout} = savedGraph(content)
  const intake = !routes.research_intake && routes.human.includes('idea_proposer')
  const ranking = !routes.blind_ranker && routes.peer_reviewer?.length === 1 && routes.peer_reviewer[0] === 'meta_reviewer'
  const writing = !routes.story_architect && !routes.figure_designer && !!routes.paper_writer && !!routes.paper_editor
  const oldRules = content.includes('3. **轮次熔断自动转向') || content.includes('4. **交接必达**')
  if (!intake && !ranking && !writing && !oldRules) return content

  const current = fs.readFileSync(template, 'utf8')
  const defaults = graphFor(current)
  const added = new Set<string>()
  function addRole(id: string) {
    added.add(id)
    routes[id] = []
  }
  function connect(from: string, to: string) {
    if (routes[from].includes(to)) return
    routes[from].push(to)
    const key = from + '>' + to
    if (defaults.conditions[key]) conditions[key] = defaults.conditions[key]
  }
  function redirect(from: string, old: string, to: string) {
    if (!routes[from]?.includes(old)) return
    routes[from] = routes[from].filter(id => id !== old)
    const condition = conditions[from + '>' + old]
    delete conditions[from + '>' + old]
    connect(from, to)
    if (condition) conditions[from + '>' + to] = condition
  }
  if (intake) {
    addRole('research_intake')
    redirect('human','idea_proposer','research_intake')
  }
  if (ranking) {
    addRole('blind_ranker')
    redirect('peer_reviewer','meta_reviewer','blind_ranker')
  }
  if (writing) {
    addRole('story_architect')
    addRole('figure_designer')
    for (const from of ['research_intake','analysis_critic']) redirect(from,'paper_writer','story_architect')
  }
  // Add the new roles' defaults without replacing project-specific paths.
  for (const [from, targets] of Object.entries(defaults.routes)) {
    for (const to of targets) {
      if (added.has(from) || (added.has(to) && !['research_intake','analysis_critic'].includes(from))) connect(from,to)
    }
  }
  if (oldRules || (writing && !layout)) {
    connect('paper_editor','analysis_coder')
    connect('paper_editor','release_packager')
  }
  if (layout) {
    // Reflow only the previous default positions. Leave user-moved nodes alone.
    for (const [id, oldY] of [['paper_writer',118],['paper_editor',224],['meta_reviewer',224]]) {
      const node = layout[id]
      if (!node || (id === 'meta_reviewer' ? !ranking : !writing)) continue
      if (node.x === origins[id][0] && node.y === oldY) node.y = origins[id][1]
      if (node.label === '论文作者') node.label = WORKFLOW_ROLES[id]
    }
    for (const id of added) {
      const [x,y] = origins[id]
      const node = {x,y,label:WORKFLOW_ROLES[id]}
      while (Object.values(layout).some(other => Math.abs(other.x-x)<136 && Math.abs(other.y-node.y)<46)) node.y += 54
      layout[id] = node
    }
  }
  // Do not carry obsolete manual launch instructions into an auto-dispatched run.
  const lines = current.split(/\r?\n/)
  const count = roleIds(routes).length
  const rule = prefix => lines.find(line => line.startsWith(prefix))
    .replace('共 16 个角色', '共 ' + count + ' 个角色').replace('所有 16 个角色','所有 ' + count + ' 个角色')
    .replace('15 角色', (count - 1) + ' 角色')
  for (const [key, old] of Object.entries({
    'experiment_critic>analysis_coder':'全集扎实且领先，进分析',
    'analysis_critic>story_architect':'机制成立或补实验完成，进写作',
    'research_intake>story_architect':'已有完备实验或初稿，直接写作修订'
  })) {
    if (conditions[key] === old) conditions[key] = defaults.conditions[key]
  }
  const updated = content
    .replace(/^# ResearchCopilot 研究工作流（.*$/m, () => lines[0])
    .replace(/^本研究由 .*共 1[234] 个角色.*$/m, () => rule('本研究由 '))
    .replace(/^- \*\*01–06 自主博弈流水线（1[123] 角色）.*$/m, () => rule('- **01–06 自主博弈流水线'))
    .replace(/^所有 1[234] 个角色共享\*\*项目根目录.*$/m, () => rule('所有 16 个角色'))
    .replace(/^3\. \*\*轮次熔断自动转向.*\r?\n(?: +-[^\n]*\n){2}/m, () => rule('3. **按原因返工') + '\n')
    .replace(/^4\. \*\*交接必达\*\*.*$/m, () => rule('4. **自动派发交接'))
    .replace(/^- \*\*04 写作\*\*：`paper_writer`.*$/m, () => rule('- **04 写作'))
    .replace(/^- \*\*05 评审\*\*：`peer_reviewer`.*$/m, () => rule('- **05 评审'))
  return workflowText(updated, {nodes:layout, routes, conditions})
}

function defaultFile() {
  return path.join(path.dirname(process.env.RESEARCH_COPILOT_GLOBAL_AGENTS ||
    path.join(os.homedir(), '.researchcopilot', 'global-agents.json')), 'WORKFLOW.md')
}

function workflowSource(project?: string) {
  const local = project && path.join(project, '.research_copilot', 'WORKFLOW.md')
  if (local && fs.existsSync(local)) return projectWorkflow(project)
  return fs.existsSync(defaultFile()) ? defaultFile() : template
}

export function currentLabels(project?: string) {
  const source = workflowSource(project)
  // The run picker also needs labels while the user is editing the diagram.
  const content = fs.readFileSync(source, 'utf8')
  if (!workflowNodes(content)) return WORKFLOW_ROLES
  return workflowLabels(workflowNodes(source === defaultFile() ? upgradedWorkflow(source) : content))
}

const origins = {
  research_intake: [228,118],
  idea_proposer: [408,118], novelty_critic: [408,224],
  experiment_coder: [588,118], experiment_critic: [588,224],
  analysis_coder: [768,118], analysis_critic: [768,224],
  story_architect: [948,112], figure_designer: [948,166],
  paper_writer: [948,220], paper_editor: [948,274],
  peer_reviewer: [1128,118], blind_ranker: [1128,178], meta_reviewer: [1128,238],
  release_packager: [1308,118], release_auditor: [1308,224]
}

export function readWorkflow(project?: string) {
  const source = workflowSource(project)
  const file = project ? path.join(project, '.research_copilot', 'WORKFLOW.md') : defaultFile()
  const { routes, conditions, layout } = graphFor(upgradedWorkflow(source))
  const builtin = Object.fromEntries(Object.entries(origins).map(([id, [x,y]]) =>
    [id, { x, y, label: WORKFLOW_ROLES[id] }]))
  return { file, modified: fs.statSync(source).mtimeMs, builtin, nodes: layout || structuredClone(builtin), routes, conditions }
}

function workflowText(source: string, draft) {
  const { nodes, routes, conditions } = draft
  // Only the diagram belongs to the editor. Keep all surrounding project notes intact.
  const diagram = ['flowchart LR', '  ' + CANVAS_SCHEMA]
  if (nodes) diagram.push('  %% rc-nodes ' + JSON.stringify(nodes).replaceAll('`', '\\u0060'))
  const labels = { human: '研究目标', ...workflowLabels(nodes), outputs: '交付成果' }
  for (const [id, label] of Object.entries(labels)) {
    if (/["\r\n`]|-->/.test(label)) throw new Error('角色名称不能包含双引号、反引号、换行或箭头')
    diagram.push('  ' + id + '["' + label + '"]')
  }
  for (const [from, targets] of Object.entries(routes)) {
    for (const to of targets) {
      const condition = conditions[from + '>' + to]?.trim()
      if (condition && /[|\r\n`]/.test(condition)) throw new Error('交接条件不能包含竖线、反引号或换行')
      diagram.push('  ' + from + ' -->' + (condition ? '|' + condition + '|' : '') + ' ' + to)
    }
  }
  return source.replace(/```mermaid[\s\S]*?```/, () =>
    '```mermaid\n' + diagram.join('\n') + '\n```')
}

export function saveWorkflow(project, draft) {
  const source = workflowSource(project)
  if (draft.modified !== fs.statSync(source).mtimeMs) throw new Error('文件已更新，请关闭画布并重新载入流程')
  const content = workflowText(upgradedWorkflow(source), draft)
  graphFor(content)
  const file = project ? projectWorkflow(project) : defaultFile()
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const temp = file + '.' + randomUUID() + '.tmp'
  fs.writeFileSync(temp, content)
  fs.renameSync(temp, file)
  return readWorkflow(project)
}

export function roleProfiles(project?: string) {
  const source = workflowSource(project)
  const files = promptFiles()
  const graph = graphFor(upgradedWorkflow(source))
  const library = process.env.RESEARCH_COPILOT_SKILL_LIBRARY || path.join(os.homedir(), '.researchcopilot', 'skills-library.json')
  const pool = process.env.RESEARCH_COPILOT_SKILL_POOL || path.join(path.dirname(template), 'skills')
  const enabled = new Set(activeSkills(pool, library).map(skill => skill.id))
  return roleIds(graph.routes).map(id => roleProfile(files['roles/' + id + '.md'], id, graph, enabled).profile)
}

export function projectWorkflow(project: string): string {
  project = path.resolve(project)
  const home = path.join(project, '.research_copilot')
  fs.mkdirSync(home, { recursive: true })
  if (fs.realpathSync(home) !== path.join(fs.realpathSync(project), '.research_copilot')) {
    throw new Error('研究工作流目录不可用')
  }
  const file = path.join(home, 'WORKFLOW.md')
  if (!fs.existsSync(file)) {
    fs.writeFileSync(file, upgradedWorkflow(workflowSource()), {flag:'wx'})
    stamp(home)
  } else if (needsUpgrade(home)) {
    const original = fs.readFileSync(file,'utf8')
    const updated = LEGACY_ENTRY.test(original) ? upgradedWorkflow(workflowSource()) : upgradedWorkflow(file)
    graphFor(updated)
    if (updated === original) stamp(home)
    else {
      const stage = fs.mkdtempSync(path.join(home,'.upgrade-'))
      try {
        fs.writeFileSync(path.join(stage,'WORKFLOW.md'),updated)
        installFramework(home,stage,path.join(home,'backups','project'))
      } finally {
        fs.rmSync(stage,{recursive:true,force:true})
      }
    }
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
  const content = fs.readFileSync(workflow,'utf8')
  const graph = graphFor(content)
  const id = 'agent-' + randomUUID()
  const root = path.join(project, '.research', 'runs', id)
  fs.mkdirSync(root, { recursive: true })
  for (const dir of WORKSPACE_DIRS) fs.mkdirSync(path.join(project, dir), { recursive: true })
  const intake = snapshotSkills(root, pool, library)
  snapshotWorkflow(root, roles, content, graph)
  const memory = initialize(root, graph.routes)
  stamp(root)
  const prompt = [taskPrompt(root, memory.tasks[0]), intake].filter(Boolean).join('\n\n')
  return { id, root, prompt }
}

// Replace a run's own copy, including completed studies. The study lock prevents
// a simultaneous claim/handoff. Memory and author artifacts never enter the swap.
export function upgradeProject(project: string, defaults: object, pool: string, library: string) {
  project = path.resolve(project)
  const home = path.join(project,'.research_copilot')
  const runs = path.join(project,'.research','runs')
  const entries = fs.existsSync(runs) ? fs.readdirSync(runs,{withFileTypes:true}) : []
  const roots = entries.filter(e => e.isDirectory()).map(e => path.join(runs,e.name))
    .filter(root => isStudy(root) && ['roles.json','WORKFLOW.md','state.mjs','memory.mjs'].every(file =>
      fs.existsSync(path.join(root,file))) && needsUpgrade(root))
  if (!roots.length && !fs.existsSync(path.join(home,'WORKFLOW.md'))) return []
  projectWorkflow(project)
  const upgraded = []
  for (const root of roots) {
    if (fs.realpathSync(root) !== path.join(fs.realpathSync(project),'.research','runs',path.basename(root))) continue
    if (fs.existsSync(path.join(root,'.updating-memory'))) continue
    writeMemory(root, stage => {
      if (!needsUpgrade(root)) return
      const state = current(root)
      if (state.run !== path.basename(root)) throw new Error('研究目录与运行编号不对应：' + root)
      const content = upgradedWorkflow(path.join(root,'WORKFLOW.md'))
      const graph = graphFor(content)
      if (state.tasks.some(task => !graph.routes[task.role])) throw new Error('新版流程中找不到在途任务的角色：' + root)
      const roles = {...defaults, ...readRoster(root)}
      snapshotSkills(stage,pool,library)
      snapshotWorkflow(stage,roles,content,graph)
      const backup = installFramework(root,stage,path.join(home,'backups',state.run))
      upgraded.push({run:state.run,backup})
    })
  }
  return upgraded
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
  if (!agent || !roles.length || roles.some(id => !Object.hasOwn(roster, id))) throw new Error('请选择研究中的角色与 Agent')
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
  if (role?.startsWith('paper_') || role === 'story_architect' || role === 'figure_designer') return 'drafting'
  if (role === 'peer_reviewer' || role === 'blind_ranker') return 'review'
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
  const rawGraph = includeLessons && fs.existsSync(graphFile) ? fs.readFileSync(graphFile, 'utf8') : ''
  const graph = rawGraph ? savedGraph(rawGraph) : null
  const ids = graph ? roleIds(graph.routes) : Object.keys(roster || state.role_sessions || WORKFLOW_ROLES)
  const roleLabels = Object.fromEntries(ids.map(id => [id, WORKFLOW_ROLES[id]]))
  // A frozen paper_writer may have been responsible for the entire manuscript.
  if (roleLabels.paper_writer && !roleLabels.story_architect && !roleLabels.figure_designer) {
    roleLabels.paper_writer = '论文作者'
  }
  for (const id of Object.keys(roleLabels)) {
    roleLabels[id] = roster?.[id]?.label || graph?.layout?.[id]?.label || roleLabels[id] || id
  }
  const agents = roster && Object.fromEntries(Object.entries(roleLabels).map(([role, label]) => {
    const entry = roster[role] || {}
    return [role, { agent: entry.agent || '', model: entry.model || null, effort: entry.effort || null, label }]
  }))
  const events = includeLessons ? readEvents(dir, Infinity) : []
  const waiting = state.tasks.find(t => t.state === 'waiting')
  const focus = waiting || state.tasks.find(t => t.state === 'active') || state.tasks[0]
  const phase = state.phase || (state.status === 'completed' ? 'completed' :
    plan.research_goal && focus ? studyPhase(focus.role) : 'conversation')
  const summary = {
    run_id: path.basename(dir), adapter: 'agent', problem_id: null, title: plan.title ?? path.basename(dir),
    phase, status: state.status, created_at: state.created_at ?? null, updated_at: state.updated_at ?? null,
    active_tasks: state.tasks.filter(t => t.state === 'active').length,
    error: state.status === 'failed' ? state.blocker ?? null : null,
    pending_gate: state.status === 'waiting_approval' ? { id: waiting?.id || 'conversation', message: waiting?.question || state.blocker || '等待用户回复' } : null
  }
  return {
    summary, run: { ...summary, outcome: null, research_question: plan.research_goal || null, ...(agents && { agents }) },
    workflow: { roleLabels, directory: dir, frameworkVersion:installedVersion(dir), ...(graph && { graph }),
      problem, plan: { ...plan, steps: plan.steps ?? {} }, tasks: state.tasks, outputs: state.outputs ?? {},
      ...(includeLessons && { solutions: studySolutions(dir, state), deliveries: studyDeliveries(dir,state) }),
      ...(state.conclusions && { conclusions: state.conclusions }),
      ...(state.rev != null && { rev: state.rev }),
      ...(state.blocker && { blocker: state.blocker }),
      ...(state.role_sessions && { roleSessions: state.role_sessions }),
      ...(includeLessons && { exploration: exploration(events) }),
      pendingDispatches: pendingDispatches(dir,state),
      lessons: includeLessons ? readLessons(dir) : [],
      history: events.slice(-40).map(({exploration, ...event}) => event) },
    progress: {}, tasks: [], events: []
  }
}
