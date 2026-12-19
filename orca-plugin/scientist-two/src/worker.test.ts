// @ts-nocheck -- Node built-in typings are not bundled with the plugin typings.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { assert, mockHost, mountWorker, test } from 'orca/testing'
import * as main from './worker'

const CAPS = ['workspace:read', 'storage:own', 'settings:own', 'terminal:send', 'notifications:show']

function makeProject(): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'st-plugin-'))
  const runDir = path.join(root, '.research', 'runs', 'r1')
  fs.mkdirSync(path.join(runDir, 'tasks'), { recursive: true })
  fs.mkdirSync(path.join(root, 'examples', 'demo'), { recursive: true })
  fs.writeFileSync(
    path.join(root, 'examples', 'demo', 'problem.json'),
    JSON.stringify({ id: 'demo', title: 'Demo Problem', research_question: 'Q?' })
  )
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
  return root
}

test('reads runs and problems from the workspace on disk', async () => {
  const project = makeProject()
  const host = mockHost({
    capabilities: CAPS,
    results: {
      'workspace.readContext': { workspaceId: 'w1', branch: 'main', displayName: 'demo', terminals: [] },
      'workspace.list': { workspaces: [{ id: 'w1', path: project, name: 'demo', kind: 'worktree', branch: 'main', hostId: 'local', project: 'demo', projectId: 'p1' }], truncated: false },
      'settings.get': { settings: { pythonCommand: 'python', cliModule: 'scientist_two' } }
    }
  })
  const worker = await mountWorker(main, { host })
  const listed: any = await worker.request('runs.list', {})
  assert.equal(listed.projectPath, project)
  assert.equal(listed.runs.length, 1)
  assert.equal(listed.runs[0].run_id, 'r1')
  assert.equal(listed.runs[0].limitations, 1)
  assert.equal(listed.problems.length, 1)
  assert.equal(listed.problems[0].id, 'demo')

  const detail: any = await worker.request('run.detail', { runId: 'r1' })
  assert.equal(detail.run.title, 'Demo Run')
  assert.equal(detail.progress.limitations.length, 1)
  assert.equal(detail.events.length, 1)
  assert.deepEqual(worker.refusals, [])
  await worker.deactivate()
  fs.rmSync(project, { recursive: true, force: true })
})

test('control actions update the run record through the Python CLI', async () => {
  const project = makeProject()
  const host = mockHost({
    capabilities: CAPS,
    results: {
      'workspace.readContext': { workspaceId: 'w1', branch: 'main', displayName: 'demo', terminals: [] },
      'workspace.list': { workspaces: [{ id: 'w1', path: project, name: 'demo', kind: 'worktree', branch: 'main', hostId: 'local', project: 'demo', projectId: 'p1' }], truncated: false },
      'settings.get': { settings: { pythonCommand: process.env.SCIENTIST_TWO_TEST_PYTHON || 'python', cliModule: 'scientist_two' } },
      'terminal.create': { terminalId: 'term-1' }
    }
  })
  const worker = await mountWorker(main, { host })

  const paused: any = await worker.request('run.control', { runId: 'r1', action: 'pause' })
  assert.equal(paused.ok, true, paused.message)
  assert.equal(paused.detail.run.status, 'paused')
  const afterPause = JSON.parse(fs.readFileSync(path.join(project, '.research', 'runs', 'r1', 'run.json'), 'utf-8'))
  assert.equal(afterPause.control.paused, true)

  const resumed: any = await worker.request('run.control', { runId: 'r1', action: 'resume' })
  assert.equal(resumed.ok, true, resumed.message)
  assert.equal(resumed.detail.run.status, 'running')

  const reassigned: any = await worker.request('run.control', {
    runId: 'r1',
    action: 'reassign',
    role: 'subset_coding',
    agent: 'codex'
  })
  assert.equal(reassigned.ok, true, reassigned.message)
  const afterReassign = JSON.parse(fs.readFileSync(path.join(project, '.research', 'runs', 'r1', 'run.json'), 'utf-8'))
  assert.equal(afterReassign.config.agents.subset_coding.agent, 'codex')

  const created: any = await worker.request('run.create', {
    problemPath: path.join(project, 'examples', 'demo', 'problem.json'),
    adapter: 'mock',
    runId: 'r2'
  })
  assert.equal(created.ok, true, created.message)
  assert.equal(created.detail.run.run_id, 'r2')

  const engine: any = await worker.request('run.engine', { runId: 'r2' })
  assert.equal(engine.started, true, engine.message)
  const termCalls = host.calls.filter((c) => c.method === 'terminal.create')
  assert.equal(termCalls.length, 1)
  const params: any = termCalls[0]?.params
  assert.equal(params.workspaceId, 'w1')
  assert.ok(String(params.command).includes('scientist_two run r2'))
  assert.deepEqual(worker.refusals, [])
  await worker.deactivate()
  fs.rmSync(project, { recursive: true, force: true })
})
