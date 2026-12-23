import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { checkDashboardUpdate } from './dashboard-update.mjs'

function fixture(t) {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'rc-dashboard-'))
  t.after(() => fs.rmSync(folder, {recursive:true, force:true}))
  const resources = path.join(folder,'resources')
  const manifest = path.join(resources,'app.asar.unpacked','out','package.json')
  fs.mkdirSync(path.dirname(manifest), {recursive:true})
  fs.writeFileSync(manifest,JSON.stringify({version:'1.4.320'}))
  const file = path.join(folder,'dashboard-auto.json')
  const config = {resources,version:'1.4.314',python:'python'}
  const calls = [], restarts = [], notices = []
  const orca = {log() {},host:{async call(name,params) {
    if (name === 'notifications.show') notices.push(params)
    else assert.equal(name,'statusBar.update')
  }}}
  const check = async (output,version = '1.4.320') => {
    await checkDashboardUpdate(orca,file,async (cmd,args) => {
      calls.push([cmd,...args])
      if (cmd === 'python') {
        assert.equal(args[1],'startup')
        assert.equal(args[3],resources)
        if (output instanceof Error) throw output
        return {stdout:output}
      }
      return {stdout:JSON.stringify({result:{app:{pid:321,running:true},runtime:{appVersion:version}}})}
    }, (exe,pid) => restarts.push([exe,pid]))
  }
  return {save:version=>fs.writeFileSync(file,JSON.stringify({...config,version})),folder,calls,restarts,notices,check}
}

test('dashboard repair is opt-in, skips normal launches and ignores a different running build', async t => {
  const f = fixture(t)
  await f.check()
  f.save('1.4.320')
  await f.check()
  assert.equal(f.calls.length,0)
  f.save('1.4.314')
  await f.check('RESTART_REQUIRED','1.4.314')
  assert.equal(f.calls.length,1)
  assert.deepEqual(f.restarts,[])
})

test('only a confirmed repair requests a restart of the matching desktop', async t => {
  const f = fixture(t)
  f.save('1.4.314')
  await f.check('Already patched')
  await f.check(new Error('unrecognized navigation'))
  assert.equal(f.notices.length,1)
  assert.deepEqual(f.restarts,[])
  await f.check('Patched\r\nRESTART_REQUIRED\r\n')
  assert.deepEqual(f.restarts,[[path.join(f.folder,'Orca.exe'),321]])
})
