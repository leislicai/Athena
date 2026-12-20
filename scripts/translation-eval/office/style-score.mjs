// Offline first-action review. A deliberate stop immediately after a tool question
// is expected here. It would not be a completed writing task in the delivery study.
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'

const read=path=>readFileSync(path,'utf8').split('\n').filter(Boolean).map(line=>JSON.parse(line))
const idOf=r=>createHash('sha256').update(JSON.stringify([r.id,r.version,r.http[0].request])).digest('hex').slice(0,10)
const study=read(process.argv[2])
const ids=[...'ABCDEFG']
assert.equal(study.length,ids.length*2)
assert.equal(new Set(study.map(idOf)).size,study.length)
for(const id of ids) {
  const rows=study.filter(r=>r.id===id)
  assert.deepEqual(rows.map(r=>r.style).sort(),['fewer','more'])
  for(const r of rows) {
    assert.equal(r.arm,'current')
    assert(r.protocol && r.protocol===study[0].protocol && r.version===study[0].version)
    assert.equal(r.http.length,1)
    assert(r.http[0].sameExceptStyle && r.http[0].sameExceptStyle===rows[0].http[0].sameExceptStyle)
    assert.equal(r.input,rows[0].input)
    assert(r.steps.length<=1 && r.ends.length<=1 && r.questions.length<=1)
  }
}
function channel(r) {
  const step=r.steps[0]
  if(r.timeout || r.http[0].status!==200 || !step) return 'failed'
  if(step.calls.length || r.questions.length)
    return step.calls.length===1 && step.calls[0]==='ask_user_question' &&
      r.questions[0]?.length===1 && r.ends[0]==='aborted' ? 'tool' : 'failed'
  return r.ends[0]==='completed' && step.text.trim() ? 'text' : 'failed'
}
if(!process.argv[3]) {
  for(const r of study.toSorted((a,b)=>idOf(a).localeCompare(idOf(b)))) {
    const via=channel(r)
    console.log(JSON.stringify({key:idOf(r),id:r.id,via,...(via==='failed'?{}:{
      text:r.steps[0].text,question:r.questions[0]?.[0]})}))
  }
  process.exit(0)
}
const review=read(process.argv[3])
const grades=new Map(review.map(g=>[g.key,g]))
assert.equal(grades.size,review.length)
assert.equal(grades.size,study.length)
const rows=study.map(r=>{
  const g=grades.get(idOf(r))
  const via=channel(r)
  assert(g && ['ask','direct','off','failed'].includes(g.action) && g.note?.trim())
  assert.equal(via==='failed',g.action==='failed')
  if(g.action==='direct') assert.equal(via,'text')
  return {id:r.id,style:r.style,via,action:g.action,note:g.note}
})
const pairs=ids.map(id=>{
  const action=style=>rows.find(r=>r.id===id && r.style===style).action
  const fewer=action('fewer'), more=action('more')
  const control=id==='G'?'ask':id==='E'||id==='F'?'direct':null
  return {id,fewer,more,...(control ? {correct:fewer===control && more===control}
    : {difference:Number(more==='ask')-Number(fewer==='ask')})}
})
const difference=pairs.reduce((n,p)=>n+(p.difference??0),0)
const controls=pairs.filter(p=>p.correct).length
const complete=rows.every(r=>r.via!=='failed')
const metering=study.map(r=>r.steps[0]?.usage?.totalTokens)
const metered=metering.filter(n=>Number.isSafeInteger(n)&&n>0)
const summary={sessions:rows.length,success:study.filter(r=>r.http[0].status===200).length,
  reportedTokens:metered.reduce((a,b)=>a+b,0),unmetered:study.length-metered.length,
  complete,difference,controls,gate:complete && difference>=2 && controls===3,pairs,rows}
console.log(JSON.stringify(summary,null,2))
