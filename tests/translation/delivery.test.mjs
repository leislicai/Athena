import test from 'node:test'
import assert from 'node:assert/strict'
import { openWorkDatabase } from '../../service/work/schema.ts'
import { TranslationStore } from '../../service/translation/store.ts'
import { reviseDelivery } from '../../service/translation/delivery.ts'

test('keeps sourced constraints across corrections and rejects stale or invented changes',async t=>{
  const db=await openWorkDatabase(':memory:')
  t.after(()=>db.close())
  const {ledger}=new TranslationStore(db)
  const start={request:'a',session:'s',owner:'s',task:null,origin:'chat',text:'α β γ',answers:[]}
  const first=reviseDelivery(start,{action:'new',anchor:'α',requirements:[
    {quote:'β',test:'meaning'},{quote:'γ',test:'maxLines',limit:2},
  ]}).intent
  ledger.admit(start)
  assert.equal(ledger.commitDelivery('s','a','s',null,first),true)
  const previous=new TranslationStore(db).ledger.state('s',null).delivery
  assert.deepEqual(previous,first)
  const next={...start,request:'b',text:'δ',answers:[{answer:'ε'}],previous}
  ledger.admit(next)
  const changed=reviseDelivery(next,{action:'update',anchor:'δ',remove:['r1'],requirements:[{quote:'ε',test:'meaning'}]}).intent
  assert.deepEqual(changed.rules.map(r=>[r.quote,r.request]),[['γ','a'],['ε','b']])
  assert.ok(reviseDelivery(next,{action:'update',anchor:'ζ',requirements:[]}).error)
  assert.equal(ledger.commitDelivery('s','a','s',null,first),false)
  assert.equal(ledger.commitDelivery('s','b','s',null,changed),true)
  assert.equal(ledger.state('t',null).delivery,undefined)
  assert.deepEqual(reviseDelivery({...next,previous:changed},{action:'new',anchor:'δ',requirements:[]}).intent.rules,[])
})
