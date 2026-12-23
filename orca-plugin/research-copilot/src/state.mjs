// Study-local controls. All participants call this from their own Orca session.
import { readsManuscript } from './review.mjs'
import fs from 'node:fs'
import { fileURLToPath } from 'node:url'
import { apply, availableSkills, contacts, current, parseChange, readPlan, readProblem, readLessons, readEvents, repairPlanEncoding, taskPrompt } from './memory.mjs'

const root = fileURLToPath(new URL('.', import.meta.url))
const [action, arg, role, rev] = process.argv.slice(2)
const actor = process.env.ORCA_AGENT_SESSION_ID || process.env.ORCA_TERMINAL_HANDLE
const print = data => console.log(JSON.stringify(data, null, 2))
try {
  if (action === 'show') {
    const state = current(root)
    // Give independent readers the manuscript location without the upstream interpretation.
    state.tasks = state.tasks.map(task => {
      const opening = task.writing?.phase === 'read' && !task.page_read
      const manuscript = readsManuscript(task) && !task.first_read
      if (!opening && !manuscript) return task
      const { id, role, state, idea_id, round, owner, manuscript_version, preview } = task
      return { id, role, state, idea_id, round, owner, manuscript_version, preview,
        ...(opening && { writing: { phase:'read', page:task.writing.page } }) }
    })
    print(state)
  } else if (action === 'contacts') {
    print(contacts(root, arg))
  } else if (action === 'problem') {
    print(readProblem(root))
  } else if (action === 'plan') {
    print(readPlan(root))
  } else if (action === 'skills') {
    print(availableSkills(root))
  } else if (action === 'lessons') {
    print(readLessons(root, arg === 'all' ? Infinity : 30))
  } else if (action === 'events') {
    print(readEvents(root, arg === 'all' ? Infinity : 50))
  } else if (action === 'prompt') {
    const state = current(root)
    const task = state.tasks.find(t => t.id === arg && t.state === 'ready')
    if (!task || state.status === 'paused') throw new Error('任务未开放认领')
    console.log(taskPrompt(root, task))
  } else if (action === 'repair-encoding') {
    const [, taskId, revision, file] = process.argv.slice(2)
    print(repairPlanEncoding(root, taskId, Number(revision), fs.readFileSync(file)))
  } else if (action === 'apply' || action === 'claim') {
    const change = action === 'claim' ? { action, task: arg, role, rev: Number(rev) }
      : parseChange(fs.readFileSync(arg === '-' ? 0 : arg))
    const updated = apply(root, {
      ...change, actor: actor || change.actor || process.env.RESEARCH_COPILOT_ACTOR,
      terminal_handle: change.action === 'claim' ? process.env.ORCA_TERMINAL_HANDLE : change.terminal_handle
    })
    print({ rev: updated.rev, status: updated.status, next: updated.next })
  } else throw new Error('node state.mjs problem | plan | show | skills | contacts <role> | lessons [all] | events [all] | claim <task> <role> <rev> | apply <file|-> | repair-encoding <task> <rev> <handoff.json> | prompt <task>')
} catch (error) {
  console.error(error.message)
  process.exitCode = 1
}
