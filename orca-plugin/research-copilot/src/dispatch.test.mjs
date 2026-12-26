import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { apply, current, graphFor, initialize, readEvents } from './memory.mjs'
import { snapshotWorkflow } from './study-files.mjs'
import { dispatchStudy, CLAIM_TIMEOUT_MS } from './dispatch.mjs'

const workflow = fs.readFileSync(new URL('../WORKFLOW.md', import.meta.url), 'utf8')

function study(t) {
  const project = fs.mkdtempSync(path.join(os.tmpdir(), 'rc-dispatch-'))
  t.after(() => fs.rmSync(project, { recursive: true, force: true }))
  const root = path.join(project, '.research', 'runs', 'agent-test')
  fs.mkdirSync(path.join(root, 'skills'), { recursive: true })
  fs.writeFileSync(path.join(root, 'skills', 'index.json'), JSON.stringify({ skills: [] }))
  const graph = graphFor(workflow)
  snapshotWorkflow(root, { research_intake: { agent: 'codex' }, idea_proposer: { agent: 'claude', model: 'opus' } }, workflow, graph)
  initialize(root, graph.routes)
  const run = (change) => apply(root, { rev: current(root).rev, actor: 'intake-session', ...change })
  run({ action: 'claim', task: 't0', role: 'research_intake' })
  run({ action: 'brief', task: 't0', title: 'Latency', research_goal: 'Lower latency', request: 'route' })
  fs.writeFileSync(path.join(root, 'artifacts', 't0', 'result.json'), JSON.stringify({ task_id: 't0', role: 'research_intake', idea_id: 'seed', data: {} }))
  run({ action: 'handoff', task: 't0', evidence: 'artifacts/t0/result.json',
    next: [{ role: 'idea_proposer', request: 'propose', idea_id: 'idea-1' }] })
  return root
}

function fakeIo() {
  const io = { launches: [], sends: [], notes: [] }
  io.launch = async (args) => { io.launches.push(args); return { ok: true, sessionId: 'orca_session_id:s' + io.launches.length } }
  io.send = async (id, prompt) => { io.sends.push(id); return true }
  io.notify = (title, body) => io.notes.push(body)
  return io
}

test('the handoff ledger records who decided what and which tasks each handoff created', (t) => {
  const root = study(t)
  const events = readEvents(root)
  assert.deepEqual(events.map(e => e.action), ['start', 'claim', 'brief', 'handoff'])
  const handoff = events.at(-1)
  assert.equal(handoff.actor, 'intake-session')
  assert.equal(handoff.evidence, 'artifacts/t0/result.json')
  assert.deepEqual(handoff.next.map(n => [n.id, n.role, n.idea_id]), [[current(root).tasks[0].id, 'idea_proposer', 'idea-1']])
})

test('the plugin launches a handed-off task once, retries after the claim timeout, then reports it as stalled', async (t) => {
  const root = study(t)
  const io = fakeIo()
  const start = Date.now()
  assert.deepEqual((await dispatchStudy(root, io, start)).map(d => d.via), ['launch'])
  assert.equal(io.launches[0].agent, 'claude')
  assert.equal(io.launches[0].model, 'opus')
  assert.ok(io.launches[0].prompt.includes('只负责当前任务 ' + current(root).tasks[0].id))
  assert.deepEqual(await dispatchStudy(root, io, start + 1000), [])
  await dispatchStudy(root, io, start + CLAIM_TIMEOUT_MS + 1)
  assert.equal(io.launches.length, 2)
  await dispatchStudy(root, io, start + 2 * CLAIM_TIMEOUT_MS + 2)
  await dispatchStudy(root, io, start + 3 * CLAIM_TIMEOUT_MS + 3)
  assert.equal(io.launches.length, 2)
  assert.equal(io.notes.length, 1)
  assert.match(io.notes[0], /无人认领/)
  assert.deepEqual(readEvents(root).slice(-3).map(e => e.action), ['dispatch', 'dispatch', 'stalled'])
})

test('a claimed task is left alone and a paused or pre-dispatcher study is never dispatched', async (t) => {
  const root = study(t)
  const io = fakeIo()
  const id = current(root).tasks[0].id
  apply(root, { rev: current(root).rev, actor: 'proposer', action: 'claim', task: id, role: 'idea_proposer' })
  assert.deepEqual(await dispatchStudy(root, io), [])
  const state = JSON.parse(fs.readFileSync(path.join(root, 'memory', 'state.json'), 'utf8'))
  delete state.dispatcher
  fs.writeFileSync(path.join(root, 'memory', 'state.json'), JSON.stringify(state))
  apply(root, { rev: state.rev, actor: 'proposer', action: 'recover', task: id, evidence: 'session closed' })
  assert.deepEqual(await dispatchStudy(root, io), [])
  assert.equal(io.launches.length, 0)
})

test('story refactors and select/read tasks launch fresh sessions instead of reusing stale chats', async (t) => {
  const root = study(t)
  const io = fakeIo()
  const stateFile = path.join(root, 'memory', 'state.json')
  const state = JSON.parse(fs.readFileSync(stateFile, 'utf8'))
  state.role_sessions.story_architect = [{ idea_id: 'idea-1', session_id: 'old-architect' }]
  state.role_sessions.paper_editor = [{ idea_id: 'idea-1', session_id: 'old-editor' }]
  state.tasks = [
    { id: 't9-1', role: 'story_architect', idea_id: 'idea-1', state: 'ready', round: 2, fresh_session: true, writing: { phase: 'revise_plan' } },
    { id: 't9-2', role: 'paper_editor', idea_id: 'idea-1', state: 'ready', round: 1, writing: { phase: 'select', options: [] } }
  ]
  fs.writeFileSync(stateFile, JSON.stringify(state, null, 2))
  const planFile = path.join(root, 'memory', 'plan.json')
  const plan = JSON.parse(fs.readFileSync(planFile, 'utf8'))
  plan.steps = { 't9-1': '重构故事蓝图', 't9-2': '盲选故事' }
  fs.writeFileSync(planFile, JSON.stringify(plan, null, 2))
  const dispatched = await dispatchStudy(root, io)
  assert.deepEqual(dispatched.map(d => d.via), ['launch', 'launch'])
  assert.equal(io.sends.length, 0)
})
