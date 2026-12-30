// Study-local controls. All participants call this from their own Orca session.
import { isBlindRanker, readsManuscript } from './review.mjs'
import { queryZotero } from './zotero.mjs'
import fs from 'node:fs'
import { fileURLToPath } from 'node:url'
import { apply, availableSkills, contacts, current, parseChange, readPlan, readProblem, readLessons, readEvents, readExploration, repairPlanEncoding, taskPrompt } from './memory.mjs'

const root = fileURLToPath(new URL('.', import.meta.url))
const [action, arg, role, rev] = process.argv.slice(2)
const actor = process.env.ORCA_AGENT_SESSION_ID || process.env.ORCA_TERMINAL_HANDLE
const print = data => console.log(JSON.stringify(data, null, 2))
try {
  // The blind CLI never prints parallel tasks, session IDs, the real idea ID or restored context.
  const snapshot = current(root)
  const owner = (actor || process.env.RESEARCH_COPILOT_ACTOR || '').replace(/^orca_session_id:/, '')
  const blind = snapshot.tasks.find(t => isBlindRanker(t.role) && t.owner === owner)
  if (blind && !['blind','rank'].includes(action)) throw new Error('盲排会话请仅使用 blind 和 rank 命令')
  if (action === 'blind') {
    const task = snapshot.tasks.find(t => t.id === arg && isBlindRanker(t.role))
    if (!task) throw new Error('未找到盲排任务')
    print({rev:snapshot.rev, task:task.id, state:task.state, packet:task.blind_packet})
  } else if (action === 'rank') {
    if (!blind || blind.id !== arg || blind.state !== 'active') throw new Error('请先认领此盲排任务')
    if (snapshot.rev !== Number(role)) throw new Error('版本已变化，请用 blind 重新查看版本')
    const ranking = 'artifacts/' + arg + '/ranking.json'
    const evidence = 'artifacts/' + arg + '/result.json'
    const ranks = JSON.parse(fs.readFileSync(root + ranking, 'utf8'))
    const data = { skipped:ranks.skipped === true, blind_packet:blind.blind_packet, ranking,
      passes_completed:ranks.passes?.length || 0, suspected_leaks:ranks.suspected_leaks || [] }
    fs.writeFileSync(root + evidence, JSON.stringify({task_id:arg, role:blind.role, idea_id:blind.idea_id,
      summary:data.skipped ? '跳过盲排' : '已提交盲排结果', inputs:[blind.blind_packet], data}, null, 2))
    const updated = apply(root, {action:'handoff', actor:owner, task:arg, rev:snapshot.rev, evidence,
      next:[{role:'meta_reviewer', idea_id:blind.idea_id, request:'独立评审'}]})
    print({rev:updated.rev, submitted:true})
  } else if (action === 'show') {
    const state = snapshot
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
  } else if (action === 'zotero') {
    const task = snapshot.tasks.find(t => owner && t.owner === owner && t.state === 'active')
    print(await queryZotero(task, arg, role, rev))
  } else if (action === 'skills') {
    print(availableSkills(root))
  } else if (action === 'exploration') {
    const own = snapshot.tasks.find(t => owner && t.owner === owner)
    if (own && ((own.writing?.phase === 'read' && !own.page_read) || (readsManuscript(own) && !own.first_read))) {
      throw new Error('请先完成独立初读')
    }
    print(readExploration(root))
  } else if (action === 'lessons') {
    print(readLessons(root, arg === 'all' ? Infinity : 30))
  } else if (action === 'events') {
    print(readEvents(root, arg === 'all' ? Infinity : 50))
  } else if (action === 'prompt') {
    const state = snapshot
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
  } else throw new Error('node state.mjs problem | plan | show | skills | zotero <search|item|text|bibtex> <value> | contacts <role> | exploration | lessons [all] | events [all] | claim <task> <role> <rev> | apply <file|-> | repair-encoding <task> <rev> <handoff.json> | prompt <task>')
} catch (error) {
  console.error(error.message)
  process.exitCode = 1
}
