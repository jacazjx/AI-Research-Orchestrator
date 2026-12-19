// Shared panel <-> worker contract for the ScientistTwo Orca console.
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
  pending_gate?: { id: string; message?: string; phase?: string } | null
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
}

export type RunDetail = {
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
    agents?: Record<string, { agent?: string; model?: string | null }>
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

export type ControlAction = 'pause' | 'resume' | 'approve' | 'reject' | 'cancel' | 'reassign' | 'set-budget'

export type ControlOutcome = {
  ok: boolean
  message: string
  detail?: RunDetail | null
}

declare module 'orca' {
  interface PluginRequests {
    /** List research runs and available problem packs in the focused workspace. */
    'runs.list': {
      input: Record<string, never>
      output: { projectPath: string | null; runs: RunSummary[]; problems: ProblemInfo[] }
    }
    /** Full detail for one run (phases, tasks, events, evidence, audit). */
    'run.detail': {
      input: { runId: string }
      output: RunDetail
    }
    /** Apply a control action through the scientist-two CLI. */
    'run.control': {
      input: {
        runId: string
        action: ControlAction
        role?: string
        agent?: string
        note?: string
        key?: string
        value?: string
      }
      output: ControlOutcome
    }
    /** Launch `scientist-two run <runId>` in an Orca terminal of the focused workspace. */
    'run.engine': {
      input: { runId: string }
      output: { started: boolean; command?: string; message: string }
    }
    /** Create a new research run from a problem pack. */
    'run.create': {
      input: { problemPath: string; adapter: string; runId?: string }
      output: ControlOutcome
    }
  }
  interface PluginPanelEvents {
    'runs.changed': { runId?: string; reason: string }
  }
}
