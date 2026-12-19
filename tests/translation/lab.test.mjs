import { test } from 'node:test'
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openWorkDatabase } from '../../service/work/schema.ts'
import { TranslationLab } from '../../service/translation/lab.ts'

const off = {mode:'native',audit:false,guide:false,agents:false,compare:false}
const standard={...off,mode:'smart',guide:true}

test('Lab overrides persist per data set and support independent switches', async t => {
  const directory=mkdtempSync(join(tmpdir(),'athena-lab-'))
  const file=join(directory,'first.sqlite')
  let db=await openWorkDatabase(file)
  const other=await openWorkDatabase(':memory:')
  t.after(()=>{ if(db.isOpen) db.close(); other.close(); rmSync(directory,{recursive:true,force:true}) })
  const a=new TranslationLab(db)
  db.prepare("INSERT INTO athena_capability_state VALUES('lab-v3','compare',1),('lab-v3','parse',1),('lab-v3','audit',1)").run()
  assert.deepEqual(a.read(),standard)
  assert.throws(()=>a.set('audit',true))
  assert.throws(()=>a.set('agents',true))
  assert.deepEqual(a.set('native',true),off)
  assert.throws(()=>a.set('guide',true))
  assert.throws(()=>a.set('agents',true))
  assert.deepEqual(a.set('custom',true),{...off,mode:'custom'})
  a.set('audit',true)
  a.set('agents',true)
  assert.throws(()=>a.set('continuity',true))
  assert.throws(()=>a.set('personalize',true))
  db.prepare("INSERT INTO athena_capability_state VALUES('lab-v4','custom:continuity',1)").run()
  a.set('smart',true)
  db.close()
  db=await openWorkDatabase(file)
  const next=new TranslationLab(db)
  assert.deepEqual(next.read(),standard)
  assert.deepEqual(next.set('custom',true),{...off,mode:'custom',audit:true,agents:true})
  assert.deepEqual(new TranslationLab(other).read(),standard)
  assert.deepEqual(next.set('reset',true),{...standard,mode:'custom'})
})

test('delegation belongs to the captured custom request, never a comparison or a legacy flag',async t=>{
  const db=await openWorkDatabase(':memory:')
  t.after(()=>db.close())
  const lab=new TranslationLab(db)
  lab.set('custom',true)
  lab.capture('m','before','A',[])
  lab.set('agents',true)
  lab.capture('m','during','B',[])
  assert.equal(lab.canDelegate('m','before'),false)
  assert.equal(lab.canDelegate('m','missing'),false)
  assert.equal(lab.claimDelegation('m','during'),false) // not admitted
  db.prepare("INSERT INTO athena_side_chats(chat_id,main_session,session_id,title,updated_at) VALUES('f','m','s','','0')").run()
  lab.set('compare',true)
  assert.equal(lab.capture('s','compare','B',[]).agents,false)
  assert.equal(lab.canDelegate('s','compare'),false)
  lab.set('agents',false)
  lab.set('native',true)
  assert.equal(lab.canDelegate('m','during'),true)
  const insert=db.prepare('INSERT INTO tr_run(session,request,config) VALUES(?,?,?)')
  for (const [i, config] of [
    {mode:'custom',audit:false,guide:false,compare:false},
    {...standard,agents:true}, {...off,agents:true}, {...off,mode:'custom',agents:'true'},
  ].entries()) {
    insert.run('old',String(i),JSON.stringify(config))
    assert.equal(lab.canDelegate('old',String(i)),false)
  }
})

test('Lab only writes valid boolean experiments, and never alters a tool or its permissions',async t=>{
  const db=await openWorkDatabase(':memory:')
  t.after(()=>db.close())
  db.prepare("INSERT INTO athena_capability_state VALUES('tool','review',0)").run()
  const lab=new TranslationLab(db)
  for(const [key,value] of [['allow',true],['__proto__',true],['constructor',true],['review','1'],['parse',true],['F',true],['smart',false],['audit',null]]) {
    assert.throws(()=>lab.set(key,value))
  }
  assert.deepEqual(lab.read(),standard)
  lab.set('compare',true)
  assert.equal(db.prepare("SELECT enabled FROM athena_capability_state WHERE kind='tool' AND capability_id='review'").get().enabled,0)
})

test('independent comparisons keep their first settings without altering normal requests',async t=>{
  const db=await openWorkDatabase(':memory:')
  t.after(()=>db.close())
  const lab=new TranslationLab(db)
  db.prepare("INSERT INTO athena_side_chats(chat_id,main_session,session_id,title,updated_at) VALUES('f','m','s','','0')").run()
  lab.set('compare',true)
  lab.set('native',true,'comparison')
  assert.equal(lab.view().compareMode,'native')
  assert.deepEqual(lab.capture('s','a','α',[]),{...off,compare:true,style:'balanced',isolation:2,count:0})
  lab.seal('s','a','α','',[],['test','test'])
  const oldDigest=createHash('sha256').update(JSON.stringify(['agent-loop-v6','α',[],'',['test','test']])).digest('hex')
  assert.notEqual(db.prepare("SELECT input_digest FROM tr_experiment WHERE session='s'").get().input_digest,oldDigest)
  assert.equal(lab.capture('m','b','α',[]).mode,'smart')
  lab.set('smart',true,'comparison')
  lab.set('compare',false)
  lab.set('custom',true)
  lab.set('audit',true)
  assert.equal(lab.capture('s','c','β',[]).mode,'native')
  assert.equal(lab.get('m','b').audit,false)
  assert.equal(lab.capture('m','d','β',[]).audit,true)
  const old=JSON.stringify({guide:true,continuity:true,compare:true,audit:true,parse:false,isolation:2})
  assert.equal(lab.describe(old).labGroup,'E')
  db.prepare("INSERT INTO tr_experiment VALUES(?,?,?,?)").run('old',old,'p','hash')
  assert.equal(lab.get('old').audit,false)
  assert.equal('continuity' in lab.get('old'),false)
  const pinned={...standard,compare:true,style:'more',count:1,isolation:2}
  const v4=JSON.stringify({...pinned,personalize:true,continuity:true})
  db.prepare("INSERT INTO tr_experiment VALUES(?,?,?,?)").run('v4',v4,'old','hash')
  assert.deepEqual(lab.capture('v4','next','δ',[]),pinned)
  assert.deepEqual(JSON.parse(db.prepare("SELECT config FROM tr_run WHERE session='v4'").get().config),pinned)
  assert.equal(db.prepare("SELECT config FROM tr_experiment WHERE session='v4'").get().config,v4)
})

test('clarification uses the saved preference while pinned sessions keep their old style policy',async t=>{
  const db=await openWorkDatabase(':memory:')
  t.after(()=>db.close())
  const lab=new TranslationLab(db)
  lab.preferences.update({action:'set',mode:'more'})
  db.prepare("INSERT INTO athena_capability_state VALUES('lab-v4','custom:personalize',0)").run()
  lab.set('custom',true)
  assert.equal(lab.capture('m','first','α',[]).style,'more')
  lab.set('guide',false)
  assert.equal(lab.capture('m','second','β',[]).style,'balanced')
  assert.equal(lab.view().preference.mode,'more')
  lab.set('guide',true)
  assert.equal(lab.capture('m','third','γ',[]).style,'more')
  const prior=JSON.stringify({...standard,mode:'custom',compare:true,personalize:false,style:'balanced',isolation:2})
  db.prepare("INSERT INTO tr_experiment VALUES(?,?,?,?)").run('prior',prior,'p','hash')
  assert.equal(lab.describe(prior).labStyle,undefined)
  const captured=lab.capture('prior','next','δ',[])
  assert.equal(captured.style,undefined)
  assert.equal('personalize' in captured,false)
  assert.equal(lab.get('prior','next').style,undefined)
})
