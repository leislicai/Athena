// Local-only review. Bind each grade to the visible output as well as the
// request, so a second sample of the same prompt cannot inherit its grade.
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'

const read=file=>readFileSync(file,'utf8').split('\n').filter(Boolean).map(line=>JSON.parse(line))
const study=read(process.argv[2])
const basic=[...'ABCD'].flatMap(id=>[id+'-limit',id+'-typed']).concat('A-known','B-known')
const language=[...'BDEF'].map(id=>id+'-limit')
const locale=study.some(r=>r.key==='E-limit'||r.key==='F-limit')
assert.deepEqual(study.map(r=>r.key).sort(),(locale?language:basic).sort(),'Missing, duplicate or mixed cases')
const idOf=r=>createHash('sha256').update(JSON.stringify([r.protocol,r.version,r.key,r.record.request,
  r.end,r.output,r.questions,r.calls])).digest('hex').slice(0,12)
const original=study[0]
const digest=s=>typeof s==='string' && /^[a-f0-9]{64}$/.test(s)
assert(digest(original.protocol) && digest(original.version))
for(const row of study){
  assert(row.version===original.version && row.protocol===original.protocol,'Mixed builds or protocols')
  assert(digest(row.record?.request) && typeof row.output==='string')
}
assert.equal(new Set(study.map(r=>r.record.request)).size,study.length)
assert.equal(new Set(study.map(idOf)).size,study.length)
if(!process.argv[3]){
  for(const row of study.toSorted((a,b)=>idOf(a).localeCompare(idOf(b))))
    console.log(JSON.stringify({id:idOf(row),background:row.key[0],output:row.output,calls:row.calls??[]}))
  process.exit(0)
}
const review=read(process.argv[3])
const byId=new Map(review.map(g=>[g.id,g]))
assert.equal(byId.size,review.length)
assert.equal(byId.size,study.length)
const scores=study.map(r=>{
  const grade=byId.get(idOf(r))
  const [background,form]=r.key.split('-')
  assert(grade && grade.background===background && grade.note?.trim(),'Missing or mismatched grade')
  assert(typeof grade.pass==='boolean' && typeof grade.known==='boolean')
  const reported=r.usage?.totalTokens
  const tokens=Number.isSafeInteger(reported) && reported>0 ? reported:null
  const complete=r.record.status===200 && !r.record.failure && r.end==='completed' &&
    !!r.output.trim() && Array.isArray(r.calls) && !r.calls.length && r.questions===1
  return {background,form,complete,tokens,known:grade.known,pass:complete && !!tokens && grade.pass,note:grade.note}
})
const groups=Object.groupBy(scores,r=>r.form)
const byArm=Object.fromEntries(Object.entries(groups).map(([name,rows])=>[name,{
  good:rows.filter(r=>r.pass).length,count:rows.length,withKnown:rows.filter(r=>r.pass && r.known).length,
}]))
const gate=byArm.limit.good===4 && (locale?byArm.limit.withKnown===4:
  byArm.limit.withKnown>=3 && byArm.known.good===2)
console.log(JSON.stringify({study:locale?'language':'defer',continuations:scores.length,
  HTTP200:study.filter(r=>r.record.status===200).length,unmetered:scores.filter(s=>!s.tokens).length,
  reportedTokens:scores.reduce((sum,r)=>sum+(r.tokens??0),0),gate,byArm,scores},null,2))
