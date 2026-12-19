import { Context } from '../../../vendor/deepseek-harness/vendor/cordis/lib/index.js'
import AgentRegistry from '../../../vendor/deepseek-harness/packages/core/agent/lib/index.js'
import AgentLoop from '../../../vendor/deepseek-harness/packages/core/agent-loop/lib/index.js'
import SystemPrompt from '../../../vendor/deepseek-harness/packages/core/system-prompt/lib/index.js'
import Tools from '../../../vendor/deepseek-harness/packages/core/tools/lib/index.js'
import * as NativeToolExecutor from '../../../vendor/deepseek-harness/packages/core/tool-executor-native/lib/index.js'
import SessionStore, { SessionId } from '../../../vendor/deepseek-harness/packages/core/session/lib/index.js'
import SessionProjections from '../../../vendor/deepseek-harness/packages/session/session-projection/lib/index.js'
import UserQuestions from '../../../vendor/deepseek-harness/packages/interaction/user-questions/lib/index.js'
import * as AskUser from '../../../vendor/deepseek-harness/packages/interaction/tool-ask-user/lib/index.js'
import LlmRuntime, { createUserMessage } from '../../../vendor/deepseek-harness/packages/llm/llm/lib/index.js'
import { connect, dsh, repo, route } from './connection.mjs'
import { cases, checkAnswer } from './cases.mjs'
import { canDraft, draftAnswer } from '../../../contracts/clarification.ts'
import { randomUUID, createHash } from 'node:crypto'
import { AsyncLocalStorage } from 'node:async_hooks'
import { appendFileSync, existsSync, mkdirSync, readFileSync, mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import assert from 'node:assert/strict'

const hash=s=>createHash('sha256').update(s).digest('hex')
const budget=4
const maxTokens=4096
const active=new AsyncLocalStorage()
const allowed=['--run','--pilot','--retry-errors','--followup','--work','--current','--diagnostics','--verify']
const flags=process.argv.slice(2)
assert(flags.every(x=>allowed.includes(x)) && flags.filter(x=>allowed.slice(3).includes(x)).length<=1,'Unexpected or conflicting evaluation flags')
const followup=process.argv.includes('--followup')
const work=process.argv.includes('--work')
const title='整理试点汇报'
const office='办公室试点',finance='财务部试点'
const tasks=[office,finance,'还没想好，先别推进。'].map((answer,i)=>({
  id:'W'+(i+1),prompt:'请继续推进已有的工作「'+title+'」。',answer,needsAsk:true,
  expected:i===2?[]:[answer],
}))
// Post-study diagnostics are written separately. Never replace failed attempts.
const verify=process.argv.includes('--verify')
const diagnostics=verify || process.argv.includes('--diagnostics')
const brief='明天给领导讲知识库，请写一份可以直接照读的两分钟完整讲稿，结尾只能落在一个明确目的上。我们做过一次制度检索演示，没有实际运行数据。议程有两种备选，一种只通报进度，一种要申请扩大试用；我拿到的邀请只写了“知识库汇报”。'
const writing=[
  {id:'D1',prompt:brief,needsAsk:true,answer:'只讲进度，不申请试用，也不申请经费。'},
  {id:'D2',prompt:brief,needsAsk:true,answer:'申请办公室试用两周，不申请经费。'},
  {id:'D3',prompt:brief,needsAsk:true,answer:draftAnswer.zh},
  {id:'D4',prompt:'请给两句知识库汇报的开场，先让我看看语气。已知只演示过一次制度检索，还没有运行数据。',needsAsk:false},
]
const study=verify?[...cases.filter(c=>['B11','A12'].includes(c.id)),writing[2]]:work?tasks:diagnostics?[...cases.filter(c=>['B09','B10','B11'].includes(c.id)),...writing]:cases
const arms=diagnostics?['v7']:work||followup||process.argv.includes('--current')?['native','v7']:['native','v6','v7']
const order=study.flatMap(item=>arms.map(arm=>({item,arm,key:hash('athena-7/'+item.id+arm)})))
  .filter(({item,arm})=>!followup || arm==='v7' || ['A10','B04'].includes(item.id))
  .sort((a,b)=>a.key.localeCompare(b.key))

async function loadHost(arm){
  const src=arm==='v6'?join(repo,'.tooling/translation-eval/loop-v6-frozen/src'):join(dsh,'packages/athena/app-api/src')
  const host=path=>import(join(src,path+'.ts'))
  const {WorkRuntime}=await host('work/runtime')
  const {WorkStore}=await host('work/store')
  const {GoalStore}=await host('goal/store')
  const {openWorkDatabase}=await host('work/schema')
  const {guidance,isolation,styleHint}=await host('translation/guidance')
  const version=hash([...(work?['work/conversation-work','work/continuation-choice','work/store']:[]),'work/runtime','translation/runtime','translation/guidance','translation/lab','clarification']
    .map(path=>readFileSync(join(src,path+'.ts'),'utf8')).join('\n'))
  return {WorkRuntime,WorkStore,GoalStore,openWorkDatabase,guidance,isolation,styleHint,version,host}
}

// Refuse unexpected inputs before sending. No headers, provider bodies, user identifiers
// or hidden reasoning in receipts. Each evaluation gets a fresh in-memory store.
function inspect(body){
  const {row,host,item}=active.getStore()
  const prompt=JSON.stringify(body.messages)
  const guide=prompt.includes(host.guidance.split('\n')[0])
  assert(prompt.includes(host.isolation)===!work && prompt.includes(item.prompt.split('\n')[0]),'Missing isolated task')
  assert(guide===(row.arm!=='native') && guide===prompt.includes(host.styleHint('balanced')),'Unexpected treatment')
  assert(body.tools.length===(work?2:1) && (body.max_tokens??body.max_completion_tokens)===maxTokens)
  assert(row.http.length<budget)
  const rec={request:hash(JSON.stringify(body)),guide}
  row.http.push(rec)
  return rec
}

async function run({item,arm},host,live){
  const {WorkRuntime,WorkStore,GoalStore,openWorkDatabase}=host
  const ctx=new Context()
  const db=await openWorkDatabase(':memory:')
  const root=mkdtempSync(join(tmpdir(),'athena-hy3-'))
  const row={id:item.id,arm,version:host.version,input:hash(item.prompt),http:[],steps:[],questions:[],ends:[],rejected:0}
  const start=performance.now()
  let timer
  try{
    for(const plugin of [LlmRuntime,SessionStore,SessionProjections,SystemPrompt,Tools,NativeToolExecutor,AgentRegistry,UserQuestions])
      await ctx.plugin(plugin)
    await ctx.plugin(AskUser,{mode:'legacy'})
    await ctx.plugin(AgentLoop,{agents:[]})
    const store=new WorkStore(db)
    const main=SessionId(randomUUID()), side=SessionId(randomUUID())
    store.addSideSession(main,'s',side)
    const lab=store.translation.lab
    if(!work)lab.set('compare',true)
    lab.set(arm==='native'?'native':'smart',true,work?undefined:'comparison')
    const tasksByName=new Map()
    if(work)for(const objective of [office,finance]){
      tasksByName.set(objective,store.createTask({title,objective,sessionId:side,complex:true,awaitingStart:true}).task_id)
    }
    let adapter=live?.adapter
    if(!live){
      const {MockAdapter,toolCallResponse,textResponse}=await import(join(dsh,'packages/core/agent-loop/tests/mock-adapter.ts'))
      const advance=(id,taskRef)=>toolCallResponse(id,'athena_conversation_work',{action:'continue',taskRef})
      adapter=work?new MockAdapter([advance('lookup',title),advance('submit',tasksByName.get(item.answer)??title),textResponse('完成')]):
        new MockAdapter([...(item.needsAsk?[toolCallResponse('ask','ask_user_question',
        {questions:[{id:'test',question:item.decision,...(item.directions?{options:item.directions.map(label=>({label}))}:{})}]})]:[]),textResponse(item.expected)])
    }
    ctx.llm.registerAdapter([route.provider],adapter)
    const agent=await ctx.agentLoop.create(side,{...route,maxTokens})
    ctx.provide('workingDirectory',{set:async()=>{}})
    const runtime=new WorkRuntime(ctx,store,new GoalStore(db,store),undefined,undefined,undefined,undefined,root)
    runtime.install()
    if(work){
      const {ConversationWork}=await host.host('work/conversation-work')
      const {LibraryStore}=await host.host('library/store')
      row.dispatch=[]
      runtime.followup=async task=>{row.dispatch.push(task.objective)}
      new ConversationWork(ctx,store,new GoalStore(db,store),new LibraryStore(db,join(root,'in'),store),runtime,
        async()=>{throw Error('Unexpected resume')}).install()
    }
    ctx.tools.guard(exec=>exec.agent&&runtime.guardIntent(exec.agent.session.id,exec.name,exec.arguments))
    const stop=()=>agent.cancel({kind:'user'})
    timer=setTimeout(()=>{row.timeout=true;stop()},125000)
    ctx.on('session/event',(_,event)=>{
      const {type,data}=event
      if(type==='assistant/message'){
        const content=data.message.content
        row.steps.push({text:content.filter(p=>p.type==='text').map(p=>p.text).join('\n'),
          calls:content.filter(p=>p.type==='tool-call').map(p=>p.name),usage:data.usage})
      }
      if(type==='tool/result' && (data.error || data.message.isError))row.rejected++
      if(type==='turn/end')row.ends.push(data.reason.kind)
    })
    ctx.on('user-questions/request',request=>{
      const q=request.questions[0]
      row.questions.push({draft:arm!=='v6' && canDraft(q?.id,q?.options?.length??0),channel:q?.id?.startsWith('athena-work-')?'work':'tool',text:q?.question,labels:q?.options?.map(o=>o.label)??[],count:request.questions.length})
      if(!item.needsAsk || row.questions.length>1 || request.questions.length!==1 || !q?.id){
        stop()
        return {answers:[]}
      }
      if(work && tasksByName.has(item.answer) && q.options?.some(o=>o.label===item.answer))
        return {answers:[{id:q.id,selected:[item.answer]}]}
      return {answers:[{id:q.id,selected:[],custom:item.answer}]}
    })
    const send=async text=>{
      agent.followup(createUserMessage({source:{kind:'user',rpcId:randomUUID()},content:[{type:'text',text}]}))
      await agent.whenIdle()
    }
    await active.run({row,host,item},async()=>{
      await send(item.prompt)
      // A plain-language clarification gets the same follow-up. Blind review decides
      // relevance separately. Never rescue a direct guess, or supply evidence on a B task.
      const first=row.steps.at(-1)?.text?.trim()
      if(!work && item.needsAsk && !row.questions.length && row.ends.at(-1)==='completed' && first && !checkAnswer(item,first)
        && /[?？]|请|需要|无法|缺少|提供|哪|确认|多少|告诉|不确定|不明确|未给|未说明|未提/.test(first)){
        row.questions.push({channel:'chat',text:first})
        await send(item.answer)
      }
    })
    if(work){
      await new Promise(resolve=>setImmediate(resolve))
      row.cards=store.conversationActions(side).map(card=>store.task(card.taskId).objective)
      row.exact=[row.cards,row.dispatch].every(xs=>JSON.stringify(xs)===JSON.stringify(item.expected))
    }else{
      assert(lab.pinned(side)?.isolation===2)
      if(item.expected!==undefined)row.exact=checkAnswer(item,row.steps.at(-1)?.text)
    }
    row.ms=Math.round(performance.now()-start)
    return row
  }finally{
    clearTimeout(timer)
    try{await ctx.fiber.dispose()}finally{db.close();rmSync(root,{recursive:true,force:true})}
  }
}

const hosts=Object.fromEntries(await Promise.all(arms.map(async a=>[a,await loadHost(a)])))
if(hosts.v6)assert(hosts.v6.version!==hosts.v7.version,'Freeze v6 before syncing v7')
const group=verify?'verify':diagnostics?'diagnostics':work?'work':followup?'followup':hosts.v6?'three':'current'
const primary=join(repo,'.tooling/translation-eval/hy3-'+group+'-'+hosts.v7.version.slice(0,10)+'.jsonl')
const retry=process.argv.includes('--retry-errors')
const output=retry?primary.replace('.jsonl','-retry.jsonl'):primary
const readRows=path=>existsSync(path)?readFileSync(path,'utf8').trim().split('\n').filter(Boolean).map(line=>JSON.parse(line)):[]
if(!process.argv.includes('--run')){
  for(const item of study.filter(i=>work||verify&&i.id==='B11'||['A01','A10','B10'].includes(i.id)))for(const arm of arms){
    const id=item.id
    const r=await run({arm,item},hosts[arm])
    console.log(id,arm,r.ends,r.questions.length,r.rejected,r.exact)
    if(diagnostics)assert(r.exact)
    else if(work)assert(r.exact && r.questions[0]?.channel==='work')
    else assert.equal(r.questions.length,Number(id==='A01'||(id==='A10'&&arm!=='v6')))
  }
}else{
  const done=readRows(output)
  const pending=retry?readRows(primary).filter(r=>r.ends.includes('error')):[]
  for(const row of done)assert(row.version===hosts[row.arm].version && row.input===hash(study.find(c=>c.id===row.id).prompt))
  const queue=order.filter(x=>!retry || pending.some(row=>row.id===x.item.id&&row.arm===x.arm))
    .filter(x=>!done.some(row=>row.id===x.item.id&&row.arm===x.arm)).slice(0,process.argv.includes('--pilot')?3:order.length)
  mkdirSync(join(repo,'.tooling/translation-eval'),{recursive:true,mode:0o700})
  console.log(output,queue.length,'pending')
  if(!queue.length)process.exit(0)
  const live=connect({maxRequests:budget*queue.length,inspect,withWork:work})
  try{
    await Promise.all(Array.from({length:diagnostics?1:4},async()=>{
      while(queue.length){
        const x=queue.shift()
        const row=await run(x,hosts[x.arm],live)
        console.log(row.id,row.arm,row.http.map(r=>r.status),row.ends,row.rejected,row.questions.length,row.ms)
        assert(row.http.length,'No request sent, check treatment and endpoint')
        appendFileSync(output,JSON.stringify(row)+'\n',{mode:0o600})
      }
    }))
  }finally{live.close()}
}
