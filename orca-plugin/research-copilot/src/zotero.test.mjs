import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {spawn} from 'node:child_process'
import {checkZotero, queryZotero, setZotero, zoteroEnabled, zoteroHint} from './zotero.mjs'

const task = {role:'novelty_critic',state:'active'}
function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),'rc-literature-'))
  process.env.RESEARCH_COPILOT_ZOTERO = path.join(dir,'settings.json')
  t.after(() => {
    delete process.env.RESEARCH_COPILOT_ZOTERO
    fs.rmSync(dir,{recursive:true,force:true})
  })
  const script = `
    const lines = require('node:readline').createInterface({input:process.stdin})
    const reply = data => console.log(JSON.stringify({jsonrpc:'2.0',...data}))
    let ready = false
    lines.on('line', line => {
      const {id,method,params} = JSON.parse(line)
      if (method==='initialize') return reply({id,result:{protocolVersion:params.protocolVersion,capabilities:{tools:{}}}})
      if (method==='notifications/initialized') { ready=true; return }
      if (!ready) process.exit(1)
      reply({method:'notifications/message',params:{data:'ignored'}})
      if (method==='tools/list') return reply({id,result:{tools:['search_items','get_item_metadata','get_item_fulltext','get_collections'].map(s=>({name:'zotero_'+s}))}})
      if (method!=='tools/call') process.exit(1)
      const {name,arguments:args} = params
      if (args.query==='error') return reply({id,result:{isError:true,content:[{type:'text',text:'private error data'}]}})
      let text = JSON.stringify({name,args})
      if (name==='zotero_get_collections') text=process.env.FIXTURE_OFFLINE ? '# Zotero Collections\\n\\nError fetching collections: private' : 'private collection'
      if (name==='zotero_get_item_fulltext') text='x'.repeat(16000)+'end'
      reply({id,result:{content:[{type:'text',text}]}})
    })
  `
  return () => spawn(process.execPath,['-e',script],{windowsHide:true})
}

test('disabled, ineligible and pre-read sessions never start an MCP process',async t=>{
  fixture(t)
  const launch = () => assert.fail('unexpected server')
  assert.equal(zoteroEnabled(),false)
  assert.equal(zoteroHint(task),'')
  await assert.rejects(queryZotero(task,'search','a',0,launch),/已关闭/)
  setZotero(true)
  assert.match(zoteroHint(task),/zotero search/)
  assert.equal(zoteroHint({role:'blind_ranker'}),'')
  await assert.rejects(queryZotero({...task,role:'blind_ranker'},'text','A',0,launch),/已认领/)
  for (const reader of [{role:'paper_editor',writing:{phase:'read'}},{role:'peer_reviewer'},{role:'meta_reviewer'}]) {
    assert.match(zoteroHint(reader),/初读结果后/)
    await assert.rejects(queryZotero({...task,...reader},'item','A',0,launch),/独立初读/)
  }
  await assert.rejects(queryZotero(task,'delete','A',0,launch),/用法/)
  setZotero(false)
  await assert.rejects(checkZotero(launch),/已关闭/)
})

test('MCP checks expose no library content and reads preserve item keys, queries and text offsets',async t=>{
  const launch = fixture(t)
  setZotero(true)
  const result = await checkZotero(launch)
  assert.equal(result.ok,true)
  assert.doesNotMatch(result.message,/private/)
  const read=(action,value,start)=>queryZotero({...task,role:'paper_editor',story:{},first_read:{}},action,value,start,launch)
  const q='联邦学习 "a b"'
  assert.deepEqual(JSON.parse((await read('search',q)).text),{name:'zotero_search_items',args:{query:q,limit:10}})
  for (const action of ['item','bibtex']) {
    assert.deepEqual(JSON.parse((await read(action,'ABC12345')).text),{name:'zotero_get_item_metadata',
      args:{item_key:'ABC12345',format:action==='item'?'markdown':'bibtex'}})
  }
  const first=await read('text','ABC12345')
  assert.equal(first.next_offset,16000)
  assert.equal((await read('text','ABC12345',first.next_offset)).text,'end')
  await assert.rejects(read('search','error'),/文献库不可用/)
  process.env.FIXTURE_OFFLINE='yes'
  try { await assert.rejects(checkZotero(launch),/文献库不可用/) }
  finally { delete process.env.FIXTURE_OFFLINE }
})
