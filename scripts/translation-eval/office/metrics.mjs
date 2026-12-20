// Feed scripted usage reports through the actual streaming adapter and DSH
// turn. No provider connection or chat history is needed.
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { dsh } from '../loop-v7/connection.mjs'
import { loadHost, inspect, run } from './loop.mjs'
import { offline } from './offline.mjs'

const { comparisonMetricsOf } = await import(join(dsh,'apps/athena-client/src/client/state/conversation/metrics.ts'))
const { deriveTurnTokenUsage } = await import(join(dsh,'packages/llm/token-meter/src/turn-usage.ts'))
const host=await loadHost('current')
const item={id:'usage',file:'虚构细则.txt',prompt:'根据安排写一句提醒-δ',source:'安排-φ\n'+'资料'.repeat(200),
  rule:'不提供的判分-μ',reply:'周一上午'}
const full={prompt_tokens:60,completion_tokens:10,total_tokens:70,prompt_tokens_details:{cached_tokens:30}}
const zero={prompt_tokens:0,completion_tokens:0,total_tokens:0}
const scenarios={
  complete:[full,full], zeroFirst:[zero,full], zeroLast:[full,zero],
  missingLast:[full,undefined], zeroSingle:[zero], positiveSingle:[full],
}
const rows=[]
for(const [name,usage] of Object.entries(scenarios)){
  let step=0
  const wire=await offline(body=>({...inspect(body),step:step++}),
    ()=>step<usage.length?{questions:[{id:'date',question:'什么时间？'}]}:'虚构提醒',
    receipt=>usage[receipt.step])
  const replay={
    async setup(){},
    answer(){return {answers:[{id:'date',selected:[],custom:item.reply}]}},
    async revise({agent}){
      const events=agent.session.snapshotEvents()
      const start=events.findIndex(e=>e.type==='turn/start')
      const end=events.findIndex(e=>e.type==='turn/end')
      assert(start>=0 && end>start)
      const turn=events.slice(start,end+1)
      const projected=comparisonMetricsOf(turn.map(event=>({type:'event',event}))).get(turn[0].seq)
      const unfiltered=deriveTurnTokenUsage(turn)
      rows.push({
        name, reports:turn.flatMap(event=>event.type==='assistant/message'?[event.data.usage?.totalTokens??null]:[]),
        rawTotal:unfiltered?.totalTokens??null,displayed:projected?.usage?.totalTokens??null,
        timed:!!projected?.timing,steps:projected?.activity?.steps,answers:projected?.activity?.answers,
        warning:projected?.usageWarning,
      })
    },
  }
  try{
    const row=await run({item,arm:'current',sim:'history'},host,wire.adapter,replay)
    assert.deepEqual(row.ends,['completed'])
    assert.equal(row.rejected,0)
    assert.equal(step,usage.length)
  }finally{wire.close()}
}
console.log(JSON.stringify(rows,null,2))
for(const row of rows){
  assert.equal(row.displayed,row.name==='complete'?140:row.name==='positiveSingle'?70:null,row.name)
  assert(row.timed)
  assert.equal(row.steps,scenarios[row.name].length)
  assert.equal(row.answers,row.steps-1)
}
