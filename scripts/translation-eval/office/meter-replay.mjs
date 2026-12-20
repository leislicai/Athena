// Reuse only numeric usage buckets from saved office receipts. These are
// synthetic turn boundaries: one receipt, or two deliberately paired receipts.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { dsh } from '../loop-v7/connection.mjs'

const { comparisonMetricsOf } = await import(join(dsh,'apps/athena-client/src/client/state/conversation/metrics.ts'))
const { deriveTurnTokenUsage } = await import(join(dsh,'packages/llm/token-meter/src/turn-usage.ts'))
const files=process.argv.slice(2)
assert(files.length,'Provide saved office runs as .jsonl files')
const buckets=['inputTokens','outputTokens','totalTokens','cacheReadTokens','cacheWriteTokens','reasoningTokens']
const reports=files.flatMap(file=>readFileSync(file,'utf8').split('\n').filter(Boolean).flatMap(line=>{
  const {steps}=JSON.parse(line)
  return steps.flatMap(step=>{
    if(!step.text?.trim() && !step.calls?.length)return []
    return [Object.fromEntries(buckets.filter(k=>Number.isSafeInteger(step.usage?.[k])).map(k=>[k,step.usage[k]]))]
  })
}))
const metered=reports.filter(r=>r.totalTokens>0 && r.outputTokens>0)
const zeros=reports.filter(r=>r.totalTokens===0 && r.outputTokens===0)
function project(set){
  const events=[]
  const append=(type,step,data={})=>events.push({type,seq:events.length+1,time:events.length*10,data:{turn:1,step,...data}})
  append('turn/start',1)
  for (const [i,usage] of set.entries()){
    append('step/start',i+1)
    append('assistant/message',i+1,{usage,message:{source:{model:'example',provider:'mock'},
      content:[{type:'text',text:'Example'}]},stream:[]})
    append('step/end',i+1)
  }
  append('turn/end',set.length,{reason:{kind:'completed'}})
  const metrics=comparisonMetricsOf(events.map(event=>({type:'event',event}))).get(1)
  const total=deriveTurnTokenUsage(events)?.totalTokens
  return {previous:total>0?total:undefined,current:metrics?.usage?.totalTokens,
    cache:metrics?.usage?.cacheReadTokens,timed:!!metrics?.timing}
}
function summarize(turns){
  const rows=turns.map(project)
  return {
    turns:rows.length,previous:rows.filter(r=>r.previous!==undefined).length,
    current:rows.filter(r=>r.current!==undefined).length,
    cacheKnown:rows.filter(r=>r.cache!==undefined).length,
    timed:rows.filter(r=>r.timed).length,
    changedTotals:rows.filter(r=>r.previous!==undefined && r.current!==undefined && r.previous!==r.current).length,
  }
}
// Use the first all-zero observation, if present. Do not infer its frequency
// in a multi-step task from these artificial combinations.
const single=summarize(reports.map(r=>[r]))
const pairs=summarize(zeros.length?metered.flatMap(r=>[[r,zeros[0]],[zeros[0],r]]):[])
const complete=summarize(metered.slice(1).map((r,i)=>[metered[i],r]))
assert.equal(pairs.current,0)
assert.equal(complete.changedTotals,0)
console.log(JSON.stringify({files:files.length,positive:metered.length,allZero:zeros.length,
  single,simulatedWithZero:pairs,simulatedComplete:complete},null,2))
