import UserQuestions from '../../../interaction/user-questions/src/index.ts'
import * as AskUser from '../../../interaction/tool-ask-user/src/index.ts'
import TokenMeter from '../../../llm/token-meter/src/index.ts'
import { compactSurfaceRegion } from '../../../compaction/compaction-basic/src/region.ts'
import { ClarificationRecovery } from '../../adapters/dsh/host/translation/recovery.ts'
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
import Tools, { defineTool } from '@deepseek-ai/dsh-tools'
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
  await ctx.plugin(TokenMeter)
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

it('restores complete entries within budget only when their actual sequence was replaced', () => {
  const recovery = new ClarificationRecovery(1, 'long-' + 'x'.repeat(8192))
  recovery.answer(3, 'value?', '0')
  recovery.answer(5, 'oversize?', '\n'.repeat(4200))
  recovery.answer(7, 'untouched?', 'keep-visible')
  recovery.checkpoint([1, 5])
  expect(recovery.prepare('first')).toBeUndefined()
  recovery.checkpoint([3])
  const note = recovery.prepare('first')!
  expect(note.source).toMatchObject({ kind: 'plugin:athena-work', requestId: 'first', sections: [] })
  const text = note.content.flatMap(block => block.type === 'text' ? [block.text] : []).join('')
  expect(text).toContain('"用户回答":"0"')
  expect(text).not.toMatch(/long-|oversize|untouched|keep-visible/)
  recovery.admitted(note.id, 8)
  recovery.checkpoint([3])
  expect(recovery.prepare('first')).toBeUndefined()
  recovery.checkpoint([8])
  expect(recovery.prepare('first')?.content).toEqual(note.content)
})

it.each(['visible','prefix','all','again','native','compare','invalid'] as const)(
  'preserves original instructions and valid answers across mid-request compaction (%s)', async scenario => {
  const { ctx, side, adapter, send, root, library, sideId, store } = await setup([
    ask('one','scope','受众？'), ask('two','date','日期？'), ask('three','length','字数？'),
    textResponse('成稿'), textResponse('已改'),
  ])
  const path = join(root,'excerpt.txt')
  writeFileSync(path,'资料-κ ' + '示例'.repeat(1000))
  const { file, version } = await library.importFile(path)
  const refs = [{ fileId: file.fileId, versionId: version.versionId, purpose: 'conversation-message' }]
  if (scenario === 'native' || scenario === 'compare') store.translation.lab.set(scenario, true)
  library.stageSend({ sessionId: sideId, requestId: 'compose', refs, mode: 'queue' })
  const answers = ['受众-ζ', '日期-η', '字数-θ']
  let asked = 0
  ctx.on('user-questions/request', async request => ({
    answers: [{ id: scenario === 'invalid' && asked === 0 ? 'wrong' : request.questions[0]!.id, selected: [], custom: answers[asked++]! }],
  }))
  let compressed = 0
  ctx.on('agent/pre-step', async ({agent}, next) => {
    if ((scenario !== 'visible' && asked === 2 && !compressed) || (scenario === 'again' && asked === 3 && compressed === 1)) {
      const nodes = agent.session.surface.nodes
      const start = nodes.find(seq => agent.session.eventAt(seq)?.type !== 'system/message')!
      const results = nodes.filter(seq => agent.session.eventAt(seq)?.type === 'tool/result')
      const end = (scenario === 'all' || compressed ? results.at(-1) : results[0])!
      // A real DSH surface transaction with a deliberately incomplete, synthetic summary.
      await compactSurfaceRegion({
        meter: ctx.tokenMeter, recover: () => false,
        summarize: async () => ({ summary: [{ type: 'text', text: '简记-λ' }], provider: 'mock', model: 'mock' }),
      }, agent.session, start, end, agent, { owner: 'current-turn', stability: 'whole-surface' })
      compressed++
    }
    return next()
  })
  await send('compose','只写一句-ξ')
  expect(asked).toBe(3)
  expect(compressed).toBe(scenario === 'visible' ? 0 : scenario === 'again' ? 2 : 1)
  expect(adapter.requests).toHaveLength(4)
  const visible = adapter.requests.map(r => r.messages.flatMap(m => m.content.flatMap(c => c.type === 'text' ? [c.text] : [])).join('\n'))
  for (const [step, text] of visible.entries()) {
    for (const value of ['只写一句-ξ', '资料-κ', ...answers.slice(0, step)]) {
      const invalid = scenario === 'invalid' && value === answers[0] && step >= 2
      expect.soft(text.split(value).length - 1, 'step ' + step + ' ' + value).toBe(invalid ? 0 : 1)
    }
    for (const value of answers.slice(step)) expect(text).not.toContain(value)
  }
  await send('revise', '改用受众-χ')
  const transcript = side.session.snapshotEvents().filter(e => e.type === 'user/message' && e.data.source.kind === 'user')
  expect(transcript).toHaveLength(2)
  expect(side.session.snapshotEvents().filter(e => e.type === 'user/message' && e.data.source.kind === 'plugin:athena-work' &&
    e.data.content.some(b => b.type === 'text' && b.text.includes('只写一句-ξ')))).toHaveLength(compressed)
  expect(JSON.stringify(adapter.requests.at(-1)?.messages)).toContain('改用受众-χ')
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

it.each(['smart','native'] as const)('only a matching answer can settle a missing fact in %s after a second question',async mode=>{
  const seen:string[]=[]
  const guards:(string|undefined)[]=[]
  const {ctx,store,runtime,sideId,send}=await setup([
    ask('one','audience','通知谁？',['甲','乙']),
    ask('bad','when','会议时间？'),
    ask('again','audience','通知谁？',['乙','甲']),
    ()=>{
      guards.push(runtime.guardIntent(sideId,'write',{}))
      return ask('other','when','会议地点？')
    },
    ()=>{
      guards.push(runtime.guardIntent(sideId,'athena_send_to_main',{}))
      return ask('retry','time','会议时间?')
    },
    ()=>{
      guards.push(runtime.guardIntent(sideId,'write',{}))
      return textResponse('完成')
    },
  ])
  store.translation.lab.set(mode,true)
  ctx.on('user-questions/request',async request=>{
    const q=request.questions[0]!
    seen.push(q.question)
    const id=q.question==='会议时间？'?'different':q.id
    return {answers:[{id,selected:[],custom:q.question==='会议地点？'?'馆内':'已确认'}]}
  })
  await send('request','准备通知')
  expect(seen.filter(title=>title==='通知谁？')).toHaveLength(mode==='smart'?1:2)
  expect(guards).toEqual([expect.any(String),expect.any(String),undefined])
})

it.each(['smart','native'] as const)('keeps two unanswered facts independent after a missing UI and an empty response in %s',async mode=>{
  const guards:(string|undefined)[]=[]
  const {ctx,store,runtime,sideId,send}=await setup([
    ask('missing','a','日期？'),
    ask('empty','b','人数？'),
    ask('retry-b','b','人数？'),
    ()=>{
      guards.push(runtime.guardIntent(sideId,'athena_work_start',{}))
      return ask('retry-a','a','日期？')
    },
    ()=>{
      guards.push(runtime.guardIntent(sideId,'athena_work_start',{}))
      return textResponse('完成')
    },
  ])
  store.translation.lab.set(mode,true)
  let requests=0
  ctx.on('user-questions/request',async (request,next)=>{
    requests++
    if(requests===1)return next()
    return {answers:[{id:request.questions[0]!.id,selected:[],custom:requests===2?'':'确定'}]}
  })
  await send('request','准备')
  expect(requests).toBe(4)
  expect(guards).toEqual([expect.any(String),undefined])
})

it.each(['smart','native'] as const)('keeps unsupported shapes out of the single-question UI in %s and lets a corrected call proceed',async mode=>{
  const seen:string[]=[]
  const guards:(string|undefined)[]=[]
  const base={id:'a',question:'选哪个？'}
  const options=[{label:'甲'},{label:'乙'}]
  const invalid=[
    [base,{id:'b',question:'几点？'}],[{...base,options,multi_select:true}],
    [{...base,options:[options[0]]}],[{...base,options:[...options,{label:'其他'}]}],
    [{...base,options:[{label:'甲'},{label:'甲 '}]}],[{...base,question:' '}],
  ]
  const {ctx,store,runtime,sideId,send,adapter}=await setup([
    ...invalid.map((questions,i)=>toolCallResponse('bad-'+i,'ask_user_question',{questions})),
    ()=>{
      guards.push(runtime.guardIntent(sideId,'write',{}))
      return ask('fixed','a','选哪个？',['甲','乙'])
    },
    ()=>{
      guards.push(runtime.guardIntent(sideId,'write',{}))
      return textResponse('完成')
    },
  ])
  store.translation.lab.set(mode,true)
  ctx.on('user-questions/request',async (request,next)=>{
    const [q]=request.questions
    if(request.questions.length!==1 || q!.multiSelect)return next()
    seen.push(q!.question)
    return {answers:[{id:q!.id,selected:['甲']}]}
  })
  await send('request','确认')
  expect(guards).toEqual([expect.any(String),undefined])
  expect(seen).toEqual(['选哪个？'])
  const body=JSON.stringify(adapter.requests.at(-1)?.messages)
  expect(body).not.toMatch(/NO_PROVIDER|no user-questions answerer/)
  expect(body).toContain('每次只问一件事')
})

it.each(['smart','native'] as const)('counts actual dispatches before and after a failed question in %s',async mode=>{
  const write=(id:string)=>toolCallResponse(id,'write_test',{id})
  const read=(id:string)=>toolCallResponse(id,'read',{id})
  const {ctx,send,store,sideId,side}=await setup([
    ask('bad','amount','数量？'),ask('valid','date','日期？'),
    write('unrelated'),read('lookup'),ask('fixed','other-id','数量?'),write('confirmed'),textResponse('完成'),
    ask('no-ui','a','另一个问题？'),write('failed'),textResponse('缺少信息'),
    write('fresh'),textResponse('另一条请求'),
  ])
  store.translation.lab.set(mode,true)
  const dispatched:string[]=[]
  for(const name of ['write_test','read'])ctx.tools.register(defineTool({
    name,description:'Test only.',parameters:{id:{type:'string',required:true}},
    output:{schema:{type:'string'},render:(_args,value)=>[{type:'text',text:value}]},
    execute:async args=>{dispatched.push(args.id);return 'recorded'},
  }))
  ctx.on('user-questions/request',async ({questions:[q]},next)=>{
    if(q!.id==='a')return next()
    return {answers:[{id:q!.id,selected:[],custom:q!.id==='amount'?'':'0'}]}
  })
  await send('one','第一项')
  expect(dispatched).toEqual(['lookup','confirmed'])
  await send('two','第二项')
  expect(dispatched).toEqual(['lookup','confirmed'])
  await send('three','第三项')
  expect(dispatched).toEqual(['lookup','confirmed','fresh'])
  const results=side.session.snapshotEvents().flatMap(event=>event.type==='tool/result' && event.data.message.isError
    ? [String(event.data.message.toolCallId)] : [])
  expect(results).toEqual(['unrelated','no-ui','failed'])
  expect(store.translation.lab.get(sideId).guide).toBe(mode==='smart')
})

it.each(['smart','native'] as const)('distinguishes changes to the meaning of A and B from reordered options in %s',async mode=>{
  const options=[{label:'A',description:'门店顾客'},{label:'B',description:'销售代表'}]
  const askScope=(call:string,choices:typeof options)=>toolCallResponse(call,'ask_user_question',{
    questions:[{id:'scope',question:'选哪个？',options:choices}],
  })
  const seen:string[]=[]
  const writes:(string|undefined)[]=[]
  const {ctx,runtime,store,sideId,send}=await setup([
    askScope('a',options),
    askScope('b',[{label:'A',description:'海报'},{label:'B',description:'门店传单'}]),
    ()=>{
      writes.push(runtime.guardIntent(sideId,'write',{}))
      return askScope('c',[...options].reverse())
    },
    ()=>{
      writes.push(runtime.guardIntent(sideId,'write',{}))
      return askScope('d',options)
    },
    textResponse('完成'),
  ])
  store.translation.lab.set(mode,true)
  ctx.on('user-questions/request',async ({questions:[q]})=>{
    seen.push(q!.options![0]!.description!)
    return {answers:[{id:q!.id,selected:seen.length===1?[]:['A']}]}
  })
  await send('request','确认')
  expect(writes).toEqual([expect.any(String),undefined])
  expect(seen).toEqual(['门店顾客','海报','销售代表',...(mode==='smart'?[]:['门店顾客'])])
})

it('does not suppress an exact retry after a different choice reused the same ID and labels',async()=>{
  const observed:string[]=[]
  const writes:(string|undefined)[]=[]
  const {ctx,runtime,sideId,send}=await setup([
    ask('a','confirmation','是否需要译文？',['是','否']),
    ask('b','confirmation','是否保留表格？',['是','否']),
    ()=>{
      writes.push(runtime.guardIntent(sideId,'write',{}))
      return ask('c','confirmation','是否需要译文？',['否','是'])
    },
    ()=>{
      writes.push(runtime.guardIntent(sideId,'write',{}))
      return textResponse('完成')
    },
  ])
  ctx.on('user-questions/request',async ({questions:[q]})=>{
    observed.push(q!.question)
    return {answers:[{id:q!.id,selected:observed.length===1?[]:['是']}]}
  })
  await send('request','制作文档')
  expect(observed).toEqual(['是否需要译文？','是否保留表格？','是否需要译文？'])
  expect(writes).toEqual([expect.any(String),undefined])
})

it.each(['choice','custom'] as const)('recovers only the selected option description after compaction, response = %s',async kind=>{
  const options=[{label:'A',description:'只发门店-π'},{label:'B',description:'只发售后-φ'}]
  const {ctx,adapter,send}=await setup([
    toolCallResponse('ask','ask_user_question',{questions:[{id:'scope',question:'给谁看？',options}]}),
    textResponse('完成'),
  ])
  let answered=false
  ctx.on('user-questions/request',async ()=>{
    answered=true
    return {answers:[{id:'scope',selected:kind==='choice'?['B']:[],...(kind==='custom'?{custom:'B'}:{})}]}
  })
  ctx.on('agent/pre-step',async ({agent},next)=>{
    if(answered){
      const {session}=agent
      const start=session.surface.nodes.find(seq=>session.eventAt(seq)?.type!=='system/message')!
      const end=session.surface.nodes.find(seq=>session.eventAt(seq)?.type==='tool/result')!
      await compactSurfaceRegion({
        meter:ctx.tokenMeter,recover:()=>false,
        summarize:async()=>({summary:[{type:'text',text:'略'}],provider:'mock',model:'mock'}),
      },session,start,end,agent,{owner:'current-turn',stability:'whole-surface'})
    }
    return next()
  })
  await send('request','起草通知')
  const text=adapter.requests.at(-1)!.messages.flatMap(m=>m.content.flatMap(c=>c.type==='text'?[c.text]:[])).join('\n')
  expect(text).toContain('"用户回答":"B"')
  expect(text).not.toContain('只发门店-π')
  expect(text.includes('"助手提供的选项说明":"只发售后-φ"')).toBe(kind==='choice')
  expect(text.includes('只发售后-φ')).toBe(kind==='choice')
})

it('distinguishes an ID collision from an answered question and allows a new decision ID',async()=>{
  const seen:string[]=[]
  const {ctx,send,adapter}=await setup([
    ask('a','confirm','是否需要译文？',['是','否']),
    ask('b','confirm','是否保留表格？',['否','是']),
    ask('c','tables','是否保留表格？',['是','否']),
    ask('d','other','是否保留表格?',['否','是']),
    textResponse('完成'),
  ])
  ctx.on('user-questions/request',async ({questions:[q]})=>{
    seen.push(q!.id)
    return {answers:[{id:q!.id,selected:[q!.id==='tables'?'否':'是']}]}
  })
  await send('request','整理文档')
  const afterCollision=JSON.stringify(adapter.requests[2]?.messages)
  expect(afterCollision).toContain('换用新编号')
  expect(afterCollision).not.toContain('这个问题已有回答')
  expect(seen).toEqual(['confirm','tables'])
  expect(JSON.stringify(adapter.requests[4]?.messages)).toContain('这个问题已有回答')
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
