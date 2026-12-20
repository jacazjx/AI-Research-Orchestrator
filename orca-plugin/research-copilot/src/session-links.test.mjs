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
