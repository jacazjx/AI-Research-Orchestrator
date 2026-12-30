// Control for an already briefed 6 x 2 study. Never initialize or reassign a task.
import fs from 'node:fs'
import path from 'node:path'
import { current, extractProblemPatch, graphFor, mergeProblem, readPlan, readProblem,
  WORKFLOW_ROLES, writeMemory } from '../orca-plugin/research-copilot/src/memory.mjs'
import { snapshotWorkflow, template } from '../orca-plugin/research-copilot/src/study-files.mjs'

const [root, revision, contract] = process.argv.slice(2)
const read = file => fs.readFileSync(file, 'utf8')
const json = file => JSON.parse(read(file))
const write = (file, data) => fs.writeFileSync(file, JSON.stringify(data, null, 2))

function migrate(stage) {
  const state = current(root)
  const plan = readPlan(root)
  const roles = json(path.join(root, 'roles.json'))
  if (state.run !== path.basename(root) || state.rev !== Number(revision)) throw new Error('研究编号或版本已变化')
  if (!plan.research_goal || !state.tasks.length || state.tasks.some(t => t.id === 't0')) {
    throw new Error('只能迁移已完成立项且仍有任务的研究')
  }
  if (roles.research_intake || Object.keys(roles).length !== 12 ||
      !Object.keys(roles).every(id => Object.hasOwn(WORKFLOW_ROLES, id))) {
    throw new Error('仅支持旧版 12 角色研究')
  }
  const oldWorkflow = read(path.join(root, 'WORKFLOW.md'))
  graphFor(oldWorkflow, roles)
  const home = path.resolve(root, '../../../.research_copilot')
  const projectFile = path.join(home, 'WORKFLOW.md')
  const workflow = read(template)
  const projectWorkflow = read(projectFile)
  if (projectWorkflow !== oldWorkflow && projectWorkflow !== workflow) {
    throw new Error('项目工作流有独立修改，请先确认要保留的交接路径')
  }
  const problem = mergeProblem(readProblem(root), extractProblemPatch(json(contract)))
  if (plan.review_target) {
    problem.review_target = plan.review_target
    delete plan.review_target
  }
  const { agent, model, effort } = roles.idea_proposer
  roles.research_intake = { agent, model, effort }
  roles.blind_ranker = { agent: 'claude' }
  snapshotWorkflow(stage, roles, workflow, graphFor(workflow))
  const backup = path.join(home, 'backups', state.run + '-rev' + state.rev)
  fs.mkdirSync(path.join(stage, 'memory'))
  state.role_sessions.research_intake = []
  state.role_sessions.blind_ranker = []
  state.rev++
  state.updated_at = new Date().toISOString()
  write(path.join(stage, 'memory/problem.json'), problem)
  write(path.join(stage, 'memory/plan.json'), plan)
  write(path.join(stage, 'memory/state.json'), state)
  fs.writeFileSync(path.join(stage, 'project.md'), workflow)

  // Back up only files replaced by this control. Install state last under the study lock.
  const files = ['solution.mjs', 'decisions.mjs', 'exploration.mjs', 'review.mjs', 'delivery.mjs', 'zotero.mjs', 'memory.mjs', 'state.mjs', 'STATE.md', 'SCORING.md',
    ...fs.readdirSync(path.join(stage,'rules')).map(name => 'rules/' + name),
    'prompts/common.md', ...Object.keys(roles).map(id => 'prompts/roles/' + id + '.md'),
    'roles.json', 'WORKFLOW.md', 'project.md', 'memory/problem.json', 'memory/plan.json', 'memory/state.json']
  const target = file => file === 'project.md' ? projectFile : path.join(root, file)
  fs.mkdirSync(path.dirname(backup), { recursive: true })
  fs.mkdirSync(backup)
  for (const file of files) {
    if (!fs.existsSync(target(file))) continue
    const copy = path.join(backup, file)
    fs.mkdirSync(path.dirname(copy), { recursive: true })
    fs.copyFileSync(target(file), copy)
  }
  const installed = []
  try {
    for (const file of files) {
      fs.renameSync(path.join(stage, file), target(file))
      installed.push(file)
    }
  } catch (error) {
    for (const file of installed.reverse()) {
      const copy = path.join(backup, file)
      if (fs.existsSync(copy)) fs.copyFileSync(copy, target(file))
      else fs.unlinkSync(target(file))
    }
    throw error
  }
  return { run: state.run, rev: state.rev, status: state.status, tasks: state.tasks.map(t => t.id), backup }
}

try {
  console.log(JSON.stringify(writeMemory(root, migrate)))
} catch (error) {
  console.error(error.message)
  process.exitCode = 1
}
