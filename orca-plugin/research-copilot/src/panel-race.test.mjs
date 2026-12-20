import assert from 'node:assert/strict'
import fs from 'node:fs'
import test from 'node:test'
import vm from 'node:vm'
import { graphFor, roleProfile } from './memory.mjs'

const html = fs.readFileSync(new URL('./panel.html', import.meta.url), 'utf8')
const script = html.match(/<script>([\s\S]*?)<\/script>/)[1]
const entry = /\binit\(\);\s*\}\)\(\);\s*$/
assert.match(script, entry)

const detail = run_id => ({ run: { run_id } })
const runs = [{ run_id: 'old' }, { run_id: 'new' }]
function deferred() {
  let resolve, reject
  const promise = new Promise((ok, fail) => { resolve = ok; reject = fail })
  return { promise, resolve, reject }
}
function mount(request) {
  const context = {
    document: { getElementById: () => ({}), activeElement: null, addEventListener() {} },
    window: {},
    orca: { plugin: { request } },
    setTimeout() {}
  }
  vm.runInNewContext(script.replace(entry,
    'globalThis.panel = { state, selectRun, refreshList, refreshDetail, doControl, renderResearchConversation, renderStudy, launchProblemAgent, renderRoleGuide }; render = function () {}; })();'), context)
  const panel = context.panel
  Object.assign(panel.state, { projectPath: '/project', workspaceId: 'ws', selectedRunId: 'old', detail: detail('old'), note: 'previous note' })
  return panel
}

for (const rejectOld of [false, true]) {
  test('ignores a stale list-detail ' + (rejectOld ? 'failure' : 'success') + ' after switching runs', async () => {
    const old = deferred(), newRun = deferred(), sent = []
    const panel = mount((kind, input) => {
      if (kind === 'runs.list') return { projectPath: '/project', workspaceId: 'ws', runs }
      if (kind === 'run.detail') return input.runId === 'old' ? old.promise : newRun.promise
      if (kind === 'run.control') { sent.push(input.runId); return { ok: false } }
      throw new Error('unexpected request: ' + kind)
    })

    const background = panel.refreshList()
    await Promise.resolve()
    const switchRun = panel.selectRun('new')
    assert.equal(panel.state.detail, null)
    await panel.doControl('pause')
    assert.deepEqual(sent, [])
    newRun.resolve(detail('new'))
    await switchRun
    if (rejectOld) old.reject(new Error('old request failed'))
    else old.resolve(detail('old'))
    await background
    assert.equal(panel.state.selectedRunId, 'new')
    assert.equal(panel.state.detail.run.run_id, 'new')
    assert.equal(panel.state.note, '')
    assert.equal(panel.state.error, null)
    await panel.doControl('pause')
    assert.deepEqual(sent, ['new'])
  })
}

test('a list response does not restore the selection captured before a manual switch', async () => {
  const list = deferred()
  const panel = mount((kind, input) => {
    if (kind === 'runs.list') return list.promise
    if (kind === 'run.detail') return detail(input.runId)
    throw new Error('unexpected request: ' + kind)
  })
  const background = panel.refreshList('old')
  await panel.selectRun('new')
  list.resolve({ projectPath: '/project', workspaceId: 'ws', runs })
  await background
  assert.equal(panel.state.selectedRunId, 'new')
  assert.equal(panel.state.detail.run.run_id, 'new')
})

test('the first research screen asks for an Agent, not a problem file', async () => {
  const seen = [];
  const panel = mount((kind, input) => {
    seen.push([kind, input]);
    if (kind === 'research.begin') return { started: true };
    throw new Error('unexpected request: ' + kind);
  });
  assert.match(panel.renderResearchConversation(), /开始研究/);
  assert.doesNotMatch(panel.renderResearchConversation(), /problem\.json|创建空问题包/);
  await panel.launchProblemAgent();
  assert.equal(seen[0][0], 'research.begin');
  assert.equal(seen[0][1].workspaceId, 'ws');
  assert.match(panel.renderResearchConversation(), /编辑工作流/);
  assert.equal(seen.length, 1);
});

test('the workflow panel keeps plans, live work and lessons separate', () => {
  const panel = mount(() => { throw new Error('rendering may not dispatch work') })
  const view = panel.renderStudy({
    run: { title: '回到实验', phase: 'experimentation', status: 'waiting_approval' },
    workflow: { rev: 14, directory: '/study',
      roleSessions: { fullset_coding: [{idea_id: 'B', session_id: 'the-chat-id'}], ablation_coding: [] },
      plan: { title: '回到实验', goal: '检验方法', steps: { t1: '复验', t2: '消融' } },
      tasks: [
        { id: 't1', role: 'fullset_coding', idea_id: 'B', state: 'ready' },
        { id: 't2', role: 'ablation_coding', idea_id: 'A', state: 'waiting', owner: 'session2', question: '换数据吗？' }
      ],
      roleLabels: { ablation_coding: '消融编码', fullset_coding: '全集编码' },
      outputs: {},
      lessons: [
        {kind: 'lesson', observation: '指标失真', takeaway: '分开数据来源', evidence: '<data>'},
        {kind: 'experience', observation: '结果稳定', takeaway: '保留分层抽样', evidence: 'results.md'}
      ] }
  })
  const [plan, state, lessons] = view.split(/当前状态|经验与教训/)
  assert.match(plan, /当前计划/)
  assert.match(plan, /复验/)
  assert.doesNotMatch(plan, /等你回复|session2|指标失真/)
  assert.match(state, /全集编码 · 待认领/)
  assert.match(state, /换数据吗？/)
  assert.match(state, /session2/)
  assert.match(state, /orca_session_id:the-chat-id/)
  assert.match(state, /第 14 版/)
  assert.doesNotMatch(state, /复验|结果稳定/)
  assert.match(lessons, /&lt;data&gt;/)
  assert.ok(lessons.indexOf('保留分层抽样') < lessons.indexOf('分开数据来源'))
  assert.doesNotMatch(view, /data-action="engine"|<data>/)
})

test('the panel settings present current role profiles by module', () => {
  const app = mount()
  const bundle = JSON.parse(fs.readFileSync(new URL('../role-prompts.json', import.meta.url), 'utf8'))
  const roles = Object.keys(bundle).filter(name => name.startsWith('roles/'))
  assert.equal(roles.length, 16)
  const graph = graphFor(fs.readFileSync(new URL('../WORKFLOW.md', import.meta.url), 'utf8'))
  app.state.profiles = roles.map(prompt => roleProfile(bundle[prompt], prompt.split('/')[1].slice(0, -3), graph).profile)
  app.state.profileId = 'meta_idea_refiner'
  const view = app.renderRoleGuide()
  assert.equal((view.match(/<option /g) || []).length, 16)
  assert.equal((view.match(/<optgroup /g) || []).length, 6)
  assert.match(view, /Meta-Review Idea Refiner/)
  assert.match(view, /查看 result\.json 格式/)
  assert.match(view, /<pre>[\s\S]*meta_idea_refiner[\s\S]*blocking_ids[\s\S]*<\/pre>/)
  assert.match(view, /可沟通角色/)
  assert.match(view, /元评审<\/code> 上游，仅可回问/)
  assert.match(view, /补做指定消融，可交给 <code>消融编码<\/code>/)
  assert.doesNotMatch(view, /\{\{workflow\./)
  assert.doesNotMatch(view, /baseline_coding|idea_generator|validation_filter/)
})
