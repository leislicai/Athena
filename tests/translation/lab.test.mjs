import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openWorkDatabase } from '../../service/work/schema.ts'
import { TranslationLab, groupOf, isDeliveryGroup } from '../../service/translation/lab.ts'

const off = {parse:false, audit:false, guide:false, continuity:false, compare:false,personalize:false}
const standard={...off,guide:true,continuity:true}

test('Lab overrides persist per data set and support independent switches', async t => {
  const directory=mkdtempSync(join(tmpdir(),'athena-lab-'))
  const file=join(directory,'first.sqlite')
  let db=await openWorkDatabase(file)
  const other=await openWorkDatabase(':memory:')
  t.after(()=>{ if(db.isOpen) db.close(); other.close(); rmSync(directory,{recursive:true,force:true}) })
  const a=new TranslationLab(db)
  db.prepare("INSERT INTO athena_capability_state VALUES('lab-v2','compare',1)").run()
  assert.deepEqual(a.read(),standard)
  a.set('C',true)
  a.set('guide',false)
  db.close()
  db=await openWorkDatabase(file)
  const next=new TranslationLab(db)
  assert.deepEqual(next.read(),{...off,compare:true,continuity:true})
  assert.deepEqual(new TranslationLab(other).read(),standard)
  for(const key of Object.keys(off)) next.set(key,true)
  assert.ok(Object.values(next.read()).every(Boolean))
  for(const key of Object.keys(off)) next.set(key,false)
  assert.deepEqual(next.read(),off)
})

test('Lab only writes valid boolean experiments, and never alters a tool or its permissions',async t=>{
  const db=await openWorkDatabase(':memory:')
  t.after(()=>db.close())
  db.prepare("INSERT INTO athena_capability_state VALUES('tool','review',0)").run()
  const lab=new TranslationLab(db)
  for(const [key,value] of [['allow',true],['__proto__',true],['constructor',true],['review','1'],['parse',1],['audit',null]]) {
    assert.throws(()=>lab.set(key,value))
  }
  assert.deepEqual(lab.read(),standard)
  lab.set('guide',true)
  assert.equal(db.prepare("SELECT enabled FROM athena_capability_state WHERE kind='tool' AND capability_id='review'").get().enabled,0)
  assert.equal(db.prepare('SELECT count(*) AS n FROM athena_capability_state').get().n,2)
})

test('F pins delivery to a fresh side chat and keeps C, main and manual comparisons separate',async t=>{
  const db=await openWorkDatabase(':memory:')
  t.after(()=>db.close())
  const lab=new TranslationLab(db)
  db.prepare("INSERT INTO athena_side_chats(chat_id,main_session,session_id,title,updated_at) VALUES('f','m','s','','0')").run()
  lab.set('F',true)
  assert.equal(groupOf(lab.capture('s','a','α',[])),'F')
  assert.equal(isDeliveryGroup(lab.capture('m','b','α',[])),false)
  assert.equal(groupOf(lab.set('C',true)),'C')
  assert.equal(isDeliveryGroup(lab.capture('s','c','β',[])),true)
  lab.set('F',true)
  assert.equal(isDeliveryGroup(lab.set('audit',true)),false)
})
