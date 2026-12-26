// @ts-nocheck -- the plugin SDK does not include Node typings.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { template, promptFiles, snapshotWorkflow } from './study-files.mjs'
import { studyDeliveries } from './delivery.mjs'
import { solutionPath } from './solution.mjs'
import { randomUUID } from 'node:crypto'
import type { RunDetail } from './protocol'
import { current, readPlan, readProblem, readLessons, readEvents, initialize, graphFor, workflowNodes, workflowLabels, roleIds, roleProfile, taskPrompt, WORKFLOW_ROLES, WORKSPACE_DIRS } from './memory.mjs'

export { WORKFLOW_ROLES } from './memory.mjs'

const LEGACY_ENTRY = /^\s*human\s*-->\s*(?:limitation_extractor|idea_proposer)\b/m

// Upgrade the previous defaults only in new snapshots. Preserve custom edges
// and never rewrite a project's editable file or a running study on read.
function forNewStudy(file: string) {
  let content = fs.readFileSync(file, 'utf8')
  if (workflowNodes(content)) return content
  const current = fs.readFileSync(template, 'utf8')
  // Previous 13-role project templates link peer directly to meta. Only upgrade
  // the new snapshot. The project's source and frozen runs stay untouched.
  const peer = /^(\s*)peer_reviewer(?:\[.*?\])?\s*-->(?:\|[^|]+\|)?\s*meta_reviewer(?:\[.*?\])?\s*$/m
  if (!content.includes('blind_ranker') && peer.test(content)) {
    const links = current.split(/\r?\n/).filter(line =>
      /^\s*(?:peer_reviewer\[|blind_ranker -->)/.test(line))
    content = content.replace(peer, () => links.join('\n'))
  }
  const mermaidBlock = content.split('```mermaid')[1]?.split('```')[0] || ''
  if (!mermaidBlock.includes('story_architect') && mermaidBlock.includes('subgraph writing[')) {
    const writingBlock = current.match(/  subgraph writing\[[\s\S]*?  end/)?.[0]
    if (writingBlock) {
      content = content.replace(/  subgraph writing\[[\s\S]*?  end/, () => writingBlock)
    }
    const metaRoutes = current.split(/\r?\n/).filter(line =>
      /^\s*meta_reviewer -->\|[^|]+\|\s*(?:story_architect|figure_designer|paper_writer)\b/.test(line))
    const auditRoutes = current.split(/\r?\n/).filter(line =>
      /^\s*release_auditor -->\|[^|]+\|\s*(?:story_architect|figure_designer|paper_writer)\b/.test(line))
    content = content
      .replace(/^(\s*research_intake -->\|[^|]+\|\s*)paper_writer\b/m, '$1story_architect')
      .replace(/^(\s*analysis_critic -->\|[^|]+\|\s*)paper_writer\b/m, '$1story_architect')
      .replace(/^\s*meta_reviewer -->\|[^|]+\|\s*paper_writer\b.*$/m, () => metaRoutes.join('\n'))
      .replace(/^\s*release_auditor -->\|[^|]+\|\s*paper_writer\b.*$/m, () => auditRoutes.join('\n'))
  }
  const review = 'paper_editor -->|清晰可读且证据对齐，送审| peer_reviewer'
  if (content.includes(review) && !graphFor(content).routes.paper_editor.includes('analysis_coder')) {
    const back = current.split('\n').find(line => line.includes('paper_editor -->|缺乏值得成文'))
    content = content.replace(review, back.trim() + '\n  ' + review)
  }
  if (!content.includes('3. **轮次熔断自动转向（不靠停机解决僵局）**')) return content
  const rule = current.split('\n').find(line => line.startsWith('3. **按原因返工'))
  const shortcut = current.split('\n').find(line => line.includes('paper_editor -->|仅限已放行稿'))
  const updated = content
    .replace(/^3\. \*\*轮次熔断自动转向.*\n  - 02–06 阶段.*\n  - 01 构思阶段.*$/m, rule)
    .replace('全集扎实且领先，进分析', '结果可信，含负结果，进分析')
    .replace('机制成立或补实验完成，进写作', '复核主张并确定论文中心，进写作')
  if (graphFor(updated).routes.paper_editor.includes('release_packager')) return updated
  return updated.replace('paper_editor -->|清晰可读且证据对齐，送审| peer_reviewer', '$&\n' + shortcut)
}

function defaultFile() {
  return path.join(path.dirname(process.env.RESEARCH_COPILOT_GLOBAL_AGENTS ||
    path.join(os.homedir(), '.researchcopilot', 'global-agents.json')), 'WORKFLOW.md')
}

function workflowSource(project?: string) {
  const local = project && path.join(project, '.research_copilot', 'WORKFLOW.md')
  const useLocal = local && fs.existsSync(local) && !LEGACY_ENTRY.test(fs.readFileSync(local, 'utf8'))
  return useLocal ? local : fs.existsSync(defaultFile()) ? defaultFile() : template
}

export function currentLabels(project?: string) {
  return workflowLabels(workflowNodes(fs.readFileSync(workflowSource(project), 'utf8')))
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
  const { routes, conditions, layout } = graphFor(forNewStudy(source))
  const builtin = Object.fromEntries(Object.entries(origins).map(([id, [x,y]]) =>
    [id, { x, y, label: WORKFLOW_ROLES[id] }]))
  return { file, modified: fs.statSync(source).mtimeMs, builtin, nodes: layout || structuredClone(builtin), routes, conditions }
}

export function saveWorkflow(project, draft) {
  const source = workflowSource(project)
  if (draft.modified !== fs.statSync(source).mtimeMs) throw new Error('文件已更新，请关闭画布并重新载入流程')
  const { nodes, routes, conditions } = draft
  // Only the diagram belongs to the editor. Keep all surrounding project notes intact.
  const diagram = ['flowchart LR', '  %% rc-nodes ' + JSON.stringify(nodes).replaceAll('`', '\\u0060')]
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
  const content = fs.readFileSync(source, 'utf8').replace(/```mermaid[\s\S]*?```/, () =>
    '```mermaid\n' + diagram.join('\n') + '\n```')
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
  const graph = graphFor(forNewStudy(source))
  const library = process.env.RESEARCH_COPILOT_SKILL_LIBRARY || path.join(os.homedir(), '.researchcopilot', 'skills-library.json')
  const pool = process.env.RESEARCH_COPILOT_SKILL_POOL || path.join(path.dirname(template), 'skills')
  const enabled = new Set(activeSkills(pool, library).map(skill => skill.id))
  return roleIds(graph.routes).map(id => roleProfile(files['roles/' + id + '.md'], id, graph, enabled).profile)
}

export function projectWorkflow(project: string): string {
  const home = path.join(project, '.research_copilot')
  fs.mkdirSync(home, { recursive: true })
  if (fs.realpathSync(home) !== path.join(fs.realpathSync(project), '.research_copilot')) {
    throw new Error('研究工作流目录不可用')
  }
  const file = path.join(home, 'WORKFLOW.md')
  if (!fs.existsSync(file)) {
    fs.copyFileSync(workflowSource(), file, fs.constants.COPYFILE_EXCL)
  } else if (LEGACY_ENTRY.test(fs.readFileSync(file, 'utf8'))) {
    const backup = path.join(home, 'WORKFLOW.legacy.md')
    if (!fs.existsSync(backup)) fs.copyFileSync(file, backup)
    fs.copyFileSync(workflowSource(), file)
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
  const mermaid = rawGraph.split('```mermaid')[1]?.split('```')[0] || ''
  const hasEdge = (id: string) => new RegExp('\\b' + id + '(?:\\[[^\\]]*\\])?\\s*-->|-->\\s*(?:\\|[^|]+\\|\\s*)?' + id + '\\b').test(mermaid)
  // Studies created before intake, blind_ranker, or the 3-author writing team keep their original role roster.
  let roleLabels = { ...WORKFLOW_ROLES }
  if (roster?.idea_proposer && !roster.research_intake && !hasEdge('research_intake')) delete roleLabels.research_intake
  if (roster?.idea_proposer && !roster.blind_ranker && !hasEdge('blind_ranker')) delete roleLabels.blind_ranker
  if (roster?.idea_proposer && !roster.story_architect && !hasEdge('story_architect')) delete roleLabels.story_architect
  if (roster?.idea_proposer && !roster.figure_designer && !hasEdge('figure_designer')) delete roleLabels.figure_designer
  const graph = rawGraph ? graphFor(rawGraph, roleLabels) : null
  if (graph?.layout) roleLabels = workflowLabels(graph.layout)
  const agents = roster && Object.fromEntries(Object.entries(roleLabels).map(([role, label]) => {
    const entry = roster[role] || {}
    return [role, { agent: entry.agent || '', model: entry.model || null, effort: entry.effort || null, label }]
  }))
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
    workflow: { roleLabels, directory: dir, ...(graph && { graph }),
      problem, plan: { ...plan, steps: plan.steps ?? {} }, tasks: state.tasks, outputs: state.outputs ?? {},
      ...(includeLessons && { solutions: studySolutions(dir, state), deliveries: studyDeliveries(dir,state) }),
      ...(state.conclusions && { conclusions: state.conclusions }),
      ...(state.rev != null && { rev: state.rev }),
      ...(state.blocker && { blocker: state.blocker }),
      ...(state.role_sessions && { roleSessions: state.role_sessions }),
      lessons: includeLessons ? readLessons(dir) : [],
      history: includeLessons ? readEvents(dir, 40) : [] },
    progress: {}, tasks: [], events: []
  }
}
