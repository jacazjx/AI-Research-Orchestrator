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
function mount(request, animation = {}) {
  const context = {
    document: { getElementById: () => ({}), querySelectorAll: () => [], activeElement: null, addEventListener() {} },
    window: animation,
    performance: {now: () => 0},
    orca: { plugin: { request } },
    setTimeout() {}
  }
  vm.runInNewContext(script.replace(entry,
    'globalThis.panel = { state, selectRun, refreshList, refreshDetail, doControl, renderUnclaimed, updateClaimChoice, assignTask, renderResearchConversation, renderDeliveries, renderStudy, renderDirection, renderExploration, facts: value => directionFacts = value, launchProblemAgent, renderRoleGuide, studyActivity, flowSelection, flowDiagram, renderFlowCard, mapPose, renderReassignCard, removeEmptyCard, currentAgentCards, mapNodes, breathe, openStudySession }; render = function () {}; })();'), context)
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

test('sidebar assigns only the selected ready task and clears intervention on claim',async () => {
  const requests = []
  const task = {id:'t4-1',state:'ready',role:'novelty_critic',idea_id:'A'}
  const d = {run:{run_id:'old',status:'running'},workflow:{roleLabels:{novelty_critic:'查新裁判'},tasks:[task],
    pendingDispatches:[{task:task.id,at:123,attempts:2,stalled:true,agent:'codex'}]}}
  const p = mount((kind,input) => {
    if (kind==='run.control') {requests.push(input);return {ok:true}}
    if (kind==='runs.list') return {projectPath:'/project',workspaceId:'ws',runs}
    if (kind==='run.detail') return d
    throw new Error(kind)
  })
  p.state.detail=d
  assert.match(p.renderUnclaimed(d),/刷新列表/)
  p.state.installedAgentsLoaded=true
  p.state.installedAgents=[{id:'claude',name:'Claude'}]
  assert.match(p.renderUnclaimed(d),/查新裁判 · 超时未认领[\s\S]*Claude[\s\S]*disabled>指定认领/)
  const select = (field,value) => p.updateClaimChoice({value,getAttribute:k=>k==='data-task' ? task.id : '123'},field)
  p.state.modelCatalog={agents:[{agent:'claude',models:[
    {id:'opus',label:'Opus',efforts:[{value:'high',label:'高'}]}, {id:'other',label:'Other',efforts:[]}]}]}
  select('claim-agent','claude')
  assert.match(p.renderUnclaimed(d),/Opus[\s\S]*请先选择具体模型/)
  select('claim-model','opus')
  select('claim-effort','high')
  assert.match(p.renderUnclaimed(d),/value="high" selected>高/)
  select('claim-model','other')
  assert.equal(p.state.claimChoices[task.id].effort,'')
  assert.match(p.renderUnclaimed(d),/该模型不支持调整/)
  select('claim-agent','codex')
  assert.equal(p.state.claimChoices[task.id].model,'')
  select('claim-agent','claude')
  select('claim-model','opus')
  select('claim-effort','high')
  const click=run=>p.assignTask({getAttribute:k=>({'data-run-id':run,'data-task':task.id,'data-at':'123'})[k]})
  await click('new')
  await click('old')
  assert.deepEqual(JSON.parse(JSON.stringify(requests)),[{runId:'old',action:'assign-task',taskId:'t4-1',agent:'claude',
    dispatchAt:123,model:'opus',effort:'high',projectPath:'/project',workspaceId:'ws'}])
  d.run.status='paused'
  assert.equal(p.renderUnclaimed(d),'')
  d.run.status='running'
  d.workflow.pendingDispatches[0].failed=true
  assert.match(p.renderUnclaimed(d),/启动失败/)
  task.state='active'
  assert.equal(p.renderUnclaimed(d),'')
})

test('a rejected detail falls back to fresh JSON text and automatically returns to the full view', async () => {
  const calls = []
  const saved = {run:{run_id:'old',status:'completed'},workflow:{rev:8,tasks:[],roleLabels:{},
    plan:{title:'Demo',steps:{}},outputs:{A:'result.json'}}}
  let recovered = false
  const panel = mount((kind,input)=>{
    calls.push(kind)
    assert.equal(input.runId,'old')
    assert.equal(input.workspaceId,'ws')
    assert.equal(input.projectPath,'/project')
    if (kind === 'run.snapshot') return JSON.stringify(saved)
    if (recovered) return detail('old')
    throw new Error('run.detail answered with a non-JSON value')
  })
  panel.state.detail = null
  await panel.refreshDetail('old')
  assert.equal(panel.state.detail.workflow.rev,8)
  assert.match(panel.state.detailWarning.message,/当前进度/)
  const view = panel.renderStudy(panel.state.detail)
  assert.match(view,/研究已完成/)
  assert.doesNotMatch(view,/未关联独立成果目录|暂无经验|交接记录/)
  recovered = true
  await panel.refreshDetail('old')
  assert.equal(panel.state.detailWarning,null)
  assert.equal(panel.state.detail.coreOnly,undefined)
  assert.deepEqual(calls,['run.detail','run.snapshot','run.detail'])
})

test('failure of both reads keeps the last valid view and timestamp only for the same run', async () => {
  const panel = mount(kind=>{
    if (kind === 'runs.list') return {projectPath:'/project',workspaceId:'ws',runs}
    if (kind === 'run.detail') return null
    if (kind === 'run.snapshot') return '{'
    assert.fail(kind)
  })
  const cached = panel.state.detail
  panel.state.lastUpdated = '09:15:00'
  await panel.refreshList(undefined,true)
  assert.equal(panel.state.detail,cached)
  assert.equal(panel.state.lastUpdated,'09:15:00')
  assert.match(panel.state.detailWarning.message,/上次/)
  await panel.selectRun('new')
  assert.equal(panel.state.detail,null)
  assert.equal(panel.state.lastUpdated,null)
  assert.match(panel.state.detailWarning.message,/暂时无法读取/)
})

test('a late fallback never replaces a newer selection', async () => {
  const pending = deferred()
  const panel = mount((kind,input)=>{
    if (kind === 'run.snapshot') return pending.promise
    if (input.runId === 'old') throw new Error('non-JSON value')
    return detail(input.runId)
  })
  const first = panel.refreshDetail('old')
  await panel.selectRun('new')
  pending.resolve(JSON.stringify({...detail('old'),workflow:{}}))
  await first
  assert.equal(panel.state.detail.run.run_id,'new')
  assert.equal(panel.state.detailWarning,null)
})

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
  assert.equal(panel.renderResearchConversation(), '');
  panel.state.runs = runs
  panel.state.justStarted = false
  assert.equal(panel.renderResearchConversation(), '')
  panel.state.showLauncher = true
  assert.match(panel.renderResearchConversation(), /编辑工作流/);
  assert.equal(seen.length, 1);
});

test('the sidebar shows scoped findings for live and delivered studies', () => {
  const panel = mount()
  const inquiry = {questions:[{id:'C1',claim:'<claim>',alternative:'Cost',control:'Fixed',falsifier:'No gap'}],
    value:{decision:'reframe',headline:'Only under load',strongest_objection:'Noise',findings:[
      {id:'C1',status:'narrow',observation:'Faster',control_result:'Tie',conclusion:'CPU only',limitation:'No GPU',evidence:'metrics.csv',locator:'row 2'}]}}
  const workflow = {plan:{steps:{}},tasks:[{id:'t1',role:'paper_writer',idea_id:'A',inquiry}],outputs:{},roleLabels:{},lessons:[]}
  const view = () => panel.renderStudy({run:{status:'running'},workflow})
  assert.match(view(),/收窄 · &lt;claim&gt;/)
  workflow.tasks = []
  workflow.conclusions = {A:inquiry}
  assert.match(view(),/CPU only · No GPU/)
  assert.match(view(),/metrics.csv · row 2/)
})

test('the panel separates accepted bundles from working drafts and keeps audit metadata out of the primary actions', () => {
  const panel = mount()
  const accepted = {idea:'A',version:'paper-v2',edition:'t12-1',directory:'deliverables/run/t12-1',
    archive:'A.zip',files:{pdf:'paper.pdf',latex:'paper.tex',code:'src/main.py',manifest:'manifest.csv'}}
  const d = {run:{run_id:'run',status:'completed'},workflow:{tasks:[],outputs:{A:'audit/result.json'},roleLabels:{},
    lessons:[],plan:{steps:{}},solutions:{A:{directory:'A'}},
    deliveries:[accepted,{...accepted,edition:'working',version:'paper-v3 <draft>',archive:null}]}}
  const html = panel.renderDeliveries(d)
  assert.match(html,/paper-v2[\s\S]*已验收[\s\S]*paper-v3 &lt;draft&gt;[\s\S]*未复审/)
  for (const key of ['folder','pdf','latex','figures','source','results','guide']) {
    assert.equal(html.split('data-item="'+key+'"').length,3)
  }
  assert.equal(html.split('定位 ZIP').length,2)
  assert.doesNotMatch(panel.renderStudy(d),/audit\/result.json|open-solution/)
})

test('the direction card shows facts before interpretation, separates branches and tolerates earlier runs', () => {
  const p = mount()
  const novelty = {closest_work:'W1 <设备>', locator:'表 4', overlap:'已知差异', difference:'改用本地预算',
    significance:'减少耗电', distinguishing_test:'固定网络负载'}
  const target = {subject:'小设备',metric:'准确率',cutoff:'R200'}
  const reading = {measured:{...target,subject:'服务器'},observation:'下降 <2%',evidence:'results.csv',locator:'第 4 行'}
  const d = {run:{run_id:'r'},workflow:{problem:{research_question:'谁受益？',protocol:{target}},roleLabels:{},
    plan:{steps:{a:'比较',b:'恢复原模型',c:'重放'}},tasks:[
      {id:'a',idea_id:'A',role:'analysis_coder',inquiry:{novelty,reading:{...reading,measured:target,review:'checked',outcome:'negative'}}},
      {id:'b',idea_id:'B',role:'experiment_critic',inquiry:{reading}},
      {id:'c',idea_id:'C',role:'experiment_coder',explore:{why:'找原因',return_when:'恢复学习'}}]}}
  const html = p.renderDirection(d)
  assert.match(html,/谁受益？[\s\S]*比较不符 · 对象[\s\S]*小设备[\s\S]*服务器[\s\S]*有效负结果/)
  assert.match(html,/探索中[\s\S]*恢复学习/)
  assert.match(html,/查新时的预期增量[\s\S]*改用本地预算[\s\S]*减少耗电[\s\S]*已知差异[\s\S]*固定网络负载/)
  p.facts(true)
  const facts = p.renderDirection(d)
  assert.doesNotMatch(facts,/比较不符|有效负结果|探索中|下降 <2%|改用本地预算|减少耗电|已知差异|固定网络负载/)
  assert.match(facts,/W1 &lt;设备&gt; · 表 4/)
  assert.match(facts,/恢复原模型[\s\S]*小设备[\s\S]*服务器[\s\S]*下降 &lt;2%[\s\S]*results.csv/)
  p.facts(false)
  delete d.workflow.problem.protocol.target
  d.workflow.tasks = [{id:'a',idea_id:'A',role:'analysis_coder'}]
  assert.match(p.renderDirection(d),/尚待判断/)
})

test('the exploration tree highlights live work, groups alternatives and keeps observations separate from interpretation', () => {
  const p = mount()
  const flow = {directory:'root',tasks:[{idea_id:'B'}]}
  const d = {run:{run_id:'A'},workflow:flow}
  assert.equal(p.renderExploration(d),'')
  flow.exploration = {nodes:[
    {id:'A',parents:[],mechanism:'静态<队列>',action:'hold',revisit:'预算充足后复查',steps:[
      {kind:'proposal',expected:'减少等待'}, {kind:'assessment',basis:'truncated',actual:'中断在 30 轮', match:'unknown'}]},
    {id:'B',parents:['A'],mechanism:'动态队列',action:'continue',steps:[
      {kind:'tuning',change:'调整阈值'}, {kind:'assessment',match:'opposite',actual:'等待增加'}]}],
    problems:[{problem:'延迟',choices:[{mechanism:'另一种调度',ids:[]},{mechanism:'静态<队列>',ids:['A']}]}]}
  const html = p.renderExploration(d)
  assert.match(html,/另一种调度[\s\S]*未尝试/)
  assert.match(html,/静态&lt;队列&gt;[\s\S]*预算充足后复查[\s\S]*route-node current[\s\S]*动态队列/)
  assert.match(html,/继承自[\s\S]*工程调优[\s\S]*与预测相反/)
  p.facts(true)
  assert.doesNotMatch(p.renderExploration(d),/暂存|与预测相反|预算充足|<队列>/)
  assert.match(p.renderExploration(d),/中断在 30 轮/)
})

test('completed plan prioritizes its source, folds lengthy material and escapes text', () => {
  const panel = mount()
  const workflow = {directory:'root',tasks:[],outputs:{A:'result.json'},roleLabels:{},lessons:[],
    plan:{title:'Test',research_goal:'<test>'.repeat(40),steps:{}},
    solutions:{A:{directory:'B.5'}},problem:{protocol:{status:'locked',metrics:['accuracy']}}}
  const html = panel.renderStudy({run:{run_id:'a',status:'completed'},workflow})
  assert.match(html,/研究已完成[\s\S]*open-solution[\s\S]*src\/final\/B.5\/[\s\S]*展开全文/)
  assert.match(html,/&lt;test&gt;/)
  assert.doesNotMatch(html,/<test>|没有待执行的计划|当前任务/)
  assert.match(html,/data-plan-fold=/)
})

test('the workflow panel keeps plans, live work and lessons separate', () => {
  const panel = mount(() => { throw new Error('rendering may not dispatch work') })
  const view = panel.renderStudy({
    run: { title: '回到实验', phase: 'experimentation', status: 'waiting_approval' },
    workflow: { rev: 14, directory: '/study',
      roleSessions: { fullset_coding: [
        {idea_id: 'B', session_id: 'the-chat-id', agent: 'codex', model: 'test-model', modelLabel: 'Test Model', selected: true, available: true},
        {idea_id: 'C', session_id: 'the-other-id', agent: 'claude', model: 'other-model', available: false}
      ], ablation_coding: [] },
      problem: {
        title: '回到实验', research_question: '检验方法',
        constraints: ['禁止改动评测脚本', '单卡预算上限'],
        non_goals: ['不引入外部数据'],
        deliverables: ['论文 PDF', '复现代码'],
        review_target: { venue: '会议 A', edition: '2027', direction: '表格分类' },
        protocol: { status: 'locked', baseline: 'UP-OCP', immutable_paths: ['src/eval/metrics.py'], metrics: ['coverage >= 0.95'], acceptance: '延迟降 30%' }
      },
      plan: { title: '回到实验', research_goal: '检验方法', steps: { t1: '复验', t2: '消融' } },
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
  assert.match(plan, /硬约束（不可突破）[\s\S]*禁止改动评测脚本/)
  assert.match(plan, /明确不做[\s\S]*不引入外部数据/)
  assert.match(plan, /协议已锁定[\s\S]*src\/eval\/metrics\.py/)
  assert.match(plan, /会议 A · 2027 · 表格分类/)
  assert.match(plan, /当前任务[\s\S]*换数据吗？[\s\S]*复验[\s\S]*研究目标[\s\S]*检验方法/)
  assert.doesNotMatch(plan, /等你回复|session2|指标失真/)
  assert.match(state, /全集编码 · 待认领/)
  assert.match(state, /换数据吗？/)
  assert.match(state, /session2/)
  assert.match(state, /orca_session_id:the-chat-id/)
  assert.match(state, /角色会话 · 1 个角色 · 2 个会话/)
  assert.match(state, /data-session-id="the-chat-id"[^>]*aria-current="true"/)
  assert.match(state, /data-session-id="the-other-id"[^>]*disabled/)
  assert.match(state, /class="agent-icon"[^>]*><svg/)
  assert.match(state, /Codex<\/strong> · Test Model/)
  assert.match(state, /Claude<\/strong> · other-model/)
  assert.match(state, /第 14 版/)
  assert.doesNotMatch(state, /复验|结果稳定/)
  assert.match(lessons, /&lt;data&gt;/)
  assert.ok(lessons.indexOf('保留分层抽样') < lessons.indexOf('分开数据来源'))
  assert.doesNotMatch(view, /data-action="engine"|<data>/)
})

test('one session row activates one matching candidate, even during a double click', async () => {
  const sent = []
  const panel = mount(async (method, params) => {
    if (method === 'run.detail') return detail('old')
    sent.push([method, params])
    return {ok:true}
  })
  const attrs = { 'data-study-id': 'old', 'data-session-role':'subset_coding',
    'data-session-idea':'AO.2', 'data-session-id':'second', 'data-terminal-handle':'' }
  const button = { getAttribute: key => attrs[key], setAttribute() {}, removeAttribute() {} }
  await Promise.all([panel.openStudySession(button), panel.openStudySession(button)])
  assert.equal(sent.length, 1)
  assert.equal(sent[0][0], 'study.openSession')
  assert.equal(sent[0][1].ideaId, 'AO.2')
  assert.equal(sent[0][1].sessionId, 'second')
  assert.equal(sent[0][1].workspaceId, 'ws')
  panel.state.selectedRunId = 'other'
  await panel.openStudySession(button)
  assert.equal(sent.length, 1)
})

test('the panel settings present current role profiles by module', () => {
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
})

test('workflow map uses the run graph, marks all branches and follows the active area', () => {
  const panel = mount()
  const graph = graphFor(fs.readFileSync(new URL('../WORKFLOW.md', import.meta.url), 'utf8'))
  const edgeCount = Object.values(graph.routes).reduce((sum, list) => sum + list.length, 0)
  const roleLabels = Object.fromEntries(Object.keys(graph.routes).map(id => [id,id]))
  const d = {run:{status:'running'}, workflow:{graph, roleLabels, tasks:[
    { role:'experiment_coder', state:'active' }, { role:'idea_proposer', state:'waiting' }
  ]}}
  const map = panel.flowDiagram(d, { novelty_critic: 'active' })
  assert.equal((map.match(/data-map-node=/g) || []).length, 18)
  assert.equal((map.match(/class="wf-edge/g) || []).length, edgeCount)
  assert.match(map, /story_architect/)
  assert.match(map, /figure_designer/)
  assert.match(map, /experiment_coder" class="wf-node[^"]*current active/)
  assert.match(map, /idea_proposer" class="wf-node[^"]*current waiting/)
  assert.match(map, /wf-edge moving/)
  assert.match(map, /wf-edge optional" data-to="experiment_critic"/)
  assert.equal((map.match(/class="wf-stream"/g) || []).length, 1)
  assert.match(map, /class="wf-comet"/)
  assert.match(map, /class="wf-flight"/)
  assert.match(map, /class="wf-ring"/)
  d.run.status = 'paused'
  assert.doesNotMatch(panel.flowDiagram(d), /wf-stream|wf-comet|wf-ring|wf-edge optional/)
  d.run.status = 'running'
  assert.match(panel.renderFlowCard(d), /全图/)
  const view = {clientWidth:350,clientHeight:360}
  const columns = ['human','research_intake','idea_proposer','experiment_coder','analysis_coder','paper_writer','peer_reviewer','release_packager','outputs']
  const xs = columns.map(role => panel.mapNodes[role][0])
  assert.ok(xs.every((x,i) => !i || x > xs[i - 1]))
  const start = panel.mapPose(view, {cx:228, cy:118})
  const end = panel.mapPose(view, {cx:1308, cy:118})
  assert.ok(end.x < start.x)
  assert.equal(start.y, end.y)
  assert.ok(panel.mapPose(view, {mode:'fit',cx:228,cy:118}).scale < start.scale)
  d.run.status = 'completed'
  d.workflow.tasks = []
  assert.match(panel.flowDiagram(d), /outputs" class="wf-node[^"]*current complete/)
  graph.routes.paper_writer.push('novelty_critic')
  assert.equal((panel.flowDiagram(d).match(/class="wf-edge/g) || []).length, edgeCount + 1)
})

test('stopping an agent removes live paths and updates the task without releasing its claim', () => {
  const panel = mount()
  const graph = graphFor(fs.readFileSync(new URL('../WORKFLOW.md', import.meta.url), 'utf8'))
  const roleLabels = Object.fromEntries(Object.keys(graph.routes).map(id => [id,id]))
  const task = {role:'paper_writer', id:'t4', idea_id:'A', state:'active', owner:'writer'}
  const slot = {task_id:'t4', idea_id:'A', session_id:'writer', available:true, selected:true, agentState:'working'}
  const d = {run:{status:'running'},workflow:{graph,roleLabels,roleSessions:{paper_writer:[slot]},
    plan:{steps:{t4:'Write'}},tasks:[task],outputs:{},lessons:[]}}
  assert.match(panel.flowDiagram(d), /wf-stream/)
  slot.agentState = 'done'
  assert.equal(panel.studyActivity(d),'interrupted')
  assert.match(panel.renderFlowCard(d), /Agent 已停止/)
  assert.doesNotMatch(panel.flowDiagram(d), /wf-stream|wf-comet|wf-ring|wf-edge optional/)
  const view = panel.renderStudy(d)
  assert.match(view, /当前任务[\s\S]*Agent 已停止[\s\S]*尚未交接/)
  assert.match(view, /当前状态[\s\S]*Agent 已停止/)
  assert.doesNotMatch(view, /运行中|进行中|研究已完成/)
  assert.equal(task.state,'active')
  assert.equal(task.owner,'writer')
  slot.agentState = 'working'
  assert.match(panel.flowDiagram(d), /wf-stream/)
  assert.equal(panel.studyActivity(d),'running')
  slot.agentState = 'waiting'
  assert.equal(panel.flowSelection(d).paper_writer,'blocked')
  slot.available = false
  assert.equal(panel.flowSelection(d).paper_writer,'disconnected')
  slot.available = undefined
  slot.agentState = undefined
  assert.equal(panel.flowSelection(d).paper_writer,'unknown')
  task.state = 'waiting'
  assert.equal(panel.flowSelection(d).paper_writer,'waiting')
  d.run.status = 'paused'
  assert.equal(panel.flowSelection(d).paper_writer,'paused')
})

test('a stopped candidate does not hide another working task of the same role', () => {
  const panel = mount()
  const tasks = ['A','B'].map(id=>({id,role:'paper_writer',idea_id:id,state:'active'}))
  const paper_writer = tasks.map(t=>({task_id:t.id,idea_id:t.id,session_id:t.id,agentState:t.id==='A'?'working':'done'}))
  const d = {run:{status:'running'},workflow:{roleSessions:{paper_writer},tasks,roleLabels:{},
    plan:{steps:{}},outputs:{},lessons:[]}}
  assert.equal(panel.studyActivity(d),'partial')
  assert.equal(panel.flowSelection(d).paper_writer,'active')
  const view = panel.renderStudy(d)
  assert.match(view,/Agent 已停止/)
  assert.match(view,/进行中/)
  tasks.pop()
  assert.equal(panel.studyActivity(d),'running')
})

test('frozen writing pairs use their original rows, return paths and saved coordinates', () => {
  const panel = mount()
  const graph = graphFor(fs.readFileSync(new URL('../WORKFLOW.md', import.meta.url),'utf8'))
  const roleLabels = Object.fromEntries(Object.keys(graph.routes).map(id => [id,id]))
  const d = {run:{status:'running'},workflow:{graph,roleLabels,tasks:[{role:'paper_writer',state:'active'}]}}
  const modern = panel.flowDiagram(d)
  const legacy = structuredClone(graph)
  delete legacy.routes.story_architect
  delete legacy.routes.figure_designer
  for (const [id, targets] of Object.entries(legacy.routes)) {
    legacy.routes[id] = targets.filter(to => to in legacy.routes)
  }
  legacy.routes.analysis_critic.push('paper_writer')
  legacy.routes.research_intake.push('paper_writer')
  d.workflow.graph = legacy
  const pair = panel.flowDiagram(d)
  assert.match(pair,/viewBox="0 0 1560 348"/)
  assert.match(pair,/data-map-node="paper_writer"[^>]*translate\(948 118\)/)
  assert.match(pair,/data-map-node="paper_editor"[^>]*translate\(948 224\)/)
  assert.match(pair,/data-to="paper_writer" d="M832 224 [^"]*118 H882"/)
  assert.match(pair,/data-to="paper_writer" d="M228 99 [^"]* V97"/)
  assert.match(pair,/data-to="peer_reviewer" d="M1012 224 /)
  assert.match(pair,/data-to="paper_writer" d="M1064 238 /)
  assert.doesNotMatch(pair,/story_architect|figure_designer/)
  delete legacy.routes.blind_ranker
  legacy.routes.peer_reviewer = ['meta_reviewer']
  const old = panel.flowDiagram(d)
  assert.match(old,/data-map-node="meta_reviewer"[^>]*translate\(1128 224\)/)
  assert.match(old,/data-to="paper_writer" d="M1064 224 /)
  assert.equal((old.match(/data-map-node=/g) || []).length,15)
  legacy.layout = {paper_writer:{x:920,y:152}}
  assert.match(panel.flowDiagram(d),/data-map-node="paper_writer"[^>]*translate\(920 152\)/)
  d.workflow.graph = graph
  assert.equal(panel.flowDiagram(d),modern)
})

test('follow frames complete columns while fit keeps both endpoints visible on narrow panels', () => {
  const panel = mount()
  const graph = graphFor(fs.readFileSync(new URL('../WORKFLOW.md', import.meta.url),'utf8'))
  const roleLabels = Object.fromEntries(Object.keys(graph.routes).map(id => [id,id]))
  panel.flowDiagram({run:{status:'running'},workflow:{graph,roleLabels,tasks:[]}})
  const centers = [72,228,408,588,768,948,1128,1308,1472]
  for (const clientWidth of [288,350,478,540]) {
    const view = {clientWidth,clientHeight:444}
    for (const cx of centers) {
      const {x,scale} = panel.mapPose(view,{mode:'follow',cx,cy:220})
      const visible = centers.filter(u => x+(u+64)*scale>0 && x+(u-64)*scale<clientWidth)
      assert.ok(visible.includes(cx))
      assert.ok(visible.every(u => x+(u-64)*scale>=0 && x+(u+64)*scale<=clientWidth))
    }
    const fit = panel.mapPose(view,{mode:'fit',cx:948,cy:220})
    assert.ok(fit.x + (72-64)*fit.scale >= 0 && fit.x + (1472+64)*fit.scale <= clientWidth)
    assert.equal(panel.mapPose(view,{mode:'free',zoom:1.4,cx:948,cy:220}).scale,1.4)
  }
})

test('review routes avoid the ranker and use different lanes for review and delivery', () => {
  const panel = mount()
  const graph = graphFor(fs.readFileSync(new URL('../WORKFLOW.md', import.meta.url), 'utf8'))
  const roleLabels = Object.fromEntries(Object.keys(graph.routes).map(id => [id,id]))
  const d = {run:{status:'running'}, workflow:{graph,roleLabels,tasks:[{role:'blind_ranker',state:'active'}]}}
  const map = panel.flowDiagram(d)
  assert.match(map,/blind_ranker" class="wf-node[^"]*current active/)
  assert.match(map,/data-to="blind_ranker" d="M1128 137V157"/)
  assert.match(map,/data-to="meta_reviewer" d="M1128 197V217"/)
  assert.match(map,/data-to="peer_reviewer" d="M1192 230 [^"]*1210 220 V128 [^"]*H1194"/)
  assert.match(map,/data-to="release_packager" d="M1192 242 [^"]*1226 232 V128 [^"]*H1242"/)
  graph.routes.peer_reviewer = ['meta_reviewer']
  delete graph.routes.blind_ranker
  d.workflow.tasks = []
  const legacy = panel.flowDiagram(d)
  assert.doesNotMatch(legacy,/blind_ranker/)
  assert.match(legacy,/peer_reviewer → meta_reviewer/)
})

test('pre-intake maps start at ideation without an empty intake column', () => {
  const panel = mount()
  const graph = graphFor(fs.readFileSync(new URL('../WORKFLOW.md', import.meta.url), 'utf8'))
  delete graph.routes.research_intake
  graph.routes.human = ['idea_proposer']
  graph.routes.idea_proposer.push('experiment_coder')
  const roleLabels = Object.fromEntries(Object.keys(graph.routes).map(id => [id, id]))
  const map = panel.flowDiagram({run:{status:'running'}, workflow:{graph, roleLabels,
    tasks:[{role:'experiment_coder',state:'active'}]}})
  assert.doesNotMatch(map, /research_intake|立项/)
  assert.equal((map.match(/data-map-node=/g) || []).length, 17)
  assert.match(map, /human → idea_proposer/)
  assert.match(map, /idea_proposer → experiment_coder/)
  assert.match(map, /experiment_coder" class="wf-node[^"]*current active/)
})

test('the running study exposes all current roles on draggable agent cards', () => {
  const panel = mount()
  const ids = Object.keys(graphFor(fs.readFileSync(new URL('../WORKFLOW.md', import.meta.url), 'utf8')).routes)
    .filter(id => !['human','outputs'].includes(id))
  const run = {run_id:'old',agents:Object.fromEntries(ids.map(id => [id, {agent:id === 'experiment_coder' ? 'codex' : ''}]))}
  Object.assign(panel.state, {detail:{run,workflow:{}},installedAgentsLoaded:true,installedAgents:[{id:'codex'}]})
  const view = panel.renderReassignCard(run)
  assert.equal((view.match(/data-role-drag=/g) || []).length, 16)
  assert.match(view, /data-drop-agent="__auto__"/)
  assert.match(view, /data-action="card-settings"/)
  assert.doesNotMatch(view, /meta_idea_refiner|limitation_verifier|validation_filter/)
})

test('the lamp itself changes radius and brightness, then stops on disconnection', () => {
  let tick
  const panel = mount(null, {matchMedia: () => ({matches:false}), requestAnimationFrame(fn) {tick = fn}})
  const lamp = { setAttribute(k,v) { this[k]=v }, previousElementSibling:{setAttribute(){}} }
  const view = {isConnected:true,clientWidth:400,querySelectorAll: () => [lamp]}
  panel.breathe(view)
  const {r,opacity} = lamp
  tick(950)
  assert.ok(lamp.r > r * 2 && lamp.opacity > opacity * 3)
  tick(1900)
  assert.equal(lamp.r, r)
  view.isConnected = false
  tick(2850)
  assert.equal(lamp.r, r)
})

test('panel deletes only empty cards, including the final installed default', async () => {
  const saved = []
  const app = mount(async (name,data) => {
    assert.equal(name,'projects.agentCards.set')
    saved.push(data)
    return {ok:true, cards:data.cards}
  })
  const agents = { peer_reviewer: { agent: 'codex' } }
  Object.assign(app.state, {
    installedAgentsLoaded:true, installedAgents:[{id:'codex'},{id:'claude'}],
    detail:{run:{run_id:"old", agents},workflow:{}}
  })
  const render = () => app.renderReassignCard({run_id:"old",agents})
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
