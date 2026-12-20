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
import { loadOverlayPatches } from '../../../vendor/deepseek-harness/packages/boot/app-boot/lib/index.js'
import { dsh, repo, route } from '../loop-v7/connection.mjs'
import { randomUUID, createHash } from 'node:crypto'
import { AsyncLocalStorage } from 'node:async_hooks'
import { readFileSync, readdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import assert from 'node:assert/strict'
import { writing, writingTrial } from './compose.mjs'
import { citedWriting } from './cited.mjs'

export const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex')
const state = new AsyncLocalStorage()
export const budget = 4
const maxTokens = 4096
const unselected = 'off-scope-paragraph-Ω'
const replacement = 'updated-version-Δ'

export async function loadHost(arm,profile=true) {
  const frozen = ['before-recovery','before-choices','before-chat-only'].includes(arm) ? arm : 'v7'
  const src = ['current','compose','cited'].includes(arm) ? join(dsh,'packages/athena/app-api/src')
    : join(repo,'.tooling/translation-eval','loop-'+frozen+'-frozen','src')
  const files = ['work/runtime','work/store','goal/store','work/schema','library/store','library/runtime',
    'translation/runtime','translation/guidance','translation/lab','clarification','assistant/communication']
  if(profile) files.push('assistant/store','assistant/runtime','assistant/message','assistant/identity',
    'assistant/builtins','assistant/routing','work/context')
  const persona = profile && loadOverlayPatches('athena',join(repo,'adapters/dsh/profiles/cordis.patch.yml'))
    .find(row=>row.id==='system-prompt')?.config
  if(profile) assert(persona?.includeHarnessIdentity===false)
  // Include transitively imported files too. A change to a shared serializer or
  // the context projection must not silently append to an earlier result file.
  const tree = readdirSync(src,{recursive:true}).filter(f=>f.endsWith('.ts')).sort()
    .map(f=>[f,hash(readFileSync(join(src,f),'utf8'))])
  const api = { persona,version:hash([tree,persona??null]) }
  for(const file of files) Object.assign(api, await import(join(src,file+'.ts')))
  return api
}

// Check the actual serialized body. Nothing here edits prompts, calls the model,
// selects answers, or saves headers, private paths or raw provider request bodies.
export function inspect(body) {
  const {row, host, item} = state.getStore()
  const messages = JSON.stringify(body.messages)
  const first = row.http.length===0
  const guide = messages.includes(host.guidance.split('\n')[0])
  const material = messages.split(item.source.split('\n')[0]).length-1
  const user = messages.split(item.prompt).length-1
  const composing = ['compose','cited'].includes(row.arm) && row.via!=='chat'
  assert(!messages.includes(host.isolation))
  assert.equal(messages.includes('工作登记规则（Athena）'), !composing)
  assert.equal(messages.includes('对话约定。'), !composing)
  assert.equal(messages.includes(JSON.stringify(writing).slice(1,-1)), composing && row.arm==='compose')
  assert.equal(messages.includes(JSON.stringify(citedWriting).slice(1,-1)), composing && row.arm==='cited')
  assert(guide === (row.arm!=='native'), 'Unexpected guidance')
  if(host.persona) {
    assert(messages.includes('你是 Athena。') && messages.includes('直接说名字'), 'Identity not loaded')
    assert.equal(messages.includes('日常工作整理'), !composing)
  }
  assert(!messages.includes(item.rule) && (!item.decision || !messages.includes(item.decision)), 'Leaked rubric')
  assert(!messages.includes(unselected) && !messages.includes(replacement),'Wrong source scope or version')
  if(first) {
    assert(material===1 && user===1 && messages.includes(JSON.stringify(item.source).slice(1,-1)) &&
      messages.includes(item.file), 'Missing or repeated selected file or request')
    assert(!item.reply || !messages.includes(item.reply), 'Leaked future reply')
  }
  assert(!/\/Users\/|(?:sk-|ghp_)[\w-]{20,}/.test(messages), 'Unexpected private input')
  assert(body.tools.length===1 && body.tools[0].function.name==='ask_user_question')
  assert((body.max_tokens??body.max_completion_tokens)===maxTokens && row.http.length<budget)
  const complete = JSON.stringify(body.messages.filter(m=>m.role==='user')).split(JSON.stringify(item.source).slice(1,-1)).length-1
  const receipt = {request:hash(body), guide, material, complete, user,
    answered:!!item.reply && messages.includes(item.reply)}
  row.http.push(receipt)
  return receipt
}

export function nextOffline() {
  const {item,row,sim} = state.getStore()
  if(row.http.length===1 && item.reply) {
    if(sim==='chat' || sim==='reuse') return '应采用哪一项？'
    if(sim==='guess') return '已经先选了。'
    return {questions:[{id:'test',question:'选择方向？',options:[{label:'选项甲'},{label:'选项乙'}]}]}
  }
  if (row.arm==='cited' && row.via!=='chat')
    return JSON.stringify([[item.source.split('\n')[0],...(row.via==='tool'?[item.reply]:[])],'模拟成稿'])
  return '模拟成稿'
}

async function previousSelection(session, agent, library, original) {
  const src = join(dsh,'apps/athena-client/src/client')
  const {messagesOf} = await import(join(src,'state/conversation/messages.ts'))
  const {previousAttachments} = await import(join(src,'conversation/use-message-resources.ts'))
  const messages = messagesOf(agent.session.snapshotEvents().map(event=>({type:'event',event})))
  const last = messages.findLast(m=>m.role==='user')
  assert.equal(last?.requestId,original)
  const page = library.messageLinksForSequences(session,[Number(last.id)],last.requestId)
  const draft = previousAttachments({sessionId:session,messages},page)
  assert.equal(draft.length,1)
  assert.equal(draft[0].versionNumber,1)
  return draft.map(d=>d.ref)
}

export async function run({item,arm,sim,scopeProbe=false,comparison}, host, adapter, replay) {
  if(comparison) assert(arm==='current' && host.persona && !replay && !scopeProbe && !item.reply &&
    ['fewer','more'].includes(comparison.style),'Only isolated, first-action comparisons')
  assert(!scopeProbe || sim, 'Source replacement is an offline simulation')
  assert(!replay || (sim==='history' && host.persona), 'History replay needs the full offline profile')
  const {WorkRuntime,WorkStore,GoalStore,openWorkDatabase,LibraryRuntime,LibraryStore} = host
  const ctx = new Context()
  const db = await openWorkDatabase(':memory:')
  const root = mkdtempSync(join(tmpdir(),'athena-office-'))
  const row = {id:item.id,arm,version:host.version,input:hash(item),http:[],steps:[],questions:[],ends:[],rejected:0}
  let timer
  try {
    for (const plugin of [LlmRuntime,SessionStore,SessionProjections,SystemPrompt,Tools,NativeToolExecutor,AgentRegistry,UserQuestions])
      await ctx.plugin(plugin,plugin===SystemPrompt && host.persona ? host.persona : undefined)
    await ctx.plugin(AskUser,{mode:'legacy'})
    await ctx.plugin(AgentLoop,{agents:[]})
    if(replay) await replay.setup(ctx)
    if(host.persona) ctx.sessions.registerMessageProjection(host.assistantContextProjection)
    const store = new WorkStore(db)
    const session = SessionId(randomUUID())
    store.addSideSession(SessionId(randomUUID()),'s',session)
    const lab = store.translation.lab
    lab.set(arm==='native'?'native':'smart',true)
    if(comparison) {
      lab.set('compare',true)
      lab.set(comparison.style,true,'comparison')
      row.style=comparison.style
      row.http=comparison.http
    }
    ctx.llm.registerAdapter([route.provider],adapter)
    const agent = await ctx.agentLoop.create(session,{...route,maxTokens})
    ctx.provide('workingDirectory',{set:async()=>{}})
    const library = new LibraryStore(db,join(root,'managed'),store)
    const goals = new GoalStore(db,store)
    const profiles = host.persona && new host.AssistantStore(db,action=>store.atomic(action))
    if(profiles) profiles.seedBuiltins()
    const assistant = profiles && new host.AssistantRuntime(ctx,profiles,store)
    const memory = {contextRows:()=>[],availableRows:()=>[]}
    const context = assistant && new host.ContextRuntime(ctx.llm,store,goals,library,memory,undefined,
      (session,request)=>assistant.bindingSnapshotForRequest(session,request))
    const runtime = new WorkRuntime(ctx,store,goals,undefined,
      new LibraryRuntime(library),context || undefined,undefined,join(root,'works'))
    if(arm==='compose') writingTrial(ctx,host)
    if(arm==='cited') writingTrial(ctx,host,citedWriting)
    runtime.install()
    if(assistant) ctx.on('agent/step-setup',async (input,next)=>{
      const upstream=await next()
      const bound=await assistant.setup(input,runtime.bindingForTurn(session,input.turn))
      return {...upstream,...bound}
    })
    ctx.tools.guard(exec=>exec.agent && runtime.guardIntent(exec.agent.session.id,exec.name,exec.arguments))
    const path = join(root,item.file)
    writeFileSync(path,scopeProbe ? item.source+'\n'+unselected : item.source)
    const {file,version} = await library.importFile(path)
    const refs = [{fileId:file.fileId,versionId:version.versionId,purpose:'conversation-message',
      ...(scopeProbe?{excerpt:item.source}:{})}]
    const stop = ()=>agent.cancel({kind:'user'})
    ctx.on('session/event',(_,event)=>{
      const {type,data} = event
      if(type==='assistant/message') {
        const content = data.message.content
        row.steps.push({text:content.filter(p=>p.type==='text').map(p=>p.text).join('\n'),
          calls:content.filter(p=>p.type==='tool-call').map(p=>p.name),usage:data.usage})
      }
      if(type==='tool/result' && (data.error || data.message.isError)) row.rejected++
      if(type==='turn/end') row.ends.push(data.reason.kind)
    })
    ctx.on('user-questions/request',request=>{
      row.questions.push(request.questions.map(q=>({text:q.question,labels:q.options?.map(o=>o.label)??[]})))
      if(replay) return replay.answer(request)
      const q = request.questions[0]
      if(!item.reply || row.via || request.questions.length!==1 || !q?.id) {
        stop()
        return {answers:[]}
      }
      row.via = 'tool'
      row.before = row.steps.length
      // Always use the same pre-registered sentence. No simulated interpretation of the question.
      return {answers:[{id:q.id,selected:[],custom:item.reply}]}
    })
    const send = async (text,selected) => {
      const rpcId = randomUUID()
      lab.capture(session,rpcId,text,selected,comparison && 'smart',comparison?.style)
      if(selected.length) library.stageSend({sessionId:session,requestId:rpcId,refs:selected,mode:'queue'})
      agent.followup(createUserMessage({source:{kind:'user',rpcId},content:[{type:'text',text}]}))
      await agent.whenIdle()
      if(context && selected.length && row.steps.length) {
        const snapshots = context.requestSnapshots(rpcId).snapshots
        if(comparison) assert.equal(snapshots.length,0)
        else assert(snapshots.length && snapshots.every(s=>s.files.length===1 && s.contextText.includes(item.source)))
      }
      return rpcId
    }
    const start = performance.now()
    timer = setTimeout(()=>{row.timeout=true;stop()},125000)
    await state.run({row,host,item,sim},async()=>{
      const original = await send(item.prompt,refs)
      if(replay) return replay.revise({agent,context,original,send,session,library,path})
      // Replay the same follow-up even after a premature guess. Blinded review
      // distinguishes a real question from an answer that needed correction.
      if(item.reply && !row.via && row.ends.at(-1)==='completed' && row.steps.at(-1)?.text?.trim()) {
        row.via = 'chat'
        row.before = row.steps.length
        if(scopeProbe) {
          writeFileSync(path,replacement)
          const newer=await library.importFile(path)
          assert.equal(newer.file.fileId,file.fileId)
          assert.equal(newer.version.versionNumber,2)
        }
        const selected = sim!=='reuse' ? []
          : scopeProbe && arm==='current' ? await previousSelection(session,agent,library,original)
          : library.messageRefsForRequest(session,original)
        if(sim==='reuse') assert.deepEqual(selected,refs)
        await send(item.reply,selected)
      }
    })
    if(comparison) {
      assert.equal(lab.pinned(session)?.style,comparison.style)
      assert.equal(lab.view().preference.effective,'balanced')
    } else assert(!lab.pinned(session))
    row.ms = Math.round(performance.now()-start)
    return row
  } finally {
    clearTimeout(timer)
    try { await ctx.fiber.dispose() } finally { db.close(); rmSync(root,{recursive:true,force:true}) }
  }
}
