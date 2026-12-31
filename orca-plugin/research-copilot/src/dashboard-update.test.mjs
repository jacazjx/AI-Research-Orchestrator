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
  const calls = [], restarts = [], notices = [], waits = []
  const orca = {log() {},host:{async call(name,params) {
    if (name === 'notifications.show') notices.push(params)
    else assert.equal(name,'statusBar.update')
  }}}
  const check = async (output,version = '1.4.320', pending = [], restarted = true) => {
    await checkDashboardUpdate(orca,file,async (cmd,args) => {
      calls.push([cmd,...args])
      if (cmd === 'python') {
        assert.equal(args[1],'startup')
        assert.equal(args[3],resources)
        if (output instanceof Error) throw output
        return {stdout:output}
      }
      assert.deepEqual(args,['status','--environment','local','--json'])
      if (pending.length) {
        const reply = pending.shift()
        if (reply instanceof Error) throw reply
        return {stdout:JSON.stringify({result:reply})}
      }
      return {stdout:JSON.stringify({result:{app:{pid:321,running:true},runtime:{appVersion:version,state:'ready'}}})}
    }, (exe,pid) => { restarts.push([exe,pid]); return restarted }, ms => waits.push(ms))
  }
  return {save:version=>fs.writeFileSync(file,JSON.stringify({...config,version})),folder,calls,restarts,notices,waits,check}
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
  assert.deepEqual(f.waits,[])
  assert.deepEqual(f.restarts,[])
  await f.check('Patched\r\nRESTART_REQUIRED\r\n')
  assert.deepEqual(f.restarts,[[path.join(f.folder,'Orca.exe'),321]])
})

test('a late repair tells the user when the restored entry becomes visible', async t => {
  const f = fixture(t)
  f.save('1.4.314')
  await f.check('RESTART_REQUIRED','1.4.320',[],false)
  assert.equal(f.notices.length,1)
  assert.match(f.notices[0].body,/已修复.*重启 Orca.*右侧/)
})

test('slow desktop startup retries only status, then patches and restarts the ready instance once', async t => {
  const f = fixture(t)
  f.save('1.4.314')
  await f.check('RESTART_REQUIRED','1.4.320',[
    new Error('status failed'),
    {app:{pid:77,running:true,restarting:true},runtime:{appVersion:'1.4.320'}},
    {app:{pid:88,running:true},runtime:{appVersion:'1.4.320',state:'starting',reachable:false}}
  ])
  assert.deepEqual(f.waits,[1000,2500,5000])
  assert.deepEqual(f.calls.map(c=>c[0] === 'python' ? c[2] : c[1]),['status','status','status','status','startup'])
  assert.deepEqual(f.restarts,[[path.join(f.folder,'Orca.exe'),321]])
  assert.equal(f.notices.length,0)
})

test('a persistently unavailable desktop stops after four reads and reports once', async t => {
  const f = fixture(t)
  f.save('1.4.314')
  await f.check('RESTART_REQUIRED','1.4.320',Array(4).fill(new Error('runtime unavailable')))
  assert.deepEqual(f.calls.map(c=>c[1]),Array(4).fill('status'))
  assert.equal(f.notices.length,1)
  assert.equal(f.restarts.length,0)
})
