// Shared by the plugin and the per-study Node CLI. No scheduler and no agent calls.
import fs from 'node:fs'
import path from 'node:path'
import { isReviewer, reviewTarget, checkComparison, checkReviewHandoff } from './review.mjs'

// One entry per participant. Group headings are not roles.
export const WORKFLOW_ROLES = {
  limitation_extractor: '提取局限', novelty_checker: '新颖性检查', idea_evolver: '想法演化',
  subset_coding: '子集编码', subset_critic: '子集评议',
  fullset_coding: '全集编码', fullset_critic: '全集评议',
  ablation_planner: '消融规划', ablation_coding: '消融编码', ablation_critic: '消融评议与改进',
  initial_drafter: '论文初稿', paper_enhancer: '修订论文',
  peer_reviewer: '同行评审', rebuttal_planner: '逐条回应',
  meta_reviewer: '元评审', meta_idea_refiner: '元评审后改进'
}

function requireValue(ok, message) {
  if (!ok) throw new Error(message)
}

function text(value, field) {
  requireValue(typeof value === 'string' && value.trim(), '需要填写 ' + field)
  return value.trim()
}

// Parse only the documented one-edge-per-line subset of Mermaid.
export function graphFor(markdown, roles = WORKFLOW_ROLES) {
  const conditions = {}
  const graph = markdown.split('```mermaid')[1]?.split('```')[0]
  requireValue(graph, 'WORKFLOW.md 缺少 Mermaid 协作图')
  const nodes = ['human', ...Object.keys(roles), 'outputs']
  const routes = Object.fromEntries(nodes.map(id => [id, []]))
  for (const line of graph.split(/\r?\n/)) {
    if (!line.includes('-->')) continue
    const edge = line.match(/^\s*(\w+)(?:\[.*?\])?\s*-->\s*(?:\|([^|]+)\|\s*)?(\w+)(?:\[.*\])?\s*$/)
    requireValue(edge && nodes.includes(edge[1]) && nodes.includes(edge[3]), '无法识别交接路径 ' + line.trim())
    const [, from, condition, to] = edge
    if (condition) conditions[from + '>' + to] = condition.trim()
    requireValue(from !== 'outputs' && to !== 'human', '输入和交付方向错误')
    if (!routes[from].includes(to)) routes[from].push(to)
  }
  requireValue(routes.human.length === 1 && routes.human[0] === 'limitation_extractor', '入口应为局限提取')
  const reached = new Set(['human'])
  for (const node of reached) for (const dest of routes[node]) reached.add(dest)
  const exits = new Set(['outputs'])
  for (const dest of exits) for (const node of nodes) if (routes[node].includes(dest)) exits.add(node)
  for (const node of nodes) {
    requireValue(reached.has(node), '从入口无法到达 ' + node)
    requireValue(exits.has(node), '无法通向交付 ' + node)
  }
  return { routes, conditions }
}

export function routesFor(markdown, roles) {
  return graphFor(markdown, roles).routes
}

// A directed edge permits a handoff in one direction and a conversation in both.
export function neighborsFor(routes, role) {
  requireValue(Object.hasOwn(WORKFLOW_ROLES, role), '请指定自己的角色标识')
  const neighbors = []
  for (const id of Object.keys(WORKFLOW_ROLES)) {
    if (id === role) continue
    const upstream = routes[id].includes(role)
    const downstream = routes[role].includes(id)
    if (!upstream && !downstream) continue
    const purpose = upstream && downstream
      ? '双向交接，可核对材料、讨论修正并交回结果。'
      : upstream ? '上游，仅可回问交付依据或澄清输入。' : '下游，可确认接收要求并交接任务。'
    neighbors.push({ role: id, upstream, downstream, purpose })
  }
  return neighbors
}

function studyGraph(root) {
  return graphFor(fs.readFileSync(path.join(root, 'WORKFLOW.md'), 'utf8'))
}

export function roleProfile(source, role, graph) {
  const contacts = neighborsFor(graph.routes, role)
  const entries = contacts.map(peer => '- `' + peer.role + '` ' + peer.purpose)
  const transfers = graph.routes[role].map(to => {
    const condition = graph.conditions[role + '>' + to] || '当前任务完成后'
    return '- ' + condition + (to === 'outputs' ? '，使用 deliver 交付。' : '，可交给 `' + to + '`。')
  })
  const markdown = source.replace('{{workflow.contacts}}', () => entries.join('\n'))
    .replace('{{workflow.handoffs}}', () => transfers.join('\n'))
    .trimEnd() + '\n\n## 可选技能\n\n在本次研究目录运行 `node state.mjs skills`，或查阅 `skills/index.json`。选择需要的技能。先查同目录 ORCA.md，再读完整的 `skills/<id>/SKILL.md` 及所需参考资料。以研究目标和角色交付要求为准。\n'
  const [heading, ...parts] = markdown.trim().split(/^## /m)
  const [name, group] = heading.trim().split(/\r?\n\s*\r?\n/)
  const sections = parts.map(part => {
    const [title, ...lines] = part.trim().split(/\r?\n/)
    return { title, body: lines.join('\n').trim() }
  })
  const profile = { id: role, label: WORKFLOW_ROLES[role], english: name.split(' · ')[1],
    group: group.split(' · ')[1], prompt: 'prompts/roles/' + role + '.md', contacts, sections }
  return { profile, markdown }
}

function memoryFile(root, name) {
  return path.join(root, 'memory', name)
}

export function current(root) {
  return JSON.parse(fs.readFileSync(memoryFile(root, 'state.json'), 'utf8'))
}

export function readPlan(root) {
  const plan = JSON.parse(fs.readFileSync(memoryFile(root, 'plan.json'), 'utf8'))
  // Read 0.3.0 studies without changing their frozen files.
  if ('research_goal' in plan) return plan
  return { title: plan.title, research_goal: plan.goal, steps: plan.steps }
}

export function readLessons(root, limit = 30) {
  const lines = fs.readFileSync(memoryFile(root, 'lessons.jsonl'), 'utf8').trim().split('\n')
  return lines.slice(-limit).filter(Boolean).map(line => JSON.parse(line))
}

function replace(root, name, data) {
  const temp = path.join(root, '.updating-memory', name)
  fs.writeFileSync(temp, JSON.stringify(data, null, 2) + '\n')
  fs.renameSync(temp, memoryFile(root, name))
}

// Serialize competing agents before reading the revision. The staging area
// exists only during a write and never contains a sequence of past versions.
function writeMemory(root, update) {
  const staging = path.join(root, '.updating-memory')
  try {
    fs.mkdirSync(staging)
  } catch (error) {
    if (error.code === 'EEXIST') throw new Error('其他角色正在更新，请重新读取共享状态')
    throw error
  }
  try {
    return update()
  } finally {
    fs.rmSync(staging, { recursive: true })
  }
}

// A role can work on multiple candidates at once. Reuse a slot on reassignment
// and retain the current contact for questions after a handoff.
function emptyDirectory() {
  return Object.fromEntries(Object.keys(WORKFLOW_ROLES).map(id => [id, []]))
}

function setContact(s, task, sessionId, terminalHandle) {
  const session_id = sessionId ? sessionId.replace(/^orca_session_id:/, '') : null
  const rows = s.role_sessions[task.role]
  const contact = { idea_id: task.idea_id, task_id: task.id, session_id }
  if (terminalHandle) contact.terminal_handle = terminalHandle
  s.role_sessions[task.role] = rows.filter(row =>
    row.task_id !== task.id && (row.task_id || row.idea_id !== task.idea_id)
  ).concat(contact)
}

function releaseContact(s, task, discard = false) {
  const rows = s.role_sessions[task.role]
  const contact = rows.find(row => row.task_id === task.id)
  if (!contact) return
  s.role_sessions[task.role] = rows.filter(row => row !== contact)
  if (!discard && !s.role_sessions[task.role].some(row => row.idea_id === task.idea_id)) {
    delete contact.task_id
    s.role_sessions[task.role].push(contact)
  }
}

export function recordFirstWindow(root, launch) {
  const session = launch.sessionId
  const terminal = launch.terminalId?.startsWith('term_') ? launch.terminalId : null
  if (!session && !terminal) return
  writeMemory(root, () => {
    const s = current(root)
    const first = s.tasks.find(t => t.id === 't0')
    if (!first || first.owner || s.rev !== 0) return
    setContact(s, first, session, terminal)
    s.rev++
    s.updated_at = new Date().toISOString()
    replace(root, 'state.json', s)
  })
}

export function contacts(root, role) {
  const directory = current(root).role_sessions
  return neighborsFor(studyGraph(root).routes, role).map(({ role: id, ...info }) => ({
    role: id, ...info, label: WORKFLOW_ROLES[id],
    windows: directory[id].map(w => ({
      ...w, address: w.terminal_handle || 'orca_session_id:' + w.session_id
    }))
  }))
}

export function initialize(root, routes) {
  fs.mkdirSync(path.join(root, 'memory'))
  const now = new Date().toISOString()
  const state = {
    schema: 2, run: path.basename(root), rev: 0, created_at: now, updated_at: now,
    status: 'initialized', tasks: [{ id: 't0', role: routes.human[0], idea_id: 'seed', state: 'ready' }],
    role_sessions: emptyDirectory(), outputs: {}
  }
  return writeMemory(root, () => {
    fs.writeFileSync(memoryFile(root, 'lessons.jsonl'), '')
    replace(root, 'plan.json', { title: '研究对话', research_goal: '', steps: {
      t0: '与用户确认目标、交付物、资源和实验范围，提取具体局限。'
    } })
    replace(root, 'state.json', state)
    return state
  })
}

export function availableSkills(root) {
  const { skills } = JSON.parse(fs.readFileSync(path.join(root, 'skills', 'index.json'), 'utf8'))
  return skills.map(({ id, title, description, path }) => ({ id, title, description, path: 'skills/' + path }))
}

export function taskPrompt(root, task) {
  const file = 'prompts/roles/' + task.role + '.md'
  const profile = fs.readFileSync(path.join(root, file), 'utf8').trim()
  const plan = readPlan(root)
  const skills = availableSkills(root)
  const interview = task.id === 't0' && !plan.research_goal && skills.find(s => s.id === 'grill-me')
  return [
    '你在同一个 Orca 工作区参与研究，只负责当前任务 ' + task.id + '，角色为 ' + task.role + '。',
    '共享研究目录为 ' + root,
    '研究目标：' + (plan.research_goal || '待与用户确认，先用 brief 写入 research_goal。'),
    '当前任务：' + plan.steps[task.id],
    plan.review_target ? '投稿目标与研究方向：' + JSON.stringify(plan.review_target) : '',
    isReviewer(task.role) ? '本任务明确要求模拟评分。先读 SCORING.md，核实目标场所的评审标准，用目标会议或期刊跨年份的至少 10 篇正式论文逐篇比较稿件质量，同方向优先，不足时从该场所其他方向补足，提交 compare 成功后再打分。' : '',
    '接手和交接前都要核对最新研究目标。如果任务偏离目标，先澄清，不得自行改题。',
    '你的交付目录是 ' + path.join(root, 'artifacts', task.id) + '。按角色文件写入 result.json 和附件，交接时引用 artifacts/' + task.id + '/result.json。',
    '认领会自动登记你的窗口。咨询前运行 node state.mjs contacts ' + task.role + '，仅联系名单中的直接相邻角色。上游可回问，只有下游可接手任务。其他信息从共享材料获取。',
    '请阅读 prompts/common.md 和本次角色文件 ' + file + '。只执行已分配的职责。',
    '先读 STATE.md、WORKFLOW.md、roles.json。进入研究目录，用 node state.mjs plan 读当前计划，node state.mjs show 读当前状态。按需用 node state.mjs lessons 查阅经验教训。',
    '按 STATE.md 认领任务，未成功认领不得开始。按任务编号查看计划和输入证据。',
    interview ? '首次立项请先读取并使用 grill-me 技能（' + interview.path + '）。先查已有资料，再分轮询问研究方向、动机和目标，确认 benchmark、基线、指标、目标期刊或会议、资源约束和研究边界。等研究者确认后再用 brief 写入 research_goal 和已明确的 review_target。' : '',
    '技能从共享研究目录的 skills/<id>/ 读取。若有 ORCA.md 先读跨平台说明，再读完整 SKILL.md 和所需参考资料。文件内相对路径从引用文件所在目录解析。未授权时不要安装依赖、执行脚本或保存凭据。',
    '可选技能目录：' + path.join(root, 'skills', 'index.json'),
    skills.length ? (interview ? '其他技能按需选择。' : '可按需选择技能，也可以不用。') + '已启用：' + skills.map(s => s.id).join('、') : '本次研究未启用技能。',
    '计划只写仍有效的目标和待办，变更时完整替换。状态只反映当前事实。不要往这两处写历史、旧方案、过程或问答。可复用的观察与建议单独用 learn 追加到 lessons.jsonl。',
    '完成后根据协作图和证据选择下一步，提交交接，再通过 Orca agent launch 或 agent send 通知本次返回的各个接手角色。不得启动 Python 调度器。',
    profile
  ].filter(Boolean).join('\n')
}

function status(state) {
  if (state.tasks.some(t => t.state === 'waiting')) return 'waiting_approval'
  if (state.tasks.length) return 'running'
  return Object.keys(state.outputs).length ? 'completed' : 'stopped'
}

// Decode bytes before parsing. Lossy UTF-8 replacement still produces valid JSON.
export function parseChange(bytes) {
  let source
  try {
    source = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    source = new TextDecoder('gb18030', { fatal: true }).decode(bytes)
  }
  const change = JSON.parse(source)
  requireValue(!JSON.stringify(change).includes('\uFFFD'), '请求含损坏字符，请从原文重新导出 UTF-8 JSON')
  return change
}

// Only repair a task if the old decoder reproduces its exact damaged text.
export function repairPlanEncoding(root, id, rev, bytes) {
  const original = parseChange(bytes)
  const lossy = JSON.parse(bytes.toString('utf8').replace(/^\uFEFF/, ''))
  return writeMemory(root, () => {
    const state = current(root)
    requireValue(state.rev === rev, '版本已变化，请重新读取共享状态')
    const task = state.tasks.find(t => t.id === id)
    const plan = readPlan(root)
    const index = original.next?.findIndex((_, i) => id === 't' + (original.rev + 1) + '-' + (i + 1))
    const item = original.next?.[index]
    requireValue(task && original.action === 'handoff' && item && task.role === item.role &&
      task.idea_id === item.idea_id && plan.steps[id]?.includes('\uFFFD') &&
      plan.steps[id] === lossy.next[index].request.trim(), '原始交接与当前受损任务不匹配，未写入')
    plan.steps[id] = text(item.request, 'request')
    state.rev++
    state.updated_at = new Date().toISOString()
    replace(root, 'plan.json', plan)
    replace(root, 'state.json', state)
    return { task: id, rev: state.rev, status: state.status }
  })
}

export function apply(root, change) {
  return writeMemory(root, () => updateMemory(root, change))
}

function updateMemory(root, change) {
  const s = current(root)
  requireValue(change.rev === s.rev, '版本已变化，先运行 show 再决定是否继续')
  requireValue(s.tasks.length, '研究已结束')
  const actor = text(change.actor, 'actor').replace(/^orca_session_id:/, '')
  const action = change.action
  const task = s.tasks.find(t => t.id === change.task)
  const plan = readPlan(root)
  const previous = JSON.stringify(plan)
  const now = new Date().toISOString()
  const routes = () => studyGraph(root).routes
  const next = []
  if (s.status === 'paused') requireValue(['resume','cancel'].includes(action), '研究暂停中')
  if (action === 'forget') {
    const rows = s.role_sessions[change.role]
    const entry = rows?.find(row => row.idea_id === change.idea_id &&
      (row.session_id === change.session_id || (row.terminal_handle && row.terminal_handle === change.terminal_handle)))
    requireValue(entry && !entry.task_id && change.evidence, '仅能移除经确认失效的空闲窗口')
    s.role_sessions[change.role] = rows.filter(row => row !== entry)
  } else if (['pause','resume','cancel'].includes(action)) {
    requireValue(action !== 'resume' || s.status === 'paused', '研究未暂停')
    if (action === 'cancel') {
      s.tasks = []
      s.role_sessions = emptyDirectory()
    }
    if (action === 'pause') s.blocker = text(change.message, 'message')
    else delete s.blocker
    s.status = action === 'resume' ? status(s) : action === 'cancel' ? 'cancelled' : 'paused'
  } else {
    requireValue(task, '任务已移交或不存在')
    if (action === 'claim') {
      requireValue(task.state === 'ready' && change.role === task.role, '角色不匹配或已被认领')
      requireValue(task.sender !== actor, '请由不同会话接手')
      const terminal = change.terminal_handle || (actor.startsWith('term_') ? actor : null)
      setContact(s, task, terminal === actor ? null : actor, terminal)
      fs.mkdirSync(path.join(root, 'artifacts', task.id), { recursive: true })
      task.owner = actor
      task.state = task.question ? 'waiting' : 'active'
    } else if (action === 'recover') {
      requireValue(task.owner && change.evidence, '先确认原会话停止，记录依据')
      releaseContact(s, task, true)
      delete task.owner
      delete task.compared_version
      task.state = 'ready'
    } else {
      requireValue(task.owner === actor, '只有认领者可以提交任务')
      requireValue(task.state === 'waiting' ? action === 'answer' : action !== 'answer', '请检查任务是否在等回复')
      if ((action === 'plan' || action === 'answer') && (change.research_goal !== undefined || change.goal !== undefined)) {
        requireValue(plan.research_goal && change.user_confirmed === true, '变更研究目标须先取得用户确认')
        plan.research_goal = text(change.research_goal ?? change.goal, 'research_goal')
      }
      if (['brief', 'plan', 'answer'].includes(action) && change.review_target !== undefined) {
        requireValue(action === 'brief' || change.user_confirmed === true, '变更投稿目标须先取得用户确认')
        plan.review_target = reviewTarget(change.review_target)
        for (const open of s.tasks) delete open.compared_version
      }
      if (action === 'wait') {
        task.state = 'waiting'
        task.question = text(change.message, 'message')
      } else if (action === 'answer') {
        task.state = 'active'
        delete task.question
        if (change.request !== undefined) plan.steps[task.id] = text(change.request, 'request')
      } else if (action === 'brief') {
        requireValue(task.id === 't0' && !plan.research_goal, '仅入口角色可首次确认研究目标')
        plan.title = text(change.title, 'title')
        plan.research_goal = text(change.research_goal ?? change.goal, 'research_goal')
        plan.steps.t0 = text(change.request ?? '提取具体局限和待验证的假设。', 'request')
      } else if (action === 'plan') {
        plan.steps[task.id] = text(change.request, 'request')
        if (change.title !== undefined) plan.title = text(change.title, 'title')
      } else if (action === 'compare') {
        const comparison = checkComparison(root, task, plan.review_target)
        requireValue(!fs.existsSync(path.join(root, 'artifacts', task.id, 'result.json')), '请在写评分结果前完成 compare，重新比较前移走已作废的 result.json')
        task.compared_version = comparison.manuscript_version
      } else if (action === 'learn') {
        requireValue(['experience','lesson'].includes(change.kind), '需要选择经验或教训')
        const entry = {
          ts: now, kind: change.kind, role: task.role, idea_id: task.idea_id,
          observation: text(change.observation, 'observation'),
          takeaway: text(change.takeaway, 'takeaway'),
          evidence: text(change.evidence, 'evidence')
        }
        fs.appendFileSync(memoryFile(root, 'lessons.jsonl'), JSON.stringify(entry) + '\n')
      } else if (action === 'handoff') {
        requireValue(plan.research_goal && change.evidence, '交接需要已确认目标和证据')
        requireValue(Array.isArray(change.next) && change.next.length, '需要指定接手角色与任务')
        if (isReviewer(task.role)) checkReviewHandoff(root, task, plan.review_target, change)
        const allowed = routes()[task.role]
        for (const [i, item] of change.next.entries()) {
          requireValue(item.role !== 'outputs' && allowed.includes(item.role), '协作图没有这条交接路径')
          const id = 't' + (s.rev + 1) + '-' + (i + 1)
          plan.steps[id] = text(item.request, 'request')
          next.push({ id, role: item.role, state: 'ready', sender: actor,
            idea_id: text(item.idea_id, 'idea_id'), evidence: text(item.evidence ?? change.evidence, 'evidence') })
        }
        requireValue(new Set(next.map(t => t.role + '/' + t.idea_id)).size === next.length, '同一角色的并行候选需要不同编号')
        releaseContact(s, task)
        s.tasks = s.tasks.filter(t => t !== task).concat(next)
        delete plan.steps[task.id]
      } else if (action === 'deliver' || action === 'stop') {
        if (action === 'deliver') {
          requireValue(routes()[task.role].includes('outputs') && change.evidence, '交付需满足协作图出口并提供成果位置')
          s.outputs = { ...s.outputs, [task.idea_id]: text(change.evidence, 'evidence') }
        }
        releaseContact(s, task)
        s.tasks = s.tasks.filter(t => t !== task)
        delete plan.steps[task.id]
      } else throw new Error('未知操作 ' + action)
    }
    s.status = status(s)
  }
  if (!s.tasks.length) {
    if (action === 'cancel') {
      plan.research_goal = ''
      delete plan.review_target
    }
    plan.steps = {}
  }
  s.rev++
  s.updated_at = now
  if (JSON.stringify(plan) !== previous) replace(root, 'plan.json', plan)
  replace(root, 'state.json', s)
  return { ...s, next }
}
