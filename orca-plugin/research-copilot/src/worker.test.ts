// @ts-nocheck -- Node built-in typings are not bundled with the plugin typings.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { assert, mockHost, mountWorker, test } from 'orca/testing'
import * as main from './worker'
import { prepareStudy, currentLabels, readWorkflow, roleProfiles, saveWorkflow, studyDetail, upgradeProject } from './workflow'
import { frameworkVersion, installedVersion } from './upgrade.mjs'
import { fileURLToPath } from 'node:url'
import { execFileSync } from 'node:child_process'

const paperSkills = [
  'writing-quality-check', 'latex-citation-curator', 'paper-writing', 'paper-review', 'paper-policy', 'reference-guided-writing'
]
const portableSkills = [
  'clarify-research-idea', 'research-novelty-positioning', 'anti-defensive-writing', ...paperSkills
]

const CAPS = ['workspace:read', 'workspace:write', 'storage:own', 'settings:own', 'terminal:send', 'agent:launch', 'notifications:show']

// Keep global cross-agent settings isolated from the user's real file.
const TEST_GLOBAL_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'st-plugin-global-'))
const TEST_GLOBAL_FILE = path.join(TEST_GLOBAL_DIR, 'global-agents.json')
const TEST_PERSONALIZATION_FILE = path.join(TEST_GLOBAL_DIR, 'personalization.json')
process.env.RESEARCH_COPILOT_GLOBAL_AGENTS = TEST_GLOBAL_FILE
process.env.RESEARCH_COPILOT_PERSONALIZATION = TEST_PERSONALIZATION_FILE
process.env.RESEARCH_COPILOT_SKILL_LIBRARY = path.join(TEST_GLOBAL_DIR, "skills-library.json")
process.env.RESEARCH_COPILOT_ZOTERO = path.join(TEST_GLOBAL_DIR, 'zotero.json')

function makeProject(options = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'st-plugin-'))
  const runDir = path.join(root, '.research', 'runs', 'r1')
  fs.mkdirSync(path.join(runDir, 'tasks'), { recursive: true })
  fs.mkdirSync(path.join(root, 'examples', 'demo'), { recursive: true })
  fs.writeFileSync(
    path.join(root, 'examples', 'demo', 'problem.json'),
    JSON.stringify({ id: 'demo', title: 'Demo Problem', research_question: 'Q?' })
  )
  if (options.withRun !== false) {
    const run = {
      schema_version: 1,
      run_id: 'r1',
      title: 'Demo Run',
      research_question: 'Can we improve?',
      problem_id: 'demo',
      phase: 'limitations',
      status: 'initialized',
      outcome: null,
      error: null,
      created_at: '2026-12-19T00:00:00Z',
      updated_at: '2026-12-19T00:00:00Z',
      config: {
        adapter: 'mock',
        project_root: root,
        gates: [],
        budgets: {},
        agents: { subset_coding: { agent: 'claude' } }
      },
      control: { paused: false, cancel_requested: false, pending_gate: null, decisions: [] },
      task_ids: [],
      active_tasks: [],
      counters: {},
      state: {
        limitations: [{ id: 'L1', title: 'Limitation 1' }],
        limitations_sufficient: false,
        ideas: [],
        round: 0,
        successful_ideas: [],
        ablation: {},
        drafting: {},
        integrity: {}
      }
    }
    fs.writeFileSync(path.join(runDir, 'run.json'), JSON.stringify(run, null, 2))
    fs.writeFileSync(
      path.join(runDir, 'events.jsonl'),
      JSON.stringify({ ts: '2026-12-19T00:00:01Z', event: 'run.created', phase: 'limitations', message: 'run created' }) + '\n'
    )
  }
  return root
}

function baseHostResults(project, projectName = 'Demo Project', workspaceId = 'w1') {
  return {
    'workspace.readContext': { workspaceId, branch: 'main', displayName: 'demo', terminals: [] },
    'workspace.list': {
      workspaces: [
        { id: workspaceId, path: project, name: 'demo', kind: 'worktree', branch: 'main', hostId: 'local', project: projectName, projectId: 'p1' }
      ],
      truncated: false
    },
    'project.list': {
      projects: [{ id: 'p1', name: projectName, kind: 'git', hostId: 'local', path: project, hidden: false }],
      truncated: false
    },
    'settings.get': { settings: { pythonCommand: 'python', cliModule: 'research_copilot' } }
  }
}

test('the run picker hides legacy results without deleting them', async () => {
  const project = makeProject()
  const host = mockHost({
    capabilities: CAPS,
    results: baseHostResults(project, 'Demo Project')
  })
  const worker = await mountWorker(main, { host })
  const listed: any = await worker.request('runs.list', {})
  assert.equal(listed.projectPath, project)
  assert.equal(listed.projectName, 'Demo Project')
  assert.equal(listed.workflowUpdatedAt, null)
  assert.deepEqual(listed, JSON.parse(JSON.stringify(listed)))
  assert.deepEqual(listed.runs, [])
  assert.ok(fs.existsSync(path.join(project, '.research', 'runs', 'r1', 'run.json')))
  assert.equal(listed.problems.length, 1)
  assert.equal(listed.problems[0].id, 'demo')
  await assert.rejects(() => worker.request('run.detail', { runId: 'r1', projectPath: project, workspaceId: 'w1' }), /run not found/)
  assert.deepEqual(worker.refusals, [])
  await worker.deactivate()
  fs.rmSync(project, { recursive: true, force: true })
})

test('run detail reads a pre-intake study with its original entry and assignments', async () => {
  const project = makeProject({ withRun: false })
  const dir = path.join(project, '.research', 'runs', 'r1')
  const memory = path.join(dir, 'memory')
  fs.mkdirSync(memory)
  const template = fs.readFileSync(fileURLToPath(new URL('../WORKFLOW.md', import.meta.url)), 'utf8')
  const original = template.replace('human --> research_intake', 'human --> idea_proposer')
    .replace(/^\s*research_intake -->.*$/gm, '')
    .replace(/^\s*peer_reviewer(?:\[.*?\])? -->.*$/gm, '  peer_reviewer --> meta_reviewer')
    .replace(/^\s*blind_ranker -->.*$/gm, '')
  fs.writeFileSync(path.join(dir, 'WORKFLOW.md'), original)
  fs.writeFileSync(path.join(dir, 'roles.json'), JSON.stringify({ idea_proposer: { agent: 'codex' } }))
  fs.writeFileSync(path.join(memory, 'state.json'), JSON.stringify({
    status: 'running', tasks: [{ role: 'experiment_coder', state: 'active' }], outputs: {}
  }))
  fs.writeFileSync(path.join(memory, 'plan.json'), JSON.stringify({ title: 'Existing study', research_goal: 'Test' }))
  fs.writeFileSync(path.join(memory, 'lessons.jsonl'), '')
  const worker = await mountWorker(main, { host: mockHost({ capabilities: CAPS, results: baseHostResults(project) }) })
  try {
    const detail = await worker.request('run.detail', { runId: 'r1', projectPath: project, workspaceId: 'w1' })
    assert.deepEqual(detail, JSON.parse(JSON.stringify(detail)))
    assert.equal(detail.summary.updated_at, null)
    assert.equal(detail.run.created_at, null)
    assert.deepEqual(detail.workflow.plan.steps, {})
    assert.deepEqual(detail.workflow.graph.routes.human, ['idea_proposer'])
    assert.equal(detail.workflow.roleLabels.research_intake, undefined)
    assert.equal(Object.keys(detail.run.agents).length, 14)
    assert.equal(detail.run.agents.idea_proposer.agent, 'codex')
    assert.equal(detail.run.phase, 'experimentation')
    assert.equal(fs.readFileSync(path.join(dir, 'WORKFLOW.md'), 'utf8'), original)
  } finally {
    await worker.deactivate()
    fs.rmSync(project, { recursive: true, force: true })
  }
})

test('the JSON snapshot reads current records independently of the graph and enforces workspace scope', async () => {
  const project = makeProject({withRun:false})
  const dir = path.join(project,'.research','runs','r1')
  const memory = path.join(dir,'memory')
  fs.mkdirSync(memory)
  fs.writeFileSync(path.join(dir,'WORKFLOW.md'),'# incomplete graph')
  fs.writeFileSync(path.join(memory,'state.json'),JSON.stringify({
    status:'running',rev:19,tasks:[{id:'t6',role:'analysis_coder',state:'active',idea_id:'A'}]
  }))
  fs.writeFileSync(path.join(memory,'plan.json'),JSON.stringify({title:'Time',research_goal:'Test',steps:{t6:'Review'}}))
  const worker = await mountWorker(main,{host:mockHost({capabilities:CAPS,results:baseHostResults(project)})})
  const scope = {runId:'r1',projectPath:project,workspaceId:'w1'}
  try {
    await assert.rejects(()=>worker.request('run.detail',scope),/Mermaid/)
    const text = await worker.request('run.snapshot',scope)
    assert.equal(typeof text,'string')
    const {run,workflow} = JSON.parse(text)
    assert.equal(run.run_id,'r1')
    assert.equal(workflow.rev,19)
    assert.equal(workflow.plan.steps[workflow.tasks[0].id],'Review')
    assert.equal(workflow.graph,undefined)
    await assert.rejects(()=>worker.request('run.snapshot',{...scope,workspaceId:'w2'}),/工作区/)
    await assert.rejects(()=>worker.request('run.snapshot',{...scope,runId:'../r1'}),/invalid run id/)
  } finally {
    await worker.deactivate()
    fs.rmSync(project,{recursive:true,force:true})
  }
})

test('a completed study can open its published solution without changing its frozen state', async () => {
  const project = makeProject({withRun:false})
  const dir = path.join(project,'.research','runs','r1')
  const memory = path.join(dir,'memory')
  fs.mkdirSync(memory)
  const state = JSON.stringify({run:'r1',status:'completed',tasks:[],outputs:{A:'result.json'}})
  fs.writeFileSync(path.join(memory,'state.json'),state)
  fs.writeFileSync(path.join(memory,'plan.json'),JSON.stringify({title:'A',research_goal:'Time',steps:{}}))
  fs.writeFileSync(path.join(memory,'lessons.jsonl'),'')
  const folder = path.join(project,'src','final','A')
  fs.mkdirSync(folder,{recursive:true})
  fs.writeFileSync(path.join(folder,'solution.json'),JSON.stringify({run:'r1',directory:'A',idea:'A'}))
  fs.writeFileSync(path.join(folder,'SOLUTION.md'),'# A')
  const host = mockHost({capabilities:CAPS,results:{...baseHostResults(project),'editor.open':{opened:true}}})
  const worker = await mountWorker(main,{host})
  const target = {runId:'r1',projectPath:project,workspaceId:'w1'}
  try {
    const detail = await worker.request('run.detail',target)
    assert.equal(detail.workflow.solutions.A.directory,'A')
    await worker.request('solution.open',{...target,directory:'A'})
    assert.equal(host.calls.find(c => c.method === 'editor.open').params.path,'src/final/A/SOLUTION.md')
    assert.equal(fs.readFileSync(path.join(memory,'state.json'),'utf8'),state)
  } finally {
    await worker.deactivate()
    fs.rmSync(project,{recursive:true,force:true})
  }
})

test('approved bundle files open by run and edition, separately from working copies', async () => {
  const project = makeProject({withRun:false})
  const dir = path.join(project,'.research','runs','r1')
  const memory = path.join(dir,'memory')
  fs.mkdirSync(memory)
  const state = JSON.stringify({run:'r1',status:'completed',tasks:[],outputs:{A:'result.json'}})
  fs.writeFileSync(path.join(memory,'state.json'),state)
  fs.writeFileSync(path.join(memory,'plan.json'),JSON.stringify({title:'A',research_goal:'Time',steps:{}}))
  fs.writeFileSync(path.join(memory,'lessons.jsonl'),'')
  fs.writeFileSync(path.join(dir,'result.json'),JSON.stringify({task_id:'t94-1',idea_id:'A',data:{manuscript_version:'paper-v10'}}))
  const files = {pdf:'paper.pdf',latex:'paper.tex',bibliography:'refs.bib',figure:'plot.pdf',
    figureSource:'plot.py',code:'main.py',config:'config.json',results:'metrics.csv',guide:'README.md',manifest:'manifest.csv'}
  for (const edition of ['t94-1','working']) {
    const dest = path.join(project,'deliverables','r1',edition)
    fs.mkdirSync(dest,{recursive:true})
    for (const file of Object.values(files)) fs.writeFileSync(path.join(dest,file),file)
    fs.writeFileSync(path.join(dest,'delivery.json'),JSON.stringify({idea_id:'A',files,
      manuscript_version:edition==='working'?'paper-v11':'paper-v10'}))
  }
  const host = mockHost({capabilities:CAPS,results:{...baseHostResults(project),'editor.open':{opened:true}}})
  const worker = await mountWorker(main,{host})
  const target = {runId:'r1',projectPath:project,workspaceId:'w1'}
  try {
    const detail = await worker.request('run.detail',target)
    assert.deepEqual(detail.workflow.deliveries.map(d=>d.version),['paper-v10','paper-v11'])
    const open = (item,edition='t94-1')=>worker.request('delivery.open',{...target,item,edition,idea:'A'})
    await open('latex')
    await open('results','working')
    assert.deepEqual(host.calls.filter(c=>c.method==='editor.open').map(c=>c.params.path),
      ['deliverables/r1/t94-1/paper.tex','deliverables/r1/working/metrics.csv'])
    await assert.rejects(()=>open('../file'),/没有这项文件/)
    await assert.rejects(()=>open('latex','other'),/未找到/)
    assert.equal(fs.readFileSync(path.join(memory,'state.json'),'utf8'),state)
  } finally {
    await worker.deactivate()
    fs.rmSync(project,{recursive:true,force:true})
  }
})

test('lists all projects, persists tags and opens a project workspace', async () => {
  const alpha = makeProject()
  const beta = makeProject({ withRun: false })
  const results = baseHostResults(alpha, 'Alpha Research')
  results['workspace.list'].workspaces.push({
    id: 'w2',
    path: beta,
    name: 'Beta',
    kind: 'folder',
    branch: null,
    hostId: 'local',
    project: 'Beta',
    projectId: 'p2'
  })
  results['project.list'].projects.push({
    id: 'p2',
    name: 'Beta',
    kind: 'folder',
    hostId: 'local',
    path: beta,
    hidden: false
  })
  results['workspace.open'] = { opened: true }
  const host = mockHost({ capabilities: CAPS, results, storage: {} })
  const worker = await mountWorker(main, { host })

  const listed: any = await worker.request('projects.list', {})
  assert.equal(listed.projects.length, 2)
  const a = listed.projects.find((p) => p.name === 'Alpha Research')
  const b = listed.projects.find((p) => p.name === 'Beta')
  assert.ok(a && b)
  assert.equal(a.tag, null)
  assert.equal(a.isResearch, false)
  assert.equal(a.workspaceId, 'w1')
  assert.equal(a.runs.length, 0)
  assert.equal(a.problems.length, 1)
  assert.equal(b.workspaceId, 'w2')
  assert.equal(b.runs.length, 0)
  assert.ok(listed.defaultParentDir)
  assert.ok(listed.globalAgents.experiment_coder)
  assert.ok(listed.globalAgents.release_auditor)

  const tagged: any = await worker.request('projects.tag', { projectKey: a.key, tag: 'research' })
  assert.equal(tagged.ok, true, tagged.message)
  const afterTag: any = await worker.request('projects.list', {})
  const aTagged = afterTag.projects.find((p) => p.key === a.key)
  assert.equal(aTagged.tag, 'research')
  assert.equal(aTagged.isResearch, true)
  assert.equal(host.data().storage.projectTags[a.key], 'research')

  const opened: any = await worker.request('projects.open', { projectKey: a.key, workspaceId: a.workspaceId })
  assert.equal(opened.ok, true, opened.message)
  const openCalls = host.calls.filter((c) => c.method === 'workspace.open')
  assert.equal(openCalls.length, 1)
  assert.equal(openCalls[0]?.params.workspaceId, 'w1')

  const cleared: any = await worker.request('projects.tag', { projectKey: a.key, tag: null })
  assert.equal(cleared.ok, true, cleared.message)
  assert.equal(host.data().storage.projectTags[a.key], undefined)

  const cardsSet: any = await worker.request('projects.agentCards.set', {
    projectKey: a.key,
    cards: [
      { id: 'c1', agent: 'claude', model: 'claude-opus-5' },
      { id: 'c2', agent: 'claude', model: '' }
    ]
  })
  assert.equal(cardsSet.ok, true, cardsSet.message)
  assert.equal(cardsSet.cards.length, 2)
  assert.equal(cardsSet.cards[0].agent, 'claude')
  assert.equal(cardsSet.cards[1].agent, 'claude')
  const focusedCards: any = await worker.request('runs.list', {})
  assert.equal(focusedCards.agentCards.length, 2)
  assert.equal(focusedCards.agentCards[0].model, 'claude-opus-5')
  await worker.request('projects.agentCards.set', { projectKey: a.key, cards: [], hideDefaultCards: true })
  const empty = await worker.request('runs.list', {})
  assert.deepEqual(empty.agentCards, [])
  assert.equal(empty.hideDefaultCards, true)

  const subSet: any = await worker.request('submissions.set', {
    projectKey: a.key,
    stage: 'submitted',
    venue: 'NeurIPS',
    title: 'Demo Paper'
  })
  assert.equal(subSet.ok, true, subSet.message)
  assert.equal(subSet.submission.stage, 'submitted')
  assert.equal(subSet.submission.venue, 'NeurIPS')
  assert.equal(subSet.submission.history.length, 1)
  let listedWithSub: any = await worker.request('projects.list', {})
  assert.equal(listedWithSub.submissions[a.key].title, 'Demo Paper')
  const focusedWithSub: any = await worker.request('runs.list', {})
  assert.equal(focusedWithSub.projectKey, a.key)
  assert.equal(focusedWithSub.submission.stage, 'submitted')
  assert.equal(focusedWithSub.submission.venue, 'NeurIPS')

  const subUpdate: any = await worker.request('submissions.set', {
    projectKey: a.key,
    stage: 'under_review',
    note: 'reviewers assigned'
  })
  assert.equal(subUpdate.ok, true, subUpdate.message)
  assert.equal(subUpdate.submission.stage, 'under_review')
  assert.equal(subUpdate.submission.venue, 'NeurIPS')
  assert.equal(subUpdate.submission.note, 'reviewers assigned')
  assert.equal(subUpdate.submission.history.length, 2)

  const subBad: any = await worker.request('submissions.set', { projectKey: a.key, stage: 'bogus' })
  assert.equal(subBad.ok, false)

  const subClear: any = await worker.request('submissions.set', { projectKey: a.key, stage: null })
  assert.equal(subClear.ok, true, subClear.message)
  listedWithSub = await worker.request('projects.list', {})
  assert.equal(listedWithSub.submissions[a.key], undefined)
  const focusedCleared: any = await worker.request('runs.list', {})
  assert.equal(focusedCleared.submission, null)

  const groupA = { id: 'g-alpha', name: 'Alpha Group' }
  const layoutSet: any = await worker.request('projects.layout.set', {
    order: [b.key, a.key],
    pinned: { [groupA.id]: [b.key], running: [a.key] },
    groups: [groupA],
    memberships: { [a.key]: groupA.id, [b.key]: 'missing-group' },
    archived: [b.key]
  })
  assert.equal(layoutSet.ok, true, layoutSet.message)
  assert.deepEqual(layoutSet.order, [b.key, a.key])
  assert.deepEqual(layoutSet.pinned, { [groupA.id]: [b.key], running: [a.key] })
  assert.deepEqual(layoutSet.groups, [groupA])
  assert.deepEqual(layoutSet.memberships, { [a.key]: groupA.id })
  assert.deepEqual(layoutSet.archived, [b.key])
  const listedWithLayout: any = await worker.request('projects.list', {})
  assert.deepEqual(listedWithLayout.order, [b.key, a.key])
  assert.deepEqual(listedWithLayout.pinned, { [groupA.id]: [b.key], running: [a.key] })
  assert.deepEqual(listedWithLayout.groups, [groupA])
  assert.deepEqual(listedWithLayout.memberships, { [a.key]: groupA.id })
  assert.deepEqual(listedWithLayout.archived, [b.key])

  const duplicateGroups: any = await worker.request('projects.layout.set', {
    groups: [{ id: 'g-1', name: 'Same' }, { id: 'g-2', name: 'same' }]
  })
  assert.equal(duplicateGroups.ok, false)
  const emptyGroupName: any = await worker.request('projects.layout.set', { groups: [{ id: 'g-1', name: '   ' }] })
  assert.equal(emptyGroupName.ok, false)
  const reservedGroup: any = await worker.request('projects.layout.set', { groups: [{ id: 'running', name: 'Bad' }] })
  assert.equal(reservedGroup.ok, false)
  const longGroupName: any = await worker.request('projects.layout.set', { groups: [{ id: 'g-1', name: 'x'.repeat(31) }] })
  assert.equal(longGroupName.ok, false)

  const layoutGroupRemoved: any = await worker.request('projects.layout.set', { groups: [], memberships: { [a.key]: groupA.id } })
  assert.equal(layoutGroupRemoved.ok, true, layoutGroupRemoved.message)
  assert.deepEqual(layoutGroupRemoved.groups, [])
  assert.deepEqual(layoutGroupRemoved.memberships, {})
  assert.deepEqual(layoutGroupRemoved.pinned, { running: [a.key] })

  const legacyPinned: any = await worker.request('projects.layout.set', { pinned: [a.key] })
  assert.equal(legacyPinned.ok, true, legacyPinned.message)
  assert.deepEqual(legacyPinned.pinned, { ungrouped: [a.key] })

  const layoutCleared: any = await worker.request('projects.layout.set', { order: [], pinned: {}, archived: [] })
  assert.equal(layoutCleared.ok, true, layoutCleared.message)
  assert.deepEqual(layoutCleared.order, [])
  assert.deepEqual(layoutCleared.pinned, {})
  assert.deepEqual(layoutCleared.archived, [])

  const invalidCreate: any = await worker.request('projects.createResearch', { name: '   ' })
  assert.equal(invalidCreate.ok, false)
  const invalidFolderName: any = await worker.request('projects.createResearch', { name: 'bad/name', projectDir: alpha })
  assert.equal(invalidFolderName.ok, false)
  assert.deepEqual(worker.refusals, [])
  await worker.deactivate()
  fs.rmSync(alpha, { recursive: true, force: true })
  fs.rmSync(beta, { recursive: true, force: true })
})

test('creates an empty problem pack, launches an agent to fill it and initializes the workspace', async () => {
  const project = fs.mkdtempSync(path.join(os.tmpdir(), 'st-plugin-init-'))
  const results = { ...baseHostResults(project, 'Problem Init Project'), 'agent.launch': { terminalId: 'term-agent' } }
  const host = mockHost({ capabilities: CAPS, results, storage: {} })
  const worker = await mountWorker(main, { host })

  const created: any = await worker.request('problems.create', { mode: 'empty' })
  assert.equal(created.ok, true, created.message)
  assert.equal(created.problem.id, 'new-problem')
  assert.equal(created.problem.ready, false)
  assert.equal(created.problem.relative, 'problem.json')
  const problemDir = project
  const problemFile = path.join(project, 'problem.json')
  assert.ok(fs.existsSync(problemFile))
  assert.ok(fs.existsSync(path.join(project, 'problem.md')))
  assert.ok(fs.readFileSync(path.join(project, 'problem.md'), 'utf-8').includes('Agent 填写指引'))
  assert.ok(!fs.existsSync(path.join(project, 'examples', 'new-problem')))
  assert.ok(!fs.existsSync(path.join(project, 'examples')))
  const template = JSON.parse(fs.readFileSync(problemFile, 'utf-8'))
  assert.equal(template.id, 'new-problem')
  assert.equal(template.title, '')
  assert.equal(template.research_question, '')

  let listed: any = await worker.request('runs.list', {})
  assert.equal(listed.problems.length, 1)
  assert.equal(listed.problems[0].relative, 'problem.json')
  assert.equal(listed.problems[0].ready, false)

  const duplicate: any = await worker.request('problems.create', { mode: 'empty' })
  assert.equal(duplicate.ok, false)
  assert.equal(duplicate.problems.length, 1)

  const fakeCliDir = fs.mkdtempSync(path.join(os.tmpdir(), 'st-fake-orca-'))
  const fakeCli = path.join(fakeCliDir, 'fake-orca.mjs')
  const cliLog = path.join(fakeCliDir, 'launch.json')
  fs.writeFileSync(
    fakeCli,
    [
      "import fs from 'node:fs'",
      "const args = process.argv.slice(2)",
      "if (process.env.FAKE_ORCA_LOG) fs.writeFileSync(process.env.FAKE_ORCA_LOG, JSON.stringify({ args, cwd: process.cwd() }))",
      "if (args[0] === 'agent' && args[1] === 'installed') {",
      "  console.log(JSON.stringify({ ok: true, result: { agents: [{ id: 'claude', name: 'Claude', default: false }, { id: 'codex', name: 'Codex', default: true }] } }))",
      "} else if (args[0] === 'agent' && args[1] === 'models') {",
      "  const agentArg = args.indexOf('--agent') >= 0 ? args[args.indexOf('--agent') + 1] : ''",
      "  const models = [{ id: 'model-a', label: 'Model A', description: 'desc A', isDefault: true, defaultEffort: 'high', efforts: [{ value: 'low', label: 'Low' }, { value: 'high', label: 'High' }] }, { id: 'model-b', label: 'Model B', isDefault: false, efforts: [] }]",
      "  if (agentArg) console.log(JSON.stringify({ ok: true, result: { agent: agentArg, models } }))",
      "  else console.log(JSON.stringify({ ok: true, result: [{ agent: 'claude', models }, { agent: 'codex', models: [{ id: 'gpt-test', label: 'GPT Test', isDefault: true, efforts: [{ value: 'max', label: 'Max' }] }] }] }))",
      "} else {",
      "const mode = process.env.FAKE_ORCA_SURFACE || 'chat'",
      "if (mode === 'error') { process.stderr.write('unknown command: agent launch'); process.exit(2) }",
      "const outcome = mode === 'chat' ? { kind: 'structured', handle: 'sess-agent', sessionId: 'sess-agent' } : { kind: 'terminal', handle: 'term-agent' }",
      "console.log(JSON.stringify({ ok: true, result: { outcome, prompt: { outcome: 'journaled' }, worktreeId: 'w1', receipt: { detail: 'fake' } } }))",
      "}"
    ].join('\n'),
    'utf-8'
  )
  const prevCli = process.env.ORCA_CLI_COMMAND
  const prevLog = process.env.FAKE_ORCA_LOG
  const prevSurface = process.env.FAKE_ORCA_SURFACE
  process.env.ORCA_CLI_COMMAND = fakeCli
  process.env.FAKE_ORCA_LOG = cliLog
  process.env.FAKE_ORCA_SURFACE = 'chat'
  try {
    // Model and reasoning-effort catalog is exposed for the selected Agent.
    const catalog: any = await worker.request('problems.agentModels', { agent: 'claude', projectPath: project })
    assert.equal(catalog.ok, true, catalog.message)
    assert.equal(catalog.agent, 'claude')
    assert.equal(catalog.models.length, 2)
    assert.equal(catalog.defaultModel, 'model-a')
    assert.equal(catalog.defaultEffort, 'high')
    assert.equal(catalog.models[0].efforts.length, 2)
    const allCatalog: any = await worker.request('agents.modelCatalog', { projectPath: project })
    assert.equal(allCatalog.ok, true, allCatalog.message)
    assert.equal(allCatalog.agents.length, 2)
    assert.equal(allCatalog.agents[0].agent, 'claude')
    assert.equal(allCatalog.agents[0].defaultModel, 'model-a')
    assert.equal(allCatalog.agents[1].models[0].id, 'gpt-test')
    const installed: any = await worker.request('agents.installed', { projectPath: project })
    assert.equal(installed.ok, true, installed.message)
    assert.equal(installed.agents.length, 2)
    assert.equal(installed.agents[1].id, 'codex')
    assert.equal(installed.agents[1].default, true)

    // Follows Orca's Chat | CLI choice (no --surface) and auto-sends the preset prompt.
    const launched: any = await worker.request('problems.launchAgent', {
      agent: 'claude',
      problemPath: created.problem.path
    })
    assert.equal(launched.started, true, launched.message)
    assert.equal(launched.surface, 'chat')
    assert.equal(launched.sessionId, 'sess-agent')
    assert.ok(String(launched.message).includes('聊天窗口'))
    assert.ok(String(launched.message).includes('主动'))
    const launchRecord = JSON.parse(fs.readFileSync(cliLog, 'utf-8'))
    const launchArgs: string[] = launchRecord.args
    assert.equal(launchArgs[0], 'agent')
    assert.equal(launchArgs[1], 'launch')
    assert.equal(launchArgs[launchArgs.indexOf('--agent') + 1], 'claude')
    assert.ok(String(launchArgs[launchArgs.indexOf('--worktree') + 1]).startsWith('path:'))
    assert.ok(launchArgs.includes('--focus'))
    assert.ok(launchArgs.includes('--json'))
    assert.ok(!launchArgs.includes('--surface'))
    const sentPrompt = launchArgs[launchArgs.indexOf('--prompt') + 1]
    assert.ok(sentPrompt.includes(problemFile))
    assert.ok(sentPrompt.includes('problem.md'))
    assert.ok(sentPrompt.includes('research_question'))
    assert.ok(sentPrompt.includes('立即开始向我提问'))
    assert.ok(sentPrompt.includes('不要等待我主动输入'))
    assert.equal(host.calls.filter((c) => c.method === 'agent.launch').length, 0)

    // Explicit model and reasoning effort are forwarded to `orca agent launch`.
    const selected: any = await worker.request('problems.launchAgent', {
      agent: 'claude',
      problemPath: created.problem.path,
      model: 'model-a',
      effort: 'high'
    })
    assert.equal(selected.started, true, selected.message)
    assert.ok(String(selected.message).includes('model-a'))
    assert.ok(String(selected.message).includes('high'))
    const selectedRecord = JSON.parse(fs.readFileSync(cliLog, 'utf-8'))
    const selectedArgs: string[] = selectedRecord.args
    assert.equal(selectedArgs[selectedArgs.indexOf('--model') + 1], 'model-a')
    assert.equal(selectedArgs[selectedArgs.indexOf('--effort') + 1], 'high')
    assert.ok(!selectedArgs.includes('--surface'))

    const effortOnly: any = await worker.request('problems.launchAgent', {
      agent: 'claude',
      problemPath: created.problem.path,
      effort: 'high'
    })
    assert.equal(effortOnly.started, false)
    assert.ok(String(effortOnly.message).includes('模型'))

    // The same CLI route reports a terminal launch when the user's choice is CLI.
    process.env.FAKE_ORCA_SURFACE = 'terminal'
    const launchedTerminal: any = await worker.request('problems.launchAgent', {
      agent: 'claude',
      problemPath: created.problem.path
    })
    assert.equal(launchedTerminal.started, true, launchedTerminal.message)
    assert.equal(launchedTerminal.surface, 'terminal')
    assert.equal(launchedTerminal.terminalId, 'term-agent')
    assert.ok(String(launchedTerminal.message).includes('终端'))

    // Older Orca CLIs without `agent launch` fall back to the host agent.launch call.
    process.env.FAKE_ORCA_SURFACE = 'error'
    const fallback: any = await worker.request('problems.launchAgent', {
      agent: 'claude',
      problemPath: created.problem.path
    })
    assert.equal(fallback.started, true, fallback.message)
    assert.equal(fallback.surface, 'terminal')
    assert.equal(fallback.terminalId, 'term-agent')
    const launchCalls = host.calls.filter((c) => c.method === 'agent.launch')
    assert.equal(launchCalls.length, 1)
    const launchParams: any = launchCalls[0]?.params
    assert.equal(launchParams.workspaceId, 'w1')
    assert.equal(launchParams.agent, 'claude')
    assert.ok(String(launchParams.prompt).includes(problemFile))
    assert.ok(String(launchParams.prompt).includes('problem.md'))
    assert.ok(String(launchParams.prompt).includes('research_question'))

    const missingLaunch: any = await worker.request('problems.launchAgent', {
      agent: 'claude',
      problemPath: path.join(project, 'examples', 'missing', 'problem.json')
    })
    assert.equal(missingLaunch.started, false)
  } finally {
    if (prevCli === undefined) delete process.env.ORCA_CLI_COMMAND
    else process.env.ORCA_CLI_COMMAND = prevCli
    if (prevLog === undefined) delete process.env.FAKE_ORCA_LOG
    else process.env.FAKE_ORCA_LOG = prevLog
    if (prevSurface === undefined) delete process.env.FAKE_ORCA_SURFACE
    else process.env.FAKE_ORCA_SURFACE = prevSurface
    fs.rmSync(fakeCliDir, { recursive: true, force: true })
  }

  // Once an Agent fills in the required fields, the problem pack becomes ready.
  template.title = 'Filled Problem'
  template.research_question = 'Can it be tested?'
  fs.writeFileSync(problemFile, JSON.stringify(template, null, 2), 'utf-8')
  listed = await worker.request('runs.list', {})
  const filled = listed.problems.find((p: any) => p.id === 'new-problem')
  assert.equal(filled.ready, true)
  assert.deepEqual(worker.refusals, [])
  await worker.deactivate()
  fs.rmSync(project, { recursive: true, force: true })
})

test('new research projects initialize WORKFLOW.md without legacy Python files', async () => {
  const project = makeProject({ withRun: false })
  const parent = fs.mkdtempSync(path.join(os.tmpdir(), 'st-plugin-newproj-'))
  const fakeCliDir = fs.mkdtempSync(path.join(os.tmpdir(), 'st-fake-orca-repo-'))
  const fakeCli = path.join(fakeCliDir, 'fake-orca.mjs')
  fs.writeFileSync(fakeCli, "console.log(JSON.stringify({ ok: true, result: {} }))\n", 'utf-8')
  const prevCli = process.env.ORCA_CLI_COMMAND
  process.env.ORCA_CLI_COMMAND = fakeCli
  try {
    const host = mockHost({ capabilities: CAPS, results: baseHostResults(project, 'Demo Project'), storage: {} })
    const worker = await mountWorker(main, { host })
    const blank = await worker.request('projects.createResearch', { name: 'Blank Research', projectDir: parent })
    assert.equal(blank.ok, true, blank.message)
    assert.ok(!fs.existsSync(path.join(blank.projectDir, 'examples')))
    assert.ok(!fs.existsSync(path.join(blank.projectDir, 'problem.json')))
    assert.ok(fs.existsSync(path.join(blank.projectDir, '.research_copilot', 'WORKFLOW.md')))
    assert.ok(!fs.existsSync(path.join(blank.projectDir, 'research_copilot')))
    assert.deepEqual(worker.refusals, [])
    await worker.deactivate()
  } finally {
    if (prevCli === undefined) delete process.env.ORCA_CLI_COMMAND
    else process.env.ORCA_CLI_COMMAND = prevCli
    fs.rmSync(fakeCliDir, { recursive: true, force: true })
    fs.rmSync(parent, { recursive: true, force: true })
    fs.rmSync(project, { recursive: true, force: true })
  }
})

test('global agent settings persist, reset and can be overridden on a study', async () => {
  try {
    fs.rmSync(TEST_GLOBAL_FILE, { force: true })
  } catch {
    // ignore
  }
  const project = makeProject({ withRun: false })
  const host = mockHost({
    capabilities: CAPS,
    results: baseHostResults(project, 'Demo Project')
  })
  const worker = await mountWorker(main, { host })

  const initial: any = await worker.request('global.agents.get', {})
  assert.equal(initial.agents.peer_reviewer.agent, 'codex')
  assert.equal(initial.agents.blind_ranker.agent, 'claude')
  assert.equal(initial.agents.meta_reviewer.agent, 'antigravity')
  assert.equal(initial.agents.idea_proposer.agent, 'antigravity')
  assert.equal(initial.agents.novelty_critic.agent, 'codex')
  assert.equal(initial.agents.release_auditor.agent, 'codex')

  const cardsSet: any = await worker.request('global.agentCards.set', {
    cards: [
      { id: 'c1', agent: 'claude', model: 'claude-opus-5' },
      { id: 'c2', agent: 'claude', model: '' }
    ],
    roleUpdates: [{ role: 'meta_reviewer', agent: 'claude', model: 'claude-opus-5' }]
  })
  assert.equal(cardsSet.ok, true, cardsSet.message)
  assert.equal(cardsSet.cards.length, 2)
  assert.equal(cardsSet.agents.meta_reviewer.model, 'claude-opus-5')
  const auto = await worker.request('global.agentCards.set', {
    cards: cardsSet.cards, roleUpdates: [{ role: 'meta_reviewer', clear: true }]
  })
  assert.equal(auto.overrides.meta_reviewer, undefined)

  const changed: any = await worker.request('global.agents.set', {
    role: 'meta_reviewer', agent: 'claude', model: 'claude-opus-5'
  })
  assert.equal(changed.ok, true, changed.message)
  assert.equal(changed.agents.meta_reviewer.agent, 'claude')
  assert.equal(changed.agents.meta_reviewer.model, 'claude-opus-5')

  const cleared: any = await worker.request('global.agents.set', { role: 'meta_reviewer', clear: true })
  assert.equal(cleared.ok, true, cleared.message)
  assert.equal(cleared.agents.meta_reviewer.agent, 'antigravity')
  assert.equal(cleared.overrides.meta_reviewer, undefined)

  await worker.request('global.agents.set', { role: 'meta_reviewer', agent: 'claude' })
  await worker.request('global.agentCards.set', { cards: [], hideDefaultCards: true })
  assert.equal((await worker.request('projects.list', {})).hideDefaultCards, true)
  const reset: any = await worker.request('global.agents.reset', {})
  assert.equal((await worker.request('projects.list', {})).hideDefaultCards, false)
  assert.equal(reset.ok, true, reset.message)
  assert.equal(reset.agents.meta_reviewer.agent, 'antigravity')
  assert.equal(reset.agentCards.length, 0)

  assert.deepEqual(worker.refusals, [])
  await worker.deactivate()
  fs.rmSync(project, { recursive: true, force: true })
  try {
    fs.rmSync(TEST_GLOBAL_FILE, { force: true })
  } catch {
    // ignore
  }
})

test('dashboard personalization validates, persists and resets', async () => {
  try {
    fs.rmSync(TEST_PERSONALIZATION_FILE, { force: true })
  } catch {
    // ignore
  }
  const project = makeProject()
  const host = mockHost({
    capabilities: CAPS,
    results: baseHostResults(project, 'Demo Project')
  })
  const worker = await mountWorker(main, { host })

  const listed: any = await worker.request('projects.list', {})
  assert.deepEqual(listed.personalization, { background: '', accent: '', cardOpacity: 1 })
  assert.ok(listed.personalizationPath)

  const changed: any = await worker.request('personalization.set', {
    background: '#0B1220',
    accent: '#34D399',
    cardOpacity: 0.8
  })
  assert.equal(changed.ok, true, changed.message)
  assert.deepEqual(changed.personalization, { background: '#0b1220', accent: '#34d399', cardOpacity: 0.8 })

  const after: any = await worker.request('projects.list', {})
  assert.equal(after.personalization.background, '#0b1220')
  assert.equal(after.personalization.cardOpacity, 0.8)

  const invalid: any = await worker.request('personalization.set', { background: 'red' })
  assert.equal(invalid.ok, false)

  const cleared: any = await worker.request('personalization.set', { background: null })
  assert.equal(cleared.ok, true, cleared.message)
  assert.equal(cleared.personalization.background, '')
  assert.equal(cleared.personalization.accent, '#34d399')

  const reset: any = await worker.request('personalization.reset', {})
  assert.equal(reset.ok, true, reset.message)
  assert.deepEqual(reset.personalization, { background: '', accent: '', cardOpacity: 1 })

  assert.deepEqual(worker.refusals, [])
  await worker.deactivate()
  fs.rmSync(project, { recursive: true, force: true })
  try {
    fs.rmSync(TEST_PERSONALIZATION_FILE, { force: true })
  } catch {
    // ignore
  }
})

test('Dashboard Zotero opt-in affects the next handoff and disabling it also stops existing study CLIs', async () => {
  const project = makeProject({withRun:false})
  const host = mockHost({capabilities:CAPS,results:baseHostResults(project)})
  const worker = await mountWorker(main,{host})
  try {
    assert.deepEqual(await worker.request('zotero.get',{}),{enabled:false})
    assert.equal((await worker.request('zotero.check',{})).ok,false)
    const {root,prompt} = prepareStudy(project,{},fileURLToPath(new URL('../skills/',import.meta.url)),path.join(project,'empty.json'))
    assert.doesNotMatch(prompt,/node state\.mjs zotero search/)
    const cli = (...args) => execFileSync(process.execPath,['state.mjs',...args],{
      cwd:root,encoding:'utf8',stdio:'pipe',env:{...process.env,ORCA_AGENT_SESSION_ID:'zotero-reader'}
    })
    assert.ok(fs.existsSync(path.join(root,'zotero.mjs')))
    assert.deepEqual(await worker.request('zotero.set',{enabled:true}),{enabled:true})
    assert.match(cli('prompt','t0'),/node state\.mjs zotero search/)
    assert.throws(()=>cli('zotero','search','test'),/已认领/)
    cli('claim','t0','research_intake','0')
    await worker.request('zotero.set',{enabled:false})
    assert.throws(()=>cli('zotero','search','test'),/已关闭/)
    assert.equal(JSON.parse(cli('show')).rev,1)
  } finally {
    await worker.deactivate()
    fs.rmSync(project,{recursive:true,force:true})
  }
})

test('manages the skill catalog without touching frozen runs', async () => {
  const project = makeProject()
  const host = mockHost({ capabilities: CAPS, results: baseHostResults(project) })
  const worker = await mountWorker(main, { host })
  try {
    const baseline = await worker.request('skills.list', {})
    assert.equal(baseline.ok, true)
    assert.ok(baseline.skills.some((row: any) => row.id === 'evidence-audit'))
    const paperdraw = baseline.skills.find(row => row.id === 'paperdraw')
    assert.ok(paperdraw.builtin && paperdraw.enabled)
    assert.equal(paperdraw.version, '1.1.0')
    assert.equal(paperdraw.resources.includes('interface/installed.py'), false)
    for (const file of ['roles/planner.md','scripts/figkit.py','scripts/figcheck.py','scripts/sheet.py',
      'kinds/first-figure/pool/trustgen-f1.png','fonts/Lexend-Regular.ttf','fonts/Lexend-OFL.txt','LICENSE']) {
      assert.ok(paperdraw.resources.includes(file),file)
    }
    const form = { id: 'fixture-review', title: 'Review fixture', description: 'Review evidence',
      version: '1', source: 'Fixture', license: 'MIT', body: '# Original', editing: false }
    assert.equal((await worker.request('skills.save', form)).ok, true)
    assert.equal((await worker.request('skills.save', form)).ok, false)
    const edited = await worker.request('skills.save', { ...form, editing: true, body: '# Edited' })
    assert.equal(edited.skills.find((row: any) => row.id === form.id).body, '# Edited')
    const disabled = await worker.request('skills.setEnabled', { id: form.id, enabled: false })
    assert.equal(disabled.skills.find((row: any) => row.id === form.id).enabled, false)
    const removed = await worker.request('skills.remove', { id: form.id })
    assert.equal(removed.skills.find((row: any) => row.id === form.id).deleted, true)
    const restored = await worker.request('skills.restore', { id: form.id })
    assert.equal(restored.skills.find((row: any) => row.id === form.id).deleted, false)
    assert.equal(restored.skills.find((row: any) => row.id === form.id).enabled, false)
  } finally {
    await worker.deactivate()
    fs.rmSync(project, { recursive: true, force: true })
  }
})

test('the previous 13-role project template is replaced and backed up on disk', async () => {
  const project = makeProject({withRun:false})
  const worker = await mountWorker(main,{host:mockHost({capabilities:CAPS,results:baseHostResults(project)})})
  try {
    const old = fs.readFileSync(fileURLToPath(new URL('../WORKFLOW.md',import.meta.url)),'utf8')
      .replace(/^\s*peer_reviewer\[.*-->.*$/m,'    peer_reviewer["独立审稿人"] --> meta_reviewer["元评审主席"]')
      .replace(/^\s*blind_ranker -->.*$/m,'')
      .replaceAll('blind_ranker','ranker')
    const file = path.join(project,'.research_copilot','WORKFLOW.md')
    fs.mkdirSync(path.dirname(file))
    fs.writeFileSync(file,old)
    const {root,id} = prepareStudy(project,{},fileURLToPath(new URL('../skills/',import.meta.url)), path.join(project,'library.json'))
    const scope = {projectPath:project,workspaceId:'w1',runId:id}
    const current = await worker.request('run.detail',scope)
    assert.deepEqual(current.workflow.graph.routes.peer_reviewer,['blind_ranker'])
    assert.deepEqual(current.workflow.graph.routes.blind_ranker,['meta_reviewer'])
    assert.match(fs.readFileSync(file,'utf8'),/peer_reviewer -->.*blind_ranker/)
    assert.equal(fs.readFileSync(path.join(versionBackup(path.dirname(file)),'WORKFLOW.md'),'utf8'),old)
    const roster = JSON.parse(fs.readFileSync(path.join(root,'roles.json'),'utf8'))
    delete roster.blind_ranker
    fs.writeFileSync(path.join(root,'roles.json'),JSON.stringify(roster))
    fs.writeFileSync(path.join(root,'WORKFLOW.md'),old)
    const previous = await worker.request('run.detail',scope)
    assert.equal(Object.keys(previous.run.agents).length,15)
    assert.deepEqual(previous.workflow.graph.routes.peer_reviewer,['meta_reviewer'])
    assert.equal(previous.workflow.roleLabels.blind_ranker,undefined)
  } finally {
    await worker.deactivate()
    fs.rmSync(project,{recursive:true,force:true})
  }
})

function versionBackup(root) {
  return path.resolve(root,JSON.parse(fs.readFileSync(path.join(root,'framework-version.json'),'utf8')).backup)
}

test('opening a project replaces its installed run files once and keeps task ownership, evidence and settings', async () => {
  const project = makeProject({withRun:false})
  const pool = fileURLToPath(new URL('../skills/',import.meta.url))
  const library = path.join(project,'library.json')
  const { root, id } = prepareStudy(project,{research_intake:{agent:'codex',model:'local-choice'}},pool,library)
  const cli = (...args) => JSON.parse(execFileSync(process.execPath,['state.mjs',...args],{
    cwd:root,encoding:'utf8',env:{...process.env,ORCA_AGENT_SESSION_ID:'retained-owner'}
  }))
  cli('claim','t0','research_intake','0')
  const oldState = cli('show')
  const evidence = path.join(root,'artifacts/t0/notes.md')
  fs.writeFileSync(evidence,'original observations')
  const before = new Map(['state.json','problem.json','plan.json','events.jsonl'].map(file =>
    [file,fs.readFileSync(path.join(root,'memory',file),'utf8')]))
  const old = JSON.stringify({version:'0.6.1'})
  fs.writeFileSync(path.join(root,'framework-version.json'),old)
  fs.writeFileSync(path.join(root,'memory.mjs'),'old runtime')
  fs.writeFileSync(path.join(root,'prompts/common.md'),'old prompts')
  fs.writeFileSync(path.join(root,'rules/writing.md'),'old rules')
  fs.rmSync(path.join(root,'skills/paperdraw'),{recursive:true})
  const worker = await mountWorker(main,{host:mockHost({capabilities:CAPS,results:baseHostResults(project)})})
  try {
    await worker.request('runs.list',{})
    const backup = versionBackup(root)
    assert.equal(installedVersion(root),frameworkVersion)
    assert.equal(installedVersion(backup),'0.6.1')
    assert.equal(fs.readFileSync(path.join(backup,'memory.mjs'),'utf8'),'old runtime')
    assert.equal(fs.readFileSync(path.join(backup,'prompts/common.md'),'utf8'),'old prompts')
    assert.equal(fs.readFileSync(path.join(backup,'rules/writing.md'),'utf8'),'old rules')
    assert.match(fs.readFileSync(path.join(root,'rules/writing.md'),'utf8'),/story_architect/)
    assert.ok(fs.existsSync(path.join(root,'skills/paperdraw/SKILL.md')))
    assert.equal(cli('show').tasks[0].owner,'retained-owner')
    assert.deepEqual(cli('show'),oldState)
    const detail = await worker.request('run.detail',{projectPath:project,runId:id,workspaceId:'w1'})
    assert.equal(detail.workflow.frameworkVersion,frameworkVersion)
    assert.equal(detail.run.agents.research_intake.model,'local-choice')
    assert.equal(fs.readFileSync(evidence,'utf8'),'original observations')
    assert.deepEqual(upgradeProject(project,{},pool,library),[])
    assert.equal(versionBackup(root),backup)
    for(const [file,data] of before) assert.equal(fs.readFileSync(path.join(root,'memory',file),'utf8'),data)
  } finally {
    await worker.deactivate()
    fs.rmSync(project,{recursive:true,force:true})
  }
})

test('upgraded project includes the correction route and preserves custom conditions', () => {
  const project = makeProject({withRun:false})
  try {
    const source = fs.readFileSync(fileURLToPath(new URL('../WORKFLOW.md', import.meta.url)), 'utf8')
    const previous = source.replace(/^.*paper_editor -->.*(release_packager|analysis_coder).*$/gm, '')
      .replace(/^3\. \*\*按原因返工.*$/m, '3. **轮次熔断自动转向（不靠停机解决僵局）**\n  - 02–06 阶段旧规则\n  - 01 构思阶段旧规则')
      .replace('可信负结果，回构思演化','保留项目条件')
    const file = path.join(project,'.research_copilot','WORKFLOW.md')
    fs.mkdirSync(path.dirname(file))
    fs.writeFileSync(file,previous)
    const {root} = prepareStudy(project, {}, fileURLToPath(new URL('../skills/',import.meta.url)), path.join(project,'library.json'))
    const frozen = fs.readFileSync(path.join(root,'WORKFLOW.md'),'utf8')
    assert.match(frozen,/paper_editor -->.*release_packager/)
    assert.match(frozen,/paper_editor -->.*analysis_coder/)
    assert.match(frozen,/保留项目条件/)
    assert.doesNotMatch(frozen,/旧规则/)
    assert.equal(fs.readFileSync(file,'utf8'),frozen)
    assert.equal(fs.readFileSync(path.join(versionBackup(path.dirname(file)),'WORKFLOW.md'),'utf8'),previous)
    assert.ok(fs.existsSync(path.join(root,'decisions.mjs')))
    assert.ok(fs.existsSync(path.join(root,'exploration.mjs')))
  } finally {
    fs.rmSync(project,{recursive:true,force:true})
  }
})

test('14-role projects replace the stored template while current-version custom runs keep their roster', async () => {
  const project = makeProject({withRun:false})
  const worker = await mountWorker(main,{host:mockHost({capabilities:CAPS,results:baseHostResults(project)})})
  try {
    const legacy14 = fs.readFileSync(fileURLToPath(new URL('../WORKFLOW.md',import.meta.url)),'utf8')
      .replace(/  subgraph writing\[[\s\S]*?  end/,
        '  subgraph writing["写作 · Writing & Rebuttal"]\n    paper_writer["论文作者"] -->|故事候选、试读页或全文| paper_editor["独立读者编辑"]\n    paper_editor -->|选定主线、通过试读或要求修订| paper_writer\n  end')
      .replace(/research_intake -->\|已有完备实验或初稿，进入故事与写作\| story_architect/,
        'research_intake -->|已有完备实验或初稿，直接写作修订| paper_writer')
      .replace(/analysis_critic -->\|复核主张并确定论文中心，进写作\| story_architect/,
        'analysis_critic -->|复核主张并确定论文中心，进写作| paper_writer')
      .replace(/  meta_reviewer -->\|需重构故事[\s\S]*?paper_writer/,
        '  meta_reviewer -->|需修稿与逐条回应| paper_writer')
      .replace(/  release_auditor -->\|方法、结论或主线错配[\s\S]*?paper_writer/,
        '  release_auditor -->|数字引文或方法描述错配，回修稿| paper_writer')
    const file = path.join(project,'.research_copilot','WORKFLOW.md')
    fs.mkdirSync(path.dirname(file))
    fs.writeFileSync(file,legacy14)
    const {root,id} = prepareStudy(project,{},fileURLToPath(new URL('../skills/',import.meta.url)), path.join(project,'library.json'))
    const scope = {projectPath:project,workspaceId:'w1',runId:id}
    const upgraded = await worker.request('run.detail',scope)
    assert.equal(Object.keys(upgraded.run.agents).length,16)
    assert.deepEqual(upgraded.workflow.graph.routes.story_architect.sort(),['figure_designer','paper_editor','paper_writer'])
    assert.match(fs.readFileSync(file,'utf8'),/story_architect -->.*figure_designer/)
    const roster = JSON.parse(fs.readFileSync(path.join(root,'roles.json'),'utf8'))
    delete roster.story_architect
    delete roster.figure_designer
    roster.paper_writer.label = '论文作者'
    fs.writeFileSync(path.join(root,'roles.json'),JSON.stringify(roster))
    fs.writeFileSync(path.join(root,'WORKFLOW.md'),legacy14)
    const frozen = await worker.request('run.detail',scope)
    assert.equal(Object.keys(frozen.run.agents).length,14)
    assert.equal(frozen.workflow.roleLabels.story_architect,undefined)
    assert.equal(frozen.workflow.roleLabels.figure_designer,undefined)
    assert.equal(frozen.workflow.roleLabels.paper_writer,'论文作者')
    assert.equal(frozen.run.agents.paper_writer.label,'论文作者')
    fs.unlinkSync(path.join(root,'roles.json'))
    const withoutRoster = await worker.request('run.detail',scope)
    assert.equal(withoutRoster.workflow.roleLabels.paper_writer,'论文作者')
    assert.deepEqual(withoutRoster.workflow.graph.routes,frozen.workflow.graph.routes)
    assert.equal(fs.readFileSync(path.join(root,'WORKFLOW.md'),'utf8'),legacy14)
  } finally {
    await worker.deactivate()
    fs.rmSync(project,{recursive:true,force:true})
  }
})

test('old canvas projects adapt in settings and new studies without moving custom nodes or changing active work', () => {
  const project = makeProject({withRun:false})
  try {
    const draft = readWorkflow(project)
    const {nodes,routes,conditions} = draft
    const removed = ['story_architect','figure_designer','blind_ranker']
    for (const id of removed) {delete nodes[id]; delete routes[id]}
    for (const [id, tos] of Object.entries(routes)) routes[id] = tos.filter(to=>!removed.includes(to))
    routes.peer_reviewer = ['meta_reviewer']
    routes.analysis_critic.push('paper_writer')
    routes.research_intake.push('paper_writer')
    conditions['analysis_critic>paper_writer'] = '保留作者约定的条件'
    nodes.paper_writer = {x:948,y:118,label:'论文作者'}
    nodes.paper_editor.y = nodes.meta_reviewer.y = 224
    nodes.idea_proposer.x = 427
    nodes.custom_check = {x:948,y:112,label:'项目核查员',duty:'复查来源'}
    routes.custom_check = ['experiment_critic']
    routes.experiment_coder = ['custom_check']
    const custom = saveWorkflow(project,draft)
    assert.equal(custom.nodes.story_architect,undefined)
    const file = custom.file
    // The old canvas has no schema marker. Surrounding notes can mention later roles.
    const original = fs.readFileSync(file,'utf8').replace(/^  %% rc-workflow 2\r?\n/m,'')
      .replace(/^从 01 开始按主张编号登记.*$/m,'从 01 开始按主张编号登记。写作需要贯穿例子。')
    assert.match(original,/贯穿例子/)
    fs.writeFileSync(file,original)
    fs.unlinkSync(path.join(path.dirname(file),'framework-version.json'))
    assert.doesNotMatch(original.split('```mermaid')[1].split('```')[0],/story_architect|figure_designer|blind_ranker/)
    const adapted = readWorkflow(project)
    assert.match(fs.readFileSync(file,'utf8'),/先确立论文的核心洞见/)
    assert.doesNotMatch(fs.readFileSync(file,'utf8'),/贯穿例子/)
    assert.deepEqual(adapted.routes.peer_reviewer,['blind_ranker'])
    assert.ok(adapted.routes.analysis_critic.includes('story_architect'))
    assert.equal(adapted.conditions['analysis_critic>story_architect'],'保留作者约定的条件')
    assert.equal(adapted.nodes.idea_proposer.x,427)
    assert.deepEqual(adapted.nodes.custom_check,nodes.custom_check)
    assert.deepEqual(adapted.routes.experiment_coder,['custom_check'])
    assert.equal(adapted.nodes.paper_writer.y,220)
    assert.equal(adapted.nodes.paper_editor.y,274)
    assert.equal(adapted.nodes.meta_reviewer.y,238)
    assert.equal(new Set(['story_architect','figure_designer','paper_writer','paper_editor','custom_check']
      .map(id=>adapted.nodes[id].y)).size,5)
    assert.equal(currentLabels(project).figure_designer,'图表设计师')
    assert.deepEqual(roleProfiles(project).map(r=>r.id).sort(),Object.keys(adapted.nodes).sort())

    const old = path.join(project,'.research','runs','r1')
    fs.mkdirSync(path.join(old,'memory'))
    fs.writeFileSync(path.join(old,'WORKFLOW.md'),original)
    const task = {id:'t9',role:'paper_writer',state:'active',owner:'old-session',idea_id:'A'}
    const state = JSON.stringify({rev:12,status:'running',tasks:[task]})
    fs.writeFileSync(path.join(old,'memory/state.json'),state)
    fs.writeFileSync(path.join(old,'memory/plan.json'),JSON.stringify({goal:'旧研究',steps:{t9:'写作'}}))
    const {root} = prepareStudy(project,{},fileURLToPath(new URL('../skills/',import.meta.url)),path.join(project,'library.json'))
    assert.deepEqual(studyDetail(root).workflow.graph.routes,adapted.routes)
    assert.match(fs.readFileSync(file,'utf8'),/%% rc-workflow 2/)
    const saved = saveWorkflow(project,adapted)
    assert.deepEqual(saved.nodes,adapted.nodes)
    assert.deepEqual(saved.routes,adapted.routes)
    const previous = studyDetail(old).workflow
    assert.equal(previous.roleLabels.paper_writer,'论文作者')
    assert.equal(previous.roleLabels.story_architect,undefined)
    assert.deepEqual(previous.tasks,[task])
    assert.equal(previous.plan.research_goal,'旧研究')
    assert.deepEqual(previous.lessons,[])
    assert.equal(fs.readFileSync(path.join(old,'memory/state.json'),'utf8'),state)
    assert.equal(fs.readFileSync(path.join(old,'WORKFLOW.md'),'utf8'),original)
  } finally {
    fs.rmSync(project,{recursive:true,force:true})
  }
})

test('a pre-intake template gets the new entry and handoff rules without replacing project notes', () => {
  const project = makeProject({withRun:false})
  try {
    const file = path.join(project,'.research_copilot','WORKFLOW.md')
    fs.mkdirSync(path.dirname(file))
    const legacy = fs.readFileSync(fileURLToPath(new URL('../WORKFLOW.md',import.meta.url)),'utf8')
      .replace('human --> research_intake','human --> idea_proposer')
      .replace(/^\s*research_intake -->.*$/gm,'')
      .replace(/^4\. \*\*自动派发交接.*$/m,'4. **交接必达**：手动派发')
      .replace(/\r?\n/g,'\r\n') + '\r\n保留项目备注'
    fs.writeFileSync(file,legacy)
    const {root} = prepareStudy(project,{},fileURLToPath(new URL('../skills/',import.meta.url)),path.join(project,'library.json'))
    assert.deepEqual(studyDetail(root).workflow.graph.routes.human,['research_intake'])
    const text = fs.readFileSync(path.join(root,'WORKFLOW.md'),'utf8')
    assert.match(text,/自动派发交接/)
    assert.match(text,/保留项目备注/)
    assert.doesNotMatch(text,/手动派发/)
    assert.equal(fs.readFileSync(file,'utf8'),text)
  } finally {
    fs.rmSync(project,{recursive:true,force:true})
  }
})

test('intake uses the same readable study files for each provider and honors disabled skills', () => {
  const project = fs.mkdtempSync(path.join(os.tmpdir(), '研究 目录-'))
  const pool = fileURLToPath(new URL('../skills/', import.meta.url))
  const library = path.join(project, 'overrides.json')
  const create = agent => prepareStudy(project, { research_intake: { agent } }, pool, library)
  try {
    for (const agent of ['codex', 'claude', 'antigravity']) {
      const { root, prompt } = create(agent)
      assert.ok(prompt.includes(fs.readFileSync(path.join(pool, 'grill-me/SKILL.md'), 'utf8')))
      assert.ok(prompt.includes(fs.readFileSync(path.join(pool, 'grill-me/upstream/docs/productivity/grill-me.md'), 'utf8')))
      assert.ok(!fs.existsSync(path.join(root, 'skills/grill-me')))
      const catalog = JSON.parse(fs.readFileSync(path.join(root, 'skills/index.json'), 'utf8'))
      const manifest = JSON.parse(fs.readFileSync(path.join(pool, 'index.json'), 'utf8'))
      assert.ok(!catalog.skills.some(s => s.id === 'grill-me'))
      for (const role of ['story_architect','figure_designer','paper_writer','paper_editor']) {
        assert.match(fs.readFileSync(path.join(root,'prompts/roles',role+'.md'),'utf8'),/- `reference-guided-writing`/)
      }
      assert.doesNotMatch(fs.readFileSync(path.join(root,'prompts/roles/novelty_critic.md'),'utf8'),/reference-guided-writing/)
      for (const author of ['story_architect','figure_designer']) {
        assert.match(fs.readFileSync(path.join(root,'prompts/roles',author+'.md'),'utf8'), /- `paperdraw`/)
      }
      assert.doesNotMatch(fs.readFileSync(path.join(root,'prompts/roles/blind_ranker.md'),'utf8'), /paperdraw/)
      for (const { id, resources } of manifest.skills.filter(s => s.id !== 'grill-me' && s.resources?.length)) {
        const entry = catalog.skills.find(row => row.id === id)
        const body = fs.readFileSync(path.join(root, 'skills', entry.path), 'utf8')
        assert.ok(body.includes('name: ' + id))
        assert.ok(entry.resources.includes('ORCA.md'))
        assert.deepEqual(entry.resources, resources)
        for (const file of ['SKILL.md', ...entry.resources]) {
          const original = fs.readFileSync(path.join(pool, id, file))
          const frozen = fs.readFileSync(path.join(root, 'skills', id, file))
          assert.ok(original.equals(frozen), id + '/' + file)
        }
        assert.ok(prompt.includes(id))
        assert.ok(!prompt.includes(body))
      }
    }
    fs.writeFileSync(library, JSON.stringify({ overrides: { 'grill-me': {
      definition: { id: 'grill-me', body: 'Custom intake only' }
    } } }))
    const edited = create('codex')
    assert.match(edited.prompt, /Custom intake only/)
    assert.doesNotMatch(edited.prompt, /# 研究需求访谈/)
    assert.ok(!fs.existsSync(path.join(edited.root, 'skills/grill-me')))
    assert.doesNotMatch(fs.readFileSync(path.join(edited.root, 'skills/index.json'), 'utf8'), /grill-me|Custom intake only/)
    fs.writeFileSync(library, JSON.stringify({ overrides: { 'grill-me': { enabled: false }, 'paper-policy': { enabled: false },
      paperdraw: { enabled: false }, 'reference-guided-writing': { enabled:false },
      'paper-review': { definition: { title: 'My review', body: 'My instructions' } } } }))
    const { root, prompt } = create('claude')
    assert.doesNotMatch(prompt, /grill-me|paper-policy/)
    assert.doesNotMatch(fs.readFileSync(path.join(root,'prompts/roles/meta_reviewer.md'),'utf8'), /- `paper-policy`/)
    assert.match(prompt, /本角色建议优先查阅：clarify-research-idea、good-paper-taste/)
    const taste = JSON.parse(fs.readFileSync(path.join(root, 'skills/index.json'), 'utf8')).skills.find(s => s.id === 'good-paper-taste')
    assert.deepEqual(taste.resources, ['ORCA.md'])
    assert.match(taste.source, /^ResearchCopilot original skill.*InsightPro/)
    assert.match(fs.readFileSync(path.join(root, 'skills', taste.path), 'utf8'), /让简单办法有机会赢/)
    assert.equal(taste.version, '1.6.0')
    assert.ok(!fs.existsSync(path.join(root,'skills/reference-guided-writing')))
    assert.doesNotMatch(guideForRole('paper_writer'),/reference-guided-writing/)
    assert.match(guideForRole('idea_proposer'), /先查困难今天是否还在/)
    assert.match(guideForRole('novelty_critic'), /按相同机制、旧称和相邻领域术语/)
    assert.match(guideForRole('experiment_coder'), /inquiry.novelty/)
    assert.match(guideForRole('analysis_critic'), /inquiry.novelty/)
    assert.match(fs.readFileSync(path.join(root,'skills/research-novelty-positioning/ORCA.md'),'utf8'), /直接组合/)
    assert.match(fs.readFileSync(path.join(root,'rules/claims.md'),'utf8'), /distinguishing_test/)
    assert.match(guideForRole('paper_writer'),/直接方案为何不够/)
    assert.match(guideForRole('story_architect'),/design_rationale/)
    assert.match(guideForRole('paper_editor'),/argument_gap/)
    function guideForRole(id) {
      return fs.readFileSync(path.join(root,'prompts/roles',id+'.md'),'utf8')
    }
    const guide = fs.readFileSync(path.join(root, 'skills', taste.path), 'utf8')
    assert.match(guide, /一次复读怎样改变结论/)
    assert.equal(guide, fs.readFileSync(path.join(pool, taste.path), 'utf8'))
    assert.match(fs.readFileSync(path.join(root, 'rules/writing.md'), 'utf8'), /revision.verify/)
    assert.ok(!fs.existsSync(path.join(root, 'skills/paper-policy')))
    assert.ok(!fs.existsSync(path.join(root, 'skills/paperdraw')))
    assert.doesNotMatch(prompt, /paperdraw/)
    const designer = fs.readFileSync(path.join(root,'prompts/roles/figure_designer.md'),'utf8')
    assert.doesNotMatch(designer, /paperdraw/)
    assert.match(designer, /paper-architecture-diagram/)
    assert.match(designer, /paper-figures-tables/)
    assert.ok(fs.existsSync(path.join(edited.root,'skills/paperdraw/scripts/figcheck.py')))
    assert.ok(!fs.existsSync(path.join(root, 'skills/grill-me')))
    assert.equal(fs.readFileSync(path.join(root, 'skills/paper-review/SKILL.md'), 'utf8'), 'My instructions')
    assert.ok(fs.existsSync(path.join(root, 'skills/paper-review/references/issue-board.md')))
    assert.match(prompt, /benchmark/)
    assert.match(prompt, /research_goal/)
  } finally {
    fs.rmSync(project, { recursive: true, force: true })
  }
})

test('the first role hands off via shared memory with no Python runner', async () => {
  const project = fs.mkdtempSync(path.join(os.tmpdir(), 'rc-intake-'))
  const fixture = fs.mkdtempSync(path.join(os.tmpdir(), 'rc-intake-host-'))
  const fake = path.join(fixture, 'fake.mjs')
  const argsLog = path.join(fixture, 'args.json')
  const prevCli = process.env.ORCA_CLI_COMMAND
  fs.writeFileSync(fake, `import fs from 'node:fs';
fs.appendFileSync(${JSON.stringify(argsLog)},JSON.stringify(process.argv.slice(2))+'\\n');
if (process.argv[3] === 'installed') console.log(JSON.stringify({ok:true,result:{agents:['codex','claude']}}));
else {
  const manual = process.argv[5] === 'claude'
  const launch = {outcome:{kind:"structured",sessionId:manual?'manual-chat':'fixture-chat'},prompt:{outcome:"journaled"}}
  console.log(JSON.stringify({ok:true,result:manual?{launch}:launch}))
}`)
  process.env.ORCA_CLI_COMMAND = fake
  const host = mockHost({
    capabilities: CAPS,
    results: { ...baseHostResults(project), 'editor.open': { opened: true } },
    storage: {}
  })
  const worker = await mountWorker(main, { host })
  const scope = { projectPath: project, workspaceId: 'w1' }
  try {
    const stale = await worker.request('research.begin', { ...scope, workspaceId: 'elsewhere', agent: 'codex' })
    assert.equal(stale.started, false)
    await worker.request('workflow.open', scope)
    const file = path.join(project, '.research_copilot', 'WORKFLOW.md')
    const workflow = fs.readFileSync(file, 'utf8')
    const graph = workflow.split('```mermaid')[1].split('```')[0]
    const links = [...graph.matchAll(/^\s*(\w+)(?:\[.*?\])? -->\s*(?:\|[^|]+\|\s*)?(\w+)/gm)]
    const targets = role => links.filter(link => link[1] === role).map(link => link[2]).sort()
    const diagramRoles = [...new Set(links.flatMap(link => [link[1], link[2]]))]
      .filter(role => role !== 'human' && role !== 'outputs').sort()
    assert.equal(diagramRoles.length, 16)
    const profiles = await worker.request('roles.list', {})
    assert.deepEqual(await worker.request('roles.list', null), profiles)
    assert.deepEqual(profiles.map(p => p.id).sort(), diagramRoles)
    assert.equal(new Set(profiles.map(p => p.group)).size, 7)
    for (const profile of profiles) {
      assert.ok(profile.label && profile.english && profile.group)
      assert.deepEqual(profile.sections.map(s => s.title), ['职责','输入','执行','交付','结果格式','可沟通角色','判断与交接','边界','经验与教训','推荐技能'])
      if (profile.id === 'blind_ranker') {
        assert.match(profile.sections.at(-1).body, /不要读取技能库/)
        assert.doesNotMatch(profile.sections.at(-1).body, /skills\/index\.json/)
      } else assert.match(profile.sections.at(-1).body, /skills\/index\.json/)
      assert.match(profile.sections[3].body, /artifacts\/<task_id>\/result\.json/)
      const example = JSON.parse(profile.sections[4].body.split('```json')[1].split('```')[0])
      assert.equal(example.role, profile.id)
      if (['peer_reviewer', 'meta_reviewer'].includes(profile.id)) {
        assert.ok(example.data.readiness && example.data.scientific_value && example.data.objection_resolution)
        if (profile.id === 'peer_reviewer') {
          assert.match(profile.sections[2].body, /至少 10 篇[\s\S]+同方向优先，不足时用该场所其他方向的论文补足/)
        } else {
          assert.ok(example.data.response_assessment && Array.isArray(example.data.blocking_ids))
        }
      }
      assert.ok(Object.keys(example.data).length > 0)
      if (profile.id === 'peer_reviewer') {
        assert.deepEqual(Object.keys(example.data.readability), ['reader_summary','narrative','language','notation','figures_tables','verdict'])
        assert.equal(example.data.issues[0].category, 'readability')
        assert.match(profile.sections[3].body, /issue_id,category,severity/)
      }
      const adjacent = diagramRoles.filter(id => id !== profile.id &&
        (targets(profile.id).includes(id) || targets(id).includes(profile.id)))
      assert.deepEqual(profile.contacts.map(c => c.role).sort(), adjacent)
      const section = profile.sections.find(s => s.title === '可沟通角色')
      for (const contact of profile.contacts) {
        assert.equal(contact.upstream, targets(contact.role).includes(profile.id))
        assert.equal(contact.downstream, targets(profile.id).includes(contact.role))
        assert.ok(contact.purpose && section.body.includes(contact.role))
      }
      assert.ok(profile.sections.every(s => s.body.length > 0))
      const routing = profile.sections.find(s => s.title === '判断与交接').body
      for (const dest of targets(profile.id)) assert.ok(routing.includes(dest === 'outputs' ? 'deliver' : dest), profile.id + ' → ' + dest)
    }
    assert.deepEqual(targets('research_intake'), ['analysis_coder', 'experiment_coder', 'idea_proposer', 'novelty_critic', 'story_architect'])
    assert.deepEqual(targets('idea_proposer'), ['novelty_critic'])
    assert.deepEqual(targets('novelty_critic'), ['experiment_coder', 'idea_proposer'])
    assert.deepEqual(targets('experiment_coder'), ['experiment_critic'])
    assert.deepEqual(targets('experiment_critic'), ['analysis_coder', 'experiment_coder', 'idea_proposer'])
    assert.deepEqual(targets('analysis_coder'), ['analysis_critic'])
    assert.deepEqual(targets('analysis_critic'), ['analysis_coder', 'experiment_coder', 'idea_proposer', 'story_architect'])
    assert.deepEqual(targets('story_architect'), ['figure_designer', 'paper_editor', 'paper_writer'])
    assert.deepEqual(targets('figure_designer'), ['paper_writer', 'story_architect'])
    assert.deepEqual(targets('paper_writer'), ['figure_designer', 'paper_editor', 'story_architect'])
    assert.deepEqual(targets('paper_editor'), ['analysis_coder', 'figure_designer', 'paper_writer', 'peer_reviewer', 'release_packager', 'story_architect'])
    assert.deepEqual(targets('peer_reviewer'), ['blind_ranker'])
    assert.deepEqual(targets('blind_ranker'), ['meta_reviewer'])
    assert.deepEqual(targets('meta_reviewer'), ['analysis_coder', 'experiment_coder', 'figure_designer', 'paper_writer', 'peer_reviewer', 'release_packager', 'story_architect'])
    assert.deepEqual(targets('release_packager'), ['release_auditor'])
    assert.deepEqual(targets('release_auditor'), ['experiment_coder', 'figure_designer', 'outputs', 'paper_writer', 'release_packager', 'story_architect'])
    assert.equal(host.calls.find(c => c.method === 'editor.open').params.path, '.research_copilot/WORKFLOW.md')
    const customized = workflow.replace('experiment_critic -->|可信负结果，回构思演化| idea_proposer',
      'experiment_critic -->|证据需补查| novelty_critic')
    fs.writeFileSync(file, customized + '\n自定义：使用已有基线。')
    const projectProfiles = await worker.request('roles.list', scope)
    const critic = projectProfiles.find(p => p.id === 'experiment_critic')
    assert.ok(critic.contacts.some(c => c.role === 'novelty_critic' && c.downstream))
    assert.ok(!critic.contacts.some(c => c.role === 'idea_proposer'))
    assert.ok(critic.sections.find(s => s.title === '判断与交接').body.includes('证据需补查'))
    assert.ok(projectProfiles.find(p => p.id === 'novelty_critic').contacts.some(c =>
      c.role === 'experiment_critic' && c.upstream && !c.downstream))
    assert.deepEqual(await worker.request('roles.list', {}), profiles)
    const library = process.env.RESEARCH_COPILOT_SKILL_LIBRARY
    fs.writeFileSync(library, JSON.stringify({ schema_version: 1, overrides: {
      'evidence-audit': { enabled: false },
      'fixture-review': { definition: { id: 'fixture-review', title: 'Review', body: '# Edited' } }
    } }))
    fs.writeFileSync(TEST_GLOBAL_FILE, JSON.stringify({ agents: {
      peer_reviewer: { agent: 'codex', model: 'gpt-test' }, validation_filter: { agent: 'claude' }
    } }))
    const global = await worker.request('global.agents.get', {})
    assert.deepEqual(Object.keys(global.agents).sort(), diagramRoles)
    assert.equal(global.overrides.validation_filter, undefined)
    const defaults = await worker.request('projects.agentCards.set', {
      projectKey: 'local::p1', projectPath: project, cards: [],
      assignment: { workspaceId: 'w1', roles: ['experiment_coder'], agent: 'claude', model: 'override' }
    })
    assert.equal(defaults.ok, true, defaults.message)
    assert.equal((await worker.request('runs.list', {})).assignments.experiment_coder.model, 'override')
    const input = { ...scope, agent: 'codex', model: 'gpt-test', effort: 'high' }
    const results = await Promise.all([worker.request('research.begin', input), worker.request('research.begin', input)])
    const start = results.find(r => r.started)
    assert.ok(start, JSON.stringify(results))
    const dir = path.join(project, '.research', 'runs', start.runId)
    for (const sharedDir of ['src', 'manuscript', 'literature', 'logs']) {
      assert.ok(fs.existsSync(path.join(project, sharedDir)), 'shared workspace dir ' + sharedDir)
    }
    assert.match(fs.readFileSync(path.join(dir, 'SCORING.md'), 'utf8'), /至少 10 篇/)
    assert.ok(fs.existsSync(path.join(dir, 'review.mjs')))
    const roster = JSON.parse(fs.readFileSync(path.join(dir, 'roles.json'), 'utf8'))
    assert.deepEqual(Object.keys(roster).sort(), diagramRoles)
    assert.equal(roster.story_architect.agent, 'antigravity')
    assert.equal(roster.story_architect.model, 'gemini-4-carbon')
    assert.equal(roster.figure_designer.agent, 'antigravity')
    assert.equal(roster.figure_designer.model, 'gemini-4-neon')
    assert.equal(roster.paper_writer.agent, 'antigravity')
    assert.equal(roster.paper_writer.model, 'gemini-helium')
    assert.equal(roster.paper_editor.agent, 'codex')
    assert.equal(roster.paper_editor.model, 'gpt-6.3-astra')
    assert.equal(roster.blind_ranker.agent, 'claude')
    assert.equal(roster.meta_reviewer.agent, 'antigravity')
    assert.equal(roster.peer_reviewer.agent, 'codex')
    assert.equal(roster.peer_reviewer.model, 'gpt-test')
    assert.equal(fs.readdirSync(path.join(dir, 'prompts', 'roles')).length, 16)
    const activeProfiles = await worker.request('roles.list', scope)
    assert.doesNotMatch(activeProfiles.find(p=>p.id==='experiment_critic').sections.at(-1).body,/evidence-audit/)
    for (const p of activeProfiles) {
      assert.equal(roster[p.id].label, p.label)
      assert.equal(roster[p.id].prompt, p.prompt)
      assert.deepEqual(roster[p.id].contacts, p.contacts)
      const saved = fs.readFileSync(path.join(dir, p.prompt), 'utf8')
      for (const section of p.sections) assert.ok(saved.replace(/\r\n/g, '\n').includes(section.body))
      assert.doesNotMatch(saved, /\{\{workflow\./)
    }
    assert.equal(roster.analysis_coder.agent, undefined)
    assert.equal(fs.readFileSync(path.join(dir, 'skills', 'fixture-review', 'SKILL.md'), 'utf8'), '# Edited')
    assert.ok(!fs.existsSync(path.join(dir, 'skills', 'evidence-audit')))
    assert.ok(fs.existsSync(path.join(dir, 'skills', 'literature-comparison', 'SKILL.md')))
    const args = JSON.parse(fs.readFileSync(argsLog, 'utf8'))
    assert.deepEqual(args.slice(0, 8), ['agent','launch','--agent','codex','--model','gpt-test','--effort','high'])
    const arg = args[args.indexOf('--prompt') + 1]
    const prompt = arg.startsWith('ResearchCopilot 任务 t0。') ? fs.readFileSync(arg.split('\n')[1],'utf8') : arg
    for (const token of [dir, project, 'src/', 'manuscript/', 'literature/', 'logs/', 'WORKFLOW.md', 'STATE.md', 'rules/intake.md', 'state.mjs', 'research_intake']) {
      assert.ok(prompt.includes(token), token)
    }
    assert.ok(fs.existsSync(path.join(dir, 'rules', 'experiments.md')))
    assert.ok(prompt.includes(path.join(dir, 'skills', 'index.json')))
    assert.match(prompt, /首个 Agent 专用.*grill-me/)
    assert.match(prompt, /# 研究需求访谈/)
    for (const word of ['研究方向', '动机', 'benchmark', '期刊或会议', '资源约束', '研究边界', 'research_goal']) {
      assert.ok(prompt.includes(word), word)
    }
    assert.match(prompt, /fixture-review/)
    assert.doesNotMatch(prompt, /evidence-audit|# Edited/)
    assert.match(prompt, /prompts\/common\.md/)
    assert.match(prompt, /prompts\/roles\/research_intake\.md/)
    assert.match(prompt, /# 立项官 · Research Intake/)
    assert.doesNotMatch(prompt, /worker-start|主 Agent|# 查新与立项裁判/)
    assert.ok(!fs.existsSync(path.join(dir, 'coordinator.json')))
    assert.equal(fs.readFileSync(path.join(dir, 'WORKFLOW.md'), 'utf8'), fs.readFileSync(file, 'utf8'))
    fs.writeFileSync(file, '下一项研究')
    assert.match(fs.readFileSync(path.join(dir, 'WORKFLOW.md'), 'utf8'), /使用已有基线/)
    for (const file of ['problem.json', 'research_copilot', 'prompts', 'examples']) {
      assert.ok(!fs.existsSync(path.join(project, file)))
    }
    assert.ok(!fs.existsSync(path.join(dir, 'run.json')))
    const target = { ...scope, runId: start.runId }
    const first = await worker.request('run.detail', target)
    const wrongWindow = await worker.request('study.openSession', { ...target, role: 'research_intake',
      ideaId: 'seed', sessionId: 'not-registered', terminalHandle: '' })
    assert.equal(wrongWindow.ok, false)
    const staleWindow = await worker.request('study.openSession', { ...target, workspaceId: 'elsewhere',
      role: 'research_intake', ideaId: 'seed', sessionId: 'fixture-chat', terminalHandle: '' })
    assert.equal(staleWindow.ok, false)
    assert.deepEqual(first, JSON.parse(JSON.stringify(first)))
    assert.equal(first.workflow.tasks[0].role, 'research_intake')
    assert.equal(first.run.status, 'initialized')
    assert.equal(first.run.agents.experiment_coder.model, 'override')
    assert.deepEqual(first.workflow.graph.routes.experiment_critic.sort(), ['analysis_coder', 'experiment_coder', 'novelty_critic'])
    assert.equal(first.workflow.graph.conditions['experiment_critic>novelty_critic'], '证据需补查')
    assert.deepEqual(Object.keys(first.run.agents).sort(), diagramRoles)
    const control = { ...target, action: 'reassign', roles: ['experiment_coder', 'release_auditor'], agent: 'codex', model: 'm', effort: 'high' }
    const changed = await worker.request('run.control', control)
    assert.ok(changed.ok, changed.message)
    assert.equal(changed.detail.run.agents.release_auditor.effort, 'high')
    const saved = JSON.parse(fs.readFileSync(path.join(dir, 'roles.json'), 'utf8'))
    assert.equal(saved.experiment_coder.model, 'm')
    assert.deepEqual(saved.experiment_coder.contacts, roster.experiment_coder.contacts)
    assert.equal((await worker.request('run.control', { ...control, roles: ['validation_filter'] })).ok, false)
    const reset = await worker.request('run.control', { ...control, agent: '__auto__' })
    assert.equal(reset.detail.run.agents.experiment_coder.agent, '')
    assert.equal(reset.detail.run.agents.experiment_coder.model, null)
    assert.deepEqual(reset.detail.workflow.tasks, first.workflow.tasks)
    assert.equal(Object.keys(first.workflow.roleSessions).length, 16)
    assert.deepEqual(first.workflow.roleSessions.research_intake, [
      { task_id: 't0', idea_id: 'seed', session_id: 'fixture-chat' }
    ])
    const cli = (actor, args, input?) => execFileSync(process.execPath, ['state.mjs', ...args], {
      cwd: dir, encoding: 'utf8', input: JSON.stringify(input),
      env: { ...process.env, ORCA_AGENT_SESSION_ID: actor, ORCA_TERMINAL_HANDLE: '' }
    })
    const catalog = JSON.parse(cli('session1', ['skills']))
    assert.ok(!catalog.some(s => s.id === 'grill-me'))
    assert.doesNotMatch(cli('session2', ['prompt', 't0']), /grill-me|# 研究需求访谈/)
    for (const id of [...portableSkills, 'paper-figures-tables', 'paperdraw']) {
      assert.equal(catalog.find(s => s.id === id).path, 'skills/' + id + '/SKILL.md')
    }
    assert.ok(catalog.some(s => s.id === 'fixture-review'))
    assert.ok(!catalog.some(s => s.id === 'evidence-audit'))
    for (const skill of catalog) assert.ok(fs.existsSync(path.join(dir, skill.path)))
    cli('session1', ['claim', 't0', 'research_intake', '1'])
    assert.ok(fs.existsSync(path.join(dir, 'artifacts', 't0')))
    cli('session1', ['apply', '-'], {
      action: 'brief', task: 't0', rev: 2, title: '新方向', research_goal: '检验推理耗时',
      constraints: ['严禁改动评测划分'], non_goals: ['不做模型蒸馏'],
      protocol: { status: 'draft', immutable_paths: ['src/eval/metrics.py'],
        target: {subject:'端侧设备',metric:'推理耗时',cutoff:'预算终点'} },
      request: '先比较相关工作'
    })
    assert.deepEqual(JSON.parse(cli('session1', ['problem'])).constraints, ['严禁改动评测划分'])
    fs.writeFileSync(path.join(dir, 'artifacts', 't0', 'result.json'), JSON.stringify({ task_id: 't0', role: 'research_intake', idea_id: 'seed', data: {} }))
    cli('session1', ['apply', '-'], { action: 'handoff', task: 't0', rev: 3,
      evidence: 'artifacts/t0/result.json', next: [{ role: 'novelty_critic', idea_id: 'A.1', request: '核对差异' }] })
    const secondPrompt = cli('session1', ['prompt', 't4-1'])
    assert.match(secondPrompt, /全自主执行模式/)
    assert.match(secondPrompt, /研究目标：检验推理耗时/)
    assert.match(secondPrompt, /端侧设备.*预算终点/)
    assert.match(secondPrompt, /严禁改动评测划分/)
    assert.match(secondPrompt, /不做模型蒸馏/)
    assert.match(secondPrompt, /src\/eval\/metrics\.py/)
    assert.match(secondPrompt, /contract_check/)
    assert.match(secondPrompt, /当前任务：核对差异/)
    assert.match(secondPrompt, /fixture-review/)
    assert.doesNotMatch(secondPrompt, /grill-me|# 研究需求访谈/)
    assert.ok(secondPrompt.includes('research-novelty-positioning'))
    for (const id of paperSkills) assert.ok(secondPrompt.includes(id))
    assert.doesNotMatch(secondPrompt, /evidence-audit|# Edited|先比较相关工作/)
    assert.match(secondPrompt, /# 查新与立项裁判 · Novelty & Framing Critic/)
    assert.match(secondPrompt, /artifacts\/t4-1\/result\.json/)
    assert.doesNotMatch(secondPrompt, /# 立项官/)
    cli('session2', ['claim', 't4-1', 'novelty_critic', '4'])
    const peers = JSON.parse(cli('session2', ['contacts', 'novelty_critic']))
    assert.ok(peers.some(peer => peer.role === 'experiment_critic' && peer.upstream && !peer.downstream))
    const prior = peers.find(peer => peer.role === 'research_intake')
    assert.equal(prior.windows.length, 1)
    assert.equal(prior.windows[0].address, 'orca_session_id:session1')
    assert.equal(prior.windows[0].task_id, undefined)
    cli('session2', ['apply', '-'], { action: 'wait', task: 't4-1', rev: 5, message: '是否换假设？' })
    const detail = await worker.request('run.detail', target)
    assert.equal(detail.workflow.rev, 6)
    assert.deepEqual(detail.workflow.problem.protocol.target, {subject:'端侧设备',metric:'推理耗时',cutoff:'预算终点'})
    assert.equal(detail.workflow.tasks[0].owner, 'session2')
    assert.equal(detail.workflow.tasks[0].role, 'novelty_critic')
    assert.deepEqual(detail.workflow.plan.steps, { 't4-1': '核对差异' })
    assert.deepEqual(detail.workflow.lessons, [])
    assert.deepEqual(JSON.parse(cli('session2', ['plan'])), detail.workflow.plan)
    assert.equal(JSON.parse(cli('session2', ['show'])).recent, undefined)
    assert.deepEqual(JSON.parse(cli('session2', ['lessons'])), [])
    const state = await worker.request('runs.list', {})
    assert.equal(state.runs[0].status, 'waiting_approval')
    assert.equal(state.runs[0].pending_gate.message, '是否换假设？')
    const dashboard = await worker.request('projects.list', {})
    assert.equal(dashboard.projects[0].runs[0].title, '新方向')
    cli('session2', ['apply', '-'], { action: 'answer', task: 't4-1', rev: 6 })
    fs.writeFileSync(path.join(dir, 'artifacts', 't4-1', 'result.json'), JSON.stringify({ task_id: 't4-1', role: 'novelty_critic', idea_id: 'A.1', data: {} }))
    cli('session2', ['apply', '-'], { action: 'handoff', task: 't4-1', rev: 7,
      evidence: 'artifacts/t4-1/result.json', next: [{ role:'idea_proposer', idea_id:'A.1', request:'重构方案' }] })
    const returned = cli('session1', ['prompt', 't8-1'])
    assert.match(returned, /# 方案构思者/)
    cli('session3', ['claim','t8-1','idea_proposer','8'])
    fs.writeFileSync(path.join(dir,'artifacts','t8-1','result.json'),JSON.stringify({
      task_id:'t8-1',role:'idea_proposer',idea_id:'A.1',data:{parents:['baseline'],expected:'降低排队时间',
        route:{problem:'高负载',mechanism:'分批',change:'根据排队长度分批',alternatives:['提前预取']}}
    }))
    cli('session3',['apply','-'],{action:'handoff',task:'t8-1',rev:9,evidence:'artifacts/t8-1/result.json',
      next:[{role:'novelty_critic',idea_id:'A.1',request:'复核'}]})
    const tree = JSON.parse(cli('session3',['exploration']))
    assert.equal(tree.nodes[0].expected,'降低排队时间')
    assert.deepEqual((await worker.request('run.detail',target)).workflow.exploration,tree)
    assert.match(returned, /全自主执行模式/)
    assert.doesNotMatch(returned, /grill-me|# 研究需求访谈/)
    assert.ok(!JSON.parse(cli('session2', ['skills'])).some(s => s.id === 'grill-me'))
    assert.deepEqual(Object.keys(dashboard.globalAgents).sort(), diagramRoles)
    assert.equal((await worker.request('run.control', { ...target, action: 'resume' })).ok, false)
    assert.equal(host.calls.filter(c => c.method === 'terminal.create').length, 0)
    assert.equal(fs.readFileSync(argsLog, 'utf8').trim().split('\n').length, 1)
    const pending = (await worker.request('run.detail',target)).workflow.pendingDispatches[0]
    assert.equal(pending.task,'t10-1')
    const assign = {...target,action:'assign-task',agent:'claude',taskId:pending.task,dispatchAt:pending.at}
    assert.equal((await worker.request('run.control',{...assign,workspaceId:'elsewhere'})).ok,false)
    assert.equal((await worker.request('run.control',{...assign,agent:'not-installed'})).ok,false)
    const invalidEffort = await worker.request('run.control',{...assign,effort:'high'})
    assert.equal(invalidEffort.ok,false)
    fs.appendFileSync(path.join(dir,'prompts','roles','novelty_critic.md'),'长任务 '.repeat(12000) + '保留最后一条要求')
    const sent = await worker.request('run.control',{...assign,model:'opus',effort:'high'})
    assert.equal(sent.ok,true,sent.message)
    const invocation = JSON.parse(fs.readFileSync(argsLog,'utf8').trim().split('\n').at(-1))
    assert.deepEqual(invocation.slice(0,8),['agent','launch','--agent','claude','--model','opus','--effort','high'])
    const launchText = invocation[invocation.indexOf('--prompt')+1]
    assert.ok(launchText.length < 1000)
    assert.match(launchText,/t10-1/)
    assert.match(fs.readFileSync(launchText.split('\n')[1],'utf8'), /保留最后一条要求/)
    const after = JSON.parse(await worker.request('run.snapshot',target)).workflow
    assert.equal(after.pendingDispatches[0].agent,'claude')
    assert.equal(after.pendingDispatches[0].model,'opus')
    assert.equal(after.pendingDispatches[0].effort,'high')
    assert.equal(after.tasks[0].state,'ready')
    cli('manual-chat',['claim','t10-1','novelty_critic',String(after.rev)])
    const claimed = (await worker.request('run.detail',target)).workflow
    assert.deepEqual(claimed.pendingDispatches,[])
    assert.equal(claimed.tasks[0].assignedAgent,'claude')
    assert.equal(claimed.tasks[0].owner,'manual-chat')
    assert.deepEqual(worker.refusals, [])
  } finally {
    await worker.deactivate()
    if (prevCli === undefined) delete process.env.ORCA_CLI_COMMAND
    else process.env.ORCA_CLI_COMMAND = prevCli
    fs.rmSync(project, { recursive: true, force: true })
    fs.rmSync(fixture, { recursive: true, force: true })
  }
})

test('the canvas saves real project routes and custom roles while earlier studies keep their own graph', async () => {
  const project = makeProject({ withRun: false })
  const host = mockHost({ capabilities: CAPS, results: baseHostResults(project), storage: {} })
  const worker = await mountWorker(main, { host })
  const scope = { projectPath: project, workspaceId: 'w1' }
  const projectKey = 'local::p1'
  const pool = fileURLToPath(new URL('../skills/', import.meta.url))
  const library = path.join(project, 'overrides.json')
  const global = await worker.request('workflow.read', {})
  try {
    global.nodes.idea_proposer.x = 425
    const defaults = await worker.request('workflow.save', { draft: global })
    const draft = await worker.request('workflow.read', { projectKey })
    assert.equal(draft.nodes.idea_proposer.x, 425)
    const { nodes, routes, conditions } = draft
    nodes.custom_check = { label: '核查员', duty: '核查 `论文` 与数据来源', x: 224, y: 280 }
    routes.custom_check = ['idea_proposer']
    routes.research_intake = ['custom_check']
    conditions['research_intake>custom_check'] = '先核查来源'
    const saved = await worker.request('workflow.save', { projectKey, draft })
    assert.equal(saved.nodes.custom_check.duty, nodes.custom_check.duty)
    assert.match(fs.readFileSync(saved.file, 'utf8'), /研究目标|立项官/)
    assert.ok(!fs.readFileSync(defaults.file, 'utf8').includes('custom_check'))
    const profiles = await worker.request('roles.list', scope)
    const profile = profiles.find(p => p.id === 'custom_check')
    assert.equal(profile.label, '核查员')
    assert.match(profile.sections.at(-1).body,/优先使用 ResearchCopilot.*宿主平台/)
    assert.equal(profile.contacts.length, 2)
    const { root, id } = prepareStudy(project, { research_intake:{ agent:'codex' } }, pool, library)
    const cli = (actor, args, input?) => execFileSync(process.execPath, ['state.mjs', ...args], {
      cwd: root, encoding:'utf8', input: JSON.stringify(input),
      env: { ...process.env, ORCA_AGENT_SESSION_ID:actor, ORCA_TERMINAL_HANDLE:'' }
    })
    cli('first', ['claim','t0','research_intake','0'])
    cli('first', ['apply','-'], { action:'brief', task:'t0', rev:1, title:'资料核查', research_goal:'核对来源' })
    fs.writeFileSync(path.join(root,'artifacts/t0/result.json'), '{}')
    cli('first', ['apply','-'], { action:'handoff', task:'t0', rev:2, evidence:'artifacts/t0/result.json',
      next:[{ role:'custom_check', idea_id:'A', request:'核对数据' }] })
    assert.match(cli('second',['prompt','t3-1']), /核查 `论文` 与数据来源/)
    cli('second',['claim','t3-1','custom_check','3'])
    assert.equal(JSON.parse(cli('second',['contacts','research_intake']))[0].label, '核查员')
    saved.routes.research_intake = ['idea_proposer']
    await assert.rejects(() => worker.request('workflow.save', { projectKey, draft:saved }), /无法到达/)
    delete saved.routes.custom_check
    delete saved.nodes.custom_check
    await worker.request('workflow.save', { projectKey, draft:saved })
    assert.ok(!(await worker.request('roles.list', scope)).some(p => p.id === 'custom_check'))
    const detail = await worker.request('run.detail', { ...scope, runId:id })
    assert.equal(detail.workflow.roleLabels.custom_check, '核查员')
    assert.equal(detail.workflow.graph.layout.custom_check.y, 280)
    assert.deepEqual(detail.workflow.graph.routes.research_intake, ['custom_check'])
  } finally {
    fs.rmSync(global.file, { force:true })
    fs.rmSync(project, { recursive:true, force:true })
  }
})
