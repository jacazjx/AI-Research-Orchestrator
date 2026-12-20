// Study-local controls. All participants call this from their own Orca session.
import fs from 'node:fs'
import { fileURLToPath } from 'node:url'
import { apply, contacts, current, readPlan, readLessons, taskPrompt } from './memory.mjs'

const root = fileURLToPath(new URL('.', import.meta.url))
const [action, arg, role, rev] = process.argv.slice(2)
const actor = process.env.ORCA_AGENT_SESSION_ID || process.env.ORCA_TERMINAL_HANDLE
const print = data => console.log(JSON.stringify(data, null, 2))
try {
  if (action === 'show') {
    print(current(root))
  } else if (action === 'contacts') {
    print(contacts(root, arg))
  } else if (action === 'plan') {
    print(readPlan(root))
  } else if (action === 'lessons') {
    print(readLessons(root, arg === 'all' ? Infinity : 30))
  } else if (action === 'prompt') {
    const state = current(root)
    const task = state.tasks.find(t => t.id === arg && t.state === 'ready')
    if (!task || state.status === 'paused') throw new Error('任务未开放认领')
    console.log(taskPrompt(root, task))
  } else if (action === 'apply' || action === 'claim') {
    const change = action === 'claim' ? { action, task: arg, role, rev: Number(rev) }
      : JSON.parse(fs.readFileSync(arg === '-' ? 0 : arg, 'utf8').replace(/^\uFEFF/, ''))
    const updated = apply(root, {
      ...change, actor: actor || change.actor || process.env.RESEARCH_COPILOT_ACTOR,
      terminal_handle: change.action === 'claim' ? process.env.ORCA_TERMINAL_HANDLE : change.terminal_handle
    })
    print({ rev: updated.rev, status: updated.status, next: updated.next })
  } else throw new Error('node state.mjs plan | show | contacts <role> | lessons [all] | claim <task> <role> <rev> | apply <file|-> | prompt <task>')
} catch (error) {
  console.error(error.message)
  process.exitCode = 1
}
