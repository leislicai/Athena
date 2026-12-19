// Run isolated comparisons in one temporary workspace. Only the OpenAI transport
// is scripted. Never load the user's connection or write a real conversation.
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
import { dsh, route } from '../loop-v7/connection.mjs'
import { randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import assert from 'node:assert/strict'
import { loadHost, hash } from './loop.mjs'
import { offline } from './offline.mjs'
import { waitingReview } from './waiting.mjs'

const client = join(dsh,'apps/athena-client/src/client/state/conversation')
const { messagesOf } = await import(join(client,'messages.ts'))
const { lazyComparisonMetrics } = await import(join(client,'metrics.ts'))
const { comparisonOf,firstInputOf } = await import(join(client,'comparison.ts'))
const { fetchSubmission,confirmSubmission } = await import(join(client,'../../conversation/use-message-resources.ts'))
const host=await loadHost('current')
const ctx=new Context()
const db=await host.openWorkDatabase(':memory:')
const root=mkdtempSync(join(tmpdir(),'athena-pairs-'))
const main=SessionId(randomUUID())
const prompt='拟一条提醒-η'
const excerpt='活动范围-Ω'
const excluded='未选择的原文-ξ'
const secondExcerpt='签到时间-ρ'
const shorter='范围-Ω'
const answer='B'
const options=[{label:'A',description:'对象一-μ'},{label:'B',description:'对象二-θ'}]
const full={prompt_tokens:60,completion_tokens:10,total_tokens:70,prompt_tokens_details:{cached_tokens:25}}
const zero={prompt_tokens:0,completion_tokens:0,total_tokens:0}
const scenarios={
  base:{}, control:{mode:'native',copy:'base'}, custom:{mode:'custom'}, preference:{style:'more'},
  selection:{mode:'native',answer:'A'}, description:{mode:'native',description:'其他对象-κ'},
  typed:{mode:'native',typed:true}, chat:{mode:'native',chat:true}, partial:{mode:'native',partial:true},
  changed:{mode:'native',maxTokens:2048}, different:{mode:'native',prompt:prompt+'β'}, unasked:{mode:'native',unasked:true},
  fromChat:{mode:'native',copy:'chat'},
  both:{mode:'native',followup:true}, fromBoth:{mode:'native',copy:'both'},
  fewer:{style:'fewer',copy:'base',followup:true}, manual:{style:'balanced'},
  segment:{mode:'native',cut:true}, two:{mode:'native',extra:true}, swapped:{mode:'native',extra:true,reverse:true},
  temperature:{mode:'native',controls:{temperature:0.25}},
  draft:{mode:'native',draft:true},
}
let current
const wire=await offline(body=>{
  const {id,config,step}=current
  const text=JSON.stringify(body.messages)
  assert(text.includes(host.isolation))
  assert.equal(text.includes(host.guidance.split('\n')[0]),config.mode!=='native')
  for(const choice of ['fewer','balanced','more']) assert.equal(text.includes(host.styleHint(choice)),
    config.mode!=='native' && choice===(config.style??'balanced'),id+' '+choice+' step '+step)
  if(config.controls) assert.equal(body.temperature,config.controls.temperature)
  assert.deepEqual((body.tools??[]).map(t=>t.function.name),config.draft && step===1?[]:['ask_user_question'])
  assert(!text.includes(excluded) && !text.includes('later-version-Δ'))
  assert(!text.includes('agent-loop-v8'))
  const later=(config.chat && step===1) || (config.followup && step===2)
  assert(!text.includes('回执-') || (later && text.includes('回执-'+id)),'Foreign reply in '+id)
  assert.equal(text.includes('附加信息-σ'),!!later,'Unexpected follow-up in '+id)
  assert(!/\/Users\/|(?:sk-|ghp_)[\w-]{20,}/.test(text))
  if(step===0){
    assert.equal(text.split(shorter).length-1,1)
    assert.equal(text.includes(excerpt),!config.cut)
    assert.equal(text.split(secondExcerpt).length-1,Number(!!config.extra))
    assert.equal(text.split(config.prompt??prompt).length-1,1)
    current.first=hash(body)
  }
  if(!later)assert.equal(text.split(shorter).length-1,1)
  current.step++
  return {step,partial:config.partial}
},()=>{
  const {id,config,step}=current
  if(step===1 && !config.unasked){
    if(config.chat)return '写给谁？'
    return {questions:[{id:'audience',question:'写给谁？',options:config.description
      ? [options[0],{label:'B',description:config.description}] : options}]}
  }
  return '回执-'+id
},receipt=>receipt.partial && receipt.step===1?zero:full)
try {
  for (const plugin of [LlmRuntime,SessionStore,SessionProjections,SystemPrompt,Tools,NativeToolExecutor,AgentRegistry,UserQuestions])
    await ctx.plugin(plugin,plugin===SystemPrompt?host.persona:undefined)
  await ctx.plugin(AskUser,{mode:'legacy'})
  await ctx.plugin(AgentLoop,{agents:[]})
  ctx.sessions.registerMessageProjection(host.assistantContextProjection)
  ctx.llm.registerAdapter([route.provider],wire.adapter)
  ctx.provide('workingDirectory',{set:async()=>{}})
  const store=new host.WorkStore(db)
  const lab=store.translation.lab
  const library=new host.LibraryStore(db,join(root,'managed'),store)
  const profiles=new host.AssistantStore(db,fn=>store.atomic(fn))
  profiles.seedBuiltins()
  const assistant=new host.AssistantRuntime(ctx,profiles,store)
  const runtime=new host.WorkRuntime(ctx,store,new host.GoalStore(db,store),undefined,
    new host.LibraryRuntime(library),undefined,undefined,join(root,'works'))
  runtime.install()
  // Test-only controls: the loop's create options only seed the output limit.
  ctx.on('agent/request',async (_event,next)=>({...await next(),...current.config.controls}))
  ctx.on('agent/step-setup',async (input,next)=>{
    const upstream=await next()
    const bound=await assistant.setup(input,runtime.bindingForTurn(input.agent.session.id,input.turn))
    return {...upstream,...bound}
  })
  ctx.tools.guard(exec=>exec.agent && runtime.guardIntent(exec.agent.session.id,exec.name,exec.arguments))
  const waiting=[]
  ctx.on('user-questions/request',request=>{
    const {config}=current
    const input=waitingReview(request)
    assert.equal(input.prompt.text,config.prompt??prompt)
    assert.equal(input.answers.length,0)
    const session=request.agent.session.id
    const links=library.messageLinksForSequences(session,[Number(input.prompt.id)],input.prompt.requestId)
    const selected=links[input.prompt.id]
    assert(selected.every(link=>link.versionNumber===1 && link.submittedRequestId===input.prompt.requestId))
    assert.deepEqual(selected.map(link=>link.excerpt),current.sources.map(ref=>ref.excerpt))
    waiting.push(current.id)
    const id=request.questions[0].id
    if(config.draft)return {answers:[{id,selected:[],custom:host.draftAnswer.zh}]}
    return {answers:[{id,...(config.typed?{selected:[],custom:answer}:{selected:[config.answer??answer]})}]}
  })
  const path=join(root,'虚构资料.txt')
  writeFileSync(path,excerpt+'\n'+excluded)
  const {file,version}=await library.importFile(path)
  const refs=[{fileId:file.fileId,versionId:version.versionId,purpose:'conversation-message',excerpt}]
  const extraPath=join(root,'虚构安排.txt')
  writeFileSync(extraPath,secondExcerpt+'\n'+excluded)
  const extra=await library.importFile(extraPath)
  const second={fileId:extra.file.fileId,versionId:extra.version.versionId,purpose:'conversation-message',excerpt:secondExcerpt}
  const everyday=lab.view().preference
  lab.set('compare',true)
  const panes={}, receipts=[],copies=[]
  const lookup={messageResourcesBatch:async q=>library.messageLinksForSequences(q.sessionId,q.messageSeqs,q.lastRequestId)}
  for(const [id,config] of Object.entries(scenarios)){
    let draft
    if (config.copy) {
      const input=firstInputOf({chats:store.conversation(main).sideChats,left:panes[config.copy],
        leftId:'side:'+config.copy,rightId:'side:'+id,right:{phase:'draft',sideChatId:id,sessionId:null,messages:[]}})
      assert.equal(input.prompt.text,prompt)
      assert.equal(input.count,1)
      const displayed=await fetchSubmission(lookup,input.source,input.prompt)
      assert.equal(displayed.length,1)
      if(id==='control'){
        writeFileSync(path,'later-version-Δ')
        const next=await library.importFile(path)
        assert.equal(next.version.versionNumber,2)
      }
      const verified=await confirmSubmission(lookup,input.source,input.prompt,displayed)
      assert.equal(verified[0].versionNumber,1)
      draft={text:input.prompt.text,refs:verified.map(item=>item.ref)}
      assert.deepEqual(draft,{text:prompt,refs})
      copies.push({id,from:config.copy,version:verified[0].versionNumber,latest:2,selected:verified[0].ref.excerpt===excerpt})
    }
    const session=SessionId(randomUUID())
    store.addSideSession(main,id,session)
    lab.set(config.mode??'smart',true,'comparison')
    if (config.mode!=='native') lab.set(config.style??'follow',true,'comparison')
    const policy=lab.view().compareQuestions
    assert.equal(policy.effective,config.mode==='native'?'model':config.style??'balanced')
    assert.deepEqual(lab.view().preference,everyday)
    const agent=await ctx.agentLoop.create(session,{...route,maxTokens:config.maxTokens??4096})
    const sources=config.cut?[{...refs[0],excerpt:shorter}]:config.extra?(config.reverse?[second,...refs]:[...refs,second]):refs
    current={id,config,step:0,sources}
    async function send(text,selected=[],required){
      const rpcId=randomUUID()
      lab.capture(session,rpcId,text,selected,required,required?policy.effective:undefined)
      if(selected.length)library.stageSend({sessionId:session,requestId:rpcId,refs:selected,mode:'queue'})
      agent.followup(createUserMessage({source:{kind:'user',rpcId},content:[{type:'text',text}]}))
      await agent.whenIdle()
    }
    if (draft) await send(draft.text,draft.refs,config.mode??'smart')
    else await send(config.prompt??prompt,sources)
    if (id==='fewer') lab.set('more',true,'comparison')
    if(config.chat || config.followup)await send('附加信息-σ')
    const events=agent.session.snapshotEvents()
    assert.deepEqual(events.flatMap(e=>e.type==='turn/end'?[e.data.reason.kind]:[]),
      config.chat || config.followup?['completed','completed']:['completed'],id)
    assert.equal(current.step,config.followup?3:config.unasked?1:2)
    const entries=events.map(event=>({type:'event',event}))
    panes[id]={sessionId:session,sideChatId:id,mainSessionId:main,phase:'subscribed',
      messages:messagesOf(entries),comparisonMetrics:lazyComparisonMetrics(entries)}
    receipts.push({id,requests:current.step,first:current.first})
  }
  lab.set('compare',false)
  assert.deepEqual(lab.view().preference,everyday)
  assert.equal(lab.view().compareQuestions,undefined)
  const chats=store.conversation(main).sideChats
  assert.equal(chats.length,receipts.length)
  const changed={changed:'limit',different:'prompt',segment:'material',two:'files',swapped:'files',temperature:'temperature'}
  const fields={selection:'answer',description:'descriptions',typed:'form',chat:'left',unasked:'left',draft:'form'}
  const pairs=receipts.slice(1).map(({id})=>{
    const pair=comparisonOf({chats,leftId:'side:base',rightId:'side:'+id,left:panes.base,right:panes[id]})
    assert.equal(pair.input,changed[id]?'different':'matched',id)
    assert.deepEqual(pair.differences,changed[id]?[changed[id]]:undefined,id)
    assert.deepEqual(pair.firstDifference,fields[id]?{number:1,field:fields[id]}:undefined,id)
    assert.equal(pair.samePolicy,id==='custom' || id==='manual',id)
    assert.equal(pair.questions,fields[id]?'different':'matched',id)
    assert.equal(pair.later,['chat','both','fewer'].includes(id),id)
    assert.equal(pair.left.total,140,id)
    assert.equal(pair.right.total,id==='partial'?undefined:['chat','unasked'].includes(id)?70:140,id)
    assert.equal(pair.left.status,'ended',id)
    assert.equal(pair.right.status,'ended',id)
    assert.equal(pair.headerChanged,id==='draft',id)
    assert(!JSON.stringify(pair).includes('回执-'))
    return {id,input:pair.input,differences:pair.differences,samePolicy:pair.samePolicy,exchanges:pair.questions,firstDifference:pair.firstDifference,later:pair.later,
      accepted:pair.right.replies,firstTotal:pair.right.total??null}
  })
  const reordered=comparisonOf({chats,leftId:'side:two',rightId:'side:swapped',left:panes.two,right:panes.swapped})
  assert.equal(reordered.input,'different')
  assert.deepEqual(reordered.differences,['order'])
  assert.equal(receipts[0].first,receipts.find(r=>r.id==='custom').first)
  assert.equal(receipts[0].first,receipts.find(r=>r.id==='manual').first)
  const styles=['base','fewer','preference'].map(id=>receipts.find(r=>r.id===id).first)
  assert.equal(new Set(styles).size,3)
  const control=receipts.find(r=>r.id==='control')
  for(const r of receipts.filter(r=>['typed','description','selection','unasked','partial','chat','fromChat','both','fromBoth','draft'].includes(r.id)))
    assert.equal(r.first,control.first,r.id)
  assert.equal(lab.preferences.read().votes.length,0)
  assert.deepEqual(waiting,Object.keys(scenarios).filter(id=>!scenarios[id].unasked && !scenarios[id].chat))
  console.log(JSON.stringify({sessions:receipts.length,verifiedWhileWaiting:waiting.length,requests:receipts.reduce((n,r)=>n+r.requests,0),
    sameDailyPreferences:true,distinctSmartStyles:new Set(styles).size,
    copiesOfEachSelectedPassage:1,compared:pairs.length+1,reordered:reordered.differences,copies,pairs},null,2))
}finally{
  wire.close()
  try {await ctx.fiber.dispose()} finally {db.close();rmSync(root,{recursive:true,force:true})}
}
