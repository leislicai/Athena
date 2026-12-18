import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync,rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openWorkDatabase } from '../../service/work/schema.ts'
import { TranslationStore } from '../../service/translation/store.ts'

const source=(request,text,origin='chat')=>({request,text,owner:'s',session:'s',task:'t',origin})
const setup=async t=>{
  const db=await openWorkDatabase(':memory:')
  t.after(()=>db.close())
  const store=new TranslationStore(db)
  return {db,store,l:store.ledger}
}
test('E04: queued stop remains after reopen, does not repeat on replay',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'athena-restart-'))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  const path=join(dir,'work.sqlite')
  let db=await openWorkDatabase(path)
  let l=new TranslationStore(db).ledger
  const stop=source('stop','只读')
  const p=l.prepare(stop,l.receive(stop))
  assert.equal(l.blocked('s','s','t','write'),true)
  assert.equal(l.blocked('s','s','t','send'),false)
  db.close()
  db=await openWorkDatabase(path)
  l=new TranslationStore(db).ledger
  assert.equal(l.blocked('s','s','t','write'),true)
  assert.equal(l.admit(stop).status,'applied')
  assert.equal(l.admit(stop,p).status,'duplicate')
  assert.ok(new TranslationStore(db).intent('s','t').active.noCode)
  db.close()
})

test('only the latest admitted request binds restrictions, including without chat excerpts',async t=>{
  const {store,l}=await setup(t)
  store.lab.set('native',true)
  const chat=(id,text)=>({...source(id,text),task:null})
  l.admit(chat('a','只读，禁止发送'))
  l.admit(chat('b','β'))
  l.admit(chat('c','γ'))
  l.receive(chat('d','δ'))
  for(const id of ['a','b','d','unknown']) {
    store.attachTask('s','t',id)
    assert.equal(store.intent('s','t'),undefined)
    assert.equal(l.basis('s','t'),'')
  }
  store.attachTask('s','t','c')
  assert.deepEqual(store.currentInstructions('s','t').map(item=>item.key).sort(),['noCode','noSend'])
  store.attachTask('s','other','c')
  assert.equal(store.intent('s','other'),undefined)
})

test('version of required review cannot be forgotten or approved without evidence',async t=>{
  const {store}=await setup(t)
  store.requireCheck('exec','basis')
  assert.equal(store.checkCurrent('exec',()=> 'basis'),false)
  store.noteCheck('exec',true,'sample','basis')
  assert.equal(store.checkCurrent('exec',()=> 'basis'),true)
  assert.equal(store.checkCurrent('exec',()=> 'new'),false)
})

for (const phase of ['reserved','dispatching','pending','unknown']) test('restart at '+phase+' cannot mint a second operation or accept a different payload',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'athena-dispatch-'))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  const path=join(dir,'work.sqlite')
  let db=await openWorkDatabase(path)
  let s=new TranslationStore(db)
  const draft=s.reviews.preview('s','main','source','X','text-only')
  db.exec('BEGIN IMMEDIATE')
  s.reviews.claim('s','main',draft,new Set())
  const op=s.reserveDispatch('s','main',draft.id,draft.body,[])
  db.exec('COMMIT')
  if (phase!=='reserved') assert.equal(s.beginDispatch(op,true),true)
  if (phase==='pending') s.dispatched(op.id)
  if (phase==='unknown') s.settle('s','main',draft.id,'unknown')
  db.close()
  db=await openWorkDatabase(path)
  t.after(()=>db.close())
  s=new TranslationStore(db)
  assert.equal(s.operation('s','main',draft.id).phase,phase)
  assert.equal(s.reserve('s','main',draft.id),false)
  assert.equal(s.matchesDispatch('s','main',draft.id,'Y',[]),false)
  assert.equal(s.matchesDispatch('s','main',draft.id,draft.body,['extra']),false)
  assert.equal(s.matchesDispatch('s','other',draft.id,draft.body,[]),false)
  assert.equal(s.matchesDispatch('s','main',draft.id,draft.body,[]),phase!=='reserved')
  assert.equal(s.cancelUnsubmitted('s','main',draft.id),phase==='reserved')
  assert.equal(s.beginDispatch(op,true),false)
  if (phase==='reserved') {
    assert.equal(s.reviews.retireUnsent('s','main',draft).status,'cancelled')
  } else {
    assert.throws(()=>s.reviews.retireUnsent('s','main',draft))
    s.settle('s','main',draft.id,'delivered')
    s.settle('s','main',draft.id,'unknown')
    assert.equal(s.delivery('s','main',draft.id),'delivered')
    assert.equal(s.operation('s','main',draft.id).phase,'delivered')
  }
})

test('A second connection cannot reserve the same send or race a newer stop',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'athena-reserve-'))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  const path=join(dir,'work.sqlite')
  const a=await openWorkDatabase(path), b=await openWorkDatabase(path)
  t.after(()=>{b.close();a.close()})
  const one=new TranslationStore(a),two=new TranslationStore(b)
  a.exec('BEGIN IMMEDIATE')
  const op=one.reserveDispatch('s','main','r','X',['a','b'])
  a.exec('COMMIT')
  b.exec('BEGIN IMMEDIATE')
  assert.throws(()=>two.reserveDispatch('s','main','r','X',['a','b']))
  two.ledger.receive(source('stop','禁止发送。'))
  b.exec('COMMIT')
  assert.equal(one.beginDispatch(op,!one.ledger.blocked('s','s','t','send')),false)
  assert.equal(one.operation('s','main','r').phase,'cancelled')
  assert.equal(two.beginDispatch(op,true),false)
})
