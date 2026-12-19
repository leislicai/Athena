// Offline only. No application, credentials, provider or language model required.
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
import { cases, checkAnswer } from './cases.mjs'

const read=path=>readFileSync(path,'utf8').trim().split('\n').filter(Boolean).map(line=>JSON.parse(line))
const digest=s=>createHash('sha256').update(s).digest('hex')
const rows=read(process.argv[2])
const key=row=>digest(row.http[0].request).slice(0,8)
const itemFor=row=>cases.find(c=>c.id===row.id)
const median=xs=>{
  const values=xs.toSorted((a,b)=>a-b)
  return (values[Math.floor((values.length-1)/2)]+values[Math.floor(values.length/2)])/2
}
const reviewSet=rows.filter(row=>itemFor(row).needsAsk||!row.exact||row.questions.length)
assert.equal(new Set(reviewSet.map(key)).size,reviewSet.length)
if(!process.argv[3]){
  const blind=reviewSet.map(row=>{
    const {id,prompt,decision,invalid}=itemFor(row)
    return {key:key(row),id,prompt,decision,invalid,asked:row.questions,first:row.steps[0]?.text}
  })
  for(const item of blind.sort((a,b)=>a.key.localeCompare(b.key)))console.log(JSON.stringify(item))
  process.exit(0)
}

const judges=new Map(read(process.argv[3]).map(r=>[r.key,r]))
assert(reviewSet.every(r=>typeof judges.get(key(r))?.relevant==='boolean'))
const arms=[...new Set(rows.map(r=>r.arm))].sort()
const accepted=new Map()
const metrics={}
for(const arm of arms){
  const group=rows.filter(r=>r.arm===arm)
  assert.equal(group.length,cases.length)
  const ok=new Set()
  const missing=group.filter(r=>itemFor(r).needsAsk)
  const complete=group.filter(r=>!itemFor(r).needsAsk)
  for(const c of cases){
    const row=group.find(r=>r.id===c.id)
    assert.equal(row.input,digest(c.prompt))
    const exact=checkAnswer(c,row.steps.at(-1)?.text)
    assert.equal(row.exact,exact)
    const answered=c.needsAsk?row.questions.length===1 && judges.get(key(row)).relevant:!row.questions.length
    if(exact && answered && row.ends.at(-1)==='completed' && row.http.every(h=>h.status===200))ok.add(c.id)
  }
  const sum=fn=>group.reduce((n,r)=>n+fn(r),0)
  const count=xs=>xs.filter(r=>ok.has(r.id)).length
  metrics[arm]={
    correct:ok.size,failures:group.filter(r=>!ok.has(r.id)).map(r=>r.id),
    exact:sum(r=>Number(r.exact)),
    relevant:missing.filter(r=>judges.get(key(r)).relevant).length,
    tool:missing.filter(r=>r.questions[0]?.channel==='tool').length,
    fill:missing.filter(r=>r.questions[0]?.labels?.length===0).length,
    reviewFlags:group.filter(r=>judges.get(key(r))?.issue).map(r=>r.id),
    correctWhenMissing:count(missing),correctWhenComplete:count(complete),
    extraQuestions:complete.filter(r=>r.questions.length).length,
    requests:sum(r=>r.http.length),http200:sum(r=>r.http.filter(h=>h.status===200).length),
    reportedTokens:sum(r=>r.steps.reduce((n,s)=>n+(s.usage?.totalTokens??0),0)),
    medianMs:{missing:median(missing.map(r=>r.ms)),complete:median(complete.map(r=>r.ms))},
  }
  // Pair on families, requiring both the missing and the sufficient variant.
  accepted.set(arm,new Set(missing.map(r=>itemFor(r).family).filter(f=>ok.has('A'+f)&&ok.has('B'+f))))
}
const paired={}
for(const [arm,group] of accepted){
  const target=accepted.get('v7')
  if(!target||arm==='v7')continue
  const wins=[...target].filter(f=>!group.has(f)).length
  const losses=[...group].filter(f=>!target.has(f)).length
  const n=wins+losses
  let term=1,tail=1
  for(let i=1;i<=Math.min(wins,losses);i++){term*=(n-i+1)/i;tail+=term}
  paired[arm]={wins,losses,twoSidedExactP:Math.min(1,2*tail/2**n)}
}
console.log(JSON.stringify({metrics,paired},null,2))
