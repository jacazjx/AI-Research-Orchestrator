// Starts the role named by every handoff. Agents make the research decisions;
// this module only guarantees that a handed-off task reaches a live session.
import { isBlindRanker, readsManuscript } from './review.mjs'
import fs from 'node:fs'
import os from 'node:os'
import { randomUUID } from 'node:crypto'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import * as installedRuntime from './memory.mjs'
import { frameworkVersion, installedVersion } from './upgrade.mjs'

export const CLAIM_TIMEOUT_MS = 10 * 60 * 1000
export const MAX_ATTEMPTS = 2
const ACTIVE = new Set(['initialized', 'running', 'waiting_approval'])

// Both launch and send take the prompt as a single argument. Leave headroom
// for quoting, the executable and workspace paths on Windows.
export function cliPrompt(root, taskId, prompt) {
  if (JSON.stringify(prompt).length <= 20000) return prompt
  // The intake interview is for the initial session only, outside shared files.
  const dir = taskId === 't0' ? os.tmpdir() : path.join(root,'memory','dispatch-prompts')
  if (taskId !== 't0') fs.mkdirSync(dir,{recursive:true})
  const file = path.join(dir, 'rc-' + taskId + '-' + randomUUID() + '.md')
  fs.writeFileSync(file, prompt, {encoding:'utf8',mode:0o600})
  if (taskId === 't0') setTimeout(() => fs.rm(file,{force:true},() => {}), 3600000).unref?.()
  return 'ResearchCopilot 任务 ' + taskId + '。先用文件读取工具完整阅读以下 UTF-8 任务说明，过长时分段读完。' +
    '按文件中的角色、阅读范围和认领要求执行，未认领成功不得开始。仅阅读指定文件，不扫描相邻文件。\n' + file
}

function ledgerFile(root) {
  return path.join(root, 'memory', 'dispatch.json')
}

function readLedger(root) {
  const file = ledgerFile(root)
  return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : { tasks: {}, notices: {} }
}

function writeLedger(root, ledger) {
  const temp = ledgerFile(root) + '.tmp'
  fs.writeFileSync(temp, JSON.stringify(ledger, null, 2) + '\n')
  fs.renameSync(temp, ledgerFile(root))
}

// Independent readers, story refactors, and fresh-blueprint drafts always start
// clean to avoid carrying stale caveats or prior draft phrasing. Other roles
// continue the idle chat that already worked on this branch.
function reusableSession(state, task) {
  if (task.fresh_session || readsManuscript(task) || isBlindRanker(task.role) ||
      ['select', 'read'].includes(task.writing?.phase)) return null
  const row = (state.role_sessions?.[task.role] || []).find(r => r.idea_id === task.idea_id && !r.task_id && !r.manual && r.session_id)
  return row ? 'orca_session_id:' + row.session_id : null
}

export function dispatchEnabled(root) {
  const file = path.join(root, 'memory', 'state.json')
  if (!fs.existsSync(file)) return false
  const state = JSON.parse(fs.readFileSync(file, 'utf8'))
  return ACTIVE.has(state.status) && (state.dispatcher === 'plugin' ||
    (state.dispatcher == null && installedVersion(root) === frameworkVersion))
}

// io: { launch({project, agent, model, effort, prompt}) -> {ok, sessionId?, terminalId?, message?},
//       send(sessionId, prompt) -> boolean, notify(title, body) }
// Automatic dispatch and the sidebar share a ledger. Never overwrite another
// launch in flight, including one for a different branch of the same study.
const dispatching = new Set()
export async function dispatchStudy(root, io, now = Date.now(), assignment = null) {
  const key = process.platform === 'win32' ? path.resolve(root).toLowerCase() : path.resolve(root)
  if (dispatching.has(key)) {
    if (assignment) throw new Error('本研究正在派发任务，请刷新后重试。')
    return []
  }
  dispatching.add(key)
  try {
    return await dispatch(root, io, now, assignment)
  } finally {
    dispatching.delete(key)
  }
}

export function pendingDispatches(root, state) {
  if (!ACTIVE.has(state.status)) return []
  const pending = state.tasks.filter(t => t.id !== 't0' && t.state === 'ready' && !t.owner)
  if (!pending.length) return []
  const ledger = readLedger(root)
  return pending.map(t => {
    const r = ledger.tasks[t.id]
    if (!r || r.claimed || r.at <= (t.recoveredAt || 0)) return {task:t.id, at:0, attempts:0}
    return {task:t.id, at:r.at, attempts:r.attempts, agent:r.agent, manual:!!r.manual,
      ...(r.model && {model:r.model}), ...(r.effort && {effort:r.effort}),
      failed:!r.via, stalled:!!r.stalled}
  })
}

async function dispatch(root, io, now, assignment) {
  if (!dispatchEnabled(root)) return []
  // Do not reuse an ESM module cached before an on-disk upgrade.
  const memory = installedVersion(root) === frameworkVersion
    ? installedRuntime : await import(pathToFileURL(path.join(root, 'memory.mjs')).href)
  const state = memory.current(root)
  const roster = JSON.parse(fs.readFileSync(path.join(root, 'roles.json'), 'utf8'))
  const project = path.resolve(root, '..', '..', '..')
  const title = memory.readPlan(root).title || state.run
  const ledger = readLedger(root)
  const live = new Set(state.tasks.map(t => t.id))
  for (const id of Object.keys(ledger.tasks)) if (!live.has(id)) delete ledger.tasks[id]
  for (const key of Object.keys(ledger.notices)) if (!live.has(key.split(':')[1])) delete ledger.notices[key]
  const notifyOnce = (key, body) => {
    if (ledger.notices[key]) return
    ledger.notices[key] = new Date(now).toISOString()
    io.notify('ResearchCopilot · ' + title, body)
  }
  const done = []
  if (assignment) {
    const { taskId, agent, dispatchAt, model, effort } = assignment
    if (effort && !model) throw new Error('指定思考深度前请先选择模型')
    const selection = {agent, ...(model && {model}), ...(effort && {effort})}
    if (!agent) throw new Error('请选择 Agent')
    const task = state.tasks.find(t => t.id === taskId)
    if (!task || task.id === 't0' || task.state !== 'ready' || task.owner) throw new Error('任务已被认领或已交接，请刷新。')
    const previous = ledger.tasks[taskId]
    const last = previous && !previous.claimed && previous.at > (task.recoveredAt || 0) ? previous : null
    if ((last?.at || 0) !== dispatchAt) throw new Error('该任务已有新的派发，请刷新后查看。')
    const prompt = cliPrompt(root,taskId,memory.taskPrompt(root,task)) + '\n本次由用户指定新会话。若认领提示正在启动，稍后重新读取版本并认领。任务已被认领或另行指定时退出，不执行后续操作。'
    const record = {at:Math.max(now,dispatchAt+1,(task.recoveredAt || 0)+1), attempts:(last?.attempts || 0) + 1, ...selection, manual:true, via:'starting'}
    // Reserve under the same short lock as claim. Do not hold it during Orca I/O.
    memory.writeMemory(root, () => {
      const latest = memory.current(root)
      if (latest.rev !== state.rev || !ACTIVE.has(latest.status)) throw new Error('研究进度已变化，请刷新后重试。')
      delete ledger.notices['stalled:' + taskId]
      ledger.tasks[taskId] = record
      writeLedger(root,ledger)
    })
    let result
    try {
      result = await io.launch({project,...selection,prompt})
    } catch (error) {
      result = {ok:false, message:error.message}
    }
    const session = result.ok && (result.sessionId || result.terminalId)
    record.via = session ? 'launch' : null
    record.session = session || null
    writeLedger(root,ledger)
    const message = session ? '已指定 ' + [agent,model,effort].filter(Boolean).join(' · ') + '，等待新会话认领。' : (result.message || 'Orca 未返回可认领的会话，请重新指定。')
    memory.appendEvent(root, { rev:memory.current(root).rev, action:'assign', task:taskId, role:task.role,
      idea_id:task.idea_id, ...selection, via:record.via || 'failed', ...(session && {session}), message })
    return [{task:taskId,role:task.role,via:record.via || 'failed',message}]
  }
  for (const task of state.tasks) {
    let record = ledger.tasks[task.id]
    if (task.state === 'waiting') {
      notifyOnce('wait:' + task.id + ':' + task.question, task.role + ' 等你回复：' + task.question)
      continue
    }
    if (task.owner) {
      if (record) record.claimed = true
      continue
    }
    // t0 is the intake conversation, opened by the person who started the study.
    if (task.state !== 'ready' || task.id === 't0') continue
    // A recovered task was claimed once and released; start it again.
    if (record?.claimed || record?.at <= (task.recoveredAt || 0)) record = undefined
    if (record && now - record.at < CLAIM_TIMEOUT_MS) continue
    if (record && (record.manual || record.attempts >= MAX_ATTEMPTS)) {
      if (!record.stalled) {
        record.stalled = true
        memory.appendEvent(root, { rev: state.rev, action: 'stalled', task: task.id, role: task.role, idea_id: task.idea_id,
          message: '已派发 ' + record.attempts + ' 次仍无人认领' })
        notifyOnce('stalled:' + task.id, task.id + '（' + task.role + '）派发 ' + record.attempts + ' 次仍无人认领，请在科研工作台选择「指定认领」。')
      }
      continue
    }
    const entry = roster[task.role]?.agent ? roster[task.role] : roster.research_intake
    if (!entry?.agent) {
      notifyOnce('agent:' + task.id, task.role + ' 没有分配 Agent，请在设置中指定后自动派发。')
      continue
    }
    const prompt = cliPrompt(root,task.id,memory.taskPrompt(root, task))
    let via = null, session = null, message
    const reuse = !record && reusableSession(state, task)
    if (reuse && await io.send(reuse, prompt)) {
      via = 'send'
      session = reuse
    } else {
      const result = await io.launch({ project, agent: entry.agent, model: entry.model, effort: entry.model && entry.effort, prompt })
      if (result.ok) {
        via = 'launch'
        session = result.sessionId || result.terminalId || null
      } else message = result.message
    }
    ledger.tasks[task.id] = { at: Math.max(now,(task.recoveredAt || 0)+1), attempts: (record?.attempts || 0) + 1, agent: entry.agent, via, session }
    memory.appendEvent(root, { rev: state.rev, action: 'dispatch', task: task.id, role: task.role, idea_id: task.idea_id,
      agent: entry.agent, via: via || 'failed', ...(session && { session }), ...(message && { message }) })
    done.push({ task: task.id, role: task.role, via: via || 'failed' })
  }
  writeLedger(root, ledger)
  return done
}
