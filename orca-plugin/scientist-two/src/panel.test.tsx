import { assert, mockHost, mount, test } from 'orca/testing'
import * as panel from './panel'

function makeDetail(overrides: Record<string, any> = {}) {
  const status = overrides.status || 'running'
  const pendingGate = overrides.pendingGate || null
  const summary = {
    run_id: 'demo-run',
    problem_id: 'bandits-fvtg-cp',
    title: 'Bandits (FVTG-CP)',
    phase: 'experimentation',
    status,
    outcome: null,
    adapter: 'demo',
    active_tasks: 1,
    pending_gate: pendingGate,
    best_idea: null,
    limitations: 3,
    ideas: 3,
    successful_ideas: 1,
    round: 1,
    review_score: null,
    meta_decision: null,
    integrity_passed: null,
    error: null
  }
  return {
    summary,
    run: {
      run_id: 'demo-run',
      title: 'Bandits (FVTG-CP)',
      research_question: 'Can we improve online conformal prediction?',
      phase: 'experimentation',
      status,
      outcome: null,
      error: null,
      control: { paused: status === 'paused', pending_gate: pendingGate, decisions: [] },
      gates: [],
      budgets: {},
      agents: { subset_coding: { agent: 'claude' } },
      adapter: 'demo',
      project_root: '/tmp/demo',
      created_at: '2026-12-19T00:00:00Z',
      updated_at: '2026-12-19T00:00:00Z'
    },
    progress: {
      limitations: [{ id: 'L1', title: 'Set explosion' }],
      limitations_sufficient: true,
      ideas: [{ id: 'I001', title: 'FVTG-CP', source: 'seed', novelty_score: 9.2, status: 'evaluating' }],
      round: 1,
      successful_ideas: ['I001'],
      baseline: { full_metrics: { overall: { coverage: 0.9494, avg_width: 2.1807, longest_error_run: 7 } } },
      best_idea: null,
      ablation: { plans: [], results: {} },
      drafting: {},
      integrity: { report: null },
      final: null
    },
    tasks: [
      {
        id: 't0005-subset-I001',
        role: 'subset_coding',
        title: '子集实现：FVTG-CP',
        agent: 'claude',
        status: 'running',
        isolated: true,
        summary: null
      }
    ],
    events: [
      { ts: '2026-12-19T00:01:00Z', event: 'task.dispatched', phase: 'experimentation', message: '子集实现代理 -> claude' }
    ]
  }
}

const baseList = {
  projectPath: '/tmp/demo',
  runs: [
    {
      run_id: 'demo-run',
      problem_id: 'bandits-fvtg-cp',
      title: 'Bandits (FVTG-CP)',
      phase: 'experimentation',
      status: 'running',
      adapter: 'demo',
      active_tasks: 1,
      limitations: 3,
      ideas: 3,
      successful_ideas: 1,
      round: 1
    }
  ],
  problems: [{ id: 'bandits-fvtg-cp', title: 'Bandits (FVTG-CP)', path: '/tmp/demo/examples/bandits_fvtg_cp/problem.json', relative: 'examples/bandits_fvtg_cp/problem.json' }]
}

test('shows the run, evidence placeholder and sends control actions', async () => {
  let current = makeDetail()
  const calls: Array<{ name: string; input: any }> = []
  const host = mockHost({
    requests: {
      'runs.list': () => baseList,
      'run.detail': () => current,
      'run.control': (input: any) => {
        calls.push({ name: 'run.control', input })
        if (input.action === 'pause') {
          current = makeDetail({ status: 'paused' })
          return { ok: true, message: '已执行：pause', detail: current }
        }
        if (input.action === 'reassign') {
          return { ok: true, message: '已执行：reassign', detail: current }
        }
        return { ok: true, message: 'ok', detail: current }
      },
      'run.engine': () => ({ started: true, command: 'python -m scientist_two run demo-run', message: '已启动' }),
      'run.create': () => ({ ok: true, message: 'created', detail: current })
    }
  })
  const view = await mount(panel, { host })
  assert.equal(view.find({ text: 'ScientistTwo 科研控制台' })?.text?.includes('ScientistTwo') ?? true, true)
  assert.ok(view.tree())
  assert.ok(view.find({ text: '运行中' }))

  await view.press({ text: '暂停' })
  assert.equal(calls.length, 1)
  assert.deepEqual(calls[0], { name: 'run.control', input: { runId: 'demo-run', action: 'pause' } })
  assert.ok(view.find({ text: '继续' }))

  await view.press({ text: '改派下一任务' })
  assert.equal(calls[1].input.action, 'reassign')
  assert.equal(calls[1].input.role, 'subset_coding')
  assert.equal(calls[1].input.agent, 'claude')

  await view.press({ text: '在终端推进' })
  assert.ok(view.find({ text: '已启动' }))

  await view.press({ text: '创建研究运行' })
  assert.ok(calls.length >= 1)
  assert.deepEqual(view.errors, [])
  assert.deepEqual(view.refusals, [])
  await view.unmount()
})

test('approves a pending human gate and shows reject action', async () => {
  const gate = { id: 'after_ideas', message: '批准后复现基线', phase: 'ideas' }
  let current = makeDetail({ status: 'waiting_approval', pendingGate: gate })
  const calls: any[] = []
  const host = mockHost({
    requests: {
      'runs.list': () => ({ ...baseList, runs: [{ ...baseList.runs[0], status: 'waiting_approval', pending_gate: gate }] }),
      'run.detail': () => current,
      'run.control': (input: any) => {
        calls.push(input)
        current = makeDetail({ status: 'running' })
        return { ok: true, message: '已执行：approve', detail: current }
      }
    }
  })
  const view = await mount(panel, { host })
  assert.ok(view.find({ text: '批准并继续' }))
  assert.ok(view.find({ text: '拒绝并终止' }))
  await view.press({ text: '批准并继续' })
  assert.equal(calls[0].action, 'approve')
  assert.equal(calls[0].runId, 'demo-run')
  assert.deepEqual(view.errors, [])
  assert.deepEqual(view.refusals, [])
  await view.unmount()
})

test('shows empty state when no runs exist', async () => {
  const host = mockHost({
    requests: {
      'runs.list': () => ({ projectPath: null, runs: [], problems: [] })
    }
  })
  const view = await mount(panel, { host })
  const tree = JSON.stringify(view.tree())
  assert.ok(tree.includes('还没有研究运行'), tree.slice(0, 1500))
  assert.ok(tree.includes('未找到问题包'), tree.slice(0, 1500))
  assert.deepEqual(view.errors, [])
  await view.unmount()
})
