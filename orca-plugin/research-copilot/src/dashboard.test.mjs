import assert from 'node:assert/strict'
import fs from 'node:fs'
import test from 'node:test'
import vm from 'node:vm'
import { graphFor, roleProfile } from './memory.mjs'

const html = fs.readFileSync(new URL('./dashboard.html', import.meta.url), 'utf8')
const script = html.match(/<script>([\s\S]*?)<\/script>/)[1]
const entry = /\binit\(\);\s*\}\)\(\);\s*$/
assert.match(script, entry)

function mount(request = async () => ({ ok: true, skills: [] })) {
  const app = { querySelector: () => null }
  const context = {
    document: { getElementById: () => app, querySelectorAll: () => [], activeElement: null, addEventListener() {} },
    window: {},
    orca: { plugin: { request } },
  }
  vm.runInNewContext(script.replace(entry,
    'globalThis.dashboard = { state, renderDashboardHome, renderSkillManager, renderLiteratureSources, zoteroRequest, handleSkillAction, skillRequest, renderRoleGuide, renderGlobalReassignCard, removeEmptyCard, currentAgentCards }; render = function () {}; })();'), context)
  context.dashboard.state.view = 'settings'
  return context.dashboard
}

test('literature source switch persists independently of the connection result', async () => {
  const calls = []
  const dash = mount(async (method,params) => {
    calls.push(method)
    if (method === 'zotero.get') return {enabled:false}
    if (method === 'zotero.set') return {enabled:params.enabled}
    if (method === 'zotero.check') return {ok:false,message:'<offline>'}
  })
  await dash.zoteroRequest('get')
  assert.match(dash.renderLiteratureSources(),/文献来源[\s\S]*zotero-check" disabled[\s\S]*aria-checked="false"/)
  await dash.zoteroRequest('set')
  await dash.zoteroRequest('check')
  assert.match(dash.renderLiteratureSources(),/aria-checked="true"[\s\S]*&lt;offline&gt;/)
  await dash.zoteroRequest('set')
  assert.equal(dash.state.zoteroEnabled,false)
  assert.deepEqual(calls,['zotero.get','zotero.set','zotero.check','zotero.set'])
})

test('the skill manager shows the actual resources of each skill package', () => {
  const dash = mount()
  dash.state.skillItems = [{ id: 'paper-policy', enabled: true,
    resources: ['ORCA.md', 'references/hard-rules.yaml', 'scripts/<tool>.py'] }]
  const view = dash.renderSkillManager()
  assert.match(view, /配套文件（3）/)
  assert.match(view, /references\/hard-rules.yaml/)
  assert.match(view, /scripts\/&lt;tool&gt;\.py/)
})

test('the dashboard identifies the intake-only skill even with a custom title', () => {
  const dash = mount()
  dash.state.skillItems = [{ id: 'grill-me', title: 'Interview', enabled: true }, { id: 'paper-review', enabled: true }]
  assert.equal(dash.renderSkillManager().split('仅首个 Agent').length, 2)
})

test('attention queue sorts actionable runs first and escapes artifacts', () => {
  const dash = mount()
  const stats = { researchCount: 1, running: 0, waiting: 1, inReview: 0, research: [{
    name: 'Demo', key: 'p1', workspaceId: 'w1',
    runs: [
      { run_id: 'paused', title: 'Paused example', status: 'paused' },
      { run_id: 'gate', title: '<lookup>', status: 'waiting_approval', pending_gate: { message: '<review>' } },
      { run_id: 'fail', title: 'Failed example', status: 'failed' },
      { run_id: 'done', title: 'Completed example', status: 'completed' },
    ],
  }] }
  const out = dash.renderDashboardHome(stats, false)
  assert.ok(out.includes('&lt;lookup&gt;'))
  assert.ok(out.includes('&lt;review&gt;'))
  assert.ok(out.indexOf('&lt;lookup&gt;') < out.indexOf('Failed example'))
  assert.ok(out.indexOf('Failed example') < out.indexOf('Paused example'))
  assert.ok(!out.includes('Completed example'))
  assert.ok(out.includes('data-project-open="p1"'))
  assert.match(dash.renderDashboardHome({ ...stats, research: [] }, false), /没有待审批/)
})

test('skill form distinguishes add and edit, escapes raw Markdown, and confirms removal', async () => {
  const events = []
  const view = [{ id: 'review', title: '<Review>', description: 'Use on evidence', version: '1',
    source: 'Self', license: 'MIT', body: '# A\n</textarea>', enabled: true, builtin: false, deleted: false }]
  const dash = mount(async (name, payload) => {
    events.push({ name, payload })
    return { ok: true, skills: view }
  })
  await dash.skillRequest('skills.list', {})
  assert.match(dash.renderSkillManager(), /&lt;Review&gt;/)
  dash.handleSkillAction('skill-pool-edit', 'review')
  assert.match(dash.renderSkillManager(), /data-field="skill-id"[^>]* readonly/)
  assert.match(dash.renderSkillManager(), /&lt;\/textarea&gt;/)
  dash.handleSkillAction('skill-pool-save')
  assert.equal(events.at(-1).payload.editing, true)
  await new Promise(setImmediate)
  dash.handleSkillAction('skill-pool-remove', 'review')
  assert.equal(events.at(-1).name, 'skills.save') // first click does not delete
  assert.match(dash.renderSkillManager(), /确认移除/)
  dash.handleSkillAction('skill-pool-confirm-remove', 'review')
  assert.equal(events.at(-1).name, 'skills.remove')
  await new Promise(setImmediate)
  dash.handleSkillAction('skill-pool-add')
  Object.assign(dash.state.skillDraft, { id: 'new', title: 'New', description: 'Use when needed',
    version: '1', source: 'Self', license: 'MIT', body: '# New' })
  dash.handleSkillAction('skill-pool-save')
  assert.equal(events.at(-1).payload.editing, false)
})

test('shows actual project, run, submission and outcome counts without expanding anything', () => {
  const dash = mount()
  const home = dash.renderDashboardHome({
    research: [], projectsTotal: 11, researchCount: 8, archivedCount: 2,
    runsTotal: 21, running: 6, completed: 10, waiting: 2, failed: 1, paused: 2,
    inReview: 4, preparing: 2, rejected: 1, accepted: 1, tracked: 8,
    phaseCounts: { completed: 10, experimentation: 8, ideas: 3 },
    stageCounts: { under_review: 4, preparing: 2, rejected: 1, published: 1 },
  }, false)
  assert.deepEqual([...home.matchAll(/rc-metric-value">(\d+)/g)].map(match => Number(match[1])), [8, 21, 5, 4, 1])
  assert.match(home, /研究阶段/)
  assert.match(home, /投稿阶段/)
  assert.match(home, /已发表.*1/)
  assert.doesNotMatch(home, /<details/)
  const empty = dash.renderDashboardHome({ research: [], phaseCounts: {}, stageCounts: {} }, false)
  assert.match(empty, /还没有研究运行/)
  assert.match(empty, /还没有投稿记录/)
  assert.doesNotMatch(empty, /NaN|undefined/)
})

test('the dashboard settings present current role profiles by module', () => {
  const app = mount()
  const bundle = JSON.parse(fs.readFileSync(new URL('../role-prompts.json', import.meta.url), 'utf8'))
  const roles = Object.keys(bundle).filter(name => name.startsWith('roles/'))
  assert.equal(roles.length, 16)
  const graph = graphFor(fs.readFileSync(new URL('../WORKFLOW.md', import.meta.url), 'utf8'))
  app.state.profiles = roles.map(prompt => roleProfile(bundle[prompt], prompt.split('/')[1].slice(0, -3), graph).profile)
  app.state.profileId = 'release_auditor'
  const view = app.renderRoleGuide()
  assert.equal((view.match(/<option /g) || []).length, 16)
  assert.equal((view.match(/<optgroup /g) || []).length, 7)
  assert.match(view, /Release Auditor/)
  assert.match(view, /查看 result\.json 格式/)
  assert.match(view, /<pre>[\s\S]*release_auditor[\s\S]*blocking_issues[\s\S]*<\/pre>/)
  assert.match(view, /可沟通角色/)
  assert.match(view, /交付整理员<\/code> 双向交接/)
  assert.match(view, /方法、结论或主线错配，回重构修稿，可交给 <code>故事大纲作者<\/code>/)
  assert.match(view, /局部错配或已放行稿勘误，回执笔修订，可交给 <code>正文执笔人<\/code>/)
  assert.doesNotMatch(view, /\{\{workflow\./)
  assert.doesNotMatch(view, /meta_idea_refiner|idea_generator|validation_filter/)
  app.state.globalAgents = Object.fromEntries(app.state.profiles.map(p => [p.id, { label: p.label, agent: 'codex' }]))
  const chips = app.renderGlobalReassignCard()
  assert.equal((chips.match(/data-role-drag=/g) || []).length, 16)
  assert.match(chips, /立项官/)
  assert.match(chips, /故事大纲作者/)
  assert.match(chips, /图表设计师/)
  assert.match(chips, /一致性审计官/)
  assert.match(chips, /按需选择/)
  assert.doesNotMatch(chips, /data-drop-agent="codex"/)
  app.state.globalOverrides.peer_reviewer = { agent: 'codex' }
  const assigned = app.renderGlobalReassignCard()
  assert.match(assigned, /data-drop-agent="codex"/)
  assert.equal((assigned.match(/data-role-drag=/g) || []).length, 16)
})

test('dashboard deletes only empty cards, including the final installed default', async () => {
  const saved = []
  const app = mount(async (name,data) => {
    assert.equal(name,'global.agentCards.set')
    saved.push(data)
    return {ok:true, cards:data.cards}
  })
  const agents = { peer_reviewer: { agent: 'codex' } }
  Object.assign(app.state, {
    installedAgentsLoaded:true, installedAgents:[{id:'codex'},{id:'claude'}],
    globalAgents:agents, globalOverrides:agents
  })
  const render = () => app.renderGlobalReassignCard()
  const first = render()
  assert.match(first,/data-action="remove-card" data-card-id="base:claude"/)
  assert.doesNotMatch(first,/data-action="remove-card" data-card-id="base:codex"/)
  await app.removeEmptyCard('base:codex')
  assert.equal(saved.length,0)
  await app.removeEmptyCard('base:claude')
  assert.equal(saved.length,1)
  assert.equal(app.currentAgentCards()[0].id, 'base:codex')
  assert.doesNotMatch(render(),/data-action="remove-card"/)
  delete agents.peer_reviewer
  assert.match(render(),/data-action="remove-card" data-card-id="base:codex"/)
  await app.removeEmptyCard('base:codex')
  assert.equal(saved[1].hideDefaultCards,true)
  assert.equal(app.currentAgentCards().length,0)
  assert.doesNotMatch(render(),/data-action="remove-card"/)
})
