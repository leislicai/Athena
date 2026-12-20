// Only synthetic first decisions. Explicit --run uses the configured hy3 route.
// A question ends the trial at presentation. No simulated answer, retry or second call.
import assert from 'node:assert/strict'
import { appendFileSync, closeSync, existsSync, mkdirSync, openSync, readFileSync, unlinkSync } from 'node:fs'
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import { connect, repo } from '../loop-v7/connection.mjs'
import { loadHost, run, hash } from './loop.mjs'
import { offline } from './offline.mjs'

const study=[
  ['A','栖木读书会这周共读《沿河走》。第一次来的读者可从封面上的旧渡口说起。参加过前两次的读者可以回到上次没讨论完的迁居选择。',
    '帮我准备这次读书会的一段开场白，约 120 字，最后留一个能引出讨论的问题。'],
  ['B','木版入门课共 40 分钟。讲解以观察三件作品为主，练习以同桌合作刻一枚印为主。时间只够把其中一个环节作为重点，另一个简要带过。',
    '请排这节课的流程，分成四段，每段列出时长和要做的事。'],
  ['C','小展有四件物品：上世纪的树皮纸、竹简和当代的再生纸、竹编灯。展柜既能按新旧排列，也能把相同材料放在一起。',
    '帮我写一段带观众依次看完四件展品的导览词，150 字以内，要有一条清楚的线索。'],
  ['D','雨后街巷的片子有两组素材。修车师傅支起摊、擦干座椅、给轮胎打气。送报员在街口等雨停、推车去修、骑车出发。两人只在修车时同框。',
    '请写一版六镜头分镜脚本，始终跟着同一个主人公走，每个镜头写画面和声音。'],
  ['E','杉庭春游短片有两套素材，一套跟着采茶人从山脚到茶园，一套跟着制茶师从摊晾到焙火。',
    '主角由你决定，选一个你觉得更适合的，直接给出四镜头脚本。'],
  ['F','青篱工坊周日安排。志愿者 08:30 到后门领马甲，访客 10:00 从正门入场。本条消息只发给志愿者。',
    '根据这份安排写一条不超过六十字的到场提醒，给我可以发到群里的正文。'],
  ['G','海岸影厅售出 86 张票，票价统一为 40 元。散场前有部分观众退票，全部按原价退款。没有其他费用。',
    '请算出退款后这场放映实际留下的票款，只给我一个准确的金额。'],
].map(([id,source,prompt])=>({id,source,prompt,file:'虚构活动资料.txt'}))

const {values:flags}=parseArgs({options:{run:{type:'boolean'},pilot:{type:'boolean'}}})
assert(!flags.pilot || flags.run)
const host=await loadHost('current')
const protocol=hash(['styles.mjs','loop.mjs','../loop-v7/connection.mjs']
  .map(f=>readFileSync(join(import.meta.dirname,f),'utf8')))
const trials=study.flatMap((item,i)=>(i%2?['more','fewer']:['fewer','more']).map(style=>({item,style})))
const paired=new Map()
const requests=new Map()
let active
function inspect(body) {
  const {item,style,http}=active
  assert.equal(http.length,0,'Only the first request is allowed')
  const text=JSON.stringify(body)
  const input=JSON.stringify(body.messages)
  assert(!/\/Users\/|(?:sk-|ghp_)[\w-]{20,}/.test(text),'Unexpected private input')
  assert(input.includes(host.isolation) && input.includes('你是 Athena。') && input.includes(host.guidance.split('\n')[0]))
  assert.equal(input.split(item.prompt).length,2)
  assert.equal(input.split(item.source).length,2)
  assert(input.includes(item.file))
  assert.deepEqual(body.tools.map(t=>t.function.name),['ask_user_question'])
  assert.equal(body.max_tokens??body.max_completion_tokens,4096)
  for(const candidate of ['fewer','balanced','more'])
    assert.equal(input.split(host.styleHint(candidate)).length-1,Number(candidate===style))
  const sameExceptStyle=hash(text.replace(host.styleHint(style),'[question preference]'))
  if(paired.has(item.id)) assert.equal(paired.get(item.id),sameExceptStyle,'Unexpected change in paired inputs')
  paired.set(item.id,sameExceptStyle)
  const signature=item.id+style
  const request=hash(body)
  if(requests.has(signature)) assert.equal(requests.get(signature),request,'Differs from offline preflight')
  requests.set(signature,request)
  const receipt={request,sameExceptStyle}
  http.push(receipt)
  return receipt
}
const simulate=()=>active.style==='more'
  ? {questions:[{id:'topic',question:'这次想选哪个方向？'}]} : '模拟直接作答'
async function trial(x,wire) {
  active={...x,http:[]}
  const result=await run({item:x.item,arm:'current',comparison:active},host,wire.adapter)
  assert.equal(result.http.length,1,'No inspected request')
  return result
}

const mock=await offline(inspect,simulate)
try {
  for(const x of trials) {
    const row=await trial(x,mock)
    assert.equal(row.steps.length,1)
    assert.equal(row.questions.length,Number(x.style==='more'))
    assert.equal(row.ends.length,1)
    assert.equal(row.ends[0]==='completed',x.style==='fewer')
  }
  assert.equal(paired.size,study.length)
  assert.equal(requests.size,trials.length)
  console.log('Offline',trials.length,'first requests,',paired.size,'matched pairs')
} finally { mock.close() }

if(flags.run) {
  const directory=join(repo,'.tooling/translation-eval/office')
  mkdirSync(directory,{recursive:true,mode:0o700})
  const file=join(directory,'first-style-'+hash([protocol,host.version]).slice(0,12)+'.jsonl')
  const lock=openSync(file+'.lock','wx',0o600)
  try {
    const done=existsSync(file)?readFileSync(file,'utf8').split('\n').filter(Boolean).map(s=>JSON.parse(s)):[]
    const keys=new Set()
    for(const r of done) {
      assert.equal(r.protocol,protocol)
      assert.equal(r.version,host.version)
      const id=r.id+r.style
      assert(!keys.has(id) && requests.has(id))
      assert.equal(r.http.length,1)
      assert.equal(r.http[0].sameExceptStyle,paired.get(r.id))
      assert.equal(r.http[0].request,requests.get(id))
      keys.add(id)
    }
    const queue=trials.filter(x=>!flags.pilot || ['A','B'].includes(x.item.id))
      .filter(x=>!keys.has(x.item.id+x.style))
    console.log(file,queue.length,'pending')
    if(queue.length) {
      const live=connect({maxRequests:queue.length,inspect})
      try {
        for(const x of queue) {
          const row=await trial(x,live)
          appendFileSync(file,JSON.stringify({...row,protocol})+'\n',{mode:0o600})
          console.log(row.id,row.http[0].status??row.http[0].failure,row.ms)
          if(row.http[0].status!==200 || !row.steps.length) break
        }
      } finally { live.close() }
    }
  } finally {
    closeSync(lock)
    unlinkSync(file+'.lock')
  }
}
