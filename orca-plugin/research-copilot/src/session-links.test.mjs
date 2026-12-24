import assert from 'node:assert/strict'
import test from 'node:test'
import { describeSessions, openSession } from './session-links.mjs'

test('same role, different sessions: live models and navigation use the exact session ID', async () => {
  const tabs = [
    { id: 'tab1', type: 'agent-session', agent: 'codex', sessionId: 'chat1' },
    { id: 'tab2', type: 'agent-session', agent: 'claude', sessionId: 'chat2' }
  ]
  const calls = []
  let activeTabId = 'tab1'
  const client = { async call(method, params) {
    calls.push(method)
    if (method === 'session.tabs.list') {
      assert.equal(params.worktree, 'workspace')
      return { result: { worktree: 'worktree', tabs, activeTabId } }
    }
    if (method === 'agentSession.options') {
      const model = params.sessionId === 'chat1' ? 'one' : 'two'
      return { result: { current: { model }, models: [{ id: model, label: model.toUpperCase() }] } }
    }
    if (method === 'session.tabs.activate') {
      assert.deepEqual(params, { worktree: 'worktree', tabId: 'tab2', navigation: 'host' })
      const previous = activeTabId
      activeTabId = 'tab2'
      return { result: { worktree: 'worktree', tabs, activeTabId: previous } }
    }
    throw new Error(method)
  }}
  const slots = [{session_id: 'chat1', idea_id: 'AO.1'}, {session_id: 'chat2', idea_id: 'AO.2'}]
  await describeSessions(client, 'workspace', {subset_coding: slots})
  assert.deepEqual(slots, JSON.parse(JSON.stringify(slots)))
  assert.deepEqual(slots.map(s => [s.agent, s.modelLabel, s.selected]), [['codex','ONE',true],['claude','TWO',false]])
  assert.deepEqual(await openSession(client, 'workspace', slots[1]), {ok:true})
  // Clicking the selected row must still activate the desktop tab.
  assert.deepEqual(await openSession(client, 'workspace', slots[1]), {ok:true})
  assert.equal(calls.filter(m => m === 'session.tabs.activate').length, 2)
  assert.ok(!calls.includes('agentSession.reveal'))
  assert.ok(!calls.includes('agentSession.send'))
})

test('a stale terminal handle cannot open another session and a valid one uses the live handle', async () => {
  const targets = []
  const client = { async call(method, params) {
    switch (method) {
      case 'session.tabs.list': return { result: { worktree: 'wt', tabs: [] } }
      case 'agent.list': return { result: { agents: [{kind:'terminal', orcaSessionId:'live', paneKey:'tab1:leaf1', agent:'codex'}] } }
      case 'terminal.list': return { result: { terminals: [{worktreeId:'wt', tabId:'tab1', leafId:'leaf1', connected:true, handle:'term_live'}] } }
      case 'terminal.focus': targets.push(params.terminal); return { result: {focus:{navigated:true}} }
      default: throw new Error(method)
    }
  }}
  const slots = [{session_id:'lost', terminal_handle:'term_live'}, {session_id:'live', terminal_handle:'term_old'}]
  await describeSessions(client, 'ws', {peer_reviewer: slots})
  assert.equal(slots[0].available, false)
  assert.equal(slots[1].agent, 'codex')
  assert.equal(slots[1].model, null)
  assert.equal((await openSession(client,'ws',slots[0])).ok, false)
  assert.equal((await openSession(client,'ws',slots[1])).ok, true)
  assert.deepEqual(targets, ['term_live'])
})

test('a stopped chat stays open and changes turn state without invalidating the model cache', async () => {
  const chat = {id:'open', type:'agent-session', sessionId:'turn-test', chatStatus:{state:'working'}}
  let lookups = 0
  const client = {async call(method) {
    if (method === 'session.tabs.list') return {result:{worktree:'w', tabs:[chat], activeTabId:'open'}}
    if (method === 'agentSession.options') {
      lookups++
      return {result:{current:{model:'same-model'}}}
    }
    throw new Error(method)
  }}
  const slot = {session_id:'orca_session_id:turn-test', task_id:'t1', idea_id:'A'}
  for (const state of ['working','done','waiting','blocked','working']) {
    chat.chatStatus.state = state
    await describeSessions(client,'w',{paper_writer:[slot]})
    assert.equal(slot.agentState,state)
    assert.equal(slot.selected,true)
    assert.equal(slot.available,true)
  }
  assert.equal(lookups,1)
})

test('fallback checks the exact chat or terminal agent, distinguishing disconnection from a lookup failure', async () => {
  let offline = false
  const client = {async call(method) {
    if (method === 'session.tabs.list') return {result:{worktree:'w',tabs:[
      {type:'agent-session',id:'tab',sessionId:'fallback-chat'}
    ]}}
    if (method === 'agentSession.options') return {result:{}}
    if (offline) throw new Error('runtime unavailable')
    if (method === 'agent.list') return {result:{agents:[
      {kind:'chat',orcaSessionId:'fallback-chat',state:'waiting'},
      {kind:'terminal',paneKey:'term:1',orcaSessionId:'term-session',state:'done'}
    ]}}
    if (method === 'terminal.list') return {result:{terminals:[
      {worktreeId:'w',tabId:'term',leafId:'1',handle:'term_1',connected:true}
    ]}}
  }}
  const slots = [{session_id:'fallback-chat',task_id:'a'}, {terminal_handle:'term_1',task_id:'b'},
    {session_id:'closed',task_id:'c',terminal_handle:'term_1'}]
  await describeSessions(client,'w',{role:slots})
  assert.deepEqual(slots.map(s=>[s.available,s.agentState]),[[true,'waiting'],[true,'done'],[false,undefined]])
  assert.deepEqual(slots, JSON.parse(JSON.stringify(slots)))
  offline = true
  await describeSessions(client,'w',{role:slots})
  assert.ok(!Object.hasOwn(slots[1],'available'))
  assert.ok(!Object.hasOwn(slots[1],'agentState'))
  assert.deepEqual(slots, JSON.parse(JSON.stringify(slots)))
})

test('completed research with closed sessions can cross the panel JSON bridge', async () => {
  const client = {async call(method) {
    if (method === 'session.tabs.list') return {result:{worktree:'w',tabs:[]}}
    if (method === 'agent.list') return {result:{agents:[]}}
    if (method === 'terminal.list') return {result:{terminals:[]}}
    assert.fail(method)
  }}
  const roleSessions = {paper_writer:[{idea_id:'A',session_id:'closed-writer'}],
    peer_reviewer:[{idea_id:'A',session_id:'closed-reviewer'}]}
  await describeSessions(client,'w',roleSessions)
  assert.deepEqual(roleSessions, JSON.parse(JSON.stringify(roleSessions)))
  for (const [slot] of Object.values(roleSessions)) assert.equal(slot.available,false)
})
