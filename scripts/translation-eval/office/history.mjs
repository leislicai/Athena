// A synthetic summary deliberately drops one confirmed fact. Use the real
// DSH compaction transaction and inspect serialized requests, never a socket.
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { dsh } from '../loop-v7/connection.mjs'
import { loadHost, inspect, run } from './loop.mjs'
import { offline } from './offline.mjs'
import { waitingReview } from './waiting.mjs'
import TokenMeter from '../../../vendor/deepseek-harness/packages/llm/token-meter/lib/index.js'

const { compactSurfaceRegion } = await import(join(dsh,'packages/compaction/compaction-basic/src/region.ts'))
const { messagesOf } = await import(join(dsh,'apps/athena-client/src/client/state/conversation/messages.ts'))
const item = {
  id:'history', rule:'private-rubric-γ', file:'合成记录.txt', prompt:'只写一句-ξ',
  source:'选段-κ\n' + '虚构资料'.repeat(350), reply:'受众-ζ',
}
const date = '日期-η'
const correction = '改用受众-χ'
const summary = '简记-λ'
const first = {id:'audience',question:'受众？'}
const second = {id:'date',question:'日期？',options:[{label:date},{label:'日期-υ'}]}

async function history(arm, host, compact) {
  const counts = []
  const seenAnswers = []
  let answered = 0
  let compressed = false
  const replay = {
    async setup(ctx) {
      await ctx.plugin(TokenMeter)
      ctx.on('agent/pre-step',async ({agent},next)=>{
        if(compact && answered===2 && !compressed) {
          const {session} = agent
          const start = session.surface.nodes.find(seq=>session.eventAt(seq).type!=='system/message')
          const end = session.surface.nodes.find(seq=>session.eventAt(seq).type==='tool/result')
          await compactSurfaceRegion({
            meter:ctx.tokenMeter, recover:()=>false,
            summarize:async()=>({summary:[{type:'text',text:summary}],provider:'mock',model:'mock'}),
          },session,start,end,agent,{owner:'current-turn',stability:'whole-surface'})
          compressed = true
        }
        return next()
      })
    },
    answer(request) {
      assert.equal(request.questions.length,1)
      const {prompt,answers}=waitingReview(request)
      assert.equal(prompt.text,item.prompt)
      assert.deepEqual(answers.map(m=>m.decision.answer),answered ? [item.reply] : [])
      seenAnswers.push(answers.length)
      const question = request.questions[0]
      assert.equal(question.id, answered===0 ? first.id : second.id)
      return {answers:[answered++===0 ? {id:first.id,selected:[],custom:item.reply} : {id:second.id,selected:[date]}]}
    },
    async revise({agent,context,original,send}) {
      assert.equal(answered,2)
      assert.equal(compressed,compact)
      const snapshots=context.requestSnapshots(original).snapshots
      assert(snapshots.every(s=>!s.contextText.includes(item.reply) && !s.contextText.includes(item.prompt)))
      await send(correction,[])
      const projected=messagesOf(agent.session.snapshotEvents().map(event=>({type:'event',event})))
      assert.deepEqual(projected.filter(m=>m.role==='user').map(m=>m.text),[item.prompt,correction])
      assert.deepEqual(projected.flatMap(m=>m.decision?[m.decision.answer]:[]),[item.reply,date])
    },
  }
  const wire = await offline(body=>{
    const step = counts.length
    const receipt = inspect(body)
    const messages = JSON.stringify(body.messages)
    const copies = value => messages.split(value).length - 1
    counts.push({ prompt:copies(item.prompt), attachment:receipt.complete, audience:copies(item.reply),
      dateAnswer:body.messages.filter(m=>m.role==='tool' && JSON.stringify(m.content).includes(date)).length,
      revision:copies(correction), summary:copies(summary) })
    receipt.step = step
    return receipt
  },()=>counts.length===1 ? {questions:[first]} : counts.length===2 ? {questions:[second]} : '模拟成稿')
  try {
    const result = await run({item,arm,sim:'history',scopeProbe:true}, host, wire.adapter, replay)
    assert.deepEqual(result.ends,['completed','completed'])
    assert.equal(result.rejected,0)
    assert.equal(counts.length,4)
    for(const [i,c] of counts.entries()) {
      const inSummary = compact && i>=2
      const lost = inSummary && (arm==='before-recovery' || i===3)
      assert.deepEqual(c,{
        prompt:lost?0:1,attachment:i===3?0:1,audience:lost||i===0?0:1,
        dateAnswer:i>=2?1:0, revision:i===3?1:0,summary:inSummary?1:0,
      }, arm+' step '+i)
    }
    assert.deepEqual(seenAnswers,[0,1])
    return {arm,version:host.version,compact,counts,seenAnswers,initial:result.http[0].request}
  } finally { wire.close() }
}

const results = []
for(const arm of ['before-recovery','current']) {
  const host=await loadHost(arm)
  for(const compact of [false,true]) results.push(await history(arm,host,compact))
}
assert.equal(new Set(results.map(r=>r.initial)).size,1,'First requests differ')
console.log(JSON.stringify(results,null,2))
