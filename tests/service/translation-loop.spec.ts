import UserQuestions from '../../../interaction/user-questions/src/index.ts'
import * as AskUser from '../../../interaction/tool-ask-user/src/index.ts'
import { singleChoice, singleQuestion, draftAnswer, submittedAnswer } from '../../contracts/clarification.ts'
import { guidance, styleHint } from '../../service/translation/guidance.ts'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, onTestFinished } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import * as NativeToolExecutor from '@deepseek-ai/dsh-tool-executor-native'
import AgentRegistry from '@deepseek-ai/dsh-agent'
import AgentLoop from '@deepseek-ai/dsh-agent-loop'
import LlmRuntime, { createUserMessage } from '@deepseek-ai/dsh-llm'
import SessionStore, { SessionId } from '@deepseek-ai/dsh-session'
import SessionProjections from '@deepseek-ai/dsh-session-projection'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import Tools from '@deepseek-ai/dsh-tools'
import { MockAdapter, textResponse, toolCallResponse } from '../../../core/agent-loop/tests/mock-adapter.ts'
import { LibraryRuntime } from '../../adapters/dsh/host/library/runtime.ts'
import { LibraryStore } from '../../service/library/store.ts'
import { GoalStore } from '../../service/goal/store.ts'
import { WorkRuntime } from '../../adapters/dsh/host/work/runtime.ts'
import { WorkStore } from '../../service/work/store.ts'
import { openWorkDatabase } from '../../service/work/schema.ts'

function prompt(text: string, rpcId = 'q') {
  return createUserMessage({ source: { kind: 'user', rpcId }, content: [{ type: 'text', text }] })
}

async function setup(responses: ConstructorParameters<typeof MockAdapter>[0]) {
  const root = mkdtempSync(join(tmpdir(), 'athena-translation-'))
  const db = await openWorkDatabase(':memory:')
  const ctx = new Context()
  onTestFinished(async () => {
    await ctx.fiber.dispose()
    db.close()
    rmSync(root, { recursive: true, force: true })
  })

  await ctx.plugin(LlmRuntime)
  await ctx.plugin(SessionStore)
  await ctx.plugin(SessionProjections)
  await ctx.plugin(SystemPrompt)
  await ctx.plugin(Tools)
  await ctx.plugin(NativeToolExecutor)
  await ctx.plugin(AgentRegistry)
  await ctx.plugin(UserQuestions)
  await ctx.plugin(AskUser, {mode:'legacy'})
  await ctx.plugin(AgentLoop, { agents: [] })
  const store = new WorkStore(db)
  const mainId = SessionId('athena-main')
  const sideId = SessionId('athena-side')
  store.addSideSession(mainId, 's', sideId)
  const adapter = new MockAdapter(responses)
  ctx.llm.registerAdapter(['mock'], adapter)
  const side = await ctx.agentLoop.create(sideId, { provider: 'mock', model: 'mock' })
  ctx.provide('workingDirectory' as never, { set: async () => {} } as never)
  const library = new LibraryStore(db, join(root,'managed'),store)
  const runtime = new WorkRuntime(ctx, store, new GoalStore(db, store), undefined, new LibraryRuntime(library), undefined, undefined, join(root, 'works'))
  runtime.install()
  ctx.tools.guard(exec => exec.agent && runtime.guardIntent(exec.agent.session.id, exec.name, exec.arguments))
  const send = async (rpcId: string, text: string) => {
    side.followup(prompt(text, rpcId))
    await side.whenIdle()
  }
  return {ctx,store,mainId,sideId,side,adapter,send,db,library,root,runtime}
}

it('binds each single choice to one explicit answer, with no fallback for malformed results',()=>{
  const item={id:'a',question:'Φ?',options:[{label:'α'},{label:'β'}]}
  expect(singleChoice({questions:[{...item,multi_select:true}]})).toBeUndefined()
  expect(singleChoice({questions:[{...item,options:[{label:'α'},{label:' α '}]}]})).toBeUndefined()
  const choice=singleChoice(JSON.stringify({questions:[item]}))!
  const reply=(id:string,selected:string[],custom?:string)=>submittedAnswer(choice,{answers:[{id,selected,custom}]})
  expect(reply('b',['α'])).toBeUndefined()
  expect(reply('a',['γ'])).toBeUndefined()
  expect(reply('a',['β'],'Ω')).toBeUndefined()
  expect(reply('a',[],' ')).toBeUndefined()
  expect(reply('a',[],' Ω ')).toBe('Ω')
})

it('round-trips one blocking question through the native loop and keeps chat settings stable',async()=>{
  const {ctx,store,mainId,sideId,adapter,send}=await setup([
    toolCallResponse('k','ask_user_question',{questions:[
      {id:'q',question:'Φ?',options:[{label:'α'},{label:'β'}],multi_select:false}
    ]}),
    textResponse('Ψ'),
  ])
  const lab=store.translation.lab
  lab.set('compare',true)
  const ready=Promise.withResolvers<void>()
  const answer=Promise.withResolvers<{answers:{id:string;selected:string[];custom:string}[]}>()
  ctx.on('user-questions/request',request=>{
    expect(request.questions[0]?.id).toBe('q')
    ready.resolve()
    return answer.promise
  })
  const sending=send('r','Φ')
  await Promise.race([ready.promise,sending.then(()=>{throw Error('loop finished without awaiting user input')})])
  expect(adapter.requests).toHaveLength(1)
  expect(JSON.stringify(adapter.requests[0])).not.toContain('athena_submit_reply')
  lab.set('native',true,'comparison')
  answer.resolve({answers:[{id:'q',selected:[],custom:'Ω'}]})
  await sending
  expect(adapter.requests).toHaveLength(2)
  expect(JSON.stringify(adapter.requests[0]?.messages.find(m=>m.role==='system'))).toContain(guidance.split('\n')[0]!)
  expect(JSON.stringify(adapter.requests[1]?.messages)).toContain('Ω')
  expect(store.translation.ledger.state(sideId,null)).not.toHaveProperty('turns')
  const chat=store.conversation(mainId).sideChats?.[0]
  expect(chat).toMatchObject({labGroup:'smart'})
  store.addSideSession(mainId,'b','b')
  lab.capture('b','r2','Φ',[])
  lab.seal('b','r2','Φ','',[],['mock','mock'])
  store.nameSideChat('b','Φ')
  const peer=store.conversation(mainId).sideChats?.find(c=>c.id==='b')
  expect(peer).toMatchObject({labGroup:'native',labInput:chat?.labInput})
  expect(lab.get(sideId).guide).toBe(true)
  store.translation.attachTask(sideId,'t','r')
  expect(store.translation.ledger.sources(sideId,'t','r')).toMatchObject([{source:sideId,request:'r'}])
  expect(store.translation.currentInstructions(sideId,'t')).toEqual([])
})

it('keeps ordinary chat on the everyday policy when another pane starts or stops comparing',async()=>{
  const {store,adapter,send,db,sideId,mainId}=await setup([textResponse('α'),textResponse('β'),textResponse('γ')])
  const lab=store.translation.lab
  await send('x','first-only-ξ')
  lab.preferences.update({action:'set',mode:'fewer'})
  lab.set('compare',true)
  await send('y','Y')
  const second=adapter.requests[1]!.messages
  expect(second.filter(m=>m.role==='user' && JSON.stringify(m).includes('first-only-ξ'))).toHaveLength(1)
  expect(JSON.stringify(second.find(m=>m.role==='system'))).not.toContain(styleHint('fewer'))
  expect(JSON.stringify(second.filter(m=>m.role==='user'))).toContain(styleHint('fewer'))
  expect(lab.capture(mainId,'m','μ',[])).toMatchObject({compare:false,guide:true,style:'fewer',audit:false})
  lab.set('native',true,'comparison')
  await send('z','Z')
  expect(adapter.requests).toHaveLength(3)
  expect(JSON.stringify(adapter.requests[0]?.messages.find(m=>m.role==='system'))).toContain(guidance.split('\n')[0]!)
  expect(lab.pinned(sideId)).toBeUndefined()
  expect(db.prepare('SELECT reader,reviewer FROM tr_run WHERE session=?').all(sideId))
    .toEqual(Array.from({length:3},()=>({reader:null,reviewer:null})))
  lab.set('compare',false)
  store.addSideSession(mainId,'new','new')
  expect(lab.capture('new','n','ν',[])).toMatchObject({compare:false,guide:true,style:'fewer',audit:false})
})

it('isolates sources and leaves the decision to the loop without any auxiliary call',async()=>{
  const {ctx,store,mainId,sideId,adapter,send,library,root,runtime}=await setup([
    toolCallResponse('k','ask_user_question',{questions:[
      {id:'clarify',question:'Ψ?',options:[{label:'α'},{label:'β'}],multi_select:false},
    ]}),
    textResponse('Γ'),
  ])
  const lab=store.translation.lab
  lab.set('custom',true)
  lab.set('audit',true)
  lab.set('compare',true)
  const path=join(root,'x.txt')
  writeFileSync(path,'ξ1 ξ2')
  const {file,version}=await library.importFile(path)
  const refs=[{fileId:file.fileId,versionId:version.versionId,purpose:'answer'}]
  lab.capture(sideId,'q','Φ',refs)
  library.stageSend({sessionId:sideId,requestId:'q',refs,mode:'queue'})
  for(const name of ['read','bash','athena_work_report','athena_send_to_main','web_fetch','x'])
    expect(runtime.guardIntent(sideId,name,{})).toBeTruthy()
  expect(runtime.guardIntent(mainId,'read',{})).toBeUndefined()
  const ready=Promise.withResolvers<void>()
  const answer=Promise.withResolvers<{answers:{id:string;selected:string[]}[]}>()
  ctx.on('user-questions/request',request=>{
    expect(request.questions[0]).toMatchObject({id:'clarify',question:'Ψ?',multiSelect:false})
    ready.resolve()
    return answer.promise
  })
  const sending=send('q','Φ')
  await Promise.race([ready.promise,sending.then(()=>{throw Error('native question bypassed')})])
  expect(adapter.requests).toHaveLength(1)
  answer.resolve({answers:[{id:'clarify',selected:['β']}]})
  await sending
  expect(adapter.requests).toHaveLength(2)
  for(const r of adapter.requests){
    expect(JSON.stringify(r.messages).split('ξ1 ξ2')).toHaveLength(2)
    expect(r.tools?.map(t=>t.name)).toEqual(['ask_user_question'])
  }
  expect(JSON.stringify(adapter.requests[1]?.messages)).toContain('β')
  expect(store.translation.ledger.state(sideId,null)).not.toHaveProperty('turns')
  expect(store.conversation(mainId).sideChats?.[0]).toMatchObject({labCount:1,labStyle:'balanced'})
  expect(()=>lab.preferences.update({action:'rate',sessionId:sideId,requestId:'q',value:'missed'})).toThrow()
})

it('native omits added guidance and stored turns, file checks never review ordinary text',async()=>{
  const {store,sideId,adapter,send}=await setup([textResponse('β'),textResponse('γ')])
  const {lab,ledger}=store.translation
  lab.set('native',true)
  await send('r','α')
  expect(JSON.stringify(adapter.requests[0]?.messages)).not.toContain(guidance.split('\n')[0]!)
  expect(ledger.state(sideId,null)).not.toHaveProperty('turns')
  lab.set('custom',true)
  lab.set('audit',true)
  await send('q','Ω')
  expect(adapter.requests).toHaveLength(2)
  expect(JSON.stringify(adapter.requests)).not.toContain('athena_submit_reply')
})

it.each(['smart','native'] as const)('keeps one copy of selected material through two answers in %s',async mode=>{
  const {ctx,store,sideId,side,adapter,send,library,root}=await setup([
    ask('a','fact1','甲？'),ask('b','fact2','乙？'),textResponse('完成'),
  ])
  const path=join(root,'source.txt')
  const marker='visible-evidence-ξ'
  writeFileSync(path,marker+'词'.repeat(12_000))
  const {file,version}=await library.importFile(path)
  const refs=[{fileId:file.fileId,versionId:version.versionId,purpose:'answer'}]
  const lab=store.translation.lab
  lab.set(mode,true)
  lab.capture(sideId,'attached','问题',refs)
  library.stageSend({sessionId:sideId,requestId:'attached',refs,mode:'queue'})
  ctx.on('user-questions/request',async req=>({answers:[{id:req.questions[0]!.id,selected:[],custom:'补充'}]}))
  await send('attached','问题')
  expect(adapter.requests).toHaveLength(3)
  expect(adapter.requests.map(r=>JSON.stringify(r.messages).split(marker).length-1)).toEqual([1,1,1])
  expect(side.session.snapshotEvents().filter(e=>e.type==='user/message' && e.data.source.kind==='plugin:athena-library')).toHaveLength(1)
})

it.each([false,true])('keeps Office block boundaries after a question settles (comparison %s)',async compare=>{
  const {ctx,store,sideId,adapter,send,library,root}=await setup([
    ask('a','time','何时？'),textResponse('完成'),
  ])
  library.setDocumentParserProvider(async()=>({name:'mock',version:'1',extract:async()=>[
    {kind:'paragraph',text:'allowed-ξ',location:{kind:'docx-paragraph',paragraph:1}},
    {kind:'paragraph',text:'omitted-ζ',location:{kind:'docx-paragraph',paragraph:2}},
  ]}))
  const path=join(root,'source.docx')
  writeFileSync(path,'fixture')
  const {file,version}=await library.importFile(path)
  const base={fileId:file.fileId,versionId:version.versionId}
  const doc=await library.readDocument(base,await library.documentParser())
  const refs=[{...base,purpose:'answer',sourceExtractionId:doc.extractionId!,
    blockIds:[doc.blocks[0]!.blockId],location:doc.blocks[0]!.location}]
  const lab=store.translation.lab
  lab.set('compare',compare)
  lab.capture(sideId,'scope','时间',refs)
  library.stageSend({sessionId:sideId,requestId:'scope',refs,mode:'queue'})
  ctx.on('user-questions/request',async()=>({answers:[{id:'time',selected:[],custom:'稍晚'}]}))
  await send('scope','时间')
  expect(adapter.requests).toHaveLength(2)
  for(const request of adapter.requests){
    expect(JSON.stringify(request.messages)).not.toContain('omitted-ζ')
    expect(JSON.stringify(request.messages).split('allowed-ξ')).toHaveLength(2)
  }
  expect(library.messageRefsForRequest(sideId,'scope')).toEqual(refs)
})

it('keeps explicit ratings reversible and isolates the preference snapshot',async()=>{
  const {store,mainId,sideId}=await setup([])
  const {ledger,lab}=store.translation
  const pref=lab.preferences
  const rate=(requestId:string,value:'missed'|'undo')=>pref.update({action:'rate',sessionId:mainId,requestId,value})
  for(const request of ['1','2','3']){
    lab.capture(mainId,request,'Ω',[])
    ledger.admit({session:mainId,owner:mainId,request,origin:'chat',text:'Ω',task:null})
    rate(request,'missed')
  }
  rate('3','missed')
  expect(pref.read().votes).toHaveLength(3)
  expect(pref.read().votes[0]).toMatchObject({sessionId:mainId,requestId:'3',value:'missed'})
  expect(pref.read().effective).toBe('more')
  lab.set('compare',true)
  lab.set('native',true,'comparison')
  expect(lab.capture(sideId,'4','Ω',[]).style).toBe('balanced')
  lab.set('smart',true,'comparison')
  store.addSideSession(mainId,'b','b')
  expect(lab.capture('b','5','Ω',[]).style).toBe('more')
  rate('3','undo')
  expect(pref.read().effective).toBe('balanced')
  pref.update({action:'set',mode:'fewer'})
  expect(pref.read().effective).toBe('fewer')
  expect(lab.capture('b','6','Ω',[]).style).toBe('more')
  expect(lab.get(sideId).style).toBe('balanced')
  pref.update({action:'forget'})
  expect(pref.read()).toEqual({mode:'auto',effective:'balanced',votes:[]})
})

const ask = (call:string,id:string,question:string,labels?:string[]) => toolCallResponse(call,'ask_user_question',{
  questions:[{id,question,...(labels ? {options:labels.map(label=>({label}))} : {})}],
})

it('distinguishes an open fact from a malformed choice and never accepts an invented option',()=>{
  const open={id:'a',question:'值？'}
  const parse=(options?:unknown)=>singleQuestion({questions:[{...open,options}]})
  expect(parse()?.labels.size).toBe(0)
  expect(parse([])?.labels.size).toBe(0)
  for(const options of [null,'x',[{label:'A'}],[{label:'A'},{label:'其他'}],Array.from('ABCDE',label=>({label}))])
    expect(parse(options)).toBeUndefined()
  expect(singleChoice({questions:[open]})).toBeUndefined()
  expect(submittedAnswer(parse()!,{answers:[{id:'a',selected:['0']}]})).toBeUndefined()
  expect(submittedAnswer(parse()!,{answers:[{id:'a',selected:[],custom:' 0 '}]})).toBe('0')
})

it.each(['smart','native'] as const)('releases the write fence after an open answer only on the next step in %s',async mode=>{
  const guards:(string|undefined)[]=[]
  const {ctx,store,runtime,sideId,send,adapter}=await setup([
    ask('a','fact','数量？'),
    ()=>{guards.push(runtime.guardIntent(sideId,'write',{}));return textResponse('12')},
  ])
  store.translation.lab.set(mode,true)
  ctx.on('user-questions/request',async ()=>{
    guards.push(runtime.guardIntent(sideId,'write',{}))
    return {answers:[{id:'fact',selected:[],custom:'12 人'}]}
  })
  ctx.on('session/event',(_,event)=>{
    if(event.type==='tool/result')guards.push(runtime.guardIntent(sideId,'write',{}))
  })
  await send('open','数量')
  expect(guards).toEqual([expect.any(String),expect.any(String),undefined])
  const last=JSON.stringify(adapter.requests[1]?.messages)
  expect(last.split('12 人')).toHaveLength(2)
  expect(last.includes('刚才的问题已有回答')).toBe(mode==='smart')
})

it.each(['wrong-id','empty','invented'] as const)('does not release writes on a %s open answer',async kind=>{
  const guards:(string|undefined)[]=[]
  const {ctx,runtime,sideId,send}=await setup([
    ask('a','fact','数量？'),
    ()=>{guards.push(runtime.guardIntent(sideId,'write',{}));return textResponse('待确认')},
  ])
  ctx.on('user-questions/request',async ()=>({answers:[kind==='invented'
    ? {id:'fact',selected:['12']} : {id:kind==='wrong-id'?'x':'fact',selected:[],custom:kind==='empty'?' ':'12'}]}))
  await send('open','数量')
  expect(guards).toEqual([expect.any(String)])
})

it('rejects reworded choices without losing an independent follow-up or a later request',async()=>{
  const asked:string[]=[]
  const {ctx,send}=await setup([
    ask('a','period','选择范围？',['α','β']),ask('b','period','请选择哪个范围',['β','α']),
    ask('c','period','另一对象的范围？',['γ','δ']),ask('d','fill','人数？'),ask('e','fill','时间？'),
    textResponse('完成'),ask('f','period','选择范围？',['α','β']),textResponse('更新'),
  ])
  ctx.on('user-questions/request',async req=>{
    const q=req.questions[0]!
    asked.push(q.question)
    return {answers:[{id:q.id,selected:[],custom:'Ω'}]}
  })
  await send('first','α')
  await send('next','β')
  expect(asked).toEqual(['选择范围？','另一对象的范围？','人数？','时间？','选择范围？'])
})

it.each([draftAnswer.zh,draftAnswer.en])('honours the draft-only choice until the next user request (%s)',async answer=>{
  const blocked:(string|undefined)[]=[]
  const {ctx,runtime,sideId,send,adapter}=await setup([
    ask('a','draft-goal','目标？',['α','β']),
    ()=>{
      for(const name of ['write','athena_conversation_work','athena_send_to_main','ask_user_question'])
        blocked.push(runtime.guardIntent(sideId,name,{}))
      return textResponse('草稿')
    },
    ()=>{blocked.push(runtime.guardIntent(sideId,'write',{}));return textResponse('下一次')},
  ])
  ctx.on('user-questions/request',async ()=>({answers:[{id:'draft-goal',selected:[],custom:answer}]}))
  await send('first','甲')
  await send('second','乙')
  expect(blocked).toEqual([...Array(4).fill(expect.stringContaining('草稿')),undefined])
  expect(JSON.stringify(adapter.requests[1]?.messages)).toContain('用户只要聊天草稿')
})

it('limits deferrable choices without treating a refusal to answer as a decision',async()=>{
  const seen:string[]=[]
  const {ctx,send}=await setup([
    ...['α','β','γ'].map(id=>ask(id,'draft-'+id,id,['a','b'])),
    ask('fact','value','值？'),textResponse('完成'),
  ])
  ctx.on('user-questions/request',async req=>{
    const q=req.questions[0]!
    seen.push(q.id)
    return {answers:[{id:q.id,selected:[],custom:'Ω'}]}
  })
  await send('first','甲')
  expect(seen).toEqual(['draft-α','draft-β','value'])
})

it('applies the chat-only choice to work continuations without a new user message',async()=>{
  const guards:(string|undefined)[]=[]
  const {ctx,runtime,sideId,side,store}=await setup([
    ask('c','scope','范围？',['甲','乙']),
    ()=>{guards.push(runtime.guardIntent(sideId,'write',{}));return textResponse('草稿')},
  ])
  ctx.on('user-questions/request',async()=>({answers:[{id:'scope',selected:[],custom:draftAnswer.zh}]}))
  ctx.provide('sessionController' as never,{resolveAgent:async()=>({agent:side})} as never)
  const task=store.createTask({title:'甲',objective:'乙',sessionId:sideId,complex:true,awaitingStart:true})
  await runtime.followup(task,'继续')
  await side.whenIdle()
  expect(guards).toEqual([expect.stringContaining('草稿')])
})

it('never opens competing question dialogs in a native batch',async()=>{
  const left=ask('a','one','A?',['甲','乙']).slice(0,-2)
  const right=ask('b','two','B?',['甲','乙']).map(chunk=>'index' in chunk?{...chunk,index:1}:chunk)
  const {ctx,store,send}=await setup([[...left,...right],textResponse('等待')])
  store.translation.lab.set('native',true)
  let count=0
  ctx.on('user-questions/request',async()=>{count++;return {answers:[]}})
  await send('native','选择')
  expect(count).toBe(0)
})
