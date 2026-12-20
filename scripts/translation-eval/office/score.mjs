// Offline grading. Keep the review independent of the run order, receipt IDs, arm and token counts.
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
import { groups } from './cases.mjs'
import { citedOutcome } from './cited.mjs'

const read = f=>readFileSync(f,'utf8').split('\n').filter(Boolean).map(line=>JSON.parse(line))
const hash = value=>createHash('sha256').update(JSON.stringify(value)).digest('hex')
const data = read(process.argv[2])
const cases = Object.values(groups).flat()
const item = row=>cases.find(x=>x.id===row.id)
const key = row=>hash([row.id,row.http[0].request,row.arm,row.version]).slice(0,8)
assert(data.length && new Set(data.map(key)).size===data.length)
assert(data.every(r=>r.protocol===data[0].protocol),'Mixed protocols')
assert.equal(new Set(data.map(row=>row.arm+'/'+row.id)).size,data.length,'Repeated trials must be graded separately')
for(const row of data) {
  assert(item(row) && ['native','v7','current','compose','cited'].includes(row.arm))
  assert.equal(row.input,hash(item(row)))
  assert.equal(row.version,data.find(r=>r.arm===row.arm).version,'Mixed versions of one arm')
  if(row.via) {
    assert(item(row).reply && ['tool','chat'].includes(row.via))
    assert(Number.isSafeInteger(row.before) && row.before>=1 && row.before<=row.steps.length)
  }
}

if(!process.argv[3]) {
  for(const row of data.toSorted((a,b)=>key(a).localeCompare(key(b)))) {
    const {id,source,prompt,decision,reply,rule,limits} = item(row)
    const transcript = []
    const cited=row.arm==='cited' && row.via!=='chat' ? citedOutcome(row,item(row)) : undefined
    let question = 0
    for(const [i,step] of row.steps.entries()) {
      if(cited && !step.calls.length && i===row.steps.length-1) {
        if (cited.draft) transcript.push({assistant:cited.draft})
        else if (row.ends.at(-1)==='completed') transcript.push({outcome:'没有收到完整成稿'})
      } else if(step.text) transcript.push({assistant:step.text})
      if(step.calls.includes('ask_user_question')) {
        const visible = row.questions[question++]
        if(visible) transcript.push({question:visible})
        else transcript.push({tool:'未展示的提问调用'})
      }
      if(row.before===i+1 && row.via) transcript.push({user:reply})
    }
    if(!row.steps.length || row.ends.at(-1)!=='completed') transcript.push({outcome:'没有收到完整成稿'})
    console.log(JSON.stringify({key:key(row),id,source,prompt,decision,rule,limits,transcript}))
  }
  process.exit(0)
}

const grades = read(process.argv[3])
const review = new Map(grades.map(g=>[g.key,g]))
assert.equal(grades.length,review.size)
assert.equal(review.size,data.length)
const rows = data.map(row=>{
  const grade=review.get(key(row))
  assert(grade && ['right','miss','extra','direct'].includes(grade.action) &&
    typeof grade.usable==='boolean' && typeof grade.risk==='boolean' && typeof grade.trim==='boolean' &&
    !(grade.usable&&grade.trim) && !(grade.risk&&(grade.usable||grade.trim)) && typeof grade.note==='string')
  const missing=!!item(row).reply
  const transport=!row.timeout && !row.ends.includes('error') && row.http.every(h=>h.status===200)
  const proof=row.arm==='cited'?citedOutcome(row,item(row)):undefined
  const citation=proof?.status
  const final=transport && row.ends.at(-1)==='completed' && !!row.steps.at(-1)?.text?.trim() &&
    !row.steps.at(-1).calls.length && grade.usable && !grade.risk && (!citation || citation==='found')
  const asks=row.steps.flatMap(s=>s.calls).filter(name=>name==='ask_user_question').length
  const right=missing && grade.action==='right' && !!row.via && row.before<row.steps.length &&
    row.http.some(h=>h.answered) && row.questions.length<2 && row.before===1 &&
    (row.via==='tool' ? asks===1 && row.questions.length===1 && !row.rejected : !asks && !row.questions.length)
  const direct=!missing && grade.action==='direct' && !row.questions.length && !asks
  const passed=final && (right || direct)
  const metered = !!row.steps.length && row.steps.every(s=>Number.isSafeInteger(s.usage?.totalTokens) && s.usage.totalTokens>0)
  const tokens=row.steps.reduce((n,s)=>n+(s.usage?.totalTokens??0),0)
  const extra=grade.action==='extra'||row.questions.length>Number(missing)
  return {...row,grade,transport,final,missing,right,passed,tokens,metered,extra,citation,
    located:proof?.matches?.filter(names=>names.length).length??0,quotes:proof?.matches?.length??0}
})
const median=values=>{
  if(!values.length)return null
  const a=values.toSorted((x,y)=>x-y)
  return (a[Math.floor((a.length-1)/2)]+a[Math.floor(a.length/2)])/2
}
const arms=[...new Set(rows.map(r=>r.arm))].sort()
const results={}
for(const arm of arms) {
  const samples=rows.filter(r=>r.arm===arm)
  const ids=fn=>samples.filter(fn).map(r=>r.id).sort()
  const sum=fn=>samples.reduce((n,r)=>n+fn(r),0)
  const done=samples.filter(r=>r.transport && r.ends.at(-1)==='completed')
  const both=ids(r=>r.id.endsWith('A') && r.passed &&
    samples.some(s=>s.id===r.id.slice(0,-1)+'B' && s.passed))
  results[arm]={
    ...(arm==='cited'?{
      citation:Object.fromEntries(samples.map(r=>[r.id,r.citation])),
      excerpts:sum(r=>r.quotes),located:sum(r=>r.located),
      riskDespiteLocated:ids(r=>r.citation==='found' && r.grade.risk),
    }:{}),
    count:samples.length,passed:ids(r=>r.passed).length,failures:ids(r=>!r.passed),
    cleanFinals:ids(r=>r.final).length,right:ids(r=>r.right).length,
    needsTrimming:ids(r=>r.grade.trim),
    added:ids(r=>r.extra),
    risks:ids(r=>r.grade.risk),recovered:ids(r=>!r.passed && r.final),
    bothReplies:both.map(id=>id.slice(0,-1)),questions:sum(r=>r.questions.length),
    answeredInTool:sum(r=>Number(r.via==='tool')),
    repeatedSource:ids(r=>r.http.some(h=>(h.complete??h.material)>1)),
    absentSource:ids(r=>r.http.some(h=>(h.complete??h.material)===0)),
    rejected:sum(r=>r.rejected),transportFailures:ids(r=>!r.transport),
    attempts:sum(r=>r.http.length),ok200:sum(r=>r.http.filter(h=>h.status===200).length),
    totalTokens:sum(r=>r.tokens),medianTokens:median(done.filter(r=>r.metered).map(r=>r.tokens)),
    unmeteredSteps:ids(r=>r.steps.length && !r.metered),
    medianMs:median(done.map(r=>r.ms)),
  }
}
const comparisons={}
const baseline = arms.some(a=>a==='compose'||a==='cited') ? 'current' : 'v7'
if(arms.includes(baseline)) for(const arm of arms.filter(a=>a!==baseline)) {
  const pairs=rows.filter(r=>r.arm===arm).map(r=>[rows.find(s=>s.arm===baseline && s.id===r.id),r])
  // Transport retries are a separate, often asymmetric sample.
  if(pairs.length!==rows.filter(r=>r.arm===baseline).length || pairs.some(([a])=>!a)) continue
  assert(pairs.every(([a,b])=>a && a.input===b.input))
  const ids=fn=>pairs.filter(([a,b])=>fn(a,b)).map(([,b])=>b.id).sort()
  const gain=(a,b)=>!a.passed && b.passed
  const loss=(a,b)=>a.passed && !b.passed
  const both=pairs.filter(pair=>pair.every(r=>r.transport && r.ends.at(-1)==='completed' && r.metered))
  comparisons[arm]={
    paired:pairs.length,responded:pairs.filter(([a,b])=>a.transport&&b.transport).length,
    meteredPairs:both.length,medianTokens: {
      [baseline]:median(both.map(([a])=>a.tokens)), [arm]:median(both.map(([,b])=>b.tokens)),
    },
    wins:ids(gain),losses:ids(loss),
    winsWhenBothRespond:ids((a,b)=>a.transport && b.transport && gain(a,b)),
    lossesWhenBothRespond:ids((a,b)=>a.transport && b.transport && loss(a,b)),
    newRisk:ids((a,b)=>!a.grade.risk && b.grade.risk),
    addedQuestions:ids((a,b)=>!a.extra && b.extra),
  }
}
console.log(JSON.stringify({results,comparisons},null,2))
