// No provider or DSH profile is needed to test the scoring boundary.
import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { spawnSync } from 'node:child_process'
import { groups } from './cases.mjs'

function fixture(t) {
  const dir=mkdtempSync(join(tmpdir(),'athena-office-review-'))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  return (data,review)=>{
    const files=(review?[data,review]:[data]).map((rows,i)=>{
      const path=join(dir,i+'.jsonl')
      writeFileSync(path,rows.map(row=>JSON.stringify(row)).join('\n'))
      return path
    })
    return spawnSync(process.execPath,[join(import.meta.dirname,'score.mjs'),...files],{encoding:'utf8'})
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
