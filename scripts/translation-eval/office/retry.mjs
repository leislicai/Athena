// Examine what the model actually sees after an interrupted answer.
// Requests pass through the real host, agent and streaming transport, offline.
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { writeFileSync } from 'node:fs'
import { dsh } from '../loop-v7/connection.mjs'
import { loadHost, inspect, run } from './loop.mjs'
import { offline } from './offline.mjs'

const client=join(dsh,'apps/athena-client/src/client')
const {messagesOf}=await import(join(client,'state/conversation/messages.ts'))
const {completeSubmission,confirmSubmission}=await import(join(client,'conversation/use-message-resources.ts'))
const host=await loadHost('current')
const item={id:'retry',file:'活动记录.txt',prompt:'只写一条群通知-Δ',rule:'不出现的评分标准-ξ',
  source:'当天安排-λ\n班级九点西廊，志愿者两点东台。',reply:'确认发给志愿者-σ'}
const rows=[]
for(const answered of [false,true]){
  for(const reuse of [false,true]){
    let n=0
    const wire=await offline(inspect,()=>{
      n++
      if(answered && n===1)return {questions:[{id:'audience',question:'发给谁？'}]}
      if(n===(answered?2:1))return Response.json({error:{message:'synthetic unavailable'}},{status:400})
      return '已恢复'
    })
    const replay={
      async setup(){},
      answer(){return {answers:[{id:'audience',selected:[],custom:item.reply}]}},
      async revise({agent,session,send,original,library,path}){
        const entries=agent.session.snapshotEvents().map(event=>({type:'event',event}))
        const messages=messagesOf(entries)
        const first=messages.find(row=>row.role==='user')
        assert.equal(first.requestId,original)
        assert.equal(messages.at(-1).role,'reply-failed')
        const previous=library.messageLinksForSequences(session,[Number(first.id)],original)
        const initial=completeSubmission(session,first,previous[first.id])
        assert.equal(initial.length,1)
        assert.equal(messages.filter(m=>m.decision).length,answered?1:0)
        const local={messageResourcesBatch:async req=>library.messageLinksForSequences(req.sessionId,req.messageSeqs,req.lastRequestId)}
        writeFileSync(path,'updated-version-Δ')
        const newer=await library.importFile(path)
        assert.equal(newer.version.versionNumber,2)
        const confirmed=await confirmSubmission(local,session,first,initial)
        assert.equal(confirmed[0].versionNumber,1)
        assert.equal(confirmed[0].ref.excerpt,item.source)
        await send(first.text,reuse?confirmed.map(x=>x.ref):[])
        const all=messagesOf(agent.session.snapshotEvents().map(event=>({type:'event',event})))
        assert.deepEqual(all.filter(m=>m.role==='user').map(m=>m.text),[item.prompt,item.prompt])
        assert(library.unlink(previous[first.id][0].linkId))
        assert.equal(await confirmSubmission(local,session,first,initial),undefined)
      },
    }
    try{
      const row=await run({item,arm:'current',sim:'history',scopeProbe:true},host,wire.adapter,replay)
      assert.deepEqual(row.ends,['error','completed'])
      assert.equal(row.rejected,0)
      assert.deepEqual(row.http.map(h=>h.status),answered?[200,400,200]:[400,200])
      assert.equal(row.http.at(-1).complete,reuse?1:0)
      assert.equal(row.http.at(-1).answered,answered)
      assert(row.http.every(h=>h.complete<=1))
      rows.push({answered,reuse,ends:row.ends,requests:row.http.map(h=>({
        status:h.status,sourceCopies:h.complete,promptCopies:h.user,containsAnswer:h.answered,
      }))})
    }finally{wire.close()}
  }
}
console.log(JSON.stringify(rows,null,2))
