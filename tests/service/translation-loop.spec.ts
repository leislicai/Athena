import UserQuestions from '../../../interaction/user-questions/src/index.ts'
import * as AskUser from '../../../interaction/tool-ask-user/src/index.ts'
import { singleChoice, submittedAnswer } from '../../contracts/clarification.ts'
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
  expect(lab.capture(mainId,'m','μ',[])).toMatchObject({compare:false,guide:true,personalize:true,audit:false})
  lab.set('native',true,'comparison')
  await send('z','Z')
  expect(adapter.requests).toHaveLength(3)
  expect(JSON.stringify(adapter.requests[0]?.messages.find(m=>m.role==='system'))).toContain(guidance.split('\n')[0]!)
  expect(lab.pinned(sideId)).toBeUndefined()
  expect(db.prepare('SELECT reader,reviewer FROM tr_run WHERE session=?').all(sideId))
    .toEqual(Array.from({length:3},()=>({reader:null,reviewer:null})))
  lab.set('compare',false)
  store.addSideSession(mainId,'new','new')
  expect(lab.capture('new','n','ν',[])).toMatchObject({compare:false,guide:true,personalize:true,audit:false})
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
    expect(JSON.stringify(r.messages)).toContain('ξ1 ξ2')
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
