/** Script only the model. The host, tool executor, subagent manager and child loops are real. */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { expect, it, onTestFinished, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import Loader from '@deepseek-ai/cordis-plugin-loader'
import Include from '@deepseek-ai/cordis-plugin-include'
import AgentLoop from '@deepseek-ai/dsh-agent-loop'
import { mountAgentLoopTestDependencies } from '@deepseek-ai/dsh-agent-loop-testkit'
import AgentPresets from '@deepseek-ai/dsh-agent-preset-registry'
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import { SessionId, type Session } from '@deepseek-ai/dsh-session'
import Subagents from '@deepseek-ai/dsh-subagent'
import * as Spawn from '@deepseek-ai/dsh-subagent-spawn-in-process'
import { defineTool } from '@deepseek-ai/dsh-tools'
import { MockAdapter, maxTokensResponse, textResponse, toolCallResponse } from '../../../core/agent-loop/tests/mock-adapter.ts'
import { mountLocalActivations } from '../../../subagent/subagent/tests/local-activation.ts'
import { WorkRuntime } from '../../adapters/dsh/host/work/runtime.ts'
import { LibraryRuntime } from '../../adapters/dsh/host/library/runtime.ts'
import { LibraryStore } from '../../service/library/store.ts'
import { DelegationRuntime } from '../../adapters/dsh/host/translation/delegation.ts'
import { GoalStore } from '../../service/goal/store.ts'
import { WorkStore } from '../../service/work/store.ts'
import { openWorkDatabase } from '../../service/work/schema.ts'
import { delegationTool, readAgentBatch } from '../../contracts/delegation.ts'

const ask = '发布会定在周五，场地未确认。请提取事实并分析风险。'
const pair = [{role:'facts'}, {role:'risks'}]
const split = (id = 'split', tasks:object[] = pair) => toolCallResponse(id,delegationTool,{tasks})
const answer = textResponse('主助手已核对。')
// The meter requires an explicit total or both cache buckets. A partial report stays unknown.
const measured = (text:string) => textResponse(text).map(chunk => chunk.type === 'usage'
  ? {...chunk,usage:{...chunk.usage,totalTokens:10+text.length}} : chunk)
const sensitive = '仅父会话可见的合成标记'
type Script = ConstructorParameters<typeof MockAdapter>[0]

async function setup(script:Script, options:{
  timeout?:number; capacity?:number; depth?:number; noSpawn?:boolean; noManager?:boolean; side?:boolean
}={}) {
  const root = mkdtempSync(join(tmpdir(),'athena-agents-'))
  const db = await openWorkDatabase(':memory:')
  const ctx = new Context()
  onTestFinished(async () => {
    await ctx.fiber.dispose()
    db.close()
    rmSync(root,{recursive:true,force:true})
  })
  ctx.baseUrl = pathToFileURL(root).href + '/'
  await ctx.plugin(Loader)
  ctx.loader.builtins.include = Include
  await mountAgentLoopTestDependencies(ctx)
  await mountLocalActivations(ctx)
  if (!options.noManager) {
    await ctx.plugin(Subagents,{maxActiveSubagents:options.capacity ?? 8,maxDepth:options.depth ?? 1})
    if (!options.noSpawn) await ctx.plugin(Spawn,{providerName:'spawn'})
  }
  await ctx.plugin(AgentLoop,{agents:[]})
  await ctx.plugin(AgentPresets,{default:'main'})
  const drop = await ctx.agentPresets.register({id:'main',plugins:[]})
  ctx.effect(() => drop)
  const store = new WorkStore(db)
  const main = SessionId('athena-main')
  const sessionId = options.side ? SessionId('athena-side') : main
  if (options.side) store.addSideSession(main,'side',sessionId)
  const adapter = new MockAdapter(script)
  ctx.llm.registerAdapter(['mock'],adapter)
  const library = new LibraryStore(db,join(root,'managed'),store)
  const runtime = new WorkRuntime(ctx,store,new GoalStore(db,store),undefined,new LibraryRuntime(library),undefined,undefined,join(root,'work'))
  runtime.install()
  ctx.tools.guard(exec => exec.agent && runtime.guardIntent(exec.agent.session.id,exec.name,exec.arguments))
  ctx.systemPrompt.section({name:'secret',order:55,text:sensitive})
  ctx.systemPrompt.context({name:'private',order:50,text:sensitive})
  ctx.systemPrompt.context({name:'working-directory:current',order:1,required:true,text:sensitive})
  const sideEffect = vi.fn()
  for (const name of ['write','send_message','workflow','subagent','bash']) {
    ctx.tools.register(defineTool({
      name,description:'Synthetic effect',parameters:{},
      output:{schema:{type:'string'},render:() => []},
      execute:async () => { sideEffect(name); return 'executed' },
    }))
  }
  const children:Session[]=[]
  ctx.on('agent/created', ({agent}) => {
    if (agent.session.header.origin === 'subagent') children.push(agent.session)
  })
  new DelegationRuntime(ctx,store,runtime,() => main,options.timeout ?? 2000).install()
  const handle = await ctx.agents.create({sessionId,agentOptions:{provider:'mock',model:'mock',maxTokens:1024},
    setup:async agentCtx => { await ctx.agentPresets.mount(agentCtx,'main') }})
  const parent = handle.agent
  const lab = store.translation.lab
  const enable = () => {lab.set('custom',true); lab.set('agents',true)}
  const send = async (rpcId:string,text=ask) => {
    parent.followup(createUserMessage({source:{kind:'user',rpcId},content:[{type:'text',text}]}))
    await parent.whenIdle()
  }
  const results = () => parent.session.snapshotEvents().flatMap(event => event.type === 'tool/result' ? [event.data] : [])
  const reports = () => results().flatMap(result => readAgentBatch(result.meta) ?? [])
  const names = (i:number) => adapter.requests.at(i)?.tools?.map(tool => tool.name) ?? []
  return {ctx,store,db,parent,sideEffect,children,lab,enable,send,adapter,results,reports,names,root,library}
}

it('sends only assigned text to two fresh children and returns one ordered report to the same loop',async()=>{
  const {ctx,parent,adapter,children,send,enable,names,reports,results} = await setup([
    textResponse('上一轮合成历史'),split('split',[{role:'facts',focus:'发布会定在周五'},{role:'risks',focus:'场地未确认'}]),
    measured('待核对甲'),measured('待核对乙'),answer,
  ])
  await send('before','仅上一轮可见')
  enable()
  await send('parallel')
  expect(names(0)).not.toContain(delegationTool)
  expect(names(1)).toContain(delegationTool)
  expect(names(1)).not.toContain('workflow')
  expect(names(1)).toContain('write')
  expect(children).toHaveLength(2)
  expect(adapter.requests).toHaveLength(5)
  for (const index of [2,3]) {
    const req=adapter.requests[index]!
    expect(names(index)).toEqual([])
    expect(req).toMatchObject({provider:'mock',model:'mock',maxTokens:1024})
    expect(JSON.stringify(req.messages)).not.toContain(sensitive)
    expect(JSON.stringify(req.messages)).not.toContain('上一轮')
    expect(JSON.stringify(req.messages)).not.toContain('请提取事实并分析风险')
  }
  for (const child of children) {
    expect(child.header).toMatchObject({origin:'subagent',delegationDepth:1,isSeeded:false,parentSession:parent.id})
    expect(ctx.agents.get(child.id)).toBeUndefined()
    expect(child.snapshotEvents().filter(event => event.type==='step/start')).toHaveLength(1)
  }
  expect(reports()).toMatchObject([{state:'returned',items:[
    {role:'facts',outcome:'ok',tokens:14},{role:'risks',outcome:'ok',tokens:14},
  ]}])
  expect(results()).toHaveLength(1)
  const finalInput=JSON.stringify(adapter.requests.at(-1)?.messages)
  expect(finalInput).toContain('待核对甲')
  expect(finalInput).toContain('待核对乙')
  expect(names(-1)).not.toContain(delegationTool)
  expect(parent.inbox.nextStep).toHaveLength(0)
  expect((await ctx.agentPresets.list()).map(item => item.id)).toEqual(['main'])
})

it('never starts for presets, comparisons, or a direct answer in enabled custom mode',async()=>{
  const {send,enable,lab,names,children,adapter} = await setup([answer,answer,answer])
  await send('smart')
  lab.set('native',true)
  await send('native')
  enable()
  await send('simple','你好')
  expect(names(0)).not.toContain(delegationTool)
  expect(names(1)).not.toContain(delegationTool)
  expect(names(2)).toContain(delegationTool)
  const hint = '仅本轮开启多 Agent 协作'
  const hasHint = (index:number) => JSON.stringify(adapter.requests[index]?.messages).includes(hint)
  expect([0,1,2].map(hasHint)).toEqual([false,false,true])
  expect(children).toHaveLength(0)
  expect(adapter.requests).toHaveLength(3)
  const side = await setup([answer],{side:true})
  side.enable()
  side.lab.set('compare',true)
  await side.send('compare')
  expect(side.names(0)).not.toContain(delegationTool)
  expect(JSON.stringify(side.adapter.requests[0]?.messages)).not.toContain(hint)
  expect(side.children).toHaveLength(0)
})

it('denies recursion, shared writes and further steps even when children fabricate tool calls',async()=>{
  const {enable,send,sideEffect,children,reports,adapter} = await setup([
    split('a',[...pair,{role:'review'}]),toolCallResponse('write','write',{}),split('recursive'),
    toolCallResponse('external','send_message',{}),answer,
  ],{side:true})
  enable()
  await send('hostile')
  expect(sideEffect).not.toHaveBeenCalled()
  expect(children).toHaveLength(3)
  expect(adapter.requests).toHaveLength(5)
  expect(reports()[0]?.items.map(item=>item.outcome)).toEqual(['failed','failed','failed'])
  expect(reports()[0]?.items.some(item=>item.text)).toBe(false)
})

it('starts concurrently, cancels both active streams and joins cleanup before returning to idle',async()=>{
  const {ctx,enable,send,parent,adapter,children} = await setup([split(),'hang-slow','hang-slow'])
  enable()
  const sending = send('cancel')
  await vi.waitFor(()=>expect(adapter.requests).toHaveLength(3))
  expect(children.every(child=>ctx.agents.get(child.id)?.status==='running')).toBe(true)
  parent.cancel({kind:'user'})
  await sending
  expect(children).toHaveLength(2)
  for (const child of children) {
    expect(ctx.agents.get(child.id)).toBeUndefined()
    expect(child.snapshotEvents().at(-1)).toMatchObject({type:'turn/end',data:{reason:{kind:'aborted'}}})
  }
  expect(parent.session.snapshotEvents().at(-1)).toMatchObject({type:'turn/end',data:{reason:{kind:'aborted'}}})
  expect(adapter.requests).toHaveLength(3)
})

it('keeps a successful answer, excludes partial text and returns after a sibling times out',async()=>{
  const {enable,send,children,reports,adapter} = await setup([split(),textResponse('可核对'),'hang',answer],{timeout:250})
  enable()
  await send('timeout')
  expect(children).toHaveLength(2)
  expect(reports()[0]?.items.map(item => item.outcome).sort()).toEqual(['ok','timeout'])
  expect(reports()[0]?.items.some(item=>item.tokens !== undefined)).toBe(false)
  expect(JSON.stringify(adapter.requests.at(-1)?.messages)).toContain('可核对')
  expect(JSON.stringify(adapter.requests.at(-1)?.messages)).not.toContain('partial')
})

it('honors host capacity and treats an output cut short as unusable',async()=>{
  const {enable,send,children,reports} = await setup([split(),maxTokensResponse('半截'),answer],{capacity:1})
  enable()
  await send('capacity')
  expect(children).toHaveLength(1)
  expect(reports()[0]?.items.map(item=>item.outcome).sort()).toEqual(['capacity','limit'])
  expect(JSON.stringify(reports())).not.toContain('半截')
})

it('uses one durable claim even if the parent repeats the operation with a different call id',async()=>{
  const {enable,send,children,results,lab,parent} = await setup([split(),textResponse('甲'),textResponse('乙'),split('again'),answer])
  enable()
  await send('repeat')
  expect(children).toHaveLength(2)
  expect(results()).toHaveLength(2)
  expect(results()[1]?.message.isError).toBe(true)
  expect(lab.canDelegate(parent.id,'repeat')).toBe(false)
})

it('fails closed when host depth is zero or the local provider is unavailable',async()=>{
  for (const options of [{depth:0},{noSpawn:true},{noManager:true}]) {
    const {enable,send,children,reports,names} = await setup([split(),answer],options)
    enable()
    await send('disabled')
    expect(children).toHaveLength(0)
    expect(reports()[0]?.state).toBe('unavailable')
    expect(names(-1)).not.toContain(delegationTool)
  }
})

it('shares one selected excerpt, excludes everything else and refuses stale references on a new request',async()=>{
  const tasks = [{role:'facts',excerpt:'已确认周五'},{role:'risks'}]
  const {enable,send,children,adapter,reports,parent,library,root} = await setup([
    split('selected',tasks),textResponse('甲'),textResponse('乙'),answer,split('stale',tasks),answer,
  ],{side:true})
  enable()
  const path = join(root,'private-file-name.txt')
  writeFileSync(path,'已确认周五。未分给子助手的内容。')
  const {file,version}=await library.importFile(path)
  const refs = [{fileId:file.fileId,versionId:version.versionId,purpose:'answer'}]
  library.stageSend({sessionId:parent.id,requestId:'selected',refs,mode:'queue'})
  await send('selected')
  await send('stale')
  expect(children).toHaveLength(2)
  const prompts = adapter.requests.slice(1,3).map(request=>JSON.stringify(request.messages))
  expect(prompts.filter(prompt=>prompt.includes('已确认周五'))).toHaveLength(1)
  expect(prompts.join('')).not.toMatch(/未分给子助手|private-file-name/)
  expect(reports().map(item=>item.state)).toEqual(['returned','invalid'])
})

it('rejects a mixed batch before dispatch or any sibling effect',async()=>{
  const mixed = [...split().slice(0,-2), ...toolCallResponse('effect','write',{}).map(chunk=>
    'index' in chunk ? {...chunk,index:1} : chunk)]
  const {enable,send,sideEffect,children,results} = await setup([mixed,answer])
  enable()
  await send('mixed')
  expect(results()).toHaveLength(2)
  expect(results().every(result=>result.message.isError)).toBe(true)
  expect(children).toHaveLength(0)
  expect(sideEffect).not.toHaveBeenCalled()
})

it('holds the original grant across a settings change and excludes the next message',async()=>{
  const state = await setup([
    () => {state.lab.set('native',true); return split()},
    textResponse('甲'),textResponse('乙'),answer,answer,
  ])
  state.enable()
  await state.send('original')
  await state.send('next')
  expect(state.children).toHaveLength(2)
  expect(state.reports()).toMatchObject([{state:'returned'}])
  expect(state.names(-1)).not.toContain(delegationTool)
  expect(JSON.stringify(state.adapter.requests.at(-1)?.messages.filter(m=>m.role==='system'))).not.toContain('athena_delegate')
})

it('cancels both starts before publication and releases the transient preset',async()=>{
  const {ctx,enable,send,children,parent,adapter} = await setup([split()])
  const pending:AbortSignal[]=[]
  vi.spyOn(ctx.subagents.getProvider('spawn')!,'prepareContinuable').mockImplementation(({signal})=>{
    pending.push(signal)
    return new Promise((_resolve,reject)=>signal.addEventListener('abort',()=>reject(signal.reason),{once:true}))
  })
  enable()
  const sending = send('cancel-start')
  await vi.waitFor(()=>expect(pending).toHaveLength(2))
  parent.cancel({kind:'user'})
  await sending
  expect(pending.every(signal=>signal.aborted)).toBe(true)
  expect(children).toHaveLength(0)
  expect(adapter.requests).toHaveLength(1)
  expect((await ctx.agentPresets.list()).map(item=>item.id)).toEqual(['main'])
})

it('rejects invalid and oversized assignments without starting, and discards oversized results',async()=>{
  const {send,enable,children,reports,names} = await setup([
    split('one',[pair[0]!]),answer,split('four',[...pair,...pair]),answer,
    split('repeat',[pair[0]!,pair[0]!]),answer,
    split('large'),textResponse('字'.repeat(4001)),textResponse('可用'),answer,
  ])
  enable()
  for (const request of ['one','four','repeat','large']) await send(request)
  for (const index of [1,3,5]) expect(names(index)).not.toContain(delegationTool)
  expect(children).toHaveLength(2)
  expect(reports().map(batch=>batch.state)).toEqual(['invalid','invalid','invalid','returned'])
  expect(reports().at(-1)?.items.map(item=>item.outcome).sort()).toEqual(['limit','ok'])
  expect(JSON.stringify(reports())).not.toContain('字字')
})
