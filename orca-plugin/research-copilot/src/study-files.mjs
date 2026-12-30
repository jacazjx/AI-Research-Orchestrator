import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { roleIds, roleProfile, WORKFLOW_ROLES } from './memory.mjs'

export const template = fileURLToPath(new URL('../WORKFLOW.md', import.meta.url))

// Development reads the editable Markdown. Standalone installs use the same
// files bundled by scripts/gen_prompts.py.
export function promptFiles() {
  const root = path.resolve(path.dirname(template), '..', '..')
  const source = path.join(root, 'prompts')
  if (!fs.existsSync(path.join(source, 'common.md'))) {
    return JSON.parse(fs.readFileSync(path.join(path.dirname(template), 'role-prompts.json'), 'utf8'))
  }
  const files = ['common.md', ...Object.keys(WORKFLOW_ROLES).map(id => 'roles/' + id + '.md')]
  return Object.fromEntries(files.map(name => [name, fs.readFileSync(path.join(source, name), 'utf8')]))
}

// Both new studies and in-place upgrades use the same runtime and role descriptions.
export function snapshotWorkflow(root, roles, content, graph) {
  fs.writeFileSync(path.join(root, 'WORKFLOW.md'), content)
  for (const file of ['STATE.md', 'SCORING.md']) {
    fs.copyFileSync(path.join(path.dirname(template), file), path.join(root, file))
  }
  fs.cpSync(path.join(path.dirname(template), 'rules'), path.join(root, 'rules'), { recursive: true })
  for (const file of ['memory.mjs', 'state.mjs', 'review.mjs', 'decisions.mjs', 'exploration.mjs', 'solution.mjs', 'delivery.mjs', 'zotero.mjs']) {
    fs.copyFileSync(path.join(path.dirname(template), 'src', file), path.join(root, file))
  }
  const files = promptFiles()
  const dest = path.join(root, 'prompts')
  fs.mkdirSync(path.join(dest, 'roles'), { recursive: true })
  fs.writeFileSync(path.join(dest, 'common.md'), files['common.md'])
  const catalog = path.join(root, 'skills/index.json')
  const enabled = fs.existsSync(catalog)
    ? new Set(JSON.parse(fs.readFileSync(catalog, 'utf8')).skills.map(skill => skill.id)) : undefined
  const roster = {}
  for (const id of roleIds(graph.routes)) {
    const { profile, markdown } = roleProfile(files['roles/' + id + '.md'], id, graph, enabled)
    const { label, group, prompt, contacts } = profile
    fs.writeFileSync(path.join(root, prompt), markdown)
    roster[id] = { ...roles[id], label, group, prompt, contacts }
  }
  fs.writeFileSync(path.join(root, 'roles.json'), JSON.stringify(roster, null, 2))
}
