import fs from 'node:fs'
import path from 'node:path'

export const frameworkVersion = JSON.parse(fs.readFileSync(new URL('../orca-plugin.json', import.meta.url), 'utf8')).version
const marker = 'framework-version.json'

export function installedVersion(root) {
  const file = path.join(root, marker)
  return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')).version : null
}

export function needsUpgrade(root) {
  const version = installedVersion(root)
  return !version || version.localeCompare(frameworkVersion, 'en', {numeric:true}) < 0
}

export function stamp(root, backup) {
  fs.writeFileSync(path.join(root, marker), JSON.stringify({version:frameworkVersion, backup}, null, 2) + '\n')
}

// Build the complete replacement first. Only generated top-level files/directories
// are swapped. The backup is outside the run and outlives the staging lock.
export function installFramework(root, stage, backups) {
  const files = fs.readdirSync(stage)
  fs.mkdirSync(backups, {recursive:true})
  const backup = fs.mkdtempSync(path.join(backups, 'before-' + frameworkVersion + '-'))
  stamp(stage, path.relative(root,backup).split(path.sep).join('/'))
  const moved = [], installed = []
  try {
    for (const name of [...files,marker]) {
      const dest = path.join(root,name)
      if (fs.existsSync(dest)) {
        fs.renameSync(dest, path.join(backup,name))
        moved.push(name)
      }
      fs.renameSync(path.join(stage,name),dest)
      installed.push(name)
    }
  } catch (error) {
    for (const name of installed.reverse()) fs.renameSync(path.join(root,name),path.join(stage,name))
    for (const name of moved.reverse()) fs.renameSync(path.join(backup,name),path.join(root,name))
    throw error
  }
  return backup
}
