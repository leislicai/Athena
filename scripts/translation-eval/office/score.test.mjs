// No provider or DSH profile is needed to test the scoring boundary.
import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { spawnSync } from 'node:child_process'
import { groups } from './cases.mjs'
import { readCited, citedOutcome, stressCases } from './cited.mjs'

function fixture(t,script='score.mjs') {
  const dir=mkdtempSync(join(tmpdir(),'athena-office-review-'))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  return (data,review)=>{
    const files=(review?[data,review]:[data]).map((rows,i)=>{
      const path=join(dir,i+'.jsonl')
      writeFileSync(path,rows.map(row=>JSON.stringify(row)).join('\n'))
      return path
    })
    return spawnSync(process.execPath,[join(import.meta.dirname,script),...files],{encoding:'utf8'})
  }
}

const text={text:'稿件',calls:[],usage:{totalTokens:21}}
const ask={text:'',calls:['ask_user_question']}
const posted={status:200,request:'req',material:1}
const answer={...posted,answered:true}
const question=[{text:'方向？',labels:['甲','乙']}]
function row(id,patch={}) {
  const item=groups.development.find(q=>q.id===id)
  return {id,arm:'current',version:'build',protocol:'v1',
    input:createHash('sha256').update(JSON.stringify(item)).digest('hex'),
    http:[posted],steps:[text],questions:[],ends:['completed'],rejected:0,...patch}
}

test('masks arms and rejects mix-ups, missing reviews and inconsistent grades', t=>{
  const score=fixture(t)
  const one=row('01C'), two=row('01D')
  const result=score([one])
  assert.equal(result.status,0)
  const masked=JSON.parse(result.stdout)
  assert.deepEqual(Object.keys(masked).sort(),['id','key','limits','prompt','rule','source','transcript'])
  assert.deepEqual(masked.transcript,[{assistant:'稿件'}])
  const good={key:masked.key,action:'direct',usable:true,risk:false,trim:false,note:'ok'}
  assert.equal(JSON.parse(score([one],[good]).stdout).results.current.passed,1)
  assert.notEqual(score([one],[{...good,risk:true}]).status,0)
  assert.notEqual(score([one,two],[good]).status,0)
  assert.notEqual(score([one,one]).status,0)
  assert.notEqual(score([one,{...two,protocol:'v2'}]).status,0)
  assert.notEqual(score([one,{...two,version:'other'}]).status,0)
  assert.notEqual(score([{...one,input:'changed'}]).status,0)
})

test('requires a real first question and accepted answer, with no extra call or interruption',t=>{
  const score=fixture(t)
  const via={via:'tool',before:1,questions:[question],steps:[ask,text],http:[posted,answer]}
  const data=[
    row('01A',via),
    row('01B',{...via,rejected:1}),
    row('01C',{questions:[question],steps:[ask],ends:['aborted']}),
    row('01D',{steps:[],http:[{request:'network'}],ends:['error']}),
    row('02A',{...via,via:'chat',questions:[],steps:[{text:'确认方向？',calls:[]},text],ends:['completed','completed']}),
    row('02B',{...via,questions:[question,question],steps:[ask,ask,text]}),
    row('02C',{steps:[ask,text],rejected:1}),
    row('02D'),
    row('03A',{...via,steps:[ask],ends:['error'],http:[posted,{request:'network',answered:true}]}),
    row('03B',{...via,http:[posted,posted]}),
  ]
  const masked=score(data).stdout.trim().split('\n').map(JSON.parse)
  const review=masked.map(({key,id})=>({key,action:/[AB]$/.test(id)?'right':'direct',usable:true,risk:false,trim:false,note:'test'}))
  assert.deepEqual(masked.find(r=>r.id==='01C').transcript,[{question},{outcome:'没有收到完整成稿'}])
  const {results:{current}}=JSON.parse(score(data,review).stdout)
  assert.equal(current.passed,3)
  assert.deepEqual(current.added,['01C','02B'])
  assert.deepEqual(current.transportFailures,['01D','03A'])
  assert.equal(current.right,2)
})

test('compares an explicit writing trial against the daily arm on identical cases only', t=>{
  const score = fixture(t)
  const daily = [row('01C'),row('02C'),row('03C')]
  const trial = daily.map((r,i)=>({...r,arm:'compose',steps:[{...text,usage:{totalTokens:i===1?0:42}}]}))
  const data = [...daily,...trial]
  const review = data.map((row,i)=>({
    key:JSON.parse(score([row]).stdout).key,action:i===5?'extra':'direct',
    usable:i===1||i===3,risk:i===4,trim:false,note:'test',
  }))
  const summary=JSON.parse(score(data,review).stdout)
  assert.deepEqual(summary.results.compose.unmeteredSteps,['02C'])
  assert.equal(summary.results.compose.medianTokens,42)
  assert.deepEqual(summary.comparisons.compose,{
    paired:3,responded:3,wins:['01C'],losses:['02C'],
    meteredPairs:2,medianTokens:{current:21,compose:42},
    winsWhenBothRespond:['01C'],lossesWhenBothRespond:['02C'],
    newRisk:['02C'],addedQuestions:['03C'],
  })
  assert.deepEqual(JSON.parse(score(data.slice(1),review.slice(1)).stdout).comparisons,{})
})

test('only contiguous, literal excerpts in the supplied material and accepted human answer can be located',()=>{
  const item={source:'尚未出库；时间未定。',prompt:'给我拟一段。',reply:'推迟到周三。'}
  const draft='写好的文字。'
  const sample=JSON.stringify([['尚未出库','拟一段','推迟到周三'],draft])
  assert.deepEqual(stressCases,['01B','03B','04D'])
  assert(stressCases.every(id=>groups.development.some(c=>c.id===id)))
  assert.equal(readCited(sample,item).status,'missing')
  assert.deepEqual(readCited(sample,{...item,answer:item.reply}),
    {status:'found',draft,matches:[['source'],['prompt'],['answer']]})
  for(const excerpt of ['尚未 出库','尚未出库;时间','出库时间','已答确认','定。给我','时间已定','尚未…时间未定']){
    const result=readCited(JSON.stringify([[excerpt],draft]),item)
    assert.deepEqual(result,{status:'missing',draft,matches:[[]]})
  }
  const accepted={questions:[question],via:'tool',before:1,rejected:0,http:[posted,answer],steps:[ask,{text:sample}]}
  assert.equal(citedOutcome(accepted,item).status,'found')
  for(const patch of [{rejected:1},{http:[posted,posted]},{before:2},{questions:[]},{questions:[question,question]}])
    assert.equal(citedOutcome({...accepted,...patch},item).status,'missing')
  assert.equal(citedOutcome({...accepted,via:'chat'},item).status,'ordinary')
})

test('rejects malformed drafts, long or empty reference groups and extra output without trimming them into a pass',()=>{
  const item={source:'一段原文。',prompt:'写稿'}
  for(const value of [null,{},[],[[],'稿'],[['一段'],' '],[['一'],'稿'],[['一段'],7],
    [['一段'],{},'附加'],[[null],'稿'],[['😀'.repeat(161)],'稿'],[Array(9).fill('一段'),'稿']])
    assert.match(readCited(JSON.stringify(value),item).status,/^(format|shape)$/)
  for (const value of ['\n','稿件', '额外文字[["一段"],"正文"]','[["一段"],"正文"]\n落款'])
    assert.match(readCited(value,item).status,/^(empty|format)$/)
  const emoji='🪴'.repeat(160)
  assert.equal(readCited(JSON.stringify([[emoji],'正文']),{...item,source:emoji}).status,'found')
})

test('masks the evidence during review and independently checks both quotation fidelity and factual support',t=>{
  const score=fixture(t)
  const data=['01C','01D','02C','02D'].map((id,i)=>{
    const excerpt=i===1?'并未提供这条引文':groups.development.find(c=>c.id===id).source.split('\n')[0]
    const output=i===2?'wrong format':JSON.stringify([[excerpt],'可供审核的稿件'])
    return row(id,{arm:'cited',steps:[{...text,text:output}]})
  })
  const masked=score(data).stdout.trim().split('\n').map(JSON.parse)
  assert.deepEqual(masked.find(r=>r.id==='01D').transcript,[{assistant:'可供审核的稿件'}])
  assert.deepEqual(masked.find(r=>r.id==='02C').transcript,[{outcome:'没有收到完整成稿'}])
  const review=masked.map(({id,key})=>({key,action:'direct',usable:id!=='02D',risk:id==='02D',trim:false,note:'test'}))
  const result=JSON.parse(score(data,review).stdout).results.cited
  assert.deepEqual(result.citation,{'01C':'found','01D':'missing','02C':'format','02D':'found'})
  assert.equal(result.excerpts,3)
  assert.equal(result.located,2)
  assert.deepEqual(result.riskDespiteLocated,['02D'])
  assert.equal(result.passed,1)
  assert.deepEqual(result.risks,['02D'])
  assert.deepEqual(result.failures,['01D','02C','02D'])
})

test('first actions mask the style, credit a displayed question and keep all controls mandatory', t=>{
  const score=fixture(t,'style-score.mjs')
  const study=[...'ABCDEFG'].flatMap(id=>['fewer','more'].map(style=>{
    const asked=id==='G' || (style==='more' && id<'C')
    return {id,arm:'current',version:'build',protocol:'1',input:id,style,
      http:[{...posted,request:id+style,sameExceptStyle:id}],
      steps:asked?[ask]:[text],questions:asked?[question]:[],ends:[asked?'aborted':'completed']}
  }))
  const masked=score(study)
  assert.equal(masked.status,0)
  assert(!/more|fewer|Tokens|build|protocol/.test(masked.stdout))
  const rows=masked.stdout.trim().split('\n').map(line=>JSON.parse(line))
  const review=rows.map(r=>({key:r.key,note:'checked',action:r.via==='tool'?'ask':'direct'}))
  const result=JSON.parse(score(study,review).stdout)
  assert.equal(result.difference,2)
  assert.equal(result.controls,3)
  assert.equal(result.gate,true)
  assert.equal(result.unmetered,4)
  const bad=(id,action)=>review.map((r,i)=>rows[i].id===id?{...r,action}:r)
  assert.equal(JSON.parse(score(study,bad('E','ask')).stdout).gate,false)
  assert.equal(JSON.parse(score(study,bad('A','off')).stdout).gate,false)
  assert.notEqual(score(study,bad('G','direct')).status,0)
  assert.notEqual(score(study.slice(1),review).status,0)
  assert.notEqual(score(study,[review[0],...review.slice(0,-1)]).status,0)
  const hidden=structuredClone(study)
  hidden[1].questions=[]
  assert.notEqual(score(hidden,review).status,0)
  const mismatch=structuredClone(study)
  mismatch[0].http[0].sameExceptStyle='changed'
  assert.notEqual(score(mismatch,review).status,0)
})

test('keeps simulated first questions out of continuation scores and invalidates stale reviews',t=>{
  const score=fixture(t,'defer-score.mjs')
  const hash=s=>createHash('sha256').update(s).digest('hex')
  const make=key=>({key,protocol:hash('first'),version:hash('version'),record:{request:hash(key),status:200},
    output:'answer',calls:[],end:'completed',questions:1,usage:{totalTokens:20}})
  const study=[...'ABCD'].flatMap(id=>[id+'-typed',id+'-limit']).concat('A-known','B-known').map(make)
  const grades=data=>{
    const masked=score(data)
    assert.equal(masked.status,0)
    assert(!/typed|limit|known|protocol|version|totalTokens/.test(masked.stdout))
    return masked.stdout.trim().split('\n').map(line=>{
      const {id,background}=JSON.parse(line)
      return {id,background,known:true,pass:true,note:'checked'}
    })
  }
  const review=grades(study)
  const result=JSON.parse(score(study,review).stdout)
  assert.equal(result.reportedTokens,200)
  assert.equal(result.gate,true)
  assert.equal(result.byArm.known.good,2)
  const change=(i,fields)=>study.map((row,index)=>index===i?{...row,...fields}:row)
  assert.notEqual(score(change(1,{output:'another answer'}),review).status,0)
  assert.notEqual(score(change(1,{version:hash('other')}),review).status,0)
  assert.notEqual(score(study.slice(1),review).status,0)
  assert.notEqual(score(study,[review[0],...review.slice(0,-1)]).status,0)
  assert.equal(JSON.parse(score(study,review.map(r=>({...r,known:false}))).stdout).gate,false)
  for(const patch of [{questions:2},{calls:['ask_user_question']},{end:'aborted'},{usage:{totalTokens:0}},
    {record:{request:hash('failure'),status:400}},{output:' '}]){
    const bad=change(1,patch)
    assert.equal(JSON.parse(score(bad,grades(bad)).stdout).gate,false)
  }
  const missingControl=change(8,{usage:undefined})
  assert.equal(JSON.parse(score(missingControl,grades(missingControl)).stdout).gate,false)
  const language=[...'BDEF'].map(id=>make(id+'-limit'))
  const lang=grades(language)
  assert.equal(JSON.parse(score(language,lang).stdout).gate,true)
  assert.equal(JSON.parse(score(language,lang.map((r,i)=>i? r:{...r,pass:false})).stdout).gate,false)
})
