import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import {installFramework, installedVersion, needsUpgrade} from './upgrade.mjs'

test('an interrupted replacement restores both files and directories, including the old version', t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(),'rc-upgrade-'))
  t.after(() => fs.rmSync(root,{recursive:true,force:true}))
  const stage = path.join(root,'stage')
  for (const folder of [root,stage]) {
    fs.mkdirSync(path.join(folder,'prompts'),{recursive:true})
    fs.writeFileSync(path.join(folder,'prompts/common.md'),folder)
    fs.writeFileSync(path.join(folder,'state.mjs'),folder)
  }
  const version = path.join(root,'framework-version.json')
  fs.writeFileSync(version,JSON.stringify({version:'0.6.0'}))
  const rename = fs.renameSync
  t.mock.method(fs,'renameSync',(from,to) => {
    if (from === path.join(stage,'framework-version.json') && to === version) throw new Error('disk busy')
    rename(from,to)
  })
  assert.throws(()=>installFramework(root,stage,path.join(root,'backups')),/disk busy/)
  assert.equal(fs.readFileSync(path.join(root,'prompts/common.md'),'utf8'),root)
  assert.equal(fs.readFileSync(path.join(root,'state.mjs'),'utf8'),root)
  assert.equal(installedVersion(root),'0.6.0')
  assert.ok(needsUpgrade(root))
  fs.writeFileSync(version,JSON.stringify({version:'10.0.0'}))
  assert.equal(needsUpgrade(root),false)
})
