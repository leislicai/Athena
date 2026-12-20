// Reconstruct the submitted source after a newer version and another turn.
// Real DSH, document links, event projection and transport. No provider requests.
import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { dsh } from '../loop-v7/connection.mjs'
import { groups } from './cases.mjs'
import { loadHost, inspect, run, nextOffline } from './loop.mjs'
import { offline } from './offline.mjs'

const src=join(dsh,'apps/athena-client/src/client/state/conversation')
const {messagesOf}=await import(join(src,'messages.ts'))
const {submittedSourceOf}=await import(join(src,'submitted-source.ts'))
const host=await loadHost('current')
const rows=[]
const wire=await offline(inspect,nextOffline)
try {
  for(const item of groups.development){
    const replay={
      async setup(){},
      answer({questions}){
        assert(item.reply && questions.length===1)
        return {answers:[{id:questions[0].id,selected:[],custom:item.reply}]}
      },
      async revise({agent,send,original,library,path,session}){
        writeFileSync(path,'updated-version-Δ')
        const second=await library.importFile(path)
        assert.equal(second.version.versionNumber,2)
        const follow=await send('新问题，与上一份资料无关。',[])
        const entries=agent.session.snapshotEvents().map(event=>({type:'event',event}))
        const users=messagesOf(entries).filter(row=>row.role==='user')
        assert.deepEqual(users.map(row=>row.requestId),[original,follow])
        const [first,last]=users
        const page=library.messageLinksForSequences(session,users.map(row=>Number(row.id)),original)
        assert.equal(page[first.id].length,1)
        assert.equal(page[last.id].length,0)
        const [ref]=page[first.id]
        assert.equal(ref.fileId,second.file.fileId)
        assert.equal(ref.versionNumber,1)
        const read=submittedSourceOf(session,entries)
        const shown=read(first,ref)
        assert.equal(shown,item.source)
        assert.equal(read(last,ref),undefined)
        const truncated=entries.filter(({event})=>event.type!=='user/message' || event.data.source.kind!=='plugin:athena-library')
        assert.equal(submittedSourceOf(session,truncated)(first,ref),undefined)
        assert.equal(submittedSourceOf('another',entries)(first,ref),undefined)
        assert.equal(read(first,{...ref,versionId:second.version.versionId}),undefined)
        rows.push({id:item.id,asked:!!item.reply,version:ref.versionNumber,latest:second.version.versionNumber,chars:shown.length})
      },
    }
    const row=await run({item,arm:'current',sim:'history'},host,wire.adapter,replay)
    assert.deepEqual(row.ends,['completed','completed'])
    assert.equal(row.rejected,0)
    assert.equal(row.questions.length,item.reply?1:0)
    assert.equal(row.http.length,item.reply?3:2)
    // The old material remains readable locally, but is removed from new requests.
    assert.deepEqual(row.http.map(h=>h.complete),item.reply?[1,1,0]:[1,0],item.id)
  }
} finally { wire.close() }
console.log(JSON.stringify({sessions:rows.length,requests:rows.length*2+rows.filter(r=>r.asked).length,rows},null,2))
