import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { apply, current, graphFor, initialize, readEvents, taskPrompt } from './memory.mjs'
import { snapshotWorkflow } from './study-files.mjs'
import { dispatchStudy, pendingDispatches, CLAIM_TIMEOUT_MS } from './dispatch.mjs'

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
  io.send = async (id, prompt) => { io.sends.push({id,prompt}); return true }
  io.notify = (title, body) => io.notes.push(body)
  return io
}

test('long handoffs keep all instructions outside launch arguments, including a manual reassignment', async t => {
  const root = study(t), io = fakeIo()
  const task = current(root).tasks[0]
  const marker = '末尾的研究约束'
  fs.appendFileSync(path.join(root,'prompts/roles/idea_proposer.md'), '\n' + '中文 "x" '.repeat(7000) + marker)
  const full = taskPrompt(root, task)
  assert.ok(full.length > 40000)
  const verify = prompt => {
    assert.ok(prompt.length < 1000)
    const file = prompt.split('\n')[1]
    assert.equal(path.dirname(file),path.join(root,'memory','dispatch-prompts'))
    const result = execFileSync(process.execPath, ['-e',
      'process.stdout.write(require("node:fs").readFileSync(process.argv[1].split("\\n")[1]))','--',prompt],{encoding:'utf8'})
    assert.equal(result,full)
    assert.match(result,/末尾的研究约束/)
  }
  const now = Date.now()
  await dispatchStudy(root,io,now)
  verify(io.launches[0].prompt)
  await dispatchStudy(root,io,now+1,{agent:'codex',taskId:task.id,model:'model-1',effort:'high',dispatchAt:now})
  verify(io.launches[1].prompt)
  assert.equal(io.launches[1].effort,'high')
  assert.equal(readEvents(root).at(-1).model,'model-1')
})

test('an idle chat receives the short pointer on a long handoff', async t => {
  const root = study(t), io = fakeIo()
  const run = (actor,action,fields={}) => {
    const s=current(root), task=s.tasks[0]
    return apply(root,{actor,action,task:task.id,role:task.role,rev:s.rev,...fields})
  }
  const first=run('proposer','claim').tasks[0]
  const handoff = (task,actor,role,data) => {
    const evidence='artifacts/'+task.id+'/result.json'
    fs.writeFileSync(path.join(root,evidence),JSON.stringify({task_id:task.id,role:task.role,idea_id:task.idea_id,data}))
    run(actor,'handoff',{evidence,next:[{role,idea_id:task.idea_id,request:'review'}]})
  }
  handoff(first,'proposer','novelty_critic',{route:{problem:'latency',mechanism:'batch',change:'size'},parents:['baseline'],expected:'less waiting'})
  handoff(run('critic','claim').tasks[0],'critic','idea_proposer',{verdict:'reject_revise'})
  fs.appendFileSync(path.join(root,'prompts/roles/idea_proposer.md'),'A'.repeat(50000))
  const task=current(root).tasks[0]
  await dispatchStudy(root,io)
  assert.equal(io.launches.length,0)
  assert.equal(io.sends[0].id,'orca_session_id:proposer')
  assert.ok(io.sends[0].prompt.length<1000)
  assert.equal(fs.readFileSync(io.sends[0].prompt.split('\n')[1],'utf8'),taskPrompt(root,task))
})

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

test('a user can replace a stalled dispatch without granting ownership or changing the roster', async t => {
  const root = study(t), io = fakeIo()
  const roster = fs.readFileSync(path.join(root,'roles.json'),'utf8')
  const at = Date.now()
  const pending = () => pendingDispatches(root,current(root))
  const task = current(root).tasks[0]
  const claim = actor => apply(root,{action:'claim',actor,rev:current(root).rev,role:task.role,task:task.id})
  await dispatchStudy(root,io,at)
  await dispatchStudy(root,io,at+CLAIM_TIMEOUT_MS)
  await dispatchStudy(root,io,at+2*CLAIM_TIMEOUT_MS)
  assert.equal(pending()[0].stalled,true)
  const assignment = {taskId:task.id,agent:'codex',dispatchAt:pending()[0].at}
  const now = at+2*CLAIM_TIMEOUT_MS+10
  const [sent] = await dispatchStudy(root,io,now,assignment)
  assert.equal(sent.via,'launch')
  assert.equal(io.launches[2].agent,'codex')
  assert.equal(io.launches[2].model,undefined)
  assert.match(io.launches[2].prompt,/方案构思者/)
  assert.equal(pending()[0].manual,true)
  assert.equal(current(root).tasks[0].state,'ready')
  assert.throws(()=>claim('s2'),/另行指定/)
  await assert.rejects(dispatchStudy(root,io,now+1,assignment),/新的派发/)
  assert.deepEqual(await dispatchStudy(root,io,now+CLAIM_TIMEOUT_MS),[])
  assert.equal(io.launches.length,3)
  assert.equal(pending()[0].stalled,true)
  const active = claim('orca_session_id:s3').tasks[0]
  assert.equal(active.owner,'s3')
  assert.equal(active.assignedAgent,'codex')
  assert.deepEqual(pending(),[])
  await assert.rejects(dispatchStudy(root,io,now+2,assignment),/已被认领/)
  assert.equal(fs.readFileSync(path.join(root,'roles.json'),'utf8'),roster)
  assert.equal(readEvents(root).find(e=>e.action==='assign').agent,'codex')
})

test('a pending manual launch excludes auto retries, duplicate clicks and claims by superseded windows', async t => {
  const root = study(t), io = fakeIo()
  const task = current(root).tasks[0]
  const assign = {taskId:task.id,agent:'terminal',dispatchAt:0}
  const claim = (actor,terminal_handle) => apply(root,{action:'claim',actor,terminal_handle,
    rev:current(root).rev,task:task.id,role:task.role})
  const now = Date.now()-5000
  let finish, started
  const launching = new Promise(resolve=>{started=resolve})
  io.launch = () => new Promise(resolve=>{finish=resolve;started()})
  const send = dispatchStudy(root,io,now,assign)
  await Promise.race([send,launching])
  assert.throws(()=>claim('old'),/正在启动/)
  assert.deepEqual(await dispatchStudy(root,io),[])
  await assert.rejects(dispatchStudy(root,io,now,assign),/正在派发/)
  finish({ok:false,message:'quota'})
  assert.equal((await send)[0].message,'quota')
  assert.equal(pendingDispatches(root,current(root))[0].failed,true)
  io.launch = async () => ({ok:true,terminalId:'term_new'})
  await dispatchStudy(root,io,now+1,{...assign,dispatchAt:now})
  assert.throws(()=>claim('wrong','term_old'),/另行指定/)
  assert.equal(claim('session','term_new').tasks[0].owner,'session')
  apply(root,{action:'recover',actor:'session',task:task.id,rev:current(root).rev,evidence:'closed'})
  assert.equal(pendingDispatches(root,current(root))[0].at,0)
  const fresh = fakeIo()
  await dispatchStudy(root,fresh)
  assert.equal(fresh.launches[0].agent,'claude')
})

test('manual dispatch does not touch a paused run or sibling candidate', async t => {
  const root = study(t), io = fakeIo()
  const first = current(root).tasks[0]
  const run = fields => apply(root,{actor:'proposer',task:first.id,rev:current(root).rev,...fields})
  run({action:'claim',role:first.role})
  const candidates = Object.fromEntries(['A','B'].map(id=>[id,{candidate_id:id,parents:['baseline'],expected:'speed',
    route:{problem:'time',mechanism:id,change:id}}]))
  const evidence = 'artifacts/'+first.id+'/result.json'
  fs.writeFileSync(path.join(root,evidence),JSON.stringify({task_id:first.id,role:first.role,idea_id:first.idea_id,data:{candidates}}))
  const [a,b] = run({action:'handoff',evidence,next:['A','B'].map(idea_id=>({idea_id,role:'novelty_critic',request:'review'}))}).next
  const assignment = {taskId:b.id,agent:'codex',dispatchAt:0}
  run({action:'pause',message:'pause'})
  assert.deepEqual(await dispatchStudy(root,io,Date.now(),assignment),[])
  assert.deepEqual(pendingDispatches(root,current(root)),[])
  run({action:'resume'})
  await dispatchStudy(root,io,Date.now(),assignment)
  assert.equal(io.launches.length,1)
  assert.ok(io.launches[0].prompt.includes(b.id))
  assert.equal(pendingDispatches(root,current(root)).find(p=>p.task===a.id).attempts,0)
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
