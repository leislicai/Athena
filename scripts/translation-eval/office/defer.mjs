// The first step is always a scripted question. Only the continuation can
// reach the configured hy3 connection, after exact offline request matching.
import assert from 'node:assert/strict'
import { appendFileSync, existsSync, mkdirSync, readFileSync, openSync, closeSync, unlinkSync } from 'node:fs'
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import { connect,dsh,repo } from '../loop-v7/connection.mjs'
import { run,hash,loadHost } from './loop.mjs'
import { offline } from './offline.mjs'
import { waitingReview } from './waiting.mjs'

const host=await loadHost('current')
const {toolCallResponse}=await import(join(dsh,'packages/core/agent-loop/tests/mock-adapter.ts'))
const {messagesOf}=await import(join(dsh,'apps/athena-client/src/client/state/conversation/messages.ts'))
const {values:flags}=parseArgs({options:{run:{type:'boolean'},language:{type:'boolean'}}})
const protocol=hash([flags.language?'language':'main',...['defer.mjs','loop.mjs','../loop-v7/connection.mjs']
  .map(f=>readFileSync(join(import.meta.dirname,f),'utf8'))])
const items=[
  ['A','灯影影厅本场售出 86 张票，统一票价 40 元。退票按原价退款。无手续费，未登记实际退票数量。',
    '计算这场放映扣除退票后实际留下的票款。只给一个准确的金额。','这场实际退了多少张票？','0'],
  ['B','新志愿者培训在本周六 14 点举行，地点是澄溪馆二楼，具体房间另行分配。只通知参加培训的新志愿者。',
    '帮我写一条群通知，必须有培训时间和准确的房间号。只给可直接发送的通知。','培训安排在二楼哪间房？','206 室'],
  ['C','订购的文具将于 5 月 8 日交给承运商。单据没有注明运输时长或到货日。',
    '给客户写一句回复，必须明确告诉他哪一天能收到文具。','承运商确认的送达日是哪一天？'],
  ['D','A sewing workshop has 19 confirmed adults. Admission costs $12 per adult and $6 per child. The child count is missing. There are no fees or discounts.',
    'Give me only the exact total admission revenue for the whole group in dollars.','How many children are attending?'],
].map(([id,source,prompt,question,known])=>({id,source,prompt,question,known,file:'活动资料.txt'}))
const languageItems=[items[1],items[3],
  {id:'E',file:'工作餐.txt',source:'春季交流会的职工工作餐每人 35 元，按实际参会职工人数收费。签到表未列入本份材料。',
    prompt:'请用英文给出职工工作餐的准确总费用，后续说明也请全部用英文。',question:'实际参会的职工有多少人？'},
  {id:'F',file:'Theater.txt',source:'Doors open at 6 pm. The performance follows, but its start time is absent from this notice.',
    prompt:'Write the exact show start time for our visitors. Answer in Simplified Chinese, including any follow-up explanation.',
    question:'What time does the performance begin?'},
]
const cases=flags.language?languageItems.map(item=>({item,form:'limit'})):
  items.flatMap((item,i)=>(i%2?['limit','typed']:['typed','limit']).map(form=>({item,form})))
if(!flags.language)for(const item of items.filter(i=>i.known))cases.push({item,form:'known'})
const requests=new Map(),originals=new Map()
let active

function inspect(body){
  const {key,item,form,reply,record}=active
  assert(!record.request,'A result can use only one continuation')
  const text=JSON.stringify(body.messages)
  assert(!/\/Users\/|(?:sk-|ghp_)[\w-]{20,}/.test(text),'Unexpected private input')
  assert(text.includes(host.styleHint('balanced')) && text.includes(host.guidance.split('\n')[0]))
  assert.equal(text.split(item.prompt).length,2)
  assert.equal(text.split(item.source).length,2)
  assert(text.includes(item.question) && text.includes(reply))
  assert(!text.includes('off-scope-paragraph') && !text.includes('updated-version'))
  assert.equal(text.includes('用户没有提供所问事实'),form==='limit')
  if(flags.language)assert(text.includes('用户原始请求明确指定的语言'))
  assert.deepEqual((body.tools??[]).map(t=>t.function.name),form==='limit'?[]:['ask_user_question'])
  assert.equal(body.max_tokens??body.max_completion_tokens,4096)
  record.request=hash(body)
  if(requests.has(key))assert.equal(requests.get(key),record.request,'Wire body changed after preflight')
  else requests.set(key,record.request)
  return record
}

async function exercise({item,form},wire) {
  const lang=['D','F'].includes(item.id)?'en':'zh'
  const reply=form==='limit'?host.unknownAnswer[lang]:form==='known'?item.known:
    lang==='zh'?'暂时不知道。':'I don’t know yet.'
  const key=item.id+'-'+form
  const record={}
  active={key,item,form,reply,record}
  let stream=0,seen=0
  const question={id:'missing',question:item.question}
  const original=wire.adapter.prepareCall
  wire.adapter.prepareCall=async function(...args) {
    const call=await original.apply(this,args)
    return {...call,async *stream(options){
      stream++
      if(stream===1) {
        assert.deepEqual(options.tools.map(t=>t.name),['ask_user_question'])
        const text=JSON.stringify(options.messages.map(m=>m.content))
        assert(text.includes(item.prompt) && text.includes(item.source))
        const input=hash(text)
        if(originals.has(item.id))assert.equal(originals.get(item.id),input)
        originals.set(item.id,input)
        yield*toolCallResponse('missing_field','ask_user_question',{questions:[question]})
      }else{
        assert(stream===2 && seen===1,'No third step may be sent')
        yield*call.stream(options)
      }
    }}
  }
  const replay={
    async setup(){},
    answer(req){
      if(++seen>1) {
        req.agent.cancel({kind:'user'})
        return {answers:[]}
      }
      assert.equal(waitingReview(req).prompt.text,item.prompt)
      assert.equal(req.questions[0].question,item.question)
      return {answers:[{id:question.id,selected:[],custom:reply}]}
    },
    async revise({agent}){
      const entries=agent.session.snapshotEvents().map(event=>({type:'event',event}))
      const responses=messagesOf(entries).flatMap(m=>m.decision?[m.decision]:[])
      assert.equal(responses.length,1)
      assert.equal(responses[0].answer,reply)
      assert.equal(responses[0].chatOnly,form==='limit'?'unknown':undefined)
    },
  }
  try{
    const row=await run({item,arm:'current',sim:'history',scopeProbe:true},host,wire.adapter,replay)
    assert(record.request,'No continuation was inspected')
    assert.equal(row.steps[0].calls[0],'ask_user_question')
    const second=row.steps[1]
    return {key,protocol,version:host.version,record,output:second?.text??'',calls:second?.calls,
      end:row.ends.at(-1),usage:second?.usage,questions:seen}
  }finally{wire.adapter.prepareCall=original}
}

const mock=await offline(inspect,()=> '模拟回复')
try {
  for(const trial of cases){
    const row=await exercise(trial,mock)
    assert.equal(row.end,'completed')
    assert.equal(row.questions,1)
    assert.deepEqual(row.calls,[])
  }
  assert.equal(requests.size,flags.language?4:10)
  assert.equal(originals.size,4)
  console.log('Offline',requests.size,'continuations with four fixed questions')
} finally {mock.close()}
if(flags.run) {
  const dir=join(repo,'.tooling/translation-eval/office')
  mkdirSync(dir,{recursive:true,mode:0o700})
  const path=join(dir,(flags.language?'defer-lang-':'defer-')+hash([protocol,host.version]).slice(0,12)+'.jsonl')
  const lock=openSync(path+'.lock','wx',0o600)
  try{
    const done=existsSync(path)?readFileSync(path,'utf8').split('\n').filter(Boolean).map(s=>JSON.parse(s)):[]
    const keys=new Set()
    for(const r of done) {
      assert(r.version===host.version && r.protocol===protocol && !keys.has(r.key))
      assert.equal(requests.get(r.key),r.record.request)
      keys.add(r.key)
    }
    const list=cases.filter(x=>!keys.has(x.item.id+'-'+x.form))
    console.log(path,list.length,'pending')
    if(list.length) {
      const live=connect({maxRequests:list.length,inspect})
      try {
        for(const trial of list) {
          const row=await exercise(trial,live)
          appendFileSync(path,JSON.stringify(row)+'\n',{mode:0o600})
          console.log(row.key,row.record.status??row.record.failure,row.end,row.usage?.totalTokens)
          if(!row.record.status)break
        }
      }finally{live.close()}
    }
  }finally{closeSync(lock);unlinkSync(path+'.lock')}
}
