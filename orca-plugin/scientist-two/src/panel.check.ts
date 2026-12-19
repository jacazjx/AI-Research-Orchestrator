// @ts-nocheck -- Node built-in typings are not bundled with the plugin typings.
// `orca plugin check .` renders the panel once per scenario.
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { defineCheck } from 'orca/testing'

const here = path.dirname(fileURLToPath(import.meta.url))
const fixtures = path.resolve(here, '..', 'fixtures')

function workspace(pathName: string) {
  const projectPath = path.join(fixtures, pathName)
  return {
    results: {
      'workspace.readContext': { workspaceId: 'w1', branch: 'main', displayName: pathName, terminals: [] },
      'workspace.list': {
        workspaces: [{ id: 'w1', path: projectPath, name: pathName, kind: 'worktree', branch: 'main', hostId: 'local', project: pathName, projectId: 'p1' }], truncated: false
      }
    }
  }
}

export default defineCheck({
  empty: {},
  running: workspace('project-running'),
  gate: workspace('project-gate'),
  completed: workspace('project-complete')
})
