// Starts the role named by every handoff. Agents make the research decisions;
// this module only guarantees that a handed-off task reaches a live session.
import { isBlindRanker, readsManuscript } from './review.mjs'
import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import * as installedRuntime from './memory.mjs'
import { frameworkVersion, installedVersion } from './upgrade.mjs'

export const CLAIM_TIMEOUT_MS = 10 * 60 * 1000
export const MAX_ATTEMPTS = 2
const ACTIVE = new Set(['initialized', 'running', 'waiting_approval'])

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
  const row = (state.role_sessions?.[task.role] || []).find(r => r.idea_id === task.idea_id && !r.task_id && r.session_id)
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
export async function dispatchStudy(root, io, now = Date.now()) {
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
    if (record?.claimed) record = undefined
    if (record && now - record.at < CLAIM_TIMEOUT_MS) continue
    if (record && record.attempts >= MAX_ATTEMPTS) {
      if (!record.stalled) {
        record.stalled = true
        memory.appendEvent(root, { rev: state.rev, action: 'stalled', task: task.id, role: task.role, idea_id: task.idea_id,
          message: '已派发 ' + record.attempts + ' 次仍无人认领' })
        notifyOnce('stalled:' + task.id, task.id + '（' + task.role + '）派发 ' + record.attempts + ' 次仍无人认领，请检查 Agent 额度或手动启动。')
      }
      continue
    }
    const entry = roster[task.role]?.agent ? roster[task.role] : roster.research_intake
    if (!entry?.agent) {
      notifyOnce('agent:' + task.id, task.role + ' 没有分配 Agent，请在设置中指定后自动派发。')
      continue
    }
    const prompt = memory.taskPrompt(root, task)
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
    ledger.tasks[task.id] = { at: now, attempts: (record?.attempts || 0) + 1, agent: entry.agent, via, session }
    memory.appendEvent(root, { rev: state.rev, action: 'dispatch', task: task.id, role: task.role, idea_id: task.idea_id,
      agent: entry.agent, via: via || 'failed', ...(session && { session }), ...(message && { message }) })
    done.push({ task: task.id, role: task.role, via: via || 'failed' })
  }
  writeLedger(root, ledger)
  return done
}
