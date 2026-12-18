import { test } from 'node:test'
import assert from 'node:assert/strict'
import { deckCheck, researchCheck } from '../../service/translation/assessment.ts'
import { advanceIntent } from '../../service/translation/dialogue.ts'
import { TranslationStore } from '../../service/translation/store.ts'
import { openWorkDatabase } from '../../service/work/schema.ts'

const original = { pages:2, hidden:[], first:'source', second:'已部署：搜索' }
const demand = { pages:2, original, lockFirst:true, onlyDeployed:true }
test('T20: replacing the scope leaves the first page and length intact on a new task', async () => {
  const db = await openWorkDatabase(':memory:')
  try {
    const store = new TranslationStore(db)
    const first = advanceIntent({ text:'生成两页PPT，第一页不动。', requestId:'start' }).frame
    store.rememberIntent('s',null,'start',first)
    store.attachTask('s','unrelated','other')
    assert.equal(store.intent('s','unrelated'),undefined)
    store.attachTask('s','task','start')
    const second = advanceIntent({ text:'第二页只写已部署。',requestId:'deployed',previous:store.intent('s','task') }).frame
    const third = advanceIntent({ text:'待上线也可以单列，别混在一起。',requestId:'split',previous:second }).frame
    assert.equal(third.active.secondScope.replaces,second.active.secondScope.id)
    assert.deepEqual(third.active.lockFirst,first.active.lockFirst)
    assert.deepEqual(third.active.pages,first.active.pages)
    const split = {...demand,onlyDeployed:false,separatePending:true}
    assert.equal(deckCheck(original,split).ok,false)
    assert.equal(deckCheck({...original,second:'已部署：搜索\n待上线：问答'},split).ok,true)
    assert.equal(deckCheck({...original,first:'different'},demand).ok,false)
    assert.equal(deckCheck(original,{...demand,original:undefined}).ok,false)
    assert.match(deckCheck(original,demand).summary,/视觉效果待核对/)
  } finally { db.close() }
})
test('T21: a passing test or a slide label never proves a rollout', () => {
  assert.equal(deckCheck({...original,second:'智能问答测试通过，待上线'},demand).ok,false)
  assert.equal(deckCheck({...original,second:''},demand).ok,false)
  assert.match(deckCheck(original,demand).summary,/未确认上线/)
})
const companies = ['A','B','C','D','E']
const record = (organization,kind='live',sourceId=organization)=>({organization,kind,sourceId,readable:true})
test('T33–34: change the acceptance rule, never upgrade public sources to live evidence', () => {
  const rows=companies.map((name,i)=>record(name,i<3?'live':'public'))
  const old=researchCheck(companies,5,rows)
  assert.equal(old.passed,false)
  assert.equal(old.tested,3)
  assert.deepEqual(old.publicOnly,['D','E'])
  assert.equal(old.summary.match(/。/gu).length,1)
  const next=researchCheck(companies,3,rows)
  assert.equal(next.passed,true)
  assert.match(next.summary,/实际验证 3 家.*2 家只有公开资料.*提交你验收/)
  assert.equal(old.passed,false)
})
test('T35: deduplicate organizations and source ids, discard inaccessible or out-of-scope observations', () => {
  const rows=[record('A'),record('A','live','A2'),record('B'),record('C'),record('D'),record('F'),
    record('E','live',' A '), {...record('E'),readable:false}]
  const outcome=researchCheck(companies,5,rows)
  assert.equal(outcome.tested,4)
  assert.deepEqual(outcome.missing,['E'])
  assert.equal(outcome.passed,false)
})
