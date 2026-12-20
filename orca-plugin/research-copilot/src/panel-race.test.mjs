import assert from 'node:assert/strict'
import fs from 'node:fs'
import test from 'node:test'
import vm from 'node:vm'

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
    'globalThis.panel = { state, selectRun, refreshList, refreshDetail, doControl, renderResearchConversation, launchProblemAgent }; render = function () {}; })();'), context)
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
  assert.equal(panel.state.intake.state, 'talking');
});
