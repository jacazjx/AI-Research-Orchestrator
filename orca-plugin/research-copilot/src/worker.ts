// @ts-nocheck -- Node built-in typings (@types/node) are not bundled with the
// plugin typings; runtime behavior is covered by orca plugin test.
// ResearchCopilot plugin worker:
// - project panel: reads the focused project's .research run record and
//   delegates control/CLI actions to the `research_copilot` Python CLI;
// - Dashboard panel: lists all Orca projects, stores project tags, opens
//   project workspaces, creates research projects, and manages global
//   cross-agent settings shared by every project.
import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import type { OrcaWorkerApi } from 'orca/worker'
import type {
  ControlAction,
  ControlOutcome,
  IntakeStatus,
  EventRow,
  Personalization,
  ProblemInfo,
  ProjectGroup,
  ProjectRow,
  RunDetail,
  RunSummary,
  SubmissionRow,
  SkillListResult,
  SubmissionStage,
  TaskRow
} from './protocol'

const execFileAsync = promisify(execFile)

const PHASES = ['limitations', 'ideas', 'baseline', 'experimentation', 'ablation', 'drafting', 'integrity', 'completed']
const PROJECT_TAGS_KEY = 'projectTags'
const PROJECT_LAYOUT_KEY = 'projectLayout'
const PROJECT_SUBMISSIONS_KEY = 'projectSubmissions'
const SUBMISSION_STAGES: SubmissionStage[] = [
  'preparing',
  'drafted',
  'submitted',
  'under_review',
  'revision',
  'accepted',
  'published',
  'rejected'
]
const SUBMISSION_STAGE_LABELS: Record<SubmissionStage, string> = {
  preparing: '准备中',
  drafted: '初稿完成',
  submitted: '已投稿',
  under_review: '审稿中',
  revision: '修回',
  accepted: '已录用',
  published: '已发表',
  rejected: '被拒'
}
const DEFAULT_PERSONALIZATION: Personalization = { background: '', accent: '', cardOpacity: 1 }
const ALL_ROLES = [
  'limitation_extractor', 'limitation_verifier', 'idea_generator', 'novelty_checker',
  'baseline_coding', 'subset_coding', 'subset_critic', 'subset_engineering',
  'fullset_coding', 'fullset_critic', 'fullset_engineering', 'idea_evolver', 'selector',
  'ablation_planner', 'ablation_coding', 'ablation_critic', 'result_comparison',
  'initial_drafter', 'peer_reviewer', 'rebuttal_planner', 'rebuttal_coding',
  'paper_enhancer', 'meta_reviewer', 'validation_filter', 'reference_verifier',
  'code_auditor', 'score_verifier'
]
const FALLBACK_BASE_AGENTS = {
  default_agent: 'antigravity',
  role_agents: {
    baseline_coding: 'claude',
    subset_coding: 'claude',
    subset_engineering: 'claude',
    fullset_coding: 'claude',
    fullset_engineering: 'claude',
    ablation_coding: 'claude',
    rebuttal_coding: 'claude',
    validation_filter: 'claude',
    code_auditor: 'claude',
    score_verifier: 'claude',
    peer_reviewer: 'codex',
    meta_reviewer: 'codex',
    reference_verifier: 'codex'
  }
}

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

function samePath(a: unknown, b: unknown): boolean {
  if (typeof a !== 'string' || typeof b !== 'string' || !a.trim() || !b.trim()) return false
  const norm = (value: string) => {
    const resolved = path.resolve(value).replace(/\\/g, '/').replace(/\/+$/, '')
    return process.platform === 'win32' ? resolved.toLowerCase() : resolved
  }
  return norm(a) === norm(b)
}

function errorText(error: unknown): string {
  if (!error) return '未知错误'
  const anyErr = error as any
  return String(anyErr?.message || anyErr || '未知错误')
}

function detectPackageRoot(): string | null {
  try {
    const here = path.dirname(fileURLToPath(import.meta.url))
    // In a repo checkout the worker lives at <repo>/orca-plugin/research-copilot/src.
    const candidate = path.resolve(here, '..', '..', '..')
    if (fs.existsSync(path.join(candidate, 'research_copilot', '__init__.py'))) {
      return candidate
    }
  } catch {
    // ignore
  }
  return null
}

function researchEnv(name: string): string | undefined {
  return process.env[name] || process.env[name.replace('RESEARCH_COPILOT_', 'SCIENTIST_TWO_')]
}

function orcaBin(): string {
  const explicit = String(process.env.ORCA_CLI_COMMAND || '').trim()
  if (explicit) return explicit
  // The plugin worker runs inside Orca.exe. On Windows the bare command name
  // `orca` can resolve to the Orca.exe Electron app instead of the native CLI
  // launcher, so resolve the bundled CLI binary explicitly. Prefer orca.exe
  // (execFile cannot launch a .cmd shim without a shell on newer Node).
  const candidates: string[] = []
  try {
    const appDir = path.dirname(process.execPath)
    candidates.push(
      path.join(appDir, 'resources', 'bin', 'orca.exe'),
      path.join(appDir, 'bin', 'orca.exe'),
      path.join(appDir, 'resources', 'bin', 'orca.cmd')
    )
  } catch {
    // ignore
  }
  if (process.platform === 'win32') {
    const localAppData = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local')
    candidates.push(path.join(localAppData, 'Programs', 'orca', 'resources', 'bin', 'orca.exe'))
  }
  for (const candidate of candidates) {
    try {
      if (candidate && fs.existsSync(candidate)) return candidate
    } catch {
      // ignore
    }
  }
  return 'orca'
}

function orcaCliInvocation(args: string[]): { command: string; args: string[] } {
  const command = orcaBin()
  // Allow pointing ORCA_CLI_COMMAND at a JS script (used by tests and custom wrappers).
  if (/\.(?:c|m)?js$/i.test(command)) return { command: process.execPath, args: [command, ...args] }
  return { command, args }
}

async function safeHostCall(orca: OrcaWorkerApi, method: string, params?: unknown): Promise<any> {
  try {
    return await orca.host.call(method, params)
  } catch {
    return null
  }
}

// ---------------------------------------------------------------- global agents
function globalAgentsPath(): string {
  const explicit = researchEnv('RESEARCH_COPILOT_GLOBAL_AGENTS')
  if (explicit && explicit.trim()) return path.resolve(explicit.trim())
  return path.join(os.homedir(), '.researchcopilot', 'global-agents.json')
}

function normalizeOverrideMap(raw: unknown): Record<string, Record<string, any>> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {}
  const record = asRecord(raw)
  const source = record.agents && typeof record.agents === 'object' && !Array.isArray(record.agents)
    ? asRecord(record.agents)
    : record
  const out: Record<string, Record<string, any>> = {}
  for (const role of Object.keys(source)) {
    const value = source[role]
    let entry: Record<string, any> | null = null
    if (typeof value === 'string' && value.trim()) {
      entry = { agent: value.trim() }
    } else if (value && typeof value === 'object' && !Array.isArray(value)) {
      const cleaned: Record<string, any> = {}
      for (const key of ['agent', 'model', 'effort']) {
        const field = (value as any)[key]
        if (field !== undefined && field !== null && field !== '') cleaned[key] = field
      }
      if (Object.keys(cleaned).length) entry = cleaned
    }
    if (entry) out[role] = entry
  }
  return out
}

type AgentCard = { id: string; agent: string; model: string; effort?: string; label?: string }

function normalizeAgentCards(raw: unknown): AgentCard[] {
  if (!Array.isArray(raw)) return []
  const out: AgentCard[] = []
  const seenIds = new Set<string>()
  for (let index = 0; index < raw.length; index++) {
    const item = raw[index]
    if (!item || typeof item !== 'object') continue
    const agent = String((item as any).agent || '').trim()
    if (!agent) continue
    const model = String((item as any).model || '').trim()
    let id = String((item as any).id || '').trim()
    if (!id) id = `card:${agent}:${index}`
    if (seenIds.has(id)) id = `${id}:${index}`
    seenIds.add(id)
    const effort = String((item as any).effort || '').trim()
    const card: AgentCard = { id, agent, model }
    if (effort) card.effort = effort
    if (typeof (item as any).label === 'string' && (item as any).label.trim()) card.label = (item as any).label.trim()
    out.push(card)
  }
  return out
}

function readGlobalAgentOverrides(): Record<string, Record<string, any>> {
  return normalizeOverrideMap(readJsonFile(globalAgentsPath()))
}

function readGlobalAgentCards(): AgentCard[] {
  const raw = asRecord(readJsonFile(globalAgentsPath()))
  const cards = raw.agent_cards !== undefined ? raw.agent_cards : raw.model_cards
  return normalizeAgentCards(cards)
}

function writeGlobalPayload(overrides: Record<string, Record<string, any>>, agentCards: AgentCard[]): void {
  const target = globalAgentsPath()
  fs.mkdirSync(path.dirname(target), { recursive: true })
  const payload: Record<string, any> = {
    version: 1,
    updated_at: new Date().toISOString(),
    agents: overrides,
    agent_cards: normalizeAgentCards(agentCards)
  }
  const tmp = `${target}.${process.pid}.${Date.now()}.tmp`
  fs.writeFileSync(tmp, JSON.stringify(payload, null, 2) + '\n', 'utf-8')
  fs.renameSync(tmp, target)
}

function writeGlobalAgentOverrides(overrides: Record<string, Record<string, any>>): void {
  writeGlobalPayload(overrides, readGlobalAgentCards())
}

function writeGlobalAgentCards(agentCards: AgentCard[]): void {
  writeGlobalPayload(readGlobalAgentOverrides(), agentCards)
}

function baseAgentMap(): Record<string, { agent: string }> {
  let defaultAgent = FALLBACK_BASE_AGENTS.default_agent
  let roleAgents: Record<string, any> = { ...FALLBACK_BASE_AGENTS.role_agents }
  const pkgRoot = detectPackageRoot()
  if (pkgRoot) {
    const problem = asRecord(readJsonFile(path.join(pkgRoot, 'examples', 'bandits_fvtg_cp', 'problem.json')))
    if (typeof problem.default_agent === 'string' && problem.default_agent.trim()) {
      defaultAgent = problem.default_agent.trim()
    }
    if (problem.role_agents && typeof problem.role_agents === 'object' && !Array.isArray(problem.role_agents)) {
      roleAgents = asRecord(problem.role_agents)
    }
  }
  const out: Record<string, { agent: string }> = {}
  for (const role of ALL_ROLES) {
    const configured = roleAgents[role] !== undefined ? roleAgents[role] : roleAgents['*']
    let agent = defaultAgent
    if (typeof configured === 'string' && configured.trim()) agent = configured.trim()
    else if (configured && typeof configured === 'object' && typeof (configured as any).agent === 'string') {
      agent = String((configured as any).agent)
    }
    out[role] = { agent }
  }
  return out
}

function mergeAgentEntry(base: unknown, globalEntry: unknown, projectEntry: unknown): Record<string, any> {
  const out: Record<string, any> = {}
  for (const source of [base, globalEntry, projectEntry]) {
    const rec = asRecord(source)
    const cleaned: Record<string, any> = {}
    for (const key of ['agent', 'model', 'effort']) {
      const value = rec[key]
      if (value !== undefined && value !== null && value !== '') cleaned[key] = value
    }
    if (!Object.keys(cleaned).length) continue
    // A model belongs to one Agent; switching Agent without a new model must
    // not keep a stale model/effort from the previous Agent.
    if (cleaned.agent && out.agent && cleaned.agent !== out.agent) {
      delete out.model
      delete out.effort
    }
    Object.assign(out, cleaned)
  }
  return out
}

function effectiveGlobalAgents(): Record<string, Record<string, any>> {
  const base = baseAgentMap()
  const overrides = readGlobalAgentOverrides()
  const roles = ALL_ROLES.slice()
  for (const role of Object.keys(overrides)) {
    if (!roles.includes(role)) roles.push(role)
  }
  const out: Record<string, Record<string, any>> = {}
  for (const role of roles) {
    const entry = mergeAgentEntry(base[role], overrides[role], {})
    if (!entry.agent) entry.agent = FALLBACK_BASE_AGENTS.default_agent
    out[role] = entry
  }
  return out
}

function effectiveRunAgents(configAgents: unknown, configOverrides: unknown): Record<string, Record<string, any>> {
  const base = asRecord(configAgents)
  const globalOverrides = readGlobalAgentOverrides()
  const projectOverrides = normalizeOverrideMap(configOverrides)
  const fallback = baseAgentMap()
  const roles = ALL_ROLES.slice()
  for (const role of [...Object.keys(base), ...Object.keys(globalOverrides), ...Object.keys(projectOverrides)]) {
    if (!roles.includes(role)) roles.push(role)
  }
  const out: Record<string, Record<string, any>> = {}
  for (const role of roles) {
    const entry = mergeAgentEntry(base[role] || fallback[role], globalOverrides[role], projectOverrides[role])
    if (!entry.agent) entry.agent = (fallback[role] && fallback[role].agent) || FALLBACK_BASE_AGENTS.default_agent
    out[role] = entry
  }
  return out
}

// ---------------------------------------------------------------- Orca projects
function projectKeyOf(project: Record<string, any>): string {
  const hostId = project.hostId === undefined || project.hostId === null ? 'local' : String(project.hostId)
  return `${hostId}::${String(project.id || project.path || '')}`
}

async function readProjectTags(orca: OrcaWorkerApi): Promise<Record<string, string>> {
  const res = await safeHostCall(orca, 'storage.get', { key: PROJECT_TAGS_KEY })
  const raw = res && typeof res === 'object' && 'value' in res ? asRecord(res).value : res
  const map = asRecord(raw)
  const out: Record<string, string> = {}
  for (const key of Object.keys(map)) {
    const value = map[key]
    if (value === 'research' || value === 'other') out[key] = value
  }
  return out
}

async function writeProjectTags(orca: OrcaWorkerApi, tags: Record<string, string>): Promise<void> {
  await orca.host.call('storage.set', { key: PROJECT_TAGS_KEY, value: tags })
}

const PROJECT_AGENT_CARDS_KEY = 'projectAgentCards'

async function readProjectAgentCards(orca: OrcaWorkerApi): Promise<Record<string, AgentCard[]>> {
  let rawValue: any = null
  const res = await safeHostCall(orca, 'storage.get', { key: PROJECT_AGENT_CARDS_KEY })
  rawValue = res && typeof res === 'object' && 'value' in res ? asRecord(res).value : res
  if (!rawValue) {
    const legacy = await safeHostCall(orca, 'storage.get', { key: 'projectModelCards' })
    rawValue = legacy && typeof legacy === 'object' && 'value' in legacy ? asRecord(legacy).value : legacy
  }
  const map = asRecord(rawValue)
  const out: Record<string, AgentCard[]> = {}
  for (const key of Object.keys(map)) {
    const cards = normalizeAgentCards(map[key])
    if (cards.length) out[key] = cards
  }
  return out
}

async function writeProjectAgentCards(orca: OrcaWorkerApi, map: Record<string, AgentCard[]>): Promise<void> {
  await orca.host.call('storage.set', { key: PROJECT_AGENT_CARDS_KEY, value: map })
}

// ---------------------------------------------------------- project card layout
function normalizeKeyArray(raw: unknown): string[] {
  if (!Array.isArray(raw)) return []
  const out: string[] = []
  for (const item of raw) {
    if (typeof item === 'string' && item.trim() && !out.includes(item)) out.push(item)
  }
  return out
}

type ProjectLayout = {
  order: string[]
  pinned: Record<string, string[]>
  groups: ProjectGroup[]
  memberships: Record<string, string>
  archived: string[]
}

const RESERVED_GROUP_IDS = new Set(['running', 'ungrouped'])
const MAX_GROUP_NAME_LENGTH = 30

async function readProjectLayout(orca: OrcaWorkerApi): Promise<ProjectLayout> {
  const res = await safeHostCall(orca, 'storage.get', { key: PROJECT_LAYOUT_KEY })
  const raw = res && typeof res === 'object' && 'value' in res ? asRecord(res).value : res
  const rec = asRecord(raw)
  const groups: ProjectGroup[] = []
  if (Array.isArray(rec.groups)) {
    for (const item of rec.groups) {
      const g = asRecord(item)
      const id = String(g.id ?? '').trim()
      const name = String(g.name ?? '').trim()
      if (!id || !name || RESERVED_GROUP_IDS.has(id) || groups.some((x) => x.id === id)) continue
      groups.push({ id, name })
    }
  }
  const groupIds = new Set(groups.map((g) => g.id))
  let pinned: Record<string, string[]> = {}
  if (Array.isArray(rec.pinned)) {
    // Legacy layout shape: a single pinned list; keep it in the ungrouped bucket.
    const legacy = normalizeKeyArray(rec.pinned)
    if (legacy.length) pinned.ungrouped = legacy
  } else {
    for (const [gid, value] of Object.entries(asRecord(rec.pinned))) {
      const keys = normalizeKeyArray(value)
      if (keys.length && String(gid).trim()) pinned[String(gid).trim()] = keys
    }
  }
  const memberships: Record<string, string> = {}
  for (const [projectKey, value] of Object.entries(asRecord(rec.memberships))) {
    const gid = typeof value === 'string' ? value.trim() : ''
    if (projectKey.trim() && groupIds.has(gid)) memberships[projectKey.trim()] = gid
  }
  return {
    order: normalizeKeyArray(rec.order),
    pinned,
    groups,
    memberships,
    archived: normalizeKeyArray(rec.archived)
  }
}

async function writeProjectLayout(orca: OrcaWorkerApi, layout: ProjectLayout): Promise<void> {
  await orca.host.call('storage.set', {
    key: PROJECT_LAYOUT_KEY,
    value: {
      order: layout.order,
      pinned: layout.pinned,
      groups: layout.groups,
      memberships: layout.memberships,
      archived: layout.archived
    }
  })
}

function normalizePinnedMap(raw: unknown): Record<string, string[]> | null {
  if (Array.isArray(raw)) {
    const legacy = normalizeKeyArray(raw)
    return legacy.length ? { ungrouped: legacy } : {}
  }
  if (!raw || typeof raw !== 'object') return null
  const out: Record<string, string[]> = {}
  for (const [gid, value] of Object.entries(asRecord(raw))) {
    const id = String(gid).trim()
    if (!id) continue
    const keys = normalizeKeyArray(value)
    if (keys.length) out[id] = keys
  }
  return out
}

function validateGroups(raw: unknown): { ok: true; groups: ProjectGroup[] } | { ok: false; message: string } {
  if (!Array.isArray(raw)) return { ok: false, message: '无效的分组数据' }
  const groups: ProjectGroup[] = []
  const seenIds = new Set<string>()
  const seenNames = new Set<string>()
  for (const item of raw) {
    const g = asRecord(item)
    const id = String(g.id ?? '').trim()
    const name = String(g.name ?? '').trim()
    if (!id || !/^[A-Za-z0-9_-]{1,64}$/.test(id) || RESERVED_GROUP_IDS.has(id)) {
      return { ok: false, message: '无效的分组标识' }
    }
    if (!name) return { ok: false, message: '分组名称不能为空' }
    if (name.length > MAX_GROUP_NAME_LENGTH) {
      return { ok: false, message: `分组名称过长（最多 ${MAX_GROUP_NAME_LENGTH} 个字符）` }
    }
    if (seenIds.has(id)) return { ok: false, message: '分组标识重复' }
    const lower = name.toLowerCase()
    if (seenNames.has(lower)) return { ok: false, message: '分组名称已存在' }
    seenIds.add(id)
    seenNames.add(lower)
    groups.push({ id, name })
  }
  return { ok: true, groups }
}

async function pickFolderViaSystem(title: string, defaultPath: string): Promise<{ picked: boolean; path?: string; message?: string }> {
  const safeTitle = title.trim() || '选择文件夹'
  const safeDefault = defaultPath.trim()
  if (process.platform === 'win32') {
    const script = [
      "$ErrorActionPreference = 'Stop'",
      'Add-Type -AssemblyName System.Windows.Forms',
      'Add-Type -AssemblyName System.Drawing',
      '[Console]::OutputEncoding = [System.Text.Encoding]::UTF8',
      '$owner = New-Object System.Windows.Forms.Form',
      '$owner.TopMost = $true',
      '$owner.ShowInTaskbar = $false',
      "$owner.FormBorderStyle = 'None'",
      "$owner.StartPosition = 'CenterScreen'",
      '$owner.Opacity = 0',
      '$owner.Size = New-Object System.Drawing.Size(1, 1)',
      '$owner.Show()',
      '[System.Windows.Forms.Application]::DoEvents()',
      '$dlg = New-Object System.Windows.Forms.FolderBrowserDialog',
      '$title = $env:RC_PICK_TITLE',
      "if ([string]::IsNullOrWhiteSpace($title)) { $title = '选择文件夹' }",
      '$dlg.Description = $title',
      '$dlg.ShowNewFolderButton = $true',
      '$def = $env:RC_PICK_DEFAULT',
      "if (-not [string]::IsNullOrWhiteSpace($def) -and (Test-Path -LiteralPath $def)) { $dlg.SelectedPath = (Resolve-Path -LiteralPath $def).Path }",
      '$result = $dlg.ShowDialog($owner)',
      "$selected = ''",
      "if ($result -eq [System.Windows.Forms.DialogResult]::OK) { $selected = $dlg.SelectedPath }",
      '$owner.Close()',
      '$owner.Dispose()',
      "if (-not [string]::IsNullOrEmpty($selected)) { [Console]::Out.WriteLine($selected) }"
    ].join('\n')
    const encoded = Buffer.from(script, 'utf16le').toString('base64')
    try {
      const { stdout } = await execFileAsync(
        'powershell.exe',
        ['-NoProfile', '-STA', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded],
        {
          env: { ...process.env, RC_PICK_TITLE: safeTitle, RC_PICK_DEFAULT: safeDefault },
          timeout: 115000,
          maxBuffer: 1024 * 1024,
          windowsHide: true
        }
      )
      const picked = String(stdout || '')
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter(Boolean)
        .pop()
      if (!picked) return { picked: false }
      return { picked: true, path: picked }
    } catch (error: any) {
      if (error?.killed || /timed out/i.test(String(error?.message || ''))) {
        return { picked: false, message: '选择文件夹超时' }
      }
      const detail = String(error?.stderr || error?.message || error).trim().slice(0, 300)
      return { picked: false, message: `无法打开系统文件夹选择器：${detail}` }
    }
  }
  if (process.platform === 'darwin') {
    const script = [
      'set titleText to system attribute "RC_PICK_TITLE"',
      'if titleText is "" then set titleText to "选择文件夹"',
      'set defaultPath to system attribute "RC_PICK_DEFAULT"',
      'try',
      '  if defaultPath is not "" then',
      '    set chosen to choose folder with prompt titleText default location (POSIX file defaultPath)',
      '  else',
      '    set chosen to choose folder with prompt titleText',
      '  end if',
      '  return POSIX path of chosen',
      'on error number -128',
      '  return ""',
      'end try'
    ].join('\n')
    try {
      const { stdout } = await execFileAsync('osascript', ['-e', script], {
        env: { ...process.env, RC_PICK_TITLE: safeTitle, RC_PICK_DEFAULT: safeDefault },
        timeout: 115000,
        maxBuffer: 1024 * 1024
      })
      const picked = String(stdout || '').trim()
      return picked ? { picked: true, path: picked.replace(/\/+$/, '') || '/' } : { picked: false }
    } catch (error: any) {
      return { picked: false, message: `无法打开系统文件夹选择器：${String(error?.message || error).trim().slice(0, 300)}` }
    }
  }
  const attempts: Array<[string, string[]]> = [
    ['zenity', ['--file-selection', '--directory', `--title=${safeTitle}`, ...(safeDefault ? [`--filename=${safeDefault.replace(/\/?$/, '/')}`] : [])]],
    ['kdialog', ['--getexistingdirectory', safeDefault || os.homedir(), '--title', safeTitle]]
  ]
  let lastError = '未找到可用的系统文件夹选择器'
  for (const [command, args] of attempts) {
    try {
      const { stdout } = await execFileAsync(command, args, { timeout: 115000, maxBuffer: 1024 * 1024 })
      const picked = String(stdout || '').trim()
      if (picked) return { picked: true, path: picked }
      return { picked: false }
    } catch (error: any) {
      if (error?.code === 'ENOENT') {
        lastError = '未找到可用的系统文件夹选择器（zenity / kdialog）'
        continue
      }
      if (error?.code === 1) return { picked: false }
      lastError = String(error?.message || error).trim().slice(0, 300)
    }
  }
  return { picked: false, message: `无法打开系统文件夹选择器：${lastError}` }
}

// ------------------------------------------------------- submission lifecycle
function normalizeSubmissionRow(projectKey: string, raw: unknown): SubmissionRow | null {
  const rec = asRecord(raw)
  const stage = typeof rec.stage === 'string' && (SUBMISSION_STAGES as string[]).includes(rec.stage)
    ? (rec.stage as SubmissionStage)
    : null
  if (!stage) return null
  const history = Array.isArray(rec.history)
    ? rec.history
        .map((entry: any) => asRecord(entry))
        .filter((entry: any) => typeof entry.ts === 'string' && (SUBMISSION_STAGES as string[]).includes(entry.stage))
        .map((entry: any) => ({ ts: String(entry.ts), stage: entry.stage as SubmissionStage }))
        .slice(-30)
    : []
  const row: SubmissionRow = {
    projectKey,
    stage,
    venue: typeof rec.venue === 'string' ? rec.venue : '',
    title: typeof rec.title === 'string' ? rec.title : '',
    note: typeof rec.note === 'string' ? rec.note : '',
    updated_at: typeof rec.updated_at === 'string' && rec.updated_at ? rec.updated_at : new Date().toISOString(),
    history
  }
  if (typeof rec.created_at === 'string' && rec.created_at) row.created_at = rec.created_at
  return row
}

async function readProjectSubmissions(orca: OrcaWorkerApi): Promise<Record<string, SubmissionRow>> {
  const res = await safeHostCall(orca, 'storage.get', { key: PROJECT_SUBMISSIONS_KEY })
  const raw = res && typeof res === 'object' && 'value' in res ? asRecord(res).value : res
  const map = asRecord(raw)
  const out: Record<string, SubmissionRow> = {}
  for (const key of Object.keys(map)) {
    const row = normalizeSubmissionRow(key, map[key])
    if (row) out[key] = row
  }
  return out
}

async function writeProjectSubmissions(orca: OrcaWorkerApi, rows: Record<string, SubmissionRow>): Promise<void> {
  await orca.host.call('storage.set', { key: PROJECT_SUBMISSIONS_KEY, value: rows })
}

// ------------------------------------------------------------ personalization
function personalizationPath(): string {
  const explicit = researchEnv('RESEARCH_COPILOT_PERSONALIZATION')
  if (explicit && explicit.trim()) return path.resolve(explicit.trim())
  return path.join(os.homedir(), '.researchcopilot', 'personalization.json')
}

function normalizeHexColor(value: unknown): string {
  if (typeof value !== 'string') return ''
  const trimmed = value.trim()
  if (!trimmed) return ''
  return /^#[0-9a-fA-F]{6}$/.test(trimmed) ? trimmed.toLowerCase() : ''
}

function normalizePersonalization(raw: unknown): Personalization {
  const rec = asRecord(raw)
  const inner = rec.personalization && typeof rec.personalization === 'object' ? asRecord(rec.personalization) : rec
  let cardOpacity = 1
  if (typeof inner.cardOpacity === 'number' && Number.isFinite(inner.cardOpacity)) {
    cardOpacity = Math.min(1, Math.max(0.45, inner.cardOpacity))
  }
  return {
    background: normalizeHexColor(inner.background),
    accent: normalizeHexColor(inner.accent),
    cardOpacity
  }
}

function readPersonalization(): Personalization {
  return normalizePersonalization(readJsonFile(personalizationPath()))
}

function writePersonalization(personalization: Personalization): void {
  const target = personalizationPath()
  fs.mkdirSync(path.dirname(target), { recursive: true })
  const payload = {
    version: 1,
    updated_at: new Date().toISOString(),
    personalization
  }
  const tmp = `${target}.${process.pid}.${Date.now()}.tmp`
  fs.writeFileSync(tmp, JSON.stringify(payload, null, 2) + '\n', 'utf-8')
  fs.renameSync(tmp, target)
}

async function fetchProjectsAndWorkspaces(orca: OrcaWorkerApi): Promise<{ projects: Record<string, any>[]; workspaces: Record<string, any>[] }> {
  const projectRes = await safeHostCall(orca, 'project.list', {})
  const workspaceRes = await safeHostCall(orca, 'workspace.list', {})
  const projectsRaw = Array.isArray(asRecord(projectRes).projects) ? asRecord(projectRes).projects : []
  const workspaces = Array.isArray(asRecord(workspaceRes).workspaces)
    ? asRecord(workspaceRes).workspaces.map((w: any) => asRecord(w))
    : []
  const projects: Record<string, any>[] = projectsRaw.map((p: any) => asRecord(p))
  if (!projects.length) {
    // Fallback for hosts without project.list: derive distinct projects from workspaces.
    const seen = new Map<string, Record<string, any>>()
    for (const ws of workspaces) {
      const id = String(ws.projectId || ws.project || ws.path || '')
      if (!id || seen.has(id)) continue
      const wsPath = String(ws.path || '')
      seen.set(id, {
        id,
        name: String(ws.project || ws.name || (wsPath ? path.basename(wsPath) : id)),
        kind: ws.kind === 'folder' ? 'folder' : 'git',
        hostId: ws.hostId ?? null,
        path: wsPath,
        hidden: false
      })
    }
    projects.push(...seen.values())
  }
  return { projects, workspaces }
}

function workspacesForProject(project: Record<string, any>, workspaces: Record<string, any>[]): Record<string, any>[] {
  const projectId = String(project.id || '')
  const hostId = project.hostId === undefined || project.hostId === null ? null : String(project.hostId)
  let matched = workspaces.filter((ws) => String(ws.projectId || '') === projectId)
  if (hostId) {
    const sameHost = matched.filter((ws) => !ws.hostId || String(ws.hostId) === hostId)
    if (sameHost.length) matched = sameHost
  }
  if (!matched.length) {
    matched = workspaces.filter((ws) => samePath(ws.path, project.path))
  }
  return matched
}

function pickWorkspaceForProject(project: Record<string, any>, workspaces: Record<string, any>[]): Record<string, any> | null {
  const matched = workspacesForProject(project, workspaces)
  if (!matched.length) return null
  const exact = matched.find((ws) => samePath(ws.path, project.path))
  if (exact) return exact
  const main = matched.find((ws) => ws.name === 'main' || ws.name === 'master')
  if (main) return main
  return matched[0]
}

async function resolveFocusedContext(orca: OrcaWorkerApi): Promise<{
  projectPath: string | null
  workspaceId: string | null
  projectName: string | null
  projectId: string | null
  hostId: string | null
  projectKey: string | null
}> {
  const context = asRecord(await safeHostCall(orca, 'workspace.readContext', {}))
  const listedRes = await safeHostCall(orca, 'workspace.list', {})
  const workspaces: Array<Record<string, any>> = Array.isArray(asRecord(listedRes).workspaces)
    ? asRecord(listedRes).workspaces.map((w: any) => asRecord(w))
    : []
  const focusedId = context.workspaceId || context.id || null
  let chosen = focusedId ? workspaces.find((w) => w.id === focusedId) : undefined
  if (!chosen) {
    chosen = workspaces.find((w) => typeof w.path === 'string' && existingDir(path.join(w.path, '.research')))
  }
  if (!chosen) {
    chosen = workspaces.find((w) =>
      typeof w.path === 'string' &&
      (fs.existsSync(path.join(w.path, 'problem.json')) || fs.existsSync(path.join(w.path, 'examples')))
    )
  }
  if (!chosen) chosen = workspaces[0]
  const projectPath = chosen && typeof chosen.path === 'string' ? path.resolve(chosen.path) : null
  const workspaceId = (chosen && chosen.id) || focusedId || null
  let projectName: string | null = chosen && typeof chosen.project === 'string' ? chosen.project : null
  let projectId: string | null = chosen && chosen.projectId ? String(chosen.projectId) : null
  let hostId: string | null = chosen && chosen.hostId !== undefined && chosen.hostId !== null ? String(chosen.hostId) : null
  if (projectId) {
    const projectRes = await safeHostCall(orca, 'project.list', {})
    const projects = Array.isArray(asRecord(projectRes).projects) ? asRecord(projectRes).projects : []
    const match = projects
      .map((p: any) => asRecord(p))
      .find((p: any) => String(p.id || '') === projectId && (!hostId || !p.hostId || String(p.hostId) === hostId))
    if (match) {
      if (typeof match.name === 'string' && match.name.trim()) projectName = match.name
      if (match.hostId !== undefined && match.hostId !== null) hostId = String(match.hostId)
    }
  }
  if (!projectName) projectName = chosen && chosen.name ? String(chosen.name) : context.displayName ? String(context.displayName) : null
  if (!projectName && projectPath) projectName = path.basename(projectPath)
  const projectKey = projectId ? `${hostId || 'local'}::${projectId}` : null
  return { projectPath, workspaceId, projectName, projectId, hostId, projectKey }
}

function copyDirRecursive(src: string, dest: string): void {
  fs.mkdirSync(dest, { recursive: true })
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    if (entry.name === '__pycache__' || entry.name === '.git' || entry.name === '.research' || entry.name === 'node_modules') continue
    const from = path.join(src, entry.name)
    const to = path.join(dest, entry.name)
    if (entry.isDirectory()) copyDirRecursive(from, to)
    else if (entry.isFile()) fs.copyFileSync(from, to)
  }
}

// ---------------------------------------------------------------- CLI / runs
async function cliSettings(orca: OrcaWorkerApi): Promise<{ python: string; module: string }> {
  let settings: Record<string, any> = {}
  try {
    const res: any = await orca.host.call('settings.get', {})
    settings = asRecord(res).settings || asRecord(res)
  } catch {
    settings = {}
  }
  const python = researchEnv('RESEARCH_COPILOT_PYTHON') || String(settings.pythonCommand || 'python')
  const module = String(settings.cliModule || 'research_copilot')
  return { python, module }
}

function commandBinary(raw: string): string {
  // Build a shell-safe executable token for the terminal command. A plain
  // command like `python` or `py -3` must stay unquoted (PowerShell parses a
  // leading quoted string as a value, causing `Unexpected token '-m'`).
  let text = String(raw || '').trim() || 'python'
  if (
    text.length >= 2 &&
    ((text.startsWith('"') && text.endsWith('"')) || (text.startsWith("'") && text.endsWith("'")))
  ) {
    text = text.slice(1, -1).trim() || 'python'
  }
  const looksLikePath = /[\\/]/.test(text)
  if (!looksLikePath || !/\s/.test(text)) return text
  if (process.platform === 'win32') {
    // Orca's Windows terminals use PowerShell; quoted executable paths need
    // the call operator.
    return `& "${text.replace(/"/g, '`"')}"`
  }
  return `'${text.replace(/'/g, `'\\''`)}'`
}

function pluginSkillPool(): string | undefined {
  try {
    const candidate = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'skills')
    return fs.statSync(path.join(candidate, 'index.json')).isFile() ? candidate : undefined
  } catch {
    return undefined
  }
}

function cliEnv(projectPath: string, pkgRoot: string | null): NodeJS.ProcessEnv {
  // Prefer the bundled/development ResearchCopilot package over a possibly older
  // copy that a user project may have copied into its own root. `python -m`
  // puts cwd first on sys.path, so runCli also runs from pkgRoot when present.
  const roots: string[] = []
  if (pkgRoot) roots.push(pkgRoot)
  if (projectPath && projectPath !== pkgRoot) roots.push(projectPath)
  const existing = process.env.PYTHONPATH || ''
  const skillPool = researchEnv('RESEARCH_COPILOT_SKILL_POOL') || pluginSkillPool()
  return {
    ...process.env,
    ...(skillPool ? { RESEARCH_COPILOT_SKILL_POOL: skillPool } : {}),
    RESEARCH_COPILOT_RESEARCH_ROOT: path.join(projectPath, '.research'),
    PYTHONIOENCODING: 'utf-8',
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
  const pkgRoot = detectPackageRoot()
  // Run from the package root so `python -m research_copilot` always loads this
  // plugin's ResearchCopilot package instead of a stale in-project copy (which
  // would reject newer CLI flags such as --effort / --clear-model).
  const cwd = pkgRoot || projectPath
  try {
    const { stdout, stderr } = await execFileAsync(python, ['-m', module, ...args], {
      cwd,
      env: cliEnv(projectPath, pkgRoot),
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

async function skillLibrary(
  orca: OrcaWorkerApi, action: 'list' | 'save' | 'set-enabled' | 'remove' | 'restore', request?: unknown
): Promise<SkillListResult> {
  let temp: string | undefined
  try {
    const args = ['skill-library', action]
    if (action !== 'list') {
      const payload = JSON.stringify(request)
      if (!payload || Buffer.byteLength(payload, 'utf-8') > 128 * 1024) {
        return { ok: false, message: '技能内容过大或请求无效' }
      }
      temp = fs.mkdtempSync(path.join(os.tmpdir(), 'researchcopilot-skills-'))
      const requestFile = path.join(temp, 'request.json')
      fs.writeFileSync(requestFile, payload, { encoding: 'utf-8', mode: 0o600 })
      args.push('--request', requestFile)
    }
    const root = detectPackageRoot() || (await requireProject(orca)).projectPath || os.homedir()
    const result = await runCli(orca, root, args)
    if (result.stdout.trim()) {
      const data = JSON.parse(result.stdout)
      if (data.ok === true && result.ok && Array.isArray(data.skills)) return data
      if (data.ok === false && typeof data.message === 'string') return data
    }
    return { ok: false, message: result.stderr.trim().slice(0, 240) || '无法读取或保存技能库' }
  } catch (error) {
    return { ok: false, message: errorText(error) }
  } finally {
    if (temp) fs.rmSync(temp, { recursive: true, force: true })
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

function describeProblem(projectPath: string, full: string): ProblemInfo {
  const data = asRecord(readJsonFile(full))
  const rawTitle = typeof data.title === 'string' ? data.title.trim() : ''
  const rawQuestion = typeof data.research_question === 'string' ? data.research_question.trim() : ''
  return {
    id: String(data.id || path.basename(path.dirname(full))),
    title: String(data.title || data.id || path.basename(full)),
    path: full,
    relative: path.relative(projectPath, full).split(path.sep).join('/'),
    ready: Boolean(rawTitle && rawQuestion)
  }
}

function listProblemsFromDisk(projectPath: string): ProblemInfo[] {
  const out: ProblemInfo[] = []
  const seen = new Set<string>()
  const addProblem = (full: string) => {
    const key = path.resolve(full)
    if (seen.has(key)) return
    seen.add(key)
    out.push(describeProblem(projectPath, full))
  }
  // User projects keep their problem pack at the project root:
  // ./problem.json and ./problem.md. The ResearchCopilot development repo
  // (and older projects) may also keep packs under examples/ or problems/.
  const rootProblem = path.join(projectPath, 'problem.json')
  if (fs.existsSync(rootProblem)) addProblem(rootProblem)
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
        if (entry.name === 'node_modules' || entry.name === '.git' || entry.name === '__pycache__' || entry.name === '.research') continue
        visit(full, depth + 1)
      } else if (entry.isFile() && entry.name === 'problem.json') {
        addProblem(full)
      }
    }
  }
  for (const root of searchRoots) {
    if (existingDir(root)) visit(root, 0)
  }
  out.sort((a, b) => a.title.localeCompare(b.title))
  return out
}

function problemDefaults(): { defaultAgent: string; roleAgents: Record<string, string> } {
  const base = baseAgentMap()
  let defaultAgent = FALLBACK_BASE_AGENTS.default_agent
  const pkgRoot = detectPackageRoot()
  if (pkgRoot) {
    const sample = asRecord(readJsonFile(path.join(pkgRoot, 'examples', 'bandits_fvtg_cp', 'problem.json')))
    if (typeof sample.default_agent === 'string' && sample.default_agent.trim()) defaultAgent = sample.default_agent.trim()
  }
  const roleAgents: Record<string, string> = {}
  for (const role of ALL_ROLES) {
    const agent = base[role] && base[role].agent
    if (agent && agent !== defaultAgent) roleAgents[role] = agent
  }
  return { defaultAgent, roleAgents }
}

function ensureWorkspaceScaffold(projectPath: string): string[] {
  const initialized: string[] = []
  const pkgRoot = detectPackageRoot()
  if (pkgRoot && !samePath(pkgRoot, projectPath)) {
    const pkgSrc = path.join(pkgRoot, 'research_copilot')
    const pkgDest = path.join(projectPath, 'research_copilot')
    if (existingDir(pkgSrc) && !existingDir(pkgDest)) {
      copyDirRecursive(pkgSrc, pkgDest)
      initialized.push('research_copilot/')
    }
    const promptsSrc = path.join(pkgRoot, 'prompts')
    const promptsDest = path.join(projectPath, 'prompts')
    if (existingDir(promptsSrc) && !existingDir(promptsDest)) {
      copyDirRecursive(promptsSrc, promptsDest)
      initialized.push('prompts/')
    }
  }
  return initialized
}

function buildEmptyProblemMarkdown(): string {
  return [
    '# （待填写）研究问题标题',
    '',
    '> 这是一个空问题包模板。请与 Agent 对话，由 Agent 根据用户的想法补全 `problem.json` 和本文件。',
    '',
    '## Agent 填写指引',
    '',
    '请先阅读 `problem.json` 与本文，然后立即主动向用户提问（不要等待用户先输入），通过对话澄清以下内容，并把结果直接写回 `problem.json`（保持 JSON 合法）：',
    '',
    '1. `title`：简洁的研究标题',
    '2. `domain`：研究领域',
    '3. `research_question`：具体、可检验的研究问题',
    '4. `baseline`：基线方法（`method`、`paper_title`、`authors`、`year`、`venue`、`repository`、`entrypoint`、`notes`）',
    '5. `benchmarks`：基准协议、数据与评测入口',
    '6. `metrics`：评价指标列表（字符串数组）',
    '7. `constraints`：约束条件列表（字符串数组）',
    '8. `deliverables` 与 `acceptance`：交付物与验收标准',
    '9. `role_agents`、`role_models`、`budgets`：按需调整角色代理与预算',
    '',
    '补全至少非空的 `title` 与 `research_question` 后，ResearchCopilot 侧边栏会自动出现“开始研究运行”。',
    '',
    '## Research question',
    '',
    '（待填写）',
    '',
    '## Baseline',
    '',
    '（待填写）',
    '',
    '## Benchmarks',
    '',
    '（待填写）',
    '',
    '## Metrics',
    '',
    '（待填写）',
    '',
    '## Constraints',
    '',
    '（待填写）',
    '',
    '## Deliverables',
    '',
    '（待填写）',
    '',
    'See the bundled Bandits (FVTG-CP) example pack for a complete reference.',
    ''
  ].join('\n')
}

function isDevRepoProject(projectPath: string): boolean {
  const pkgRoot = detectPackageRoot()
  return Boolean(pkgRoot && samePath(pkgRoot, projectPath))
}

function seedExampleProblemPack(projectPath: string): { ok: boolean; message: string; problemFile?: string } {
  const pkgRoot = detectPackageRoot()
  const exampleSrc = pkgRoot ? path.join(pkgRoot, 'examples', 'bandits_fvtg_cp') : ''
  if (!exampleSrc || !fs.existsSync(path.join(exampleSrc, 'problem.json'))) {
    return { ok: false, message: '未找到内置示例问题包（examples/bandits_fvtg_cp）' }
  }
  if (isDevRepoProject(projectPath)) {
    // The ResearchCopilot development repo keeps example packs under examples/.
    const destDir = path.join(projectPath, 'examples', 'bandits_fvtg_cp')
    const destFile = path.join(destDir, 'problem.json')
    const existed = fs.existsSync(destFile)
    if (!existed) copyDirRecursive(exampleSrc, destDir)
    return {
      ok: true,
      message: existed ? '示例问题包已存在于项目中，已刷新问题包列表' : '已复制示例问题包并初始化工作区',
      problemFile: destFile
    }
  }
  // User projects keep ./problem.json and ./problem.md at the project root; the
  // example's supporting benchmark/adapter files stay under examples/ so the
  // paths referenced inside problem.json keep working.
  const rootProblem = path.join(projectPath, 'problem.json')
  const rootMarkdown = path.join(projectPath, 'problem.md')
  if (fs.existsSync(rootProblem)) {
    return {
      ok: false,
      message: '项目根目录已存在 problem.json，无法复制示例问题包；请先移除或重命名现有问题包',
      problemFile: rootProblem
    }
  }
  const examplesDir = path.join(projectPath, 'examples')
  const supportDir = path.join(examplesDir, 'bandits_fvtg_cp')
  copyDirRecursive(exampleSrc, supportDir)
  const examplesInit = path.join(examplesDir, '__init__.py')
  if (!fs.existsSync(examplesInit)) fs.writeFileSync(examplesInit, '', { encoding: 'utf-8', flag: 'wx' })
  fs.rmSync(path.join(supportDir, 'problem.json'), { force: true })
  fs.rmSync(path.join(supportDir, 'problem.md'), { force: true })
  fs.copyFileSync(path.join(exampleSrc, 'problem.json'), rootProblem)
  const markdown = fs
    .readFileSync(path.join(exampleSrc, 'problem.md'), 'utf-8')
    .replaceAll('examples/bandits_fvtg_cp/problem.json', 'problem.json')
  fs.writeFileSync(rootMarkdown, markdown, 'utf-8')
  return {
    ok: true,
    message: '已在项目根目录创建 problem.json / problem.md，并复制示例基准到 examples/bandits_fvtg_cp/',
    problemFile: rootProblem
  }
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
      // Effective assignments: project-run base -> Dashboard global defaults ->
      // explicit project/run reassignment overrides.
      agents: effectiveRunAgents(config.agents, config.agent_overrides),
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
  const ctx = await resolveFocusedContext(orca)
  return { projectPath: ctx.projectPath, workspaceId: ctx.workspaceId }
}

// Never use display-only workspace fallback for a bound run request.
async function resolveRunWorkspace(
  orca: OrcaWorkerApi, projectPath: unknown, workspaceId: unknown, requireFocused: boolean
): Promise<string | null> {
  if (typeof projectPath !== 'string' || !projectPath.trim() || typeof workspaceId !== 'string' || !workspaceId.trim()) return null
  if (requireFocused) {
    const context = asRecord(await safeHostCall(orca, 'workspace.readContext', {}))
    if (String(context.workspaceId || context.id || '') !== workspaceId) return null
  }
  const listed = asRecord(await safeHostCall(orca, 'workspace.list', {}))
  const matches = Array.isArray(listed.workspaces) ? listed.workspaces.map(asRecord).filter((w: Record<string, any>) =>
    String(w.id || '') === workspaceId && samePath(w.path, projectPath)) : []
  return matches.length === 1 ? path.resolve(String(matches[0].path)) : null
}

function validRunId(runId: unknown): runId is string {
  return typeof runId === 'string' && /^[A-Za-z0-9][A-Za-z0-9_.-]{1,80}$/.test(runId) && !/[\r\n]/.test(runId)
}

async function defaultParentDir(orca: OrcaWorkerApi): Promise<string> {
  const ctx = await resolveFocusedContext(orca)
  if (ctx.projectPath) return path.dirname(ctx.projectPath)
  return os.homedir()
}

// ------------------------------------------- problem-pack onboarding agent
function buildProblemAgentPrompt(problemPath: string, problemDir: string): string {
  return [
    '请帮我完善本项目的科研问题包（请用中文与我交流）。',
    `问题包文件：${problemPath}`,
    `说明文件：${path.join(problemDir, 'problem.md')}`,
    '请先阅读 problem.md 中的“Agent 填写指引”和 problem.json 的当前字段。',
    '请立即开始向我提问，不要等待我主动输入：先询问我的研究想法或方向，再围绕研究标题（title）、研究领域（domain）、研究问题（research_question）、基线方法/论文（baseline）、基准与评测入口（benchmarks）、评价指标（metrics）、约束条件（constraints）、交付物与验收标准（deliverables、acceptance）以及角色分工与预算（role_agents、budgets）逐项提出具体问题；每次可以只问少量问题并给出建议选项，然后根据我的回答继续追问。',
    '得到我的答复后，直接把完整内容写入 problem.json（保持合法 JSON）并同步更新 problem.md；至少补全非空的 title 与 research_question。完成后请告诉我“问题包已完善”，我会回到 ResearchCopilot 侧边栏开始研究运行。'
  ].join('\n')
}

function parseCliJsonOutput(stdout: string): any {
  const text = String(stdout || '').trim()
  if (!text) return null
  try {
    return JSON.parse(text)
  } catch {
    // ignore leading log lines
  }
  const start = text.indexOf('{')
  const end = text.lastIndexOf('}')
  if (start >= 0 && end > start) {
    try {
      return JSON.parse(text.slice(start, end + 1))
    } catch {
      // ignore
    }
  }
  return null
}

type ProblemAgentCliResult =
  | { ok: true; surface: 'chat' | 'terminal'; terminalId?: string; sessionId?: string; promptOutcome?: string }
  | { ok: false; unsupported: boolean; message: string }

export type AgentModelEffortOption = { value: string; label: string; description?: string }
export type AgentModelOption = {
  id: string
  label: string
  description?: string
  isDefault: boolean
  defaultEffort?: string
  efforts: AgentModelEffortOption[]
}
type AgentModelCatalogResult = {
  ok: boolean
  agent: string
  models: AgentModelOption[]
  defaultModel: string
  defaultEffort: string
  message?: string
}

function normalizeAgentModelsResult(agent: string, parsed: any): AgentModelCatalogResult {
  if (!parsed || typeof parsed !== 'object') {
    return { ok: false, agent, models: [], defaultModel: '', defaultEffort: '', message: 'Orca CLI 返回了无法解析的模型列表' }
  }
  if (parsed.ok === false) {
    const detail = String(parsed.error?.message || parsed.error || parsed.message || '无法读取模型列表').trim().slice(0, 400)
    return { ok: false, agent, models: [], defaultModel: '', defaultEffort: '', message: detail }
  }
  const root = parsed.result && typeof parsed.result === 'object' ? parsed.result : parsed
  const rawModels = Array.isArray(root?.models) ? root.models : []
  const models: AgentModelOption[] = []
  for (const raw of rawModels) {
    if (!raw || typeof raw !== 'object') continue
    const id = String(raw.id || '').trim()
    if (!id) continue
    const efforts: AgentModelEffortOption[] = []
    for (const effort of Array.isArray(raw.efforts) ? raw.efforts : []) {
      if (!effort || typeof effort !== 'object') continue
      const value = String(effort.value || '').trim()
      if (!value) continue
      const item: AgentModelEffortOption = { value, label: String(effort.label || value) }
      if (typeof effort.description === 'string' && effort.description.trim()) item.description = effort.description.trim()
      efforts.push(item)
    }
    const model: AgentModelOption = {
      id,
      label: String(raw.label || id),
      isDefault: Boolean(raw.isDefault),
      efforts
    }
    if (typeof raw.description === 'string' && raw.description.trim()) model.description = raw.description.trim()
    if (typeof raw.defaultEffort === 'string' && raw.defaultEffort.trim()) model.defaultEffort = raw.defaultEffort.trim()
    models.push(model)
  }
  const defaultModel = (models.find((m) => m.isDefault) || models[0])?.id || ''
  const defaultModelEntry = models.find((m) => m.id === defaultModel)
  const defaultEffort = defaultModelEntry?.defaultEffort || defaultModelEntry?.efforts[0]?.value || ''
  return { ok: true, agent, models, defaultModel, defaultEffort }
}

async function listAgentModelsViaCli(agent: string, targetPath: string | null): Promise<AgentModelCatalogResult> {
  const baseArgs = ['agent', 'models', '--agent', agent]
  const worktreeArgs = targetPath
    ? [...baseArgs, '--worktree', `path:${path.resolve(targetPath)}`, '--json']
    : [...baseArgs, '--json']
  const fallbackArgs = [...baseArgs, '--json']
  const runModels = async (args: string[]) => {
    const invocation = orcaCliInvocation(args)
    const { stdout } = await execFileAsync(invocation.command, invocation.args, {
      cwd: targetPath || process.cwd(),
      timeout: 45000,
      maxBuffer: 4 * 1024 * 1024,
      windowsHide: true
    })
    return normalizeAgentModelsResult(agent, parseCliJsonOutput(String(stdout || '')))
  }
  try {
    const result = await runModels(worktreeArgs)
    if (result.ok || worktreeArgs.length === fallbackArgs.length) return result
    // Some folder/remote workspaces cannot resolve a worktree selector for the
    // catalog probe; fall back to the host catalog.
    try {
      return await runModels(fallbackArgs)
    } catch {
      return result
    }
  } catch (worktreeError: any) {
    if (worktreeArgs.length === fallbackArgs.length) {
      const detail = String(worktreeError?.stderr || worktreeError?.stdout || worktreeError?.message || worktreeError || '').trim().slice(0, 400)
      return { ok: false, agent, models: [], defaultModel: '', defaultEffort: '', message: detail || '无法读取模型列表' }
    }
    try {
      return await runModels(fallbackArgs)
    } catch (error: any) {
      const detail = String(error?.stderr || error?.stdout || error?.message || error || '').trim().slice(0, 400)
      return { ok: false, agent, models: [], defaultModel: '', defaultEffort: '', message: detail || '无法读取模型列表' }
    }
  }
}

type InstalledAgentEntry = { id: string; name: string; default: boolean }
let installedAgentsCache: { key: string; at: number; value: { ok: boolean; agents: InstalledAgentEntry[]; message?: string } } | null = null

async function listInstalledAgentsViaCli(targetPath: string | null): Promise<{ ok: boolean; agents: InstalledAgentEntry[]; message?: string }> {
  const baseArgs = ['agent', 'installed']
  const worktreeArgs = targetPath ? [...baseArgs, '--worktree', `path:${path.resolve(targetPath)}`, '--json'] : [...baseArgs, '--json']
  const fallbackArgs = [...baseArgs, '--json']
  const runInstalled = async (args: string[]) => {
    const invocation = orcaCliInvocation(args)
    const { stdout } = await execFileAsync(invocation.command, invocation.args, {
      cwd: targetPath || process.cwd(),
      timeout: 30000,
      maxBuffer: 4 * 1024 * 1024,
      windowsHide: true
    })
    const parsed = parseCliJsonOutput(String(stdout || ''))
    if (!parsed || typeof parsed !== 'object') {
      return { ok: false, agents: [] as InstalledAgentEntry[], message: 'Orca CLI 返回了无法解析的 Agent 列表' }
    }
    if (parsed.ok === false) {
      const detail = String(parsed.error?.message || parsed.error || parsed.message || '无法读取 Agent 列表').trim().slice(0, 400)
      return { ok: false, agents: [] as InstalledAgentEntry[], message: detail }
    }
    const root = parsed.result && typeof parsed.result === 'object' ? parsed.result : parsed
    const rawAgents = Array.isArray(root?.agents) ? root.agents : []
    const agents: InstalledAgentEntry[] = []
    for (const row of rawAgents) {
      if (typeof row === 'string' && row.trim()) {
        agents.push({ id: row.trim(), name: row.trim(), default: false })
      } else if (row && typeof row === 'object') {
        const id = String((row as any).id || '').trim()
        if (!id) continue
        agents.push({ id, name: String((row as any).name || id), default: Boolean((row as any).default) })
      }
    }
    return { ok: true, agents }
  }
  try {
    try {
      return await runInstalled(worktreeArgs)
    } catch (firstError) {
      if (worktreeArgs.length === fallbackArgs.length) throw firstError
      return await runInstalled(fallbackArgs)
    }
  } catch (error: any) {
    const detail = String(error?.stderr || error?.stdout || error?.message || error || '').trim().slice(0, 400)
    return { ok: false, agents: [], message: detail || '无法读取 Agent 列表' }
  }
}

type AgentModelCatalogEntry = {
  agent: string
  models: AgentModelOption[]
  defaultModel: string
  defaultEffort: string
  message?: string
}

let modelCatalogCache: { key: string; at: number; value: { ok: boolean; agents: AgentModelCatalogEntry[]; message?: string } } | null = null

async function listAllAgentModelsViaCli(targetPath: string | null): Promise<{ ok: boolean; agents: AgentModelCatalogEntry[]; message?: string }> {
  const baseArgs = ['agent', 'models']
  const worktreeArgs = targetPath ? [...baseArgs, '--worktree', `path:${path.resolve(targetPath)}`, '--json'] : [...baseArgs, '--json']
  const fallbackArgs = [...baseArgs, '--json']
  const runAll = async (args: string[]) => {
    const invocation = orcaCliInvocation(args)
    const { stdout } = await execFileAsync(invocation.command, invocation.args, {
      cwd: targetPath || process.cwd(),
      timeout: 45000,
      maxBuffer: 4 * 1024 * 1024,
      windowsHide: true
    })
    const parsed = parseCliJsonOutput(String(stdout || ''))
    if (!parsed || typeof parsed !== 'object') {
      return { ok: false, agents: [] as AgentModelCatalogEntry[], message: 'Orca CLI 返回了无法解析的模型列表' }
    }
    if (parsed.ok === false) {
      const detail = String(parsed.error?.message || parsed.error || parsed.message || '无法读取模型列表').trim().slice(0, 400)
      return { ok: false, agents: [] as AgentModelCatalogEntry[], message: detail }
    }
    const rawList = Array.isArray(parsed.result) ? parsed.result : (parsed.result && Array.isArray(parsed.result.agents) ? parsed.result.agents : [])
    const agents: AgentModelCatalogEntry[] = []
    for (const row of rawList) {
      if (!row || typeof row !== 'object') continue
      const agentId = String((row as any).agent || '').trim()
      if (!agentId) continue
      const normalized = normalizeAgentModelsResult(agentId, { ok: true, result: row })
      const entry: AgentModelCatalogEntry = {
        agent: agentId,
        models: normalized.models,
        defaultModel: normalized.defaultModel,
        defaultEffort: normalized.defaultEffort
      }
      if ((row as any).error !== undefined && (row as any).error !== null) {
        entry.message = String((row as any).error?.message || (row as any).error || '').trim().slice(0, 300)
      }
      agents.push(entry)
    }
    return { ok: true, agents }
  }
  try {
    try {
      return await runAll(worktreeArgs)
    } catch (firstError) {
      if (worktreeArgs.length === fallbackArgs.length) throw firstError
      return await runAll(fallbackArgs)
    }
  } catch (error: any) {
    const detail = String(error?.stderr || error?.stdout || error?.message || error || '').trim().slice(0, 400)
    return { ok: false, agents: [], message: detail || '无法读取模型列表' }
  }
}

async function launchProblemAgentViaCli(
  agent: string,
  targetPath: string,
  prompt: string,
  model?: string,
  effort?: string
): Promise<ProblemAgentCliResult> {
  // The plugin host's `agent.launch` always forces `surface: 'terminal'` in current
  // Orca builds. The Orca CLI's `agent launch` without `--surface` follows the
  // user's Chat | CLI choice for this agent, so prefer it and fall back to the
  // host call only when the CLI does not support the command.
  const args = [
    'agent', 'launch',
    '--agent', agent,
  ]
  if (model) args.push('--model', model)
  if (model && effort) args.push('--effort', effort)
  args.push(
    '--worktree', `path:${path.resolve(targetPath)}`,
    '--prompt', prompt,
    '--focus',
    '--json'
  )
  const invocation = orcaCliInvocation(args)
  try {
    const { stdout } = await execFileAsync(invocation.command, invocation.args, {
      cwd: targetPath,
      timeout: 30000,
      maxBuffer: 4 * 1024 * 1024,
      windowsHide: true
    })
    const parsed = parseCliJsonOutput(String(stdout || ''))
    if (parsed && parsed.ok === false) {
      const detail = String(parsed.error?.message || parsed.error || parsed.message || '').trim().slice(0, 600)
      return { ok: false, unsupported: false, message: detail || 'Orca CLI 启动 Agent 失败' }
    }
    const result = parsed && typeof parsed === 'object' && parsed.result && typeof parsed.result === 'object' ? parsed.result : parsed
    if (!result || typeof result !== 'object') {
      return { ok: false, unsupported: false, message: 'Orca CLI 返回了无法解析的输出' }
    }
    const outcome = result.outcome && typeof result.outcome === 'object' ? result.outcome : null
    const kind = outcome && outcome.kind === 'structured'
      ? 'chat'
      : outcome && outcome.kind === 'terminal'
        ? 'terminal'
        : result.agentTerminalHandle || result.terminalId
          ? 'terminal'
          : null
    if (!kind) {
      return { ok: false, unsupported: false, message: 'Orca CLI 未返回 Agent 启动结果' }
    }
    const promptOutcome = result.prompt && typeof result.prompt === 'object' && result.prompt.outcome
      ? String(result.prompt.outcome)
      : undefined
    if (kind === 'chat') {
      return {
        ok: true,
        surface: 'chat',
        sessionId: String(outcome?.sessionId || outcome?.handle || ''),
        promptOutcome
      }
    }
    return {
      ok: true,
      surface: 'terminal',
      terminalId: String(outcome?.handle || result.agentTerminalHandle || result.terminalId || ''),
      promptOutcome
    }
  } catch (error: any) {
    const rawDetail = String(error?.stderr || error?.stdout || error?.message || error || '').trim()
    const parsedError = parseCliJsonOutput(String(error?.stdout || ''))
    const parsedMessage = parsedError && parsedError.error
      ? String(parsedError.error.message || parsedError.error.code || '').trim()
      : ''
    const detail = (parsedMessage || rawDetail).slice(0, 600)
    const unsupported = error?.code === 'ENOENT' || /unknown command|unknown subcommand|unrecognized command|no such command/i.test(rawDetail)
    return { ok: false, unsupported, message: detail || '无法调用 Orca CLI' }
  }
}

const INTAKE_GUIDE = [
  '# ResearchCopilot: 研究意图交接',
  '',
  '先在对话里问用户想解决什么、已有材料是什么、哪些约束不能改变。分轮问真正影响研究的问题；不要把内部字段做成用户表单。',
  '在对话里简短复述你理解的目标和约束。用户确认后，才向当前请求专用的 handoff.json 写入完整的 JSON 对象。',
  '对象字段：request_id（本次请求 ID）、confirmed（true）、title、research_question；可选 domain、baseline、benchmarks、metrics、constraints、deliverables、acceptance。',
  '只记录确认过的信息。没有准备好的基准和指标可以留空，禁止用示例数据或虚构信息补齐。请不要启动实验、改角色模型、覆盖旧稿或改其他请求的文件。',
  'ResearchCopilot 检查交接后会自动开始前期研究。实验前仍需要在侧边栏确认；不用让用户手动管理这些文件。'
].join('\n') + '\n'

function intakeHome(project: string, create = false): string {
  const dir = path.join(project, '.research_copilot')
  if (create && !fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true })
  if (!existingDir(dir) || fs.realpathSync(dir) !== path.join(fs.realpathSync(project), '.research_copilot')) {
    throw new Error('研究对话目录不可用')
  }
  return dir
}

function ensureIntakeGuide(project: string): string {
  const guide = path.join(intakeHome(project, true), 'INTAKE.md')
  try { fs.writeFileSync(guide, INTAKE_GUIDE, { encoding: 'utf8', flag: 'wx' }) } catch (error) {
    if (error?.code !== 'EEXIST' || !fs.lstatSync(guide).isFile()) throw error
  }
  return guide
}

function readIntakeJson(file: string): any {
  const st = fs.lstatSync(file, { throwIfNoEntry: false })
  if (!st) return null
  if (!st.isFile() || st.size > 128 * 1024) throw new Error('交接内容太大或不可用')
  return JSON.parse(fs.readFileSync(file, 'utf8'))
}

function activeIntake(project: string): { root: string; id: string; runId: string } | null {
  const home = path.join(project, '.research_copilot')
  if (!fs.existsSync(home)) return null
  const dir = intakeHome(project)
  const req = readIntakeJson(path.join(dir, 'active.json'))
  if (!req) return null
  if (typeof req.id !== 'string' || !/^[0-9a-f]{32}$/.test(req.id)) throw new Error('研究对话标识无效')
  const root = path.join(dir, req.id)
  if (!fs.lstatSync(root, { throwIfNoEntry: false })?.isDirectory()) throw new Error('研究对话目录不可用')
  return { root, id: req.id, runId: 'research-' + req.id }
}

function intakeStatus(project: string): IntakeStatus {
  try {
    const req = activeIntake(project)
    if (!req) return { state: 'idle' }
    if (fs.existsSync(path.join(req.root, 'started'))) return { state: 'started', runId: req.runId }
    if (fs.existsSync(path.join(req.root, 'init-failed'))) {
      return { state: 'failed', message: '研究初始化失败。检查 Python 环境后可以重新打开研究对话。' }
    }
    const runPath = path.join(project, '.research', 'runs', req.runId, 'run.json')
    if (fs.existsSync(path.join(req.root, 'claim'))) {
      if (fs.existsSync(runPath)) return { state: 'starting', runId: req.runId }
      return { state: 'starting' }
    }
    if (fs.existsSync(path.join(req.root, 'handoff.json'))) return { state: 'ready' }
    return { state: 'talking' }
  } catch {
    return { state: 'invalid', message: '研究需求交接暂不可用，请在原对话中重试。' }
  }
}

function validatedIntake(req: { root: string; id: string }) {
  const d = asRecord(readIntakeJson(path.join(req.root, 'handoff.json')))
  const title = typeof d.title === 'string' ? d.title.trim() : ''
  const question = typeof d.research_question === 'string' ? d.research_question.trim() : ''
  if (d.request_id !== req.id || d.confirmed !== true || !title || !question || title.length > 400 || question.length > 12000) {
    throw new Error('等待 Agent 在对话中确认研究需求并完成交接。')
  }
  const projectFields: Record<string, unknown> = {}
  for (const key of ['baseline', 'benchmarks', 'acceptance']) {
    if (d[key] && typeof d[key] === 'object' && !Array.isArray(d[key])) projectFields[key] = d[key]
  }
  for (const key of ['metrics', 'constraints', 'deliverables']) {
    if (Array.isArray(d[key]) && d[key].every((x) => typeof x === 'string')) projectFields[key] = d[key]
  }
  return {
    ...projectFields,
    schema_version: 1, id: 'intake-' + req.id, title, research_question: question,
    domain: typeof d.domain === 'string' ? d.domain.trim() : '',
    // The intake agent cannot choose the runner, path, budget, role assignments, or gates.
    gates: ['after_ideas', 'before_finalize']
  }
}

function watchIntake(orca: OrcaWorkerApi, projectPath: string, workspaceId: string, id: string): void {
  const expires = Date.now() + 2 * 60 * 60 * 1000;
  let inFlight = false;
  const timer = setInterval(async () => {
    if (inFlight) return;
    if (Date.now() > expires) { clearInterval(timer); return; }
    inFlight = true;
    try {
      if (activeIntake(projectPath)?.id !== id) { clearInterval(timer); return; }
      const state = intakeStatus(projectPath).state;
      if (state === 'started' || state === 'starting' || state === 'failed') { clearInterval(timer); return; }
      if (state === 'ready') {
        await advanceIntake(orca, { projectPath, workspaceId });
      }
    } catch {
      clearInterval(timer);
    } finally {
      inFlight = false;
    }
  }, 3000);
  timer.unref?.();
}

async function beginIntake(orca: OrcaWorkerApi, input: any) {
  const workspaceId = input.workspaceId
  const project = await resolveRunWorkspace(orca, input.projectPath, workspaceId, true)
  if (!project) return { started: false, message: 'Orca 工作区已切换，请刷新后重试' }
  const agent = String(input.agent || '').trim()
  const model = String(input.model || '').trim()
  const effort = String(input.effort || '').trim()
  if (!agent || (effort && !model)) return { started: false, message: '请先选择 Agent 和适用的模型' }
  try {
    ensureWorkspaceScaffold(project)
    const guide = ensureIntakeGuide(project)
    const home = intakeHome(project)
    let req = activeIntake(project)
    // An interrupted conversation can be reopened without clearing its handoff.
    const state = intakeStatus(project).state
    if (req && state === 'failed') {
      fs.renameSync(path.join(home, 'active.json'), path.join(req.root, 'retired-active.json'))
      req = null
    } else if (req && state !== 'talking') {
      return { started: false, message: '已有需求交接或研究运行，请查看侧边栏进度。' }
    }
    if (!req) {
      const id = randomUUID().replace(/-/g, '')
      const dir = path.join(home, id)
      fs.mkdirSync(dir)
      fs.writeFileSync(path.join(home, 'active.json'), JSON.stringify({ id }), { encoding: 'utf8', flag: 'wx' })
      req = { root: dir, id, runId: 'research-' + id }
    }
    const prompt = [
      '你是本次 ResearchCopilot 的需求访谈 Agent。直接开始和用户对话，不让用户创建或填写问题包。',
      '请先读此项目下的 .research_copilot/INTAKE.md：' + guide,
      '每次只询问会改变研究方向或约束的必要信息，已提供的材料不要重复问。',
      '本次 request_id：' + req.id,
      '用户在对话确认后，把最终 JSON 一次写入：' + path.join(req.root, 'handoff.json'),
      '不要自行运行研究命令，系统会接手；告诉用户需求已交接，可以在侧边栏查看进度。'
    ].join('\n')
    const launched = await launchProblemAgentViaCli(agent, project, prompt, model, effort)
    if (!launched.ok && !launched.unsupported) return { started: false, message: launched.message }
    if (!launched.ok) {
      const args: Record<string, unknown> = { workspaceId, agent, prompt }
      if (model) args.model = model
      if (effort) args.effort = effort
      await orca.host.call('agent.launch', args)
    }
    watchIntake(orca, project, workspaceId, req.id)
    return { started: true, message: '已打开研究对话。直接告诉 Agent 你想研究什么。' }
  } catch (error) { return { started: false, message: errorText(error) } }
}

async function advanceIntake(orca: OrcaWorkerApi, input: any): Promise<IntakeStatus> {
  const project = await resolveRunWorkspace(orca, input.projectPath, input.workspaceId, true)
  if (!project) return { state: 'idle' }
  const req = activeIntake(project)
  if (!req || intakeStatus(project).state !== 'ready') return intakeStatus(project)
  let spec: any
  try { spec = validatedIntake(req) } catch {
    return { state: 'invalid', message: 'Agent 尚未完成交接，请在原对话中确认研究目标。' }
  }
  const claim = path.join(req.root, 'claim')
  try { fs.writeFileSync(claim, '', { flag: 'wx' }) } catch (error) {
    if (error?.code === 'EEXIST') return intakeStatus(project)
    throw error
  }
  let terminalRequested = false
  try {
    const problemFile = path.join(req.root, 'problem.json')
    fs.writeFileSync(problemFile, JSON.stringify(spec, null, 2), { encoding: 'utf8', flag: 'wx' })
    const res = await runCli(orca, project, [
      'init', '--problem', problemFile, '--adapter', 'orca', '--project-root', project, '--run-id', req.runId, '--json'
    ])
    if (!res.ok) {
      fs.writeFileSync(path.join(req.root, 'init-failed'), '', { flag: 'wx' })
      return intakeStatus(project)
    }
    if (!await resolveRunWorkspace(orca, project, input.workspaceId, true)) {
      return { state: 'starting', runId: req.runId, message: '已保存研究。请回到原工作区继续。' }
    }
    const { python, module } = await cliSettings(orca)
    terminalRequested = true
    await orca.host.call('terminal.create', {
      workspaceId: input.workspaceId, title: 'ResearchCopilot · 开始研究',
      command: `${commandBinary(python)} -m ${module} run ${req.runId}`
    })
    fs.writeFileSync(path.join(req.root, 'started'), '', { flag: 'wx' })
    orca.panels.post('runs.changed', { runId: req.runId, reason: 'research.intake' })
    return { state: 'started', runId: req.runId }
  } catch {
    return { state: 'starting', runId: req.runId, message: terminalRequested ? '终端启动未确认，请先检查当前终端。' : '研究已交接；请检查运行状态。' }
  }
}

export default function activate(orca: OrcaWorkerApi): void {
  orca.panels.handle('research.begin', (input) => beginIntake(orca, input))
  orca.panels.handle('research.advance', (input) => advanceIntake(orca, input))
  // ------------------------------------------------------------ project panel
  orca.panels.handle('runs.list', async () => {
    const ctx = await resolveFocusedContext(orca)
    if (!ctx.projectPath) {
      return { projectPath: null, projectName: null, workspaceId: null, projectKey: null, submission: null, runs: [], problems: [] }
    }
    let submission: SubmissionRow | null = null
    if (ctx.projectKey) {
      try {
        const rows = await readProjectSubmissions(orca)
        submission = rows[ctx.projectKey] || null
      } catch {
        submission = null
      }
    }
    let agentCards: AgentCard[] = []
    if (ctx.projectKey) {
      try {
        const cardsByProject = await readProjectAgentCards(orca)
        agentCards = cardsByProject[ctx.projectKey] || []
      } catch {
        agentCards = []
      }
    }
    return {
      projectPath: ctx.projectPath,
      projectName: ctx.projectName,
      workspaceId: ctx.workspaceId,
      projectKey: ctx.projectKey,
      submission,
      runs: listRunsFromDisk(ctx.projectPath),
      problems: listProblemsFromDisk(ctx.projectPath),
      agentCards,
      intake: intakeStatus(ctx.projectPath)
    }
  })

  orca.panels.handle('skills.list', () => skillLibrary(orca, 'list'))
  orca.panels.handle('skills.save', (input) => skillLibrary(orca, 'save', input))
  orca.panels.handle('skills.setEnabled', (input) => skillLibrary(orca, 'set-enabled', input))
  orca.panels.handle('skills.remove', (input) => skillLibrary(orca, 'remove', input))
  orca.panels.handle('skills.restore', (input) => skillLibrary(orca, 'restore', input))

  orca.panels.handle('run.detail', async ({ runId, projectPath: expectedPath, workspaceId }) => {
    if (!validRunId(runId)) throw new Error('invalid run id')
    const projectPath = await resolveRunWorkspace(orca, expectedPath, workspaceId, true)
    if (!projectPath) throw new Error('Orca 工作区已切换，请刷新研究记录')
    const detail = readDetailFromDisk(projectPath, runId)
    if (!detail) throw new Error(`run not found: ${runId}`)
    return detail
  })

  orca.panels.handle('run.control', async ({ runId, action, projectPath: expectedPath, workspaceId, expectedGate, role, roles, agent, model, effort, clearModel, note }) => {
    if (!validRunId(runId)) return { ok: false, message: '运行 ID 无效' }
    const projectPath = await resolveRunWorkspace(orca, expectedPath, workspaceId, true)
    if (!projectPath) return { ok: false, message: 'Orca 工作区已切换，请刷新后重试' }
    const args = ['control', runId, action as ControlAction]
    if (action === 'approve' || action === 'reject') {
      if (!expectedGate?.id || !expectedGate.createdAt) return { ok: false, message: '审批项已失效，请刷新研究记录' }
      args.push('--expected-gate-id', expectedGate.id, '--expected-gate-created-at', expectedGate.createdAt)
    }
    if (role) args.push('--role', role)
    const roleList = Array.isArray(roles) ? roles.map((item) => String(item || '').trim()).filter(Boolean) : []
    if (roleList.length) args.push('--roles', roleList.join(','))
    if (agent) args.push('--agent', agent)
    if (clearModel === true) args.push('--clear-model')
    else if (model) args.push('--model', model)
    if (effort) args.push('--effort', effort)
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

  orca.panels.handle('run.create', async ({ problemPath, adapter, runId, projectPath }) => {
    let targetPath: string | null = null
    if (projectPath) {
      targetPath = path.resolve(String(projectPath))
      if (!existingDir(targetPath)) return { ok: false, message: `项目目录不存在：${targetPath}` }
    } else {
      const focused = await requireProject(orca)
      targetPath = focused.projectPath
    }
    if (!targetPath) return { ok: false, message: '没有可用的 Orca 工作区' }
    const absProblem = path.isAbsolute(problemPath) ? problemPath : path.resolve(targetPath, problemPath)
    const args = ['init', '--problem', absProblem, '--adapter', adapter, '--project-root', targetPath]
    if (runId && runId.trim()) args.push('--run-id', runId.trim())
    args.push('--json')
    const res = await runCli(orca, targetPath, args)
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
    const detail = createdId ? readDetailFromDisk(targetPath, createdId) : null
    orca.panels.post('runs.changed', { runId: createdId || undefined, reason: 'run.create' })
    orca.panels.post('projects.changed', { reason: 'run.create', projectPath: targetPath })
    return { ok: true, message: `已创建研究运行${createdId ? '：' + createdId : ''}`, detail }
  })

  orca.panels.handle('problems.create', async (input) => {
    const req = asRecord(input)
    let targetPath: string | null = null
    if (req.projectPath) {
      targetPath = path.resolve(String(req.projectPath))
      if (!existingDir(targetPath)) return { ok: false, message: `项目目录不存在：${targetPath}` }
    } else {
      const focused = await requireProject(orca)
      targetPath = focused.projectPath
    }
    if (!targetPath) return { ok: false, message: '没有可用的 Orca 工作区' }
    const mode = String(req.mode || 'empty')
    try {
      const pkgRoot = detectPackageRoot()
      if (mode === 'example') {
        ensureWorkspaceScaffold(targetPath)
        const seeded = seedExampleProblemPack(targetPath)
        if (!seeded.ok) {
          const problems = listProblemsFromDisk(targetPath)
          const problem = problems.find((item) => samePath(item.path, seeded.problemFile || ''))
          return { ok: false, message: seeded.message, problem, problems }
        }
        const problems = listProblemsFromDisk(targetPath)
        const problem = problems.find((item) => samePath(item.path, seeded.problemFile || ''))
        orca.panels.post('projects.changed', { reason: 'problems.create', projectPath: targetPath })
        orca.panels.post('runs.changed', { reason: 'problems.create' })
        return {
          ok: true,
          message: seeded.message,
          problem,
          problems
        }
      }

      ensureWorkspaceScaffold(targetPath)
      const devRepo = Boolean(pkgRoot && samePath(pkgRoot, targetPath))
      let problemDir: string
      let problemFile: string
      let problemId: string
      if (devRepo) {
        const examplesDir = path.join(targetPath, 'examples')
        let slug = 'new-problem'
        let suffix = 1
        while (fs.existsSync(path.join(examplesDir, slug))) {
          suffix += 1
          slug = `new-problem-${suffix}`
        }
        problemDir = path.join(examplesDir, slug)
        problemFile = path.join(problemDir, 'problem.json')
        problemId = slug
      } else {
        problemDir = targetPath
        problemFile = path.join(targetPath, 'problem.json')
        problemId = 'new-problem'
        if (fs.existsSync(problemFile)) {
          const problems = listProblemsFromDisk(targetPath)
          const problem = problems.find((item) => samePath(item.path, problemFile))
          return {
            ok: false,
            message: '项目根目录已存在 problem.json；请直接补全或移除现有问题包后再创建',
            problem,
            problems
          }
        }
      }
      const defaults = problemDefaults()
      const template = {
        schema_version: 1,
        id: problemId,
        title: '',
        domain: '',
        research_question: '',
        baseline: {},
        benchmarks: {},
        metrics: [],
        constraints: [],
        deliverables: [],
        acceptance: {},
        default_agent: defaults.defaultAgent,
        role_agents: defaults.roleAgents,
        notes: '空问题包模板：请与 Agent 对话，由 Agent 根据用户想法补全此问题包。'
      }
      fs.mkdirSync(problemDir, { recursive: true })
      fs.writeFileSync(problemFile, JSON.stringify(template, null, 2) + '\n', 'utf-8')
      fs.writeFileSync(path.join(problemDir, 'problem.md'), buildEmptyProblemMarkdown(), 'utf-8')
      const problems = listProblemsFromDisk(targetPath)
      const problem = problems.find((item) => samePath(item.path, problemFile))
      orca.panels.post('projects.changed', { reason: 'problems.create', projectPath: targetPath })
      orca.panels.post('runs.changed', { reason: 'problems.create' })
      return {
        ok: true,
        message: devRepo
          ? '已创建空问题包并初始化工作区；请与 Agent 对话，让 Agent 补全问题包。'
          : '已创建空问题包（problem.json、problem.md）并初始化工作区；请与 Agent 对话，让 Agent 补全问题包。',
        problem,
        problems
      }
    } catch (error) {
      return { ok: false, message: `创建问题包失败：${errorText(error)}` }
    }
  })

  orca.panels.handle('problems.agentModels', async (input) => {
    const req = asRecord(input)
    const agent = String(req.agent || '').trim() || 'claude'
    let targetPath: string | null = null
    if (req.projectPath) {
      const candidate = path.resolve(String(req.projectPath))
      if (existingDir(candidate)) targetPath = candidate
    }
    if (!targetPath) {
      const focused = await resolveFocusedContext(orca)
      targetPath = focused.projectPath || null
    }
    return await listAgentModelsViaCli(agent, targetPath)
  })

  orca.panels.handle('problems.launchAgent', async (input) => {
    const req = asRecord(input)
    const agent = String(req.agent || '').trim() || 'claude'
    const model = String(req.model || '').trim()
    const effort = String(req.effort || '').trim()
    if (effort && !model) return { started: false, message: '选择思考深度前请先选择模型' }
    let targetPath: string | null = null
    if (req.projectPath) {
      targetPath = path.resolve(String(req.projectPath))
      if (!existingDir(targetPath)) return { started: false, message: `项目目录不存在：${targetPath}` }
    }
    const focused = await resolveFocusedContext(orca)
    if (!targetPath) targetPath = focused.projectPath
    if (!targetPath) return { started: false, message: '没有可用的 Orca 工作区' }
    let workspaceId: string | null = focused.workspaceId
    if (!workspaceId || (focused.projectPath && !samePath(focused.projectPath, targetPath))) {
      const { workspaces } = await fetchProjectsAndWorkspaces(orca)
      const match = workspaces.find((ws) => samePath(ws.path, targetPath))
      if (match && match.id) workspaceId = String(match.id)
    }
    if (!workspaceId) return { started: false, message: '未找到项目对应的 Orca 工作区，请先在 Orca 中打开该项目' }
    const rawProblemPath = String(req.problemPath || '').trim()
    const problemPath = rawProblemPath
      ? (path.isAbsolute(rawProblemPath) ? path.resolve(rawProblemPath) : path.resolve(targetPath, rawProblemPath))
      : ''
    if (!problemPath || !fs.existsSync(problemPath)) {
      return { started: false, message: '未找到问题包文件，请先创建空问题包' }
    }
    const problemDir = path.dirname(problemPath)
    const prompt = buildProblemAgentPrompt(problemPath, problemDir)
    const cliLaunch = await launchProblemAgentViaCli(agent, targetPath, prompt, model, effort)
    if (cliLaunch.ok) {
      const surfaceLabel = cliLaunch.surface === 'chat' ? '聊天窗口' : '终端（CLI）'
      const selection = [model ? `模型 ${model}` : '', model && effort ? `思考深度 ${effort}` : ''].filter(Boolean).join('，')
      const launched: Record<string, any> = {
        started: true,
        surface: cliLaunch.surface,
        message: `已按 Orca 的 Chat | CLI 设置打开 ${agent} ${surfaceLabel}${selection ? `（${selection}）` : ''}，并自动发送引导提示词；Agent 会主动向你提问，请直接回答它的问题。`
      }
      // The Orca panel bridge rejects objects containing undefined values.
      if (cliLaunch.terminalId) launched.terminalId = cliLaunch.terminalId
      if (cliLaunch.sessionId) launched.sessionId = cliLaunch.sessionId
      return launched
    }
    if (!cliLaunch.unsupported) {
      return { started: false, message: `无法启动 Agent：${cliLaunch.message}` }
    }
    try {
      const hostParams: Record<string, any> = { workspaceId, agent, prompt }
      if (model) hostParams.model = model
      if (model && effort) hostParams.effort = effort
      const res: any = await orca.host.call('agent.launch', hostParams)
      const launched: Record<string, any> = {
        started: true,
        surface: 'terminal',
        message: `已启动 ${agent} 终端并自动发送引导提示词；Agent 会主动向你提问，请直接回答它的问题。`
      }
      if (res && res.terminalId) launched.terminalId = String(res.terminalId)
      return launched
    } catch (error) {
      return { started: false, message: `无法启动 Agent：${errorText(error)}` }
    }
  })

  orca.panels.handle('run.engine', async ({ runId, projectPath, workspaceId }) => {
    if (!validRunId(runId)) return { started: false, message: '运行 ID 无效' }
    let expectedPath = projectPath
    let targetWorkspaceId = workspaceId
    const useFocused = projectPath === undefined && workspaceId === undefined
    if (useFocused) {
      const focused = await requireProject(orca)
      expectedPath = focused.projectPath || undefined
      targetWorkspaceId = focused.workspaceId || undefined
    }
    const targetPath = await resolveRunWorkspace(orca, expectedPath, targetWorkspaceId, useFocused)
    if (!targetPath || !targetWorkspaceId) return { started: false, message: 'Orca 工作区与项目不匹配，请刷新后重试' }
    const { python, module } = await cliSettings(orca)
    const command = `${commandBinary(python)} -m ${module} run ${runId}`
    try {
      await orca.host.call('terminal.create', {
        workspaceId: targetWorkspaceId,
        title: `ResearchCopilot: ${runId}`,
        command
      })
      return { started: true, command, message: '已在 Orca 终端启动运行；关闭终端不会丢失研究记录。' }
    } catch (error: any) {
      return { started: false, command, message: `无法启动终端：${error?.message || error}` }
    }
  })

  // ------------------------------------------------------------ Dashboard panel
  orca.panels.handle('projects.list', async () => {
    const { projects, workspaces } = await fetchProjectsAndWorkspaces(orca)
    const tags = await readProjectTags(orca)
    const rows: ProjectRow[] = projects.map((project: Record<string, any>) => {
      const key = projectKeyOf(project)
      const projectPath = String(project.path || '')
      const matched = workspacesForProject(project, workspaces)
      const chosen = pickWorkspaceForProject(project, workspaces)
      const readable = Boolean(projectPath && existingDir(projectPath))
      const tag = tags[key] === 'research' || tags[key] === 'other' ? tags[key] : null
      const runs = readable ? listRunsFromDisk(projectPath) : []
      const problems = readable ? listProblemsFromDisk(projectPath) : []
      return {
        key,
        id: String(project.id || ''),
        name: String(project.name || (projectPath ? path.basename(projectPath) : key)),
        kind: String(project.kind || 'folder'),
        hostId: project.hostId === undefined || project.hostId === null ? 'local' : String(project.hostId),
        path: projectPath,
        hidden: Boolean(project.hidden),
        tag,
        isResearch: tag === 'research',
        workspaceId: chosen && chosen.id ? String(chosen.id) : null,
        workspaceName: chosen && chosen.name ? String(chosen.name) : null,
        workspaceCount: matched.length,
        local: readable,
        runs,
        problems
      }
    })
    rows.sort((a, b) => a.name.localeCompare(b.name))
    const layout = await readProjectLayout(orca)
    return {
      projects: rows,
      tags,
      order: layout.order,
      pinned: layout.pinned,
      groups: layout.groups,
      memberships: layout.memberships,
      archived: layout.archived,
      submissions: await readProjectSubmissions(orca),
      personalization: readPersonalization(),
      personalizationPath: personalizationPath(),
      globalAgents: effectiveGlobalAgents(),
      globalOverrides: readGlobalAgentOverrides(),
      globalAgentCards: readGlobalAgentCards(),
      globalPath: globalAgentsPath(),
      defaultParentDir: await defaultParentDir(orca),
      updatedAt: new Date().toISOString()
    }
  })

  orca.panels.handle('projects.tag', async ({ projectKey, tag }) => {
    if (!projectKey) return { ok: false, message: '缺少项目标识' }
    const nextTag = tag === 'research' || tag === 'other' ? tag : null
    const tags = await readProjectTags(orca)
    if (nextTag) tags[String(projectKey)] = nextTag
    else delete tags[String(projectKey)]
    try {
      await writeProjectTags(orca, tags)
    } catch (error) {
      return { ok: false, message: `保存项目标签失败：${errorText(error)}` }
    }
    orca.panels.post('projects.changed', { reason: 'projects.tag', projectKey: String(projectKey) })
    const message = nextTag === 'research' ? '已标记为科研项目' : nextTag === 'other' ? '已标记为其他项目' : '已清除项目标签'
    return { ok: true, message, tags }
  })

  orca.panels.handle('projects.open', async ({ projectKey, workspaceId }) => {
    let targetWorkspaceId: string | null = workspaceId ? String(workspaceId) : null
    if (!targetWorkspaceId && projectKey) {
      const { projects, workspaces } = await fetchProjectsAndWorkspaces(orca)
      const project = projects.find((p) => projectKeyOf(p) === String(projectKey))
      if (project) {
        const chosen = pickWorkspaceForProject(project, workspaces)
        targetWorkspaceId = chosen && chosen.id ? String(chosen.id) : null
      }
    }
    if (!targetWorkspaceId) return { ok: false, message: '项目没有可打开的 Orca 工作区' }
    try {
      await orca.host.call('workspace.open', { workspaceId: targetWorkspaceId })
      return { ok: true, message: '已在 Orca 中打开项目', workspaceId: targetWorkspaceId }
    } catch (error) {
      return { ok: false, message: `无法打开项目：${errorText(error)}` }
    }
  })

  orca.panels.handle('projects.createResearch', async ({ name, parentDir, projectDir: targetFolder, seedExample }) => {
    const fallbackParent = await defaultParentDir(orca)
    let rawName = String(name || '').trim().replace(/[. ]+$/g, '')
    const providedFolder = targetFolder && String(targetFolder).trim() ? String(targetFolder).trim() : ''
    let projectDir: string
    if (providedFolder) {
      const resolvedFolder = path.isAbsolute(providedFolder)
        ? path.resolve(providedFolder)
        : path.resolve(fallbackParent, providedFolder)
      if (rawName) {
        if (/[\\/:*?"<>|\x00-\x1f]/.test(rawName) || rawName === '.' || rawName === '..') {
          return { ok: false, message: '项目名称不能包含 \\ / : * ? " < > | 等字符' }
        }
        projectDir = path.join(resolvedFolder, rawName)
      } else {
        projectDir = resolvedFolder
        rawName = path.basename(resolvedFolder).replace(/[. ]+$/g, '')
        if (!rawName) return { ok: false, message: '无法从所选文件夹推断项目名称，请输入项目名称' }
      }
    } else {
      if (!rawName) return { ok: false, message: '请选择项目文件夹或输入项目名称' }
      if (/[\\/:*?"<>|\x00-\x1f]/.test(rawName) || rawName === '.' || rawName === '..') {
        return { ok: false, message: '项目名称不能包含 \\ / : * ? " < > | 等字符' }
      }
      const providedParent = parentDir && String(parentDir).trim() ? String(parentDir).trim() : ''
      const parent = providedParent
        ? (path.isAbsolute(providedParent) ? path.resolve(providedParent) : path.resolve(fallbackParent, providedParent))
        : fallbackParent
      projectDir = path.join(parent, rawName)
    }
    try {
      if (fs.existsSync(projectDir)) {
        const existing = fs.readdirSync(projectDir)
        if (existing.length) return { ok: false, message: `目录已存在且不为空：${projectDir}` }
      } else {
        fs.mkdirSync(projectDir, { recursive: true })
      }
      const today = new Date().toISOString().slice(0, 10)
      fs.writeFileSync(
        path.join(projectDir, 'README.md'),
        `# ${rawName}\n\nResearch project created from the ResearchCopilot Dashboard on ${today}.\n\n` +
          `Research runs are stored under \`.research/runs/\`. The bundled \`research_copilot/\` package and \`prompts/\` let you run \`python -m research_copilot\` directly in this folder.\n`,
        'utf-8'
      )
      fs.writeFileSync(path.join(projectDir, '.gitignore'), '.research/\n.research_copilot/\n__pycache__/\n*.pyc\n', 'utf-8')
      const pkgRoot = detectPackageRoot()
      if (pkgRoot) {
        // Bundle the local engine and prompts so `python -m research_copilot run`
        // works from the new project's terminal without extra PYTHONPATH setup.
        ensureWorkspaceScaffold(projectDir)
      }
      ensureIntakeGuide(projectDir)
      if (seedExample === true) {
        const exampleSrc = pkgRoot ? path.join(pkgRoot, 'examples', 'bandits_fvtg_cp') : ''
        if (exampleSrc && existingDir(exampleSrc)) seedExampleProblemPack(projectDir)
      }
    } catch (error) {
      return { ok: false, message: `创建项目目录失败：${errorText(error)}` }
    }
    try {
      const repoArgs = ['repo', 'add', '--path', projectDir, '--kind', 'folder', '--json']
      const invocation = orcaCliInvocation(repoArgs)
      await execFileAsync(invocation.command, invocation.args, {
        timeout: 30000,
        maxBuffer: 4 * 1024 * 1024,
        windowsHide: true
      })
    } catch (error: any) {
      const detail = String(error?.stderr || error?.stdout || error?.message || error).trim().slice(0, 400)
      return { ok: false, message: `已创建项目目录，但注册到 Orca 失败：${detail}`, projectDir }
    }
    let matched: Record<string, any> | null = null
    for (let attempt = 0; attempt < 4 && !matched; attempt++) {
      if (attempt > 0) await new Promise((resolve) => setTimeout(resolve, 250))
      const fetched = await fetchProjectsAndWorkspaces(orca)
      matched = fetched.projects.find((p) => samePath(p.path, projectDir)) || null
    }
    let projectKey: string | null = null
    if (matched) {
      projectKey = projectKeyOf(matched)
      try {
        const tags = await readProjectTags(orca)
        tags[projectKey] = 'research'
        await writeProjectTags(orca, tags)
      } catch {
        // tagging is best-effort; project still exists and can be tagged manually
      }
    }
    orca.panels.post('projects.changed', { reason: 'projects.createResearch', projectKey: projectKey || undefined })
    return {
      ok: true,
      message: matched
        ? `已创建科研项目：${rawName}`
        : `已创建科研项目目录：${rawName}（尚未出现在 Orca 项目列表中，请刷新后手动标记）`,
      projectDir,
      projectKey
    }
  })

  // ---------------------------------------------------- project layout & picker
  orca.panels.handle('projects.layout.set', async ({ order, pinned, groups, memberships, archived }) => {
    let current: ProjectLayout
    try {
      current = await readProjectLayout(orca)
    } catch (error) {
      return { ok: false, message: `读取项目布局失败：${errorText(error)}` }
    }
    const next: ProjectLayout = {
      order: current.order,
      pinned: current.pinned,
      groups: current.groups,
      memberships: current.memberships,
      archived: current.archived
    }
    if (order !== undefined) next.order = normalizeKeyArray(order)
    if (archived !== undefined) next.archived = normalizeKeyArray(archived)
    if (pinned !== undefined) {
      const parsedPinned = normalizePinnedMap(pinned)
      if (!parsedPinned) return { ok: false, message: '无效的置顶数据' }
      next.pinned = parsedPinned
    }
    if (groups !== undefined) {
      const parsedGroups = validateGroups(groups)
      if (!parsedGroups.ok) return parsedGroups
      next.groups = parsedGroups.groups
    }
    if (memberships !== undefined) {
      if (!memberships || typeof memberships !== 'object' || Array.isArray(memberships)) {
        return { ok: false, message: '无效的分组成员数据' }
      }
      const cleaned: Record<string, string> = {}
      for (const [projectKey, value] of Object.entries(memberships)) {
        const key = String(projectKey || '').trim()
        const gid = typeof value === 'string' ? value.trim() : ''
        if (key && gid) cleaned[key] = gid
      }
      next.memberships = cleaned
    }
    const validGroupIds = new Set<string>(['running', 'ungrouped', ...next.groups.map((g) => g.id)])
    const cleanMemberships: Record<string, string> = {}
    for (const [projectKey, gid] of Object.entries(next.memberships)) {
      if (gid !== 'running' && gid !== 'ungrouped' && validGroupIds.has(gid)) cleanMemberships[projectKey] = gid
    }
    next.memberships = cleanMemberships
    const cleanPinned: Record<string, string[]> = {}
    for (const [gid, keys] of Object.entries(next.pinned)) {
      if (validGroupIds.has(gid) && keys.length) cleanPinned[gid] = keys
    }
    next.pinned = cleanPinned
    try {
      await writeProjectLayout(orca, next)
    } catch (error) {
      return { ok: false, message: `保存项目布局失败：${errorText(error)}` }
    }
    orca.panels.post('projects.changed', { reason: 'projects.layout.set' })
    return {
      ok: true,
      message: '已保存项目布局',
      order: next.order,
      pinned: next.pinned,
      groups: next.groups,
      memberships: next.memberships,
      archived: next.archived
    }
  })

  orca.panels.handle('dialog.pickFolder', async ({ title, defaultPath }) => {
    return pickFolderViaSystem(String(title || '选择项目文件夹'), String(defaultPath || ''))
  })

  // ------------------------------------------------- project submission tracking
  orca.panels.handle('submissions.set', async ({ projectKey, stage, venue, title, note }) => {
    const key = String(projectKey || '').trim()
    if (!key) return { ok: false, message: '缺少项目标识' }
    let rows: Record<string, SubmissionRow>
    try {
      rows = await readProjectSubmissions(orca)
    } catch (error) {
      return { ok: false, message: `读取投稿进度失败：${errorText(error)}` }
    }
    const prev = rows[key] || null
    if (stage === null) {
      delete rows[key]
      try {
        await writeProjectSubmissions(orca, rows)
      } catch (error) {
        return { ok: false, message: `清除投稿进度失败：${errorText(error)}` }
      }
      orca.panels.post('submissions.changed', { projectKey: key, reason: 'submissions.clear' })
      orca.panels.post('projects.changed', { projectKey: key, reason: 'submissions.clear' })
      return { ok: true, message: '已清除投稿跟踪', submission: null, submissions: rows }
    }
    let nextStage: SubmissionStage | null = prev ? prev.stage : null
    if (stage !== undefined) {
      if (typeof stage !== 'string' || !(SUBMISSION_STAGES as string[]).includes(stage)) {
        return { ok: false, message: '无效的投稿阶段' }
      }
      nextStage = stage as SubmissionStage
    }
    if (!nextStage) nextStage = 'preparing'
    const now = new Date().toISOString()
    const history = prev && Array.isArray(prev.history) ? prev.history.slice() : []
    if (!prev || prev.stage !== nextStage) history.push({ ts: now, stage: nextStage })
    const next: SubmissionRow = {
      projectKey: key,
      stage: nextStage,
      venue: venue !== undefined ? String(venue ?? '').trim().slice(0, 200) : (prev ? prev.venue : ''),
      title: title !== undefined ? String(title ?? '').trim().slice(0, 300) : (prev ? prev.title : ''),
      note: note !== undefined ? String(note ?? '').trim().slice(0, 1000) : (prev ? prev.note : ''),
      created_at: prev && prev.created_at ? prev.created_at : now,
      updated_at: now,
      history: history.slice(-30)
    }
    rows[key] = next
    try {
      await writeProjectSubmissions(orca, rows)
    } catch (error) {
      return { ok: false, message: `保存投稿进度失败：${errorText(error)}` }
    }
    orca.panels.post('submissions.changed', { projectKey: key, reason: 'submissions.set' })
    orca.panels.post('projects.changed', { projectKey: key, reason: 'submissions.set' })
    return {
      ok: true,
      message: `已更新投稿进度：${SUBMISSION_STAGE_LABELS[next.stage]}`,
      submission: next,
      submissions: rows
    }
  })

  // ------------------------------------------------------- dashboard personalization
  orca.panels.handle('personalization.set', async (input) => {
    const patch = asRecord(input)
    const next: Personalization = { ...readPersonalization() }
    if ('background' in patch) {
      const raw = patch.background
      if (raw === null || raw === undefined || raw === '') next.background = ''
      else {
        const hex = normalizeHexColor(raw)
        if (!hex) return { ok: false, message: '背景色格式应为 #RRGGBB', personalization: next, path: personalizationPath() }
        next.background = hex
      }
    }
    if ('accent' in patch) {
      const raw = patch.accent
      if (raw === null || raw === undefined || raw === '') next.accent = ''
      else {
        const hex = normalizeHexColor(raw)
        if (!hex) return { ok: false, message: '强调色格式应为 #RRGGBB', personalization: next, path: personalizationPath() }
        next.accent = hex
      }
    }
    if ('cardOpacity' in patch && patch.cardOpacity !== null && patch.cardOpacity !== undefined) {
      const opacity = Number(patch.cardOpacity)
      if (!Number.isFinite(opacity)) {
        return { ok: false, message: '卡片不透明度应为 45–100 之间的数字', personalization: next, path: personalizationPath() }
      }
      next.cardOpacity = Math.min(1, Math.max(0.45, opacity))
    }
    try {
      writePersonalization(next)
    } catch (error) {
      return { ok: false, message: `保存页面个性化设置失败：${errorText(error)}`, personalization: next, path: personalizationPath() }
    }
    orca.panels.post('personalization.changed', { reason: 'personalization.set' })
    orca.panels.post('projects.changed', { reason: 'personalization.set' })
    return { ok: true, message: '已保存页面个性化设置', personalization: next, path: personalizationPath() }
  })

  orca.panels.handle('personalization.reset', async () => {
    const defaults: Personalization = { ...DEFAULT_PERSONALIZATION }
    try {
      writePersonalization(defaults)
    } catch (error) {
      return { ok: false, message: `重置页面个性化设置失败：${errorText(error)}`, personalization: defaults, path: personalizationPath() }
    }
    orca.panels.post('personalization.changed', { reason: 'personalization.reset' })
    orca.panels.post('projects.changed', { reason: 'personalization.reset' })
    return { ok: true, message: '已恢复默认外观', personalization: defaults, path: personalizationPath() }
  })

  // ------------------------------------------------------------ global settings
  orca.panels.handle('agents.modelCatalog', async (input) => {
    const req = asRecord(input)
    // Follow Orca's own model-catalog rules:
    // - project panels pass projectPath so `orca agent models --worktree path:...`
    //   reads the catalog for that workspace's execution host (preflight.agentModels);
    // - the global Dashboard omits projectPath so `orca agent models --json` reads
    //   the installed-agent host catalog (agentSession.modelCatalog).
    // `orca agent models` itself applies Orca's installed/enabled agent filtering,
    // model IDs, labels, isDefault and effort lists.
    let targetPath: string | null = null
    if (req.projectPath) {
      const candidate = path.resolve(String(req.projectPath))
      if (existingDir(candidate)) targetPath = candidate
    }
    const key = targetPath || ''
    if (!req.refresh && modelCatalogCache && modelCatalogCache.key === key && Date.now() - modelCatalogCache.at < 300000) {
      return modelCatalogCache.value
    }
    const result = await listAllAgentModelsViaCli(targetPath)
    if (result.ok) modelCatalogCache = { key, at: Date.now(), value: result }
    return result
  })

  orca.panels.handle('agents.installed', async (input) => {
    const req = asRecord(input)
    // Follow Orca's installed-agent rules (`orca agent installed`): project
    // panels pass projectPath for workspace host filtering; global settings
    // omit it to query this host. Orca filters disabled agents and returns names.
    let targetPath: string | null = null
    if (req.projectPath) {
      const candidate = path.resolve(String(req.projectPath))
      if (existingDir(candidate)) targetPath = candidate
    }
    const key = targetPath || ''
    if (!req.refresh && installedAgentsCache && installedAgentsCache.key === key && Date.now() - installedAgentsCache.at < 300000) {
      return installedAgentsCache.value
    }
    const result = await listInstalledAgentsViaCli(targetPath)
    if (result.ok) installedAgentsCache = { key, at: Date.now(), value: result }
    return result
  })

  orca.panels.handle('projects.agentCards.set', async ({ projectKey, projectPath, cards }) => {
    const key = String(projectKey || projectPath || '').trim()
    if (!key) return { ok: false, message: '缺少项目标识', cards: [] }
    const normalized = normalizeAgentCards(cards)
    try {
      const map = await readProjectAgentCards(orca)
      if (normalized.length) map[key] = normalized
      else delete map[key]
      await writeProjectAgentCards(orca, map)
    } catch (error) {
      return { ok: false, message: `保存 Agent 卡片失败：${errorText(error)}`, cards: normalized }
    }
    orca.panels.post('projects.changed', { reason: 'projects.agentCards.set', projectKey: key })
    return { ok: true, message: '已更新 Agent 卡片', cards: normalized }
  })

  orca.panels.handle('global.agentCards.set', async ({ cards, roleUpdates }) => {
    const normalized = normalizeAgentCards(cards)
    const overrides = readGlobalAgentOverrides()
    if (Array.isArray(roleUpdates)) {
      for (const update of roleUpdates) {
        if (!update || typeof update !== 'object') continue
        const roleId = String((update as any).role || '').trim()
        const agentId = String((update as any).agent || '').trim()
        if (!roleId || !agentId) continue
        const modelId = String((update as any).model || '').trim()
        const effortId = String((update as any).effort || '').trim()
        const next: Record<string, any> = { agent: agentId }
        if (modelId) {
          next.model = modelId
          if (effortId) next.effort = effortId
        }
        overrides[roleId] = next
      }
    }
    try {
      writeGlobalPayload(overrides, normalized)
    } catch (error) {
      return {
        ok: false,
        message: `保存 Agent 卡片失败：${errorText(error)}`,
        cards: readGlobalAgentCards(),
        agents: effectiveGlobalAgents(),
        overrides: readGlobalAgentOverrides()
      }
    }
    orca.panels.post('global.changed', { reason: 'global.agentCards.set' })
    orca.panels.post('projects.changed', { reason: 'global.agentCards.set' })
    return {
      ok: true,
      message: '已更新 Agent 卡片',
      cards: normalized,
      agents: effectiveGlobalAgents(),
      overrides: readGlobalAgentOverrides()
    }
  })

  orca.panels.handle('global.agents.get', async () => {
    return {
      agents: effectiveGlobalAgents(),
      overrides: readGlobalAgentOverrides(),
      agentCards: readGlobalAgentCards(),
      path: globalAgentsPath(),
      baseAgents: baseAgentMap()
    }
  })

  orca.panels.handle('global.agents.set', async ({ role, agent, model, effort, clear }) => {
    const roleId = String(role || '').trim()
    if (!roleId) return { ok: false, message: '缺少角色' }
    const modelId = String(model || '').trim()
    let agentId = String(agent || '').trim()
    try {
      const overrides = readGlobalAgentOverrides()
      if (clear === true) {
        delete overrides[roleId]
        writeGlobalAgentOverrides(overrides)
        const agents = effectiveGlobalAgents()
        orca.panels.post('global.changed', { reason: 'global.agents.set', role: roleId })
        orca.panels.post('projects.changed', { reason: 'global.agents.set' })
        return { ok: true, message: `已恢复角色默认：${roleId}`, agents, overrides: readGlobalAgentOverrides() }
      }
      if (!agentId && modelId) {
        // Resolve the owning Agent from the catalog when only a model was sent.
        const catalog = await listAllAgentModelsViaCli(null)
        for (const entry of catalog.agents) {
          if (entry.models.some((m) => m.id === modelId)) { agentId = entry.agent; break }
        }
      }
      if (!agentId) return { ok: false, message: '缺少 Agent 或模型' }
      const previous = overrides[roleId] || {}
      const next: Record<string, any> = { agent: agentId }
      if (previous.agent === agentId) {
        for (const key of ['model', 'effort']) {
          if (previous[key] !== undefined && previous[key] !== null && previous[key] !== '') next[key] = previous[key]
        }
      }
      if (modelId) next.model = modelId
      else if (model === '') {
        delete next.model
        delete next.effort
      }
      if (typeof effort === 'string' && effort.trim()) next.effort = effort.trim()
      else if (modelId && previous.model && previous.model !== modelId) delete next.effort
      overrides[roleId] = next
      writeGlobalAgentOverrides(overrides)
    } catch (error) {
      return { ok: false, message: `保存全局分工失败：${errorText(error)}` }
    }
    const agents = effectiveGlobalAgents()
    orca.panels.post('global.changed', { reason: 'global.agents.set', role: roleId, agent: agentId, model: modelId })
    orca.panels.post('projects.changed', { reason: 'global.agents.set' })
    const selection = modelId ? `${agentId} · ${modelId}` : agentId
    return { ok: true, message: `已更新全局模型分工：${roleId} → ${selection}`, agents, overrides: readGlobalAgentOverrides() }
  })

  orca.panels.handle('global.agents.reset', async () => {
    try {
      writeGlobalPayload({}, [])
    } catch (error) {
      return { ok: false, message: `重置全局分工失败：${errorText(error)}` }
    }
    orca.panels.post('global.changed', { reason: 'global.agents.reset' })
    orca.panels.post('projects.changed', { reason: 'global.agents.reset' })
    return { ok: true, message: '已恢复全局分工默认值', agents: effectiveGlobalAgents(), overrides: {}, agentCards: [] }
  })

  orca.log('ResearchCopilot plugin worker activated')
}
