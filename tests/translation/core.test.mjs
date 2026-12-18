import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { decideClarification } from '../../service/translation/clarification.ts'
import { describeGuidance, deliveryReply } from '../../service/translation/expression.ts'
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

const intro = '帮我做个知识库的汇报，明天给领导讲。'
const ask = (text, previous, context) => decideClarification({ text, previous, ...context })
const first = ask(intro)
test('T41, T42 – a meeting agenda can answer the only useful question', () => {
  assert.equal(first.action, 'ask')
  assert.equal(first.topic, 'purpose')
  assert.ok(first.options.includes('先给一版'))
  const decided = ask(intro, undefined, { materials: ['会议议程明确为试点进展通报'] })
  assert.equal(decided.action, 'draft')
  assert.equal(decided.basis, 'agenda')
  assert.match(describeGuidance(decided), /参考了会议议程/u)
  assert.equal(ask(intro, undefined, { requirements: ['只讲进度'] }).basis, 'task')
  assert.equal(ask(intro, undefined, { materials: ['说明书：请申请扩大试点'] }).action, 'ask')
})

test('T43–T46 – skip, two useful turns, compound answer and direct delegation', () => {
  assert.equal(ask('我也不清楚，领导让我讲讲。', first.state).action, 'draft')
  const next = ask('想申请再试一个部门。', first.state)
  assert.equal(next.topic, 'pilot_department')
  const draft = ask('办公室，主要查差旅报销制度。', next.state)
  assert.equal(draft.action, 'draft')
  assert.equal(draft.state.purpose, 'pilot')
  assert.equal(draft.state.departmentKnown, true)
  assert.equal(ask('只讲进度，不用拍板，控制在两分钟。', first.state).state.minutes, 2)
  assert.equal(ask(intro + '别问细节，先按你的判断写一版。').action, 'draft')
  assert.equal(ask('帮我做个汇报，申请扩大试点，办公室查差旅制度。').action, 'draft')
  assert.equal(ask('帮我做个汇报，申请扩大试点。').topic, 'pilot_department')
})
test('T47–T50 – required decision, interview, supplied measurement gap and topic switch', () => {
  const required = ask('写一段汇报发给小张，别问别的。', undefined, { ambiguousRecipient: true })
  assert.equal(required.topic, 'recipient')
  assert.match(describeGuidance(required), /不执行投递/u)
  const start = ask('你问我，直到能写一版。')
  const pilot = ask('汇报给分管领导，想让他批一个试点。', start.state)
  assert.equal(pilot.topic, 'pilot_department')
  const sample = ask('办公室查差旅制度，先试两周，不要任何预算。', pilot.state)
  assert.equal(sample.action, 'draft')
  assert.equal(sample.state.noBudget, true)
  assert.equal(ask('整理试点汇报。', undefined, { missingTimingEvidence: true }).topic, 'evidence')
  for (const text of ['先聊排期。', '可以。', '怎么做汇报？', '帮我汇总到主聊', '定时提醒我做汇报', '把“做个汇报”翻译成英文']) {
    assert.equal(ask(text, first.state).action, 'pass', text)
  }
})
const cases = JSON.parse(readFileSync(new URL('intent.json', import.meta.url),'utf8'))
assert.equal(cases.length,24)
for (const [id, text, expected] of cases) test(id+' '+text, () => assert.equal(recognizeSummary(text) ?? 'none', expected))
test('a text restriction can never become an attachment-capable summary', () => {
  for (const limit of ['只发文字','不要附件','只要正文','不带文件','只发文本','纯文字']) {
    for (const tail of ['','就行','就好','即可','了','了吧','就可以了','也许吧']) {
      for (const sep of ['，',',','。','；',' ','']) {
        const p = limit + tail
        for (const s of [p+sep+'汇总到主聊','汇总到主聊'+sep+p,'汇总到主聊'+sep+p+'，保留三点','把'+p+'的结论发到主聊']) {
          assert.notEqual(recognizeSummary(s), 'summary', s)
        }
      }
    }
  }
  assert.deepEqual(permittedVersions('text-only', ['v1']), [])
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
test('report state and unknown requests survive closing the file and reopening it', async () => {
  const dir = mkdtempSync(join(tmpdir(),'athena-independent-'))
  const path = join(dir,'work.sqlite')
  let db = await openWorkDatabase(path)
  try {
    const store = new TranslationStore(db)
    store.record('s','t','a',first.state)
    assert.equal(store.report('s','other'),undefined)
    assert.equal(store.report('other','t'),undefined)
    assert.equal(store.reserve('s','main','a'),true)
    store.settle('s','main','a','unknown')
    db.close()
    db = await openWorkDatabase(path)
    const second = new TranslationStore(db)
    assert.deepEqual(second.report('s','t'),first.state)
    second.record('s','t','b')
    assert.equal(second.report('s','t'),undefined)
    assert.equal(second.delivery('s','main','a'),'unknown')
    assert.equal(second.reserve('s','main','a'),false)
    assert.equal(second.reserve('s','another','a'),false)
    assert.equal(second.delivery('s','another','a'),undefined)
  } finally {db.close();rmSync(dir,{recursive:true,force:true})}
})

test('avoid repeated questions and unrelated follow-ups including incidental department names', () => {
  const next = ask('申请扩大试点', first.state)
  assert.equal(ask('看一下系统内部', next.state).action, 'pass')
  assert.equal(ask('文件里提到办公室，这跟时间有什么关系？', first.state).action, 'pass')
  assert.equal(ask('财务部，先做差旅报销', next.state).action, 'draft')
  assert.equal(ask('帮我做个汇报，领导要了解一下目前进度').state.purpose, 'progress')
  assert.equal(ask('写一份汇报，先不要问我，直接做').action, 'draft')
  assert.equal(ask('我需要一份汇报').action, 'ask')
  assert.equal(ask('帮我写一个汇报，不申请预算，不争取试点。').state.purpose, undefined)
  assert.equal(ask('帮我写进度汇报，时长十二分钟。').state.minutes, 12)
  assert.equal(ask(intro, undefined, { materials:['会议议程原定进展通报，现已取消'] }).action, 'ask')
  assert.equal(ask(intro, undefined, { requirements:['仅限进展通报','改为申请试点'] }).topic, 'pilot_department')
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
    store.record('side', null, 'question', first.state)
    assert.deepEqual(store.report('side', null), first.state)
    assert.equal(store.reserve('side', 'main', 'post'), true)
    assert.equal(store.delivery('side', 'main', 'post'), 'pending')
  } finally {
    db.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test('T49: a missing measurement matters only when the requested report relies on it',()=>{
  const materials = ['试点记录：只有演示，没有计时数据。']
  const required = ask('整理试点汇报。',undefined,{materials,requirements:['展示已核实的节省时间']})
  assert.equal(required.topic,'evidence')
  assert.match(describeGuidance(required),/先写已核实的部分/)
  assert.equal(ask('整理试点汇报。',undefined,{materials,requirements:['只讲进度']}).action,'draft')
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
