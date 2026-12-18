import { test } from 'node:test'
import assert from 'node:assert/strict'
import { advanceIntent, describeIntent, parseSuggestion } from '../../service/translation/dialogue.ts'
import { TranslationStore } from '../../service/translation/store.ts'
import { openWorkDatabase } from '../../service/work/schema.ts'
import { recognizeSummary } from '../../service/translation/intent.ts'
import { reviewCandidate } from '../../service/translation/authorization.ts'
import { readFileSync } from 'node:fs'

const step = (text, previous, requestId = 'a') => advanceIntent({ text, previous, requestId })
test('T13–T16: a correction replaces one requirement, a redirect preserves the old draft and restrictions', () => {
  const first = step('是不是应该有个翻译层？你觉得呢？')
  assert.equal(first.frame.kind, 'discuss')
  const second = step('你来深挖，设计一下，允许多轮思考。', first.frame, 'b')
  assert.equal(second.frame.kind, 'design')
  assert.equal(second.readOnly, true)
  const initial = step('参考 Muse，先看方案，别动代码。', second.frame, 'c')
  const object = step('我指的是资料库。', initial.frame, 'd')
  const next = step('我说的是工作详情，资料库别改。', object.frame, 'e')
  assert.equal(next.change, 'correct')
  assert.equal(next.frame.active.target.replaces, 'd/target')
  const continued = step('可以，继续。', next.frame, 'f')
  assert.equal(continued.question, undefined)
  assert.equal(continued.frame.active.target.quote, '工作详情')
  assert.equal(continued.frame.active.reference.quote, 'Muse')
  assert.equal(continued.frame.active.exclude.quote, '资料库')
  assert.match(describeIntent(continued), /禁止工程写入/u)
  const moved = step('我改主意了，先看主聊。', continued.frame, 'g')
  assert.equal(moved.frame.active.target.quote, '主聊')
  assert.equal(moved.change, 'redirect')
  assert.equal(next.frame.active.target.quote, '工作详情')
})
test('a later start never overrides no-code, even after 15 followups', () => {
  const first = step('帮我研究一下这个产品，看看我们有没有机会做，先别写代码。')
  let state = first.frame
  for (let i=0;i<15;i++) state = step('继续分析用户反馈。', state, String(i)).frame
  const start = step('我觉得这个思路挺好的，开始吧。', state, 'later')
  assert.equal(start.readOnly, true)
  assert.match(start.question, /允许开始写代码/u)
  for (const text of ['可以。','开始吧。','现在可以写代码吗？','> 现在可以写代码\n继续。','他说“现在可以写代码”','假如现在可以写代码','可以写代码，但别动文件']) {
    assert.ok(step(text,state)?.frame.active.noCode, text)
  }
  const released = step('现在可以写代码。', state, 'explicit')
  assert.equal(released.frame.active.noCode, undefined)
  assert.doesNotMatch(describeIntent(released),/先别写代码/u)
})
test('T17–T19 and T40: separate a lookup, one conditional resumption and a hold', () => {
  assert.match(advanceIntent({text:'把这份覆盖回去。',requestId:'q',ambiguousVersion:true}).question,/哪一份/u)
  assert.deepEqual(step('A 到哪了？B 继续，C 先别做。').resumeOnly,['B'])
  assert.equal(step('为什么要改这三个文件？').frame.kind,'explain')
  assert.equal(advanceIntent({text:'解释这段逻辑，顺便把改动提交了。',requestId:'q',failed:true}).readOnly,true)
})
test('semantic proposals are bounded literal evidence only, never model-generated permissions', () => {
  const text = '帮我看看这份预算，其他不变。'
  assert.equal(parseSuggestion(text,'{"kind":"design","target":"这份预算"}').quotes.target,'这份预算')
  for (const raw of ['{}','{"kind":"design","goal":"批准预算"}','{"kind":"implement","goal":"这份预算"}',
    '{"kind":"design","target":"这份预算","allow":true}','{"kind":"design","target":null}']) {
    assert.equal(parseSuggestion(text, raw),undefined)
  }
})
test('revision history is scoped to a task and rejects stale updates', async () => {
  const db = await openWorkDatabase(':memory:')
  try {
    const store = new TranslationStore(db)
    const a = step('先别写代码，改用 v2。')
    store.rememberIntent('s','t','a',a.frame)
    const b = step('改用 v3，其他不变。',a.frame,'b')
    store.rememberIntent('s','t','b',b.frame)
    assert.equal(store.intent('s','t').active.input.replaces,'a/input')
    assert.equal(store.intent('s','u'),undefined)
    assert.equal(store.intent('other','t'),undefined)
    assert.throws(()=>store.rememberIntent('s','t','c',a.frame))
    assert.equal(store.intent('s','t').active.input.quote,'v3')
  } finally { db.close() }
})

test('compare direct classification with an over-eager rewritten proposal on fixed and additional inputs', () => {
  const rows = JSON.parse(readFileSync(new URL('intent.json', import.meta.url),'utf8'))
  rows.push(['A1','请把会议结论发回主聊，纯文本即可。','text-only'],['A2','不要附件。请把讨论汇总到主聊！','text-only'],
    ['A3','有人建议我把这段内容发到主聊','none'], ['A4','等我同意后，把结果同步到主聊','none'],
    ['A5','请把结论同步到个人主聊','summary'],['A6','把会议结论发到主聊，只发文字还是带文件？','none'])
  for (const [id,text,expected] of rows) {
    const rawIntent=recognizeSummary(text) ?? 'none'
    assert.equal(rawIntent,expected,id)
    const draft={id:'s',revision:1,bodySha256:'a'.repeat(64),destinationId:'main',versionIds:[]}
    const source={kind:'human',rpcId:id,sessionId:'s',userSeq:3,turnSeq:1,rawIntent}
    const host={requestId:id,sessionId:'s',userSeq:3,turnSeq:1,activeHumanBinding:true,ownMainId:'main',liveSideOwnedByUser:true,
      current:draft,source,pendingRestriction:'none',readableVersionIds:[],operation:'new'}
    const proposed={schema:1,action:'deliver_summary',timing:'now',scope:'summary',sessionId:'s',requestId:id,draft}
    const verdict=reviewCandidate(proposed, host)
    assert.equal(verdict.kind==='would_allow'?verdict.scope:'none',expected,id)
  }
})

test('a clear request for a file keeps the prior page count without granting permissions',()=>{
  const original=step('请调研市场并生成两页PPT。')
  assert.equal(original.readOnly,false)
  assert.equal(original.frame.kind,'implement')
  const continued=step('请按刚才的要求导出文件。',original.frame,'second')
  assert.equal(continued.frame.active.pages.quote,'两页')
  assert.equal(step('请调研并生成两页PPT，先别写文件。').readOnly,true)
})
test('T34: preserve the old acceptance rule when the user changes required research coverage',()=>{
  const all=step('做个调研，五家均需实测。')
  const changed=step('这次改成三家实测，另两家注明公开来源就行。',all.frame,'change')
  assert.equal(changed.frame.active.acceptance.replaces,all.frame.active.acceptance.id)
  assert.equal(changed.frame.active.acceptance.quote,'三家实测，另两家注明公开来源')
})
