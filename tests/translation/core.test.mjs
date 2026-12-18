import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { deliveryReply } from '../../service/translation/expression.ts'
import { verifyDelivery } from '../../service/translation/evidence.ts'
import { permittedVersions, reviewCandidate } from '../../service/translation/authorization.ts'
import { recognizeSummary } from '../../service/translation/intent.ts'
import { TranslationStore } from '../../service/translation/store.ts'
import { openWorkDatabase, SCHEMA_VERSION } from '../../service/work/schema.ts'

test('translation code imports only local rules, its own contract or built-in Node modules', () => {
  const dir = new URL('../../service/translation/', import.meta.url)
  for (const file of [...readdirSync(dir), '../../contracts/translation.ts']) {
    const source = readFileSync(new URL(file, dir), 'utf8')
    for (const [, name] of source.matchAll(/\b(?:from|import|require)\s*(?:\(\s*)?['"]([^'"]+)['"]/gu)) {
      assert.match(name, /^(?:node:[\w/]+|\.\/[\w-]+\.ts|\.\.\/\.\.\/contracts\/translation\.ts)$/u, file)
    }
    assert.doesNotMatch(source, /@deepseek-ai\/|@athena\/platform|\bCordis\b/u)
  }
})

test('only a complete direct command can authorize a summary',()=>{
  assert.equal(recognizeSummary('/summary text'),'text-only')
  assert.equal(recognizeSummary('«/summary»'),undefined)
  assert.deepEqual(permittedVersions('text-only',['v']),[])
})
const draft = { id:'d1',revision:2,bodySha256:'a'.repeat(64),destinationId:'main',versionIds:[] }
const candidate = { schema:1,requestId:'q',sessionId:'side',action:'deliver_summary',timing:'now',draft,scope:'summary' }
const source = { kind:'human',rpcId:'q',sessionId:'side',userSeq:6,turnSeq:5,rawIntent:'text-only' }
const host = { requestId:'q',sessionId:'side',userSeq:6,turnSeq:5,activeHumanBinding:true,ownMainId:'main',
  liveSideOwnedByUser:true,current:draft,source,pendingRestriction:'none',readableVersionIds:['f'],operation:'new' }
test('a shadow verdict cannot add authority and requires fresh matching evidence', () => {
  assert.deepEqual(reviewCandidate(candidate, host), { kind:'would_allow',scope:'text-only',versionIds:[] })
  for (const patch of [{source:{...source,rpcId:'wrong'}},{ownMainId:'wrong'},{pendingRestriction:'revoked'},
    {current:{...draft,revision:3}}, {source:{kind:'untrusted'}}, {activeHumanBinding:false}, {pendingRestriction:undefined}]) {
    assert.equal(reviewCandidate(candidate,{...host,...patch}).kind, 'reject')
  }
  const file = {...draft, versionIds:['f']}
  assert.equal(reviewCandidate({...candidate,draft:file},{...host,current:file}).reason,'file_scope')
  assert.equal(reviewCandidate(candidate,{...host,source:{...source,rawIntent:'none'}}).kind,'draft_only')
  const button={kind:'button',eventId:'click',approved:draft,scope:'text-only',valid:true}
  assert.equal(reviewCandidate(candidate,{...host,source:button}).kind,'would_allow')
  assert.equal(reviewCandidate(candidate,{...host,source:{...button,valid:false}}).reason,'grant')
  for (const eventId of [' ', 12, undefined]) {
    assert.equal(reviewCandidate(candidate, {...host, source: {...button, eventId}}).kind, 'reject')
  }
  for (const c of [null,[],{...candidate,grant:true},{...candidate,scope:'allow'},{...candidate,draft:{...draft,revision:0}},
    {...candidate,draft:{...draft,bodySha256:'bad'}},{...candidate,draft:{...draft,versionIds:['a','a']}}]) {
    assert.equal(reviewCandidate(c,host).kind, 'reject')
  }
  for(const operation of ['pending','unknown','delivered']) {
    assert.deepEqual(reviewCandidate(candidate,{...host,operation}),{kind:'lookup_only',state:operation})
  }
})
test('matched durable receipt only, no read claim or success inferred from tool call', () => {
  const receipt={side:'side',destinationId:'main',requestId:'q',versionIds:['a','b']}
  assert.equal(verifyDelivery(receipt,receipt,true),'delivered')
  assert.equal(verifyDelivery(receipt,receipt,false),'unknown')
  for(const patch of [{requestId:'x'},{side:'x'},{destinationId:'x'},{versionIds:['b','a']}]) {
    assert.equal(verifyDelivery(receipt,{...receipt,...patch},true),'unknown')
  }
  assert.equal(verifyDelivery(receipt,undefined,true),'unknown')
  assert.doesNotMatch(deliveryReply('unknown'),/已送达/u)
  assert.doesNotMatch(deliveryReply('delivered'),/已读/u)
})
test('unknown requests survive closing the file and reopening it', async () => {
  const dir = mkdtempSync(join(tmpdir(),'athena-independent-'))
  const path = join(dir,'work.sqlite')
  let db = await openWorkDatabase(path)
  try {
    const store = new TranslationStore(db)
    assert.equal(store.reserve('s','main','a'),true)
    store.settle('s','main','a','unknown')
    db.close()
    db = await openWorkDatabase(path)
    const second = new TranslationStore(db)
    assert.equal(second.delivery('s','main','a'),'unknown')
    assert.equal(second.reserve('s','main','a'),false)
    assert.equal(second.reserve('s','another','a'),false)
    assert.equal(second.delivery('s','another','a'),undefined)
  } finally {db.close();rmSync(dir,{recursive:true,force:true})}
})

test('a v29 work database retains earlier records and initializes both translation tables', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'athena-v29-'))
  const path = join(dir, 'work.sqlite')
  let db = await openWorkDatabase(path)
  try {
    db.exec(`
      DROP TABLE athena_report_state;
      DROP TABLE athena_summary_receipts;
      UPDATE schema_meta SET version = 29;
      INSERT INTO athena_schedule_plans(id,plan) VALUES('existing','{"title":"原有计划"}');
    `)
    db.close()
    db = await openWorkDatabase(path)
    assert.equal(db.prepare('SELECT version FROM schema_meta').get().version, SCHEMA_VERSION)
    assert.equal(db.prepare("SELECT plan FROM athena_schedule_plans WHERE id='existing'").get().plan, '{"title":"原有计划"}')
    const store = new TranslationStore(db)
    assert.equal(store.reserve('side', 'main', 'post'), true)
    assert.equal(store.delivery('side', 'main', 'post'), 'pending')
  } finally {
    db.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test('upgrading a v30 database retains pending operations and creates the intent, preview and check tables',async()=>{
  const dir=mkdtempSync(join(tmpdir(),'athena-v30-'))
  const path=join(dir,'work.sqlite')
  let db=await openWorkDatabase(path)
  try {
    new TranslationStore(db).reserve('side','main','post')
    db.exec('DROP TABLE athena_intent_revisions; DROP TABLE athena_summary_previews; DROP TABLE athena_delivery_checks; UPDATE schema_meta SET version=30')
    db.close()
    db=await openWorkDatabase(path)
    assert.equal(db.prepare('SELECT version FROM schema_meta').get().version,SCHEMA_VERSION)
    const store=new TranslationStore(db)
    assert.equal(store.delivery('side','main','post'),'pending')
    assert.equal(store.reserve('side','main','post'),false)
    assert.equal(store.intent('side',null),undefined)
    assert.equal(store.reviews.current('side'),undefined)
    assert.equal(store.noteCheck('e',false,'页数不符','basis'),1)
  } finally {db.close();rmSync(dir,{recursive:true,force:true})}
})
