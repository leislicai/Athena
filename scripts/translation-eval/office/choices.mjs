// Follow a real single-choice answer through the host, transport and transcript.
// A custom response deliberately uses the very same text as an offered label.
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { dsh } from '../loop-v7/connection.mjs'
import { loadHost, inspect, run } from './loop.mjs'
import { offline } from './offline.mjs'
import TokenMeter from '../../../vendor/deepseek-harness/packages/llm/token-meter/lib/index.js'

const { compactSurfaceRegion } = await import(join(dsh,'packages/compaction/compaction-basic/src/region.ts'))
const { messagesOf } = await import(join(dsh,'apps/athena-client/src/client/state/conversation/messages.ts'))
const selected = {label:'B-ν',description:'仅发门店内网-φ'}
const other = {label:'A-ρ',description:'仅发售后群-π'}
const question = {id:'channel',question:'哪个渠道-χ？',options:[other,selected]}
const item = {id:'choice',file:'虚构安排.txt',prompt:'起草一则通知-ξ',source:'虚构安排-κ\n'+'资料'.repeat(300),
  rule:'不提供的判分-μ',reply:selected.label}
const correction = '先只改标题-η'

async function exercise(arm,host,compact,custom) {
  const counts=[]
  let answered=0,compressed=0,recap
  const replay={
    async setup(ctx) {
      await ctx.plugin(TokenMeter)
      ctx.on('agent/pre-step',async ({agent},next)=>{
        if(compact && answered && !compressed) {
          const {session} = agent
          const start=session.surface.nodes.find(seq=>session.eventAt(seq).type!=='system/message')
          const end=session.surface.nodes.find(seq=>session.eventAt(seq).type==='tool/result')
          await compactSurfaceRegion({
            meter:ctx.tokenMeter,recover:()=>false,
            summarize:async()=>({summary:[{type:'text',text:'摘要-ψ'}],provider:'mock',model:'mock'}),
          },session,start,end,agent,{owner:'current-turn',stability:'whole-surface'})
          compressed++
        }
        return next()
      })
    },
    answer(request) {
      assert.equal(request.questions.length,1)
      assert.deepEqual(request.questions[0].options,question.options)
      answered++
      return {answers:[{id:question.id,...(custom?{selected:[],custom:item.reply}:{selected:[selected.label]})}]}
    },
    async revise({agent,context,original,send}) {
      assert.equal(answered,1)
      assert.equal(compressed,Number(compact))
      assert(context.requestSnapshots(original).snapshots.every(s=>!s.contextText.includes(selected.description)))
      await send(correction,[])
      const rows=messagesOf(agent.session.snapshotEvents().map(event=>({type:'event',event})))
      const decisions=rows.flatMap(m=>m.decision?[m.decision]:[])
      assert.deepEqual(decisions,[{question:question.question,answer:item.reply,...(custom?{}:{optionDescription:selected.description})}])
      recap=!!decisions[0].optionDescription
    },
  }
  const wire=await offline(body=>{
    const receipt=inspect(body)
    const serialized=JSON.stringify(body.messages)
    const copies=value=>serialized.split(value).length-1
    receipt.step=counts.length
    counts.push({material:receipt.complete,choice:copies(selected.description),other:copies(other.description),
      answer:copies(selected.label),summary:copies('摘要-ψ'),correction:copies(correction)})
    return receipt
  },()=>counts.length===1?{questions:[question]}:'模拟成稿')
  try {
    const result=await run({item,arm,sim:'history',scopeProbe:true},host,wire.adapter,replay)
    assert.deepEqual(result.ends,['completed','completed'])
    assert.equal(result.rejected,0)
    assert.equal(counts.length,3)
    for(const [i,c] of counts.entries()){
      const original=i>0 && !compact, restored=i===1 && compact
      assert.deepEqual(c,{
        material:Number(i<2),choice:Number(original || (restored && arm==='current' && !custom)),
        other:Number(original),answer:original?2:Number(restored),
        summary:Number(i>0 && compact),correction:Number(i===2),
      },arm+' step '+i+' compact='+compact+' custom='+custom)
    }
    return {arm,version:host.version,compact,custom,recap,initial:result.http[0].request,counts}
  } finally { wire.close() }
}

const results=[]
for(const arm of ['before-choices','current']){
  const host=await loadHost(arm)
  for(const compact of [false,true])for(const custom of [false,true])results.push(await exercise(arm,host,compact,custom))
}
assert.equal(new Set(results.map(r=>r.initial)).size,1,'First requests differ')
console.log(JSON.stringify(results,null,2))
