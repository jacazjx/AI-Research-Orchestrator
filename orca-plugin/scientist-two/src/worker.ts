// @ts-nocheck -- Node built-in typings (@types/node) are not bundled with the
// plugin typings; runtime behavior is covered by orca plugin test.
// ScientistTwo plugin worker: reads the project's .research run record and
// delegates control/CLI actions to the `scientist_two` Python CLI.
import { execFile } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import type { OrcaWorkerApi } from 'orca/worker'
import type {
  ControlAction,
  ControlOutcome,
  EventRow,
  ProblemInfo,
  RunDetail,
  RunSummary,
  TaskRow
} from './protocol'

const execFileAsync = promisify(execFile)

const PHASES = ['limitations', 'ideas', 'baseline', 'experimentation', 'ablation', 'drafting', 'integrity', 'completed']

type HostAnswers = {
  workspaceId?: string
  workspaces?: Array<{ id: string; path: string; name?: string }>
}

function readJsonFile(file: string): unknown {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf-8'))
  } catch {
    return null
  }
}

function asRecord(value: unknown): Record<string, any> {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, any>) : {}
}

function existingDir(dir: string): boolean {
  try {
    return fs.statSync(dir).isDirectory()
  } catch {
    return false
  }
}

function detectPackageRoot(): string | null {
  try {
    const here = path.dirname(fileURLToPath(import.meta.url))
    // In a repo checkout the worker lives at <repo>/orca-plugin/scientist-two/src.
    const candidate = path.resolve(here, '..', '..', '..')
    if (fs.existsSync(path.join(candidate, 'scientist_two', '__init__.py'))) {
      return candidate
    }
  } catch {
    // ignore
  }
  return null
}

async function resolveWorkspace(orca: OrcaWorkerApi): Promise<{ projectPath: string | null; workspaceId: string | null }> {
  let context: any = null
  let listed: any = null
  try {
    context = await orca.host.call('workspace.readContext', {})
  } catch {
    context = null
  }
  try {
    listed = await orca.host.call('workspace.list', {})
  } catch {
    listed = null
  }
  const workspaces: Array<{ id?: string; path?: string; name?: string }> = Array.isArray(asRecord(listed).workspaces)
    ? asRecord(listed).workspaces
    : []
  const focusedId = asRecord(context).workspaceId || asRecord(context).id || null
  let chosen = focusedId ? workspaces.find((w) => w.id === focusedId) : undefined
  if (!chosen) {
    chosen = workspaces.find((w) => typeof w.path === 'string' && existingDir(path.join(w.path, '.research')))
  }
  if (!chosen) {
    chosen = workspaces.find((w) => typeof w.path === 'string' && fs.existsSync(path.join(w.path, 'examples')))
  }
  if (!chosen) {
    chosen = workspaces[0]
  }
  const projectPath = chosen && typeof chosen.path === 'string' ? path.resolve(chosen.path) : null
  const workspaceId = chosen?.id || focusedId || null
  return { projectPath, workspaceId }
}

async function cliSettings(orca: OrcaWorkerApi): Promise<{ python: string; module: string }> {
  let settings: Record<string, any> = {}
  try {
    const res: any = await orca.host.call('settings.get', {})
    settings = asRecord(res).settings || asRecord(res)
  } catch {
    settings = {}
  }
  const python = process.env.SCIENTIST_TWO_PYTHON || String(settings.pythonCommand || 'python')
  const module = String(settings.cliModule || 'scientist_two')
  return { python, module }
}

function cliEnv(projectPath: string): NodeJS.ProcessEnv {
  const roots = [projectPath]
  const pkgRoot = detectPackageRoot()
  if (pkgRoot && pkgRoot !== projectPath) roots.push(pkgRoot)
  const existing = process.env.PYTHONPATH || ''
  return {
    ...process.env,
    SCIENTIST_TWO_RESEARCH_ROOT: path.join(projectPath, '.research'),
    PYTHONPATH: [...roots, existing].filter(Boolean).join(path.delimiter)
  }
}

async function runCli(
  orca: OrcaWorkerApi,
  projectPath: string,
  args: string[],
  timeoutMs = 30000
): Promise<{ ok: boolean; stdout: string; stderr: string }> {
  const { python, module } = await cliSettings(orca)
  try {
    const { stdout, stderr } = await execFileAsync(python, ['-m', module, ...args], {
      cwd: projectPath,
      env: cliEnv(projectPath),
      timeout: timeoutMs,
      maxBuffer: 8 * 1024 * 1024,
      windowsHide: true
    })
    return { ok: true, stdout: String(stdout || ''), stderr: String(stderr || '') }
  } catch (error: any) {
    return {
      ok: false,
      stdout: String(error?.stdout || ''),
      stderr: String(error?.stderr || error?.message || String(error))
    }
  }
}

function summarizeRun(run: Record<string, any>): RunSummary {
  const state = asRecord(run.state)
  const drafting = asRecord(state.drafting)
  const integrity = asRecord(state.integrity)
  const report = asRecord(integrity.report)
  const best = asRecord(state.best_idea)
  const control = asRecord(run.control)
  return {
    run_id: String(run.run_id || ''),
    problem_id: run.problem_id ?? null,
    title: run.title ?? null,
    domain: run.domain ?? null,
    phase: String(run.phase || 'limitations'),
    status: String(run.status || 'initialized'),
    outcome: run.outcome ?? null,
    created_at: run.created_at ?? null,
    updated_at: run.updated_at ?? null,
    adapter: asRecord(run.config).adapter ?? null,
    active_tasks: Array.isArray(run.active_tasks) ? run.active_tasks.length : 0,
    pending_gate: control.pending_gate ?? null,
    best_idea: best.title ?? null,
    limitations: Array.isArray(state.limitations) ? state.limitations.length : 0,
    ideas: Array.isArray(state.ideas) ? state.ideas.length : 0,
    successful_ideas: Array.isArray(state.successful_ideas) ? state.successful_ideas.length : 0,
    round: typeof state.round === 'number' ? state.round : 0,
    review_score: typeof drafting.last_score === 'number' ? drafting.last_score : null,
    meta_decision: asRecord(drafting.meta).decision ?? null,
    integrity_passed: typeof report.passed === 'boolean' ? report.passed : null,
    error: run.error ?? null
  }
}

function listProblemsFromDisk(projectPath: string): ProblemInfo[] {
  const out: ProblemInfo[] = []
  const searchRoots = [path.join(projectPath, 'examples'), path.join(projectPath, 'problems')]
  const visit = (dir: string, depth: number) => {
    if (depth > 4) return
    let entries: fs.Dirent[] = []
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true })
    } catch {
      return
    }
    for (const entry of entries) {
      const full = path.join(dir, entry.name)
      if (entry.isDirectory()) {
        if (entry.name === 'node_modules' || entry.name === '.git' || entry.name === '__pycache__') continue
        visit(full, depth + 1)
      } else if (entry.isFile() && entry.name === 'problem.json') {
        const data = asRecord(readJsonFile(full))
        out.push({
          id: String(data.id || path.basename(path.dirname(full))),
          title: String(data.title || data.id || entry.name),
          path: full,
          relative: path.relative(projectPath, full).split(path.sep).join('/')
        })
      }
    }
  }
  for (const root of searchRoots) {
    if (existingDir(root)) visit(root, 0)
  }
  out.sort((a, b) => a.title.localeCompare(b.title))
  return out
}

function listRunsFromDisk(projectPath: string): RunSummary[] {
  const runsDir = path.join(projectPath, '.research', 'runs')
  let entries: fs.Dirent[] = []
  try {
    entries = fs.readdirSync(runsDir, { withFileTypes: true })
  } catch {
    return []
  }
  const rows: RunSummary[] = []
  for (const entry of entries) {
    if (!entry.isDirectory()) continue
    const run = asRecord(readJsonFile(path.join(runsDir, entry.name, 'run.json')))
    if (run.run_id) rows.push(summarizeRun(run))
  }
  rows.sort((a, b) => String(b.updated_at || '').localeCompare(String(a.updated_at || '')))
  return rows
}

function readEvents(file: string, tail: number): EventRow[] {
  try {
    const lines = fs.readFileSync(file, 'utf-8').split(/\r?\n/).filter((l) => l.trim())
    const slice = tail > 0 ? lines.slice(-tail) : lines
    const rows: EventRow[] = []
    for (const line of slice) {
      try {
        rows.push(JSON.parse(line))
      } catch {
        // ignore malformed line
      }
    }
    return rows
  } catch {
    return []
  }
}

function readDetailFromDisk(projectPath: string, runId: string): RunDetail | null {
  const runDir = path.join(projectPath, '.research', 'runs', runId)
  const run = asRecord(readJsonFile(path.join(runDir, 'run.json')))
  if (!run.run_id) return null
  const tasks: TaskRow[] = []
  try {
    const taskDir = path.join(runDir, 'tasks')
    for (const file of fs.readdirSync(taskDir)) {
      if (!file.endsWith('.json')) continue
      const t = asRecord(readJsonFile(path.join(taskDir, file)))
      if (!t.id) continue
      tasks.push({
        id: String(t.id),
        role: String(t.role || ''),
        title: String(t.title || t.role || ''),
        agent: String(t.agent || ''),
        model: t.model ?? null,
        kind: asRecord(t.role_spec).kind,
        status: String(t.status || ''),
        isolated: Boolean(t.isolated),
        workspace: t.workspace ?? null,
        created_at: t.created_at,
        started_at: t.started_at,
        finished_at: t.finished_at,
        attempts: t.attempts,
        error: t.error ?? null,
        summary: asRecord(t.result).summary ?? null,
        artifacts: Array.isArray(t.artifacts) ? t.artifacts : [],
        orca: t.orca ?? null
      })
    }
  } catch {
    // no tasks yet
  }
  tasks.sort((a, b) => String(a.created_at || '').localeCompare(String(b.created_at || '')))
  const state = asRecord(run.state)
  const config = asRecord(run.config)
  return {
    summary: summarizeRun(run),
    run: {
      run_id: String(run.run_id),
      title: run.title ?? null,
      research_question: run.research_question ?? null,
      phase: String(run.phase || ''),
      status: String(run.status || ''),
      outcome: run.outcome ?? null,
      error: run.error ?? null,
      control: run.control ?? {},
      gates: Array.isArray(config.gates) ? config.gates : [],
      budgets: config.budgets ?? {},
      agents: config.agents ?? {},
      adapter: config.adapter ?? null,
      project_root: config.project_root ?? projectPath,
      created_at: run.created_at,
      updated_at: run.updated_at
    },
    progress: {
      limitations: Array.isArray(state.limitations) ? state.limitations : [],
      limitations_sufficient: Boolean(state.limitations_sufficient),
      ideas: Array.isArray(state.ideas) ? state.ideas : [],
      round: state.round ?? 0,
      successful_ideas: Array.isArray(state.successful_ideas) ? state.successful_ideas : [],
      baseline: state.baseline ?? null,
      best_idea: state.best_idea ?? null,
      ablation: state.ablation ?? null,
      drafting: state.drafting ?? null,
      integrity: state.integrity ?? null,
      final: state.final ?? null
    },
    tasks,
    events: readEvents(path.join(runDir, 'events.jsonl'), 30)
  }
}

async function requireProject(orca: OrcaWorkerApi): Promise<{ projectPath: string | null; workspaceId: string | null }> {
  return resolveWorkspace(orca)
}

export default function activate(orca: OrcaWorkerApi): void {
  orca.panels.handle('runs.list', async () => {
    const { projectPath } = await requireProject(orca)
    if (!projectPath) return { projectPath: null, runs: [], problems: [] }
    return { projectPath, runs: listRunsFromDisk(projectPath), problems: listProblemsFromDisk(projectPath) }
  })

  orca.panels.handle('run.detail', async ({ runId }) => {
    const { projectPath } = await requireProject(orca)
    if (!projectPath) throw new Error('no focused Orca workspace')
    const detail = readDetailFromDisk(projectPath, runId)
    if (!detail) throw new Error(`run not found: ${runId}`)
    return detail
  })

  orca.panels.handle('run.control', async ({ runId, action, role, agent, note }) => {
    const { projectPath } = await requireProject(orca)
    if (!projectPath) return { ok: false, message: '没有可用的 Orca 工作区' }
    const args = ['control', runId, action as ControlAction]
    if (role) args.push('--role', role)
    if (agent) args.push('--agent', agent)
    if (note) args.push('--note', note)
    args.push('--json')
    const res = await runCli(orca, projectPath, args)
    if (!res.ok) {
      return { ok: false, message: (res.stderr || res.stdout || 'CLI 调用失败').trim().slice(0, 600) }
    }
    const detail = readDetailFromDisk(projectPath, runId)
    orca.panels.post('runs.changed', { runId, reason: `control.${action}` })
    return { ok: true, message: `已执行：${action}`, detail }
  })

  orca.panels.handle('run.create', async ({ problemPath, adapter, runId }) => {
    const { projectPath } = await requireProject(orca)
    if (!projectPath) return { ok: false, message: '没有可用的 Orca 工作区' }
    const absProblem = path.isAbsolute(problemPath) ? problemPath : path.resolve(projectPath, problemPath)
    const args = ['init', '--problem', absProblem, '--adapter', adapter]
    if (runId && runId.trim()) args.push('--run-id', runId.trim())
    args.push('--json')
    const res = await runCli(orca, projectPath, args)
    if (!res.ok) {
      return { ok: false, message: (res.stderr || res.stdout || '创建运行失败').trim().slice(0, 600) }
    }
    let createdId = runId && runId.trim() ? runId.trim() : ''
    try {
      const parsed = JSON.parse(res.stdout)
      createdId = String(parsed.run_id || createdId)
    } catch {
      // fall back to disk listing
    }
    const detail = createdId ? readDetailFromDisk(projectPath, createdId) : null
    orca.panels.post('runs.changed', { runId: createdId || undefined, reason: 'run.create' })
    return { ok: true, message: `已创建研究运行${createdId ? '：' + createdId : ''}`, detail }
  })

  orca.panels.handle('run.engine', async ({ runId }) => {
    const { projectPath, workspaceId } = await requireProject(orca)
    if (!projectPath || !workspaceId) return { started: false, message: '没有可用的 Orca 工作区' }
    const { python, module } = await cliSettings(orca)
    const command = `"${python}" -m ${module} run ${runId}`
    try {
      await orca.host.call('terminal.create', {
        workspaceId,
        title: `ScientistTwo: ${runId}`,
        command
      })
      return { started: true, command, message: '已在 Orca 终端启动运行；关闭终端不会丢失研究记录。' }
    } catch (error: any) {
      return { started: false, command, message: `无法启动终端：${error?.message || error}` }
    }
  })

  orca.log('ScientistTwo plugin worker activated')
}
