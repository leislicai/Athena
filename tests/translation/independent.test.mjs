import test from 'node:test'
import assert from 'node:assert/strict'
import { IndependentReader } from '../../service/translation/independent.ts'
import { checkReadback } from '../../service/translation/readback.ts'

const signal=new AbortController().signal
const material={work:'W',version:'V',sources:[{id:'U',text:'α'}],
  sections:[{id:'body',text:'α'}],history:'不要带入的生成历史',permissions:['send']}
function port() {
  let route={provider:'local',endpoint:'fixed',model:'test',adapterVersion:'1',configHash:'a',policyVersion:'1'}
  const sent=[],cost=[]
  const adapter={route:()=>route,serialize:r=>({route,body:JSON.stringify(r)}),dispatch:async({body})=>{
    sent.push(body)
    const data=JSON.parse(body).data
    const result=data.work.startsWith('probe') ? data.sections[0].text :
      JSON.stringify([{source:'U',section:'body',quote:'α',outcome:'matched'}])
    return {route,body:result,inputTokens:30,outputTokens:20}
  }}
  const reader=new IndependentReader(adapter,x=>cost.push(x))
  const proof={route,contractRef:'contract-1',inspectionRef:'trace-1',expires:Date.now()+10000}
  return {adapter,proof,reader,sent,cost,move:()=>{route={...route,endpoint:'unverified'}}}
}
test('E10: no proof, no request. Verified route strips history and charges each call. Route change expires proof',async()=>{
  const {reader,proof,sent,cost,move}=port()
  assert.equal((await reader.review(material,signal)).status,'unknown')
  assert.equal(await reader.qualify({...proof,contractRef:''},async()=>{},signal),'unknown')
  assert.equal(sent.length,0)
  let secret
  assert.equal(await reader.qualify(proof,async k=>{secret=k},signal),'verified')
  const review=await reader.review(material,signal)
  assert.equal(review.findings[0].quote,'α')
  assert.ok(sent.every(s=>!s.includes(secret) && !/permissions|history|生成历史/u.test(s)))
  assert.equal(new Set(sent.map(s=>JSON.parse(s).id)).size,3)
  assert.deepEqual(cost.map(c=>c.outputTokens),[20,20,20])
  move()
  assert.equal((await reader.review(material,signal)).status,'expired')
  assert.equal(sent.length,3)
})
test('E10: contaminated final request is blocked before dispatch, a missing positive control never qualifies',async()=>{
  const {reader,adapter,proof,sent}=port()
  adapter.serialize=r=>({route:proof.route,body:JSON.stringify({...r,thread_id:'generation'})})
  assert.equal(await reader.qualify(proof,async()=>{},signal),'failed')
  assert.equal(sent.length,0)
  adapter.serialize=r=>({route:proof.route,body:JSON.stringify(r)})
  adapter.dispatch=async()=>({route:proof.route,body:'I guessed',inputTokens:1,outputTokens:1})
  assert.equal(await reader.qualify(proof,async()=>{},signal),'failed')
})

test('an explicit exclusion spans soft wraps but not unit boundaries',()=>{
  const items=[{id:'a',requestId:'r',quote:'αβ',test:'absent',term:'αβ'}]
  const check=(unit,text)=>checkReadback({unit,artifactId:'a',versionId:'v'},text,items)
  assert.equal(check('line',['α','β']).ok,false)
  assert.equal(check('line',['α','','β']).ok,true)
  assert.equal(check('slide',['α','β']).ok,true)
})
