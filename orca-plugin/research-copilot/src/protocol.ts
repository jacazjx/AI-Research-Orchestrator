// Shared panel <-> worker contract for the ResearchCopilot Orca console.
export {}

export type RunSummary = {
  run_id: string
  problem_id: string | null
  title: string | null
  domain?: string | null
  phase: string
  status: string
  outcome?: string | null
  created_at?: string | null
  updated_at?: string | null
  adapter?: string | null
  active_tasks?: number
  pending_gate?: { id: string; message?: string; phase?: string; created_at?: string } | null
  best_idea?: string | null
  limitations?: number
  ideas?: number
  successful_ideas?: number
  round?: number
  review_score?: number | null
  meta_decision?: string | null
  integrity_passed?: boolean | null
  error?: string | null
}

export type TaskRow = {
  id: string
  role: string
  title: string
  agent: string
  model?: string | null
  kind?: string
  status: string
  isolated?: boolean
  workspace?: { kind?: string; path?: string | null } | null
  created_at?: string
  started_at?: string
  finished_at?: string | null
  attempts?: number
  error?: string | null
  summary?: string | null
  artifacts?: string[]
  orca?: Record<string, unknown> | null
}

export type EventRow = {
  ts?: string
  event?: string
  phase?: string
  task_id?: string
  role?: string
  message?: string
  data?: Record<string, unknown>
}

export type ProblemInfo = {
  id: string
  title: string
  path: string
  relative: string
  ready?: boolean
}

export type ProjectRow = {
  key: string
  id: string
  name: string
  kind: string
  hostId: string
  path: string
  hidden: boolean
  tag: 'research' | 'other' | null
  isResearch: boolean
  workspaceId: string | null
  workspaceName: string | null
  workspaceCount: number
  local: boolean
  runs: RunSummary[]
  problems: ProblemInfo[]
}

type WorkflowNode = { x: number; y: number; label: string; duty?: string }
type WorkflowDraft = {
  file: string
  modified: number
  builtin: Record<string, WorkflowNode>
  nodes: Record<string, WorkflowNode>
  routes: Record<string, string[]>
  conditions: Record<string, string>
}

export type RoleProfile = {
  id: string
  label: string
  english: string
  group: string
  prompt: string
  contacts: Array<{ role: string; upstream: boolean; downstream: boolean; purpose: string }>
  sections: Array<{ title: string; body: string }>
}

export type AgentMap = Record<string, { label?: string; agent: string; model?: string | null; effort?: string | null }>
export type AgentCard = { id: string; agent: string; model: string; effort?: string; label?: string }

export type AgentModelEffortOption = { value: string; label: string; description?: string }
export type AgentModelOption = {
  id: string
  label: string
  description?: string
  isDefault: boolean
  defaultEffort?: string
  efforts: AgentModelEffortOption[]
}
export type AgentModelCatalog = {
  ok: boolean
  agent: string
  models: AgentModelOption[]
  defaultModel: string
  defaultEffort: string
  message?: string
}

type Scope = { subject:string; metric:string; cutoff:string; control?:string }
type Inquiry = {
  source: string
  primary_ids?: string[]
  novelty?: { closest_work:string; locator:string; overlap:string; difference:string; significance:string; distinguishing_test:string }
  reading?: { comparison:string; measured:Scope; issues:string[]; observation:string; evidence:string; locator:string
    proxy?: { observation:string; evidence:string; locator:string; final_comparison:string }
    source:string; review?:string; final_comparison?:string; control_check?:string; outcome?:string }
  reconsider?: { objection:string; evidence:string }
  control_check?:string
  outcome?:string
  questions: Array<{ id: string; claim: string; alternative: string; control: string; falsifier: string }>
  assessment?: string
  value?: {
    decision: 'retain' | 'reframe' | 'supplement' | 'rethink'
    headline: string
    strongest_objection: string
    findings: Array<{ id: string; status: 'keep' | 'narrow' | 'drop' | 'open'; observation: string
      control_result: string; tested: boolean; conclusion?: string; limitation?: string; evidence: string; locator: string; comparison?:string }>
  }
}

export type RunDetail = {
  workflow?: {
    rev?: number
    frameworkVersion?: string | null
    problem?: { research_question?:string; protocol?: { target?:Scope; [key:string]:unknown }; [key:string]:unknown }
    plan: { title: string; research_goal: string; review_target?: { venue: string; edition: string; direction: string; type?: 'conference' | 'journal' }; steps: Record<string, string> }
    tasks: Array<{ id: string; role: string; idea_id: string; owner?: string; state: string; assignedAgent?: string; question?: string; evidence?: string; compared_version?: string; inquiry?: Inquiry
      testScope?: string; explore?: { why:string; return_when:string }; fix?: {kind:string; issue:string; verify:string}
      pivot?: {idea_id:string; observation?:string; objection?:string; evidence:string} }>
    conclusions?: Record<string, Inquiry>
    solutions?: Record<string, { idea: string; directory: string; entry: string | null; source: string | null }>
    blocker?: string
    outputs: Record<string, string>
    deliveries?: Array<{ idea: string; edition: string; version: string; directory?: string
      files?: Record<string,string>; archive?: string | null; error?: string }>
    graph?: { layout?: Record<string, WorkflowNode>; routes: Record<string, string[]>; conditions: Record<string, string> }
    roleLabels: Record<string, string>
    sessionError?: string
    roleSessions?: Record<string, Array<{
      session_id: string | null; terminal_handle?: string; idea_id: string; task_id?: string
      agent?: string | null; model?: string | null; modelLabel?: string | null
      available?: boolean; selected?: boolean
      agentState?: 'working' | 'done' | 'blocked' | 'waiting'
    }>>
    exploration?: {
      nodes: Array<{id:string; parents:string[]; from?:string; problem?:string; mechanism?:string; expected?:string
        action?:string; reason?:string; revisit?:string; rev:number; steps:Array<Record<string, unknown>>}>
      problems: Array<{problem:string; choices:Array<{mechanism:string; ids:string[]}>}>
    }
    pendingDispatches?: Array<{task:string; at:number; attempts:number; agent?:string; model?:string; effort?:string; manual?:boolean; failed?:boolean; stalled?:boolean}>
    lessons: Lesson[]
    history?: Array<{ ts: string; rev: number; action: string; task?: string; role?: string; idea_id?: string
      actor?: string; session?: string; agent?: string; model?: string; effort?: string; via?: string; evidence?: string; message?: string
      decision?: Record<string, string>; next?: Array<{ id: string; role: string; idea_id: string; round?: number; fix?: string }> }>
    directory: string
  }
  summary: RunSummary
  run: {
    run_id: string
    title: string | null
    research_question: string | null
    phase: string
    status: string
    outcome: string | null
    error: string | null
    control?: Record<string, unknown>
    gates?: string[]
    budgets?: Record<string, unknown>
    agents?: AgentMap
    adapter?: string | null
    project_root?: string | null
    created_at?: string
    updated_at?: string
  }
  progress: {
    limitations?: Array<Record<string, unknown>>
    limitations_sufficient?: boolean
    ideas?: Array<Record<string, unknown>>
    round?: number
    successful_ideas?: string[]
    baseline?: Record<string, unknown> | null
    best_idea?: Record<string, unknown> | null
    ablation?: Record<string, unknown> | null
    drafting?: Record<string, unknown> | null
    integrity?: Record<string, unknown> | null
    final?: Record<string, unknown> | null
  }
  tasks: TaskRow[]
  events: EventRow[]
}

export type ControlAction = 'pause' | 'resume' | 'approve' | 'reject' | 'cancel' | 'reassign' | 'assign-task' | 'set-budget'

export type ControlOutcome = {
  ok: boolean
  message: string
  detail?: RunDetail | null
}

export type ProjectGroup = {
  id: string
  name: string
}

export type SubmissionStage =
  | 'preparing'
  | 'drafted'
  | 'submitted'
  | 'under_review'
  | 'revision'
  | 'accepted'
  | 'published'
  | 'rejected'

export type SubmissionHistoryEntry = {
  ts: string
  stage: SubmissionStage
}

export type SubmissionRow = {
  projectKey: string
  stage: SubmissionStage
  venue: string
  title: string
  note: string
  created_at?: string
  updated_at: string
  history?: SubmissionHistoryEntry[]
}

export type Personalization = {
  background: string
  accent: string
  cardOpacity: number
}

export type ProjectListResult = {
  projects: ProjectRow[]
  tags: Record<string, string>
  order: string[]
  pinned: Record<string, string[]>
  groups: ProjectGroup[]
  memberships: Record<string, string>
  archived: string[]
  submissions: Record<string, SubmissionRow>
  personalization: Personalization
  personalizationPath: string
  globalAgents: AgentMap
  globalOverrides: Record<string, { agent?: string; model?: string | null }>
  globalAgentCards?: AgentCard[]
  hideDefaultCards?: boolean
  globalPath: string
  defaultParentDir: string
  updatedAt: string
}

export type SkillDefinition = {
  id: string
  title: string
  description: string
  version: string
  source: string
  license: string
  body: string
}

export type SkillRow = SkillDefinition & { resources?: string[]; enabled: boolean; builtin: boolean; deleted: boolean }
export type Lesson = {
  ts: string
  kind: 'experience' | 'lesson'
  role: string
  idea_id: string
  observation: string
  takeaway: string
  evidence: string
}

export type SkillListResult = { ok: true; skills: SkillRow[] } | { ok: false; message: string }

declare module 'orca' {
  interface PluginRequests {
    'zotero.get': { input: Record<string, never>; output: {enabled:boolean} }
    'zotero.set': { input: {enabled:boolean}; output: {enabled:boolean} }
    'zotero.check': { input: Record<string, never>; output: {ok:boolean;message:string} }
    'roles.list': { input: { projectPath?: string; workspaceId?: string }; output: RoleProfile[] }
    'skills.list': { input: Record<string, never>; output: SkillListResult }
    'skills.save': { input: SkillDefinition & { editing: boolean }; output: SkillListResult }
    'skills.setEnabled': { input: { id: string; enabled: boolean }; output: SkillListResult }
    'skills.remove': { input: { id: string }; output: SkillListResult }
    'skills.restore': { input: { id: string }; output: SkillListResult }
    /** Open the first role in a shared study. */
    'research.begin': {
      input: { projectPath: string; workspaceId: string; agent: string; model?: string; effort?: string }
      output: { started: boolean; message: string; runId?: string }
    }
    'workflow.read': { input: { projectKey?: string }; output: WorkflowDraft }
    'workflow.save': { input: { projectKey?: string; draft: WorkflowDraft }; output: WorkflowDraft }
    'workflow.open': {
      input: { projectPath: string; workspaceId: string }
      output: { opened: boolean }
    }
    'runs.list': {
      input: Record<string, never>
      output: {
        projectPath: string | null
        projectName: string | null
        workspaceId: string | null
        projectKey: string | null
        submission: SubmissionRow | null
        runs: RunSummary[]
        problems: ProblemInfo[]
        workflowUpdatedAt?: number | null
        hideDefaultCards?: boolean
        assignments?: AgentMap
        agentCards?: AgentCard[]
      }
    }
    /** Full detail for one run (phases, tasks, events, evidence, audit). */
    'run.detail': {
      input: { runId: string; projectPath: string; workspaceId: string }
      output: RunDetail
    }
    /** Core run records as JSON text when the full panel response is rejected. */
    'run.snapshot': {
      input: { runId: string; projectPath: string; workspaceId: string }
      output: string
    }
    'delivery.open': {
      input: { runId: string; projectPath: string; workspaceId: string; edition: string; idea: string; item: string }
      output: { opened: boolean }
    }
    'study.openSession': {
      input: { runId: string; projectPath: string; workspaceId: string; role: string; ideaId: string; sessionId: string; terminalHandle: string }
      output: { ok: boolean; message?: string }
    }
    /** Update a study assignment or apply a legacy CLI control. */
    'run.control': {
      input: {
        runId: string
        action: ControlAction
        projectPath: string
        workspaceId: string
        taskId?: string
        dispatchAt?: number
        expectedGate?: { id: string; createdAt: string }
        role?: string
        roles?: string[]
        agent?: string
        model?: string
        effort?: string
        clearModel?: boolean
        note?: string
        key?: string
        value?: string
      }
      output: ControlOutcome
    }
    /** Launch `research-copilot run <runId>` in an Orca terminal of the targeted/focused workspace. */
    'run.engine': {
      input: { runId: string; projectPath?: string; workspaceId?: string }
      output: { started: boolean; command?: string; message: string }
    }
    /** Create a new research run from a problem pack in the focused or named project. */
    'run.create': {
      input: { problemPath: string; adapter: string; runId?: string; projectPath?: string }
      output: ControlOutcome
    }
    /** Create an empty problem pack template (or copy the bundled example) and initialize the workspace. */
    'problems.create': {
      input: {
        mode: 'empty' | 'example'
        projectPath?: string
      }
      output: {
        ok: boolean
        message: string
        problem?: ProblemInfo
        problems?: ProblemInfo[]
      }
    }
    /** List the models and reasoning-effort levels an Orca agent supports. */
    'problems.agentModels': {
      input: { agent: string; projectPath?: string }
      output: AgentModelCatalog
    }
    /** Launch an Orca agent (Chat or CLI per the user's Orca setting) to fill the empty problem pack. */
    'problems.launchAgent': {
      input: { agent: string; problemPath: string; projectPath?: string; model?: string; effort?: string }
      output: { started: boolean; message: string; terminalId?: string; sessionId?: string; surface?: 'chat' | 'terminal' }
    }
    /** List all Orca projects with tags, runs, problems and global agent defaults. */
    'projects.list': {
      input: Record<string, never>
      output: ProjectListResult
    }
    /** Tag a project as a research project, another project, or clear its tag. */
    'projects.tag': {
      input: { projectKey: string; tag: 'research' | 'other' | null }
      output: { ok: boolean; message: string; tags?: Record<string, string> }
    }
    /** Open a project's workspace in Orca's normal project view. */
    'projects.open': {
      input: { projectKey?: string; workspaceId?: string }
      output: { ok: boolean; message: string; workspaceId?: string }
    }
    /** Create a folder project in the dashboard, initialize its workflow and tag it research. */
    'projects.createResearch': {
      input: { name?: string; parentDir?: string; projectDir?: string }
      output: { ok: boolean; message: string; projectDir?: string; projectKey?: string | null }
    }
    /** Save Dashboard project layout: card order, per-group pinning, custom groups and archive. */
    'projects.layout.set': {
      input: {
        order?: string[]
        pinned?: Record<string, string[]> | string[]
        groups?: ProjectGroup[]
        memberships?: Record<string, string>
        archived?: string[]
      }
      output: {
        ok: boolean
        message: string
        order?: string[]
        pinned?: Record<string, string[]>
        groups?: ProjectGroup[]
        memberships?: Record<string, string>
        archived?: string[]
      }
    }
    /** Open the operating system's folder picker for the new-project dialog. */
    'dialog.pickFolder': {
      input: { title?: string; defaultPath?: string }
      output: { picked: boolean; path?: string; message?: string }
    }
    /** Update submission-lifecycle tracking for one project (stage / venue / title / note). */
    'submissions.set': {
      input: {
        projectKey: string
        stage?: SubmissionStage | null
        venue?: string
        title?: string
        note?: string
      }
      output: {
        ok: boolean
        message: string
        submission?: SubmissionRow | null
        submissions?: Record<string, SubmissionRow>
      }
    }
    /** Update Dashboard personalization (page background, accent color, card opacity). */
    'personalization.set': {
      input: { background?: string | null; accent?: string | null; cardOpacity?: number | null }
      output: {
        ok: boolean
        message: string
        personalization?: Personalization
        path?: string
      }
    }
    /** Restore Dashboard personalization to the built-in defaults. */
    'personalization.reset': {
      input: Record<string, never>
      output: {
        ok: boolean
        message: string
        personalization?: Personalization
        path?: string
      }
    }
    /** List installed Agents with their model and reasoning-effort catalogs. */
    'agents.modelCatalog': {
      input: { projectPath?: string; refresh?: boolean }
      output: {
        ok: boolean
        agents: Array<{
          agent: string
          models: AgentModelOption[]
          defaultModel: string
          defaultEffort: string
          message?: string
        }>
        message?: string
      }
    }
    /** List enabled installed Agents using Orca's installed-agent rules. */
    'agents.installed': {
      input: { projectPath?: string; refresh?: boolean }
      output: {
        ok: boolean
        agents: Array<{ id: string; name: string; default: boolean }>
        message?: string
      }
    }
    /** Persist the Agent cards shown in one project's reassignment panel. */
    'projects.agentCards.set': {
      input: { projectKey?: string; projectPath?: string; cards: AgentCard[]; hideDefaultCards?: boolean
        assignment?: { workspaceId: string; roles: string[]; agent: string; model?: string; effort?: string }
      }
      output: { ok: boolean; message: string; cards: AgentCard[] }
    }
    /** Persist the global Agent cards and optionally update roles assigned to a changed card. */
    'global.agentCards.set': {
      input: {
        cards: AgentCard[]
        hideDefaultCards?: boolean
        roleUpdates?: Array<{ role: string; agent: string; model?: string; effort?: string } | { role: string; clear: true }>
      }
      output: {
        ok: boolean
        message: string
        cards: AgentCard[]
        agents?: AgentMap
        overrides?: Record<string, { agent?: string; model?: string | null }>
      }
    }
    /** Read the global cross-agent assignment defaults. */
    'global.agents.get': {
      input: Record<string, never>
      output: {
        agents: AgentMap
        overrides: Record<string, { agent?: string; model?: string | null }>
        agentCards?: AgentCard[]
        path: string
        baseAgents: AgentMap
      }
    }
    /** Update one role's global model assignment (project-level settings still win). */
    'global.agents.set': {
      input: { role: string; agent?: string; model?: string; effort?: string; clear?: boolean }
      output: {
        ok: boolean
        message: string
        agents?: AgentMap
        overrides?: Record<string, { agent?: string; model?: string | null }>
      }
    }
    /** Clear all global Agent assignments back to the built-in defaults. */
    'global.agents.reset': {
      input: Record<string, never>
      output: {
        ok: boolean
        message: string
        agents?: AgentMap
        overrides?: Record<string, { agent?: string; model?: string | null }>
      }
    }
  }
  interface PluginPanelEvents {
    'runs.changed': { runId?: string; reason: string }
    'projects.changed': { reason: string; projectKey?: string; projectPath?: string }
    'submissions.changed': { reason: string; projectKey?: string }
    'personalization.changed': { reason: string }
    'global.changed': { reason: string; role?: string; agent?: string; model?: string }
  }
}
