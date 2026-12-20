// Deterministic stress replay. A scripted model can repeat the question only
// while the API still advertises it. This is not a measurement of model behavior.
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { dsh } from '../loop-v7/connection.mjs'
import { loadHost, run, hash } from './loop.mjs'
import { offline } from './offline.mjs'

const client=join(dsh,'apps/athena-client/src/client/state/conversation')
const { messagesOf }=await import(join(client,'messages.ts'))
const { comparisonMetricsOf }=await import(join(client,'metrics.ts'))
const item={id:'draft',file:'虚构展览.txt',prompt:'写一份通知-Σ',source:'周五有小展-ψ',rule:'评审用-ζ'}
const nextPrompt='下一条消息-α'
const ask={id:'audience',question:'写给谁-ω？',options:[{label:'读者'},{label:'志愿者'}]}
const runs=[]
const names=['ask_user_question']

async function exercise(version,host,arm,kind) {
  const draft=kind==='zh' || kind==='en'
  const reply=draft?host.draftAnswer[kind]:ask.options[0].label
  const withdraw=draft && version==='current'
  let answered=0,following=false
  const requests=[]
  const wire=await offline(body=>{
    const step=requests.length
    const tools=(body.tools??[]).map(t=>t.function.name)
    const text=JSON.stringify(body.messages)
    const visible=step===0 || following || !withdraw
    assert.deepEqual(tools,visible?names:[],[version,arm,kind,step].join(' '))
    assert.equal(text.includes(host.guidance.split('\n')[0]),arm==='current')
    assert.equal(text.includes(nextPrompt),following)
    if(!following)assert.equal(text.split(item.source).length-1,1)
    assert(!text.includes(item.rule))
    if(step>0 && !following) {
      assert(text.includes(reply))
      assert.equal(text.includes('用户只要聊天草稿'),draft)
    }
    const record={step,tools:tools.length,request:hash(body)}
    requests.push(record)
    return record
  },()=>{
    if(following)return '下一轮完成'
    if(requests.length===1)return {questions:[ask]}
    if(draft && requests.at(-1).tools && requests.length<4)
      return {questions:[{...ask,id:'again-'+requests.length,question:'能否再选一次？'}]}
    return '聊天正文'
  })
  const replay={
    async setup(){},
    answer(req) {
      assert.equal(++answered,1)
      assert.equal(req.questions[0].id,ask.id)
      return {answers:[{id:ask.id,...(kind==='select'?{selected:[reply]}:{selected:[],custom:reply})}]}
    },
    async revise({agent,send}) {
      const entries=agent.session.snapshotEvents().map(event=>({type:'event',event}))
      const metrics=[...comparisonMetricsOf(entries).values()]
      assert.equal(metrics.length,1)
      assert.equal(metrics[0].activity.answers,1)
      assert.equal(!!metrics[0].headerChanged,withdraw)
      assert.deepEqual(messagesOf(entries).flatMap(m=>m.decision?[m.decision.answer]:[]),[reply])
      following=true
      await send(nextPrompt,[])
    },
  }
  try {
    const row=await run({item,arm,sim:'history',scopeProbe:true},host,wire.adapter,replay)
    assert.deepEqual(row.ends,['completed','completed'])
    assert.equal(answered,1)
    const retries=draft && !withdraw?2:0
    assert.equal(row.rejected,retries)
    assert.equal(requests.length,3+retries)
    return {version,arm,kind,first:requests[0].request,tools:requests.map(r=>r.tools),rejected:row.rejected}
  }finally{wire.close()}
}

for(const version of ['before-chat-only','current']) {
  const host=await loadHost(version)
  for(const arm of ['native','current'])for(const kind of ['zh','en','select','type'])
    runs.push(await exercise(version,host,arm,kind))
}
for(const arm of ['native','current'])
  assert.equal(new Set(runs.filter(r=>r.arm===arm).map(r=>r.first)).size,1)
console.log(JSON.stringify({sessions:runs.length,requests:runs.reduce((sum,r)=>sum+r.tools.length,0),runs},null,2))
