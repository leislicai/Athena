// Run a real, headless DSH loop over Athena's synced implementation. This module
// imports no test adapters. Every invocation creates a disposable profile.
import { randomUUID, createHash } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { AsyncLocalStorage } from 'node:async_hooks'
import { createRequire } from 'node:module'
import assert from 'node:assert/strict'
import { Context } from '../../vendor/deepseek-harness/vendor/cordis/lib/index.js'
import AgentRegistry from '../../vendor/deepseek-harness/packages/core/agent/lib/index.js'
import AgentLoop from '../../vendor/deepseek-harness/packages/core/agent-loop/lib/index.js'
import SystemPrompt from '../../vendor/deepseek-harness/packages/core/system-prompt/lib/index.js'
import Tools from '../../vendor/deepseek-harness/packages/core/tools/lib/index.js'
import * as NativeToolExecutor from '../../vendor/deepseek-harness/packages/core/tool-executor-native/lib/index.js'
import SessionStore, { SessionId } from '../../vendor/deepseek-harness/packages/core/session/lib/index.js'
import SessionProjections from '../../vendor/deepseek-harness/packages/session/session-projection/lib/index.js'
import UserQuestions from '../../vendor/deepseek-harness/packages/interaction/user-questions/lib/index.js'
import * as AskUser from '../../vendor/deepseek-harness/packages/interaction/tool-ask-user/lib/index.js'
import LlmRuntime, { createUserMessage } from '../../vendor/deepseek-harness/packages/llm/llm/lib/index.js'
import { DeepSeekAdapter, resolveAdapterOptions } from '../../vendor/deepseek-harness/packages/llm/llm-deepseek/lib/index.js'
import { parseCredentialsDocument, CREDENTIALS_FILENAME } from '../../vendor/deepseek-harness/packages/credentials/credentials-local/lib/index.js'

const repo=resolve(import.meta.dirname,'../..')
const dsh=join(repo,'vendor/deepseek-harness')
const load=createRequire(join(dsh,'package.json'))
load('tsx/esm/api').register({tsconfig:false})
const athena=path=>import(new URL('../../vendor/deepseek-harness/packages/athena/app-api/src/'+path+'.ts',import.meta.url))
const {WorkRuntime}=await athena('work/runtime')
const {WorkStore}=await athena('work/store')
const {GoalStore}=await athena('goal/store')
const {openWorkDatabase}=await athena('work/schema')
const {singleChoice}=await athena('clarification')
const {guidance,isolation,styleHint}=await athena('translation/guidance')

export const settings={provider:'deepseek-official',model:'deepseek-flash',effort:'high',maxTokens:2048}
const base='https://api.deepseek.com/anthropic'
const options=resolveAdapterOptions({baseURL:base,reasoningEffort:settings.effort,maxTokens:settings.maxTokens,streamIdleTimeoutMs:45000})
const userId=randomUUID()
const context=new AsyncLocalStorage()
const hash=s=>createHash('sha256').update(s).digest('hex')
let apiKey
// The CLI, never the application, calls this. Keep tokens and hidden reasoning out of receipts.
export function connect() {
  assert(!apiKey,'already connected')
  if(process.env.DEEPSEEK_API_KEY) apiKey=process.env.DEEPSEEK_API_KEY
  else {
    const dir=JSON.parse(readFileSync(join(repo,'.tooling/personal-root.json'),'utf8')).root
    const path=join(dir,'Personal/dsh-home',CREDENTIALS_FILENAME)
    apiKey=parseCredentialsDocument(readFileSync(path,'utf8'),path).refs.get('DEEPSEEK_API_KEY')
  }
  if(!apiKey) throw Error('DEEPSEEK_API_KEY unavailable')
  const send=globalThis.fetch
  globalThis.fetch=async (url,init)=>{
    const rec=context.getStore()
    assert(rec && !rec.payload && String(url)===base+'/v1/messages' && init?.method==='POST','Unexpected network request')
    const payload=JSON.parse(init.body)
    assert.equal(payload.model,settings.model)
    assert.equal(payload.max_tokens,settings.maxTokens)
    assert.equal(payload.output_config?.effort,settings.effort)
    assert.deepEqual(payload.tools?.map(t=>t.name),['ask_user_question'])
    const system=payload.system??''
    assert(system.includes(isolation),'Isolation missing')
    rec.guide=system.includes(guidance)
    const users=payload.messages.filter(m=>m.role==='user').flatMap(m=>m.content.map(b=>b.text))
    rec.style=['balanced','more','fewer'].find(k=>users.some(t=>t?.includes(styleHint(k))))??null
    rec.brief=users.some(t=>t?.includes('以下是当前工作的历史依据。'))
    rec.payload=hash(init.body)
    const response=await send(url,{...init,redirect:'error',signal:AbortSignal.any([init.signal,AbortSignal.timeout(90000)])})
    rec.http=response.status
    rec.providerRequestId=response.headers.get('request-id')??response.headers.get('x-request-id')??response.headers.get('x-deepseek-request-id')
    return response
  }
}

class Metered extends DeepSeekAdapter {
  constructor() {
    super({options:()=>options, resolveUserId:()=>userId, prepareExtensions:async()=>({fields:{},accept:async()=>{}}), resolveAuth:async()=>({headers:{'x-api-key':apiKey}})})
  }
  async prepareCall(...args) {
    const call=await super.prepareCall(...args)
    return {...call,stream:input=>this.observe(call.stream({...input,maxTokens:settings.maxTokens}))}
  }
  async *observe(stream) {
    const rec=this.turn
    // Only score the first proposed action. No second generation or repaired guesses.
    if(!rec || rec.started) {this.cancel(); return}
    rec.started=new Date().toISOString()
    const start=performance.now()
    const it=stream[Symbol.asyncIterator]()
    try {
      for(;;) {
        const part=await context.run(rec,()=>it.next())
        if(part.done)break
        const chunk=part.value
        if(chunk.type==='usage')rec.usage=chunk.usage
        if(chunk.type==='block-end'){
          if(chunk.block.type==='text')rec.text+=chunk.block.text
          if(chunk.block.type==='tool-call'){
            let args
            try{args=JSON.parse(chunk.block.arguments)}catch{args=null}
            rec.calls.push({name:chunk.block.name,args})
          }
        }
        if(chunk.type==='finish')rec.finish=chunk.reason.kind
        yield chunk
      }
    }catch(e){
      rec.error=e.code??e.name
      if(e.name==='AssertionError')rec.check=e.message.slice(0,140)
      throw e
    }finally{
      rec.ms=Math.round(performance.now()-start)
      await it.return?.()
    }
  }
}

function select(store,main,group,arm) {
  const {lab,ledger}=store.translation
  // Simulated ratings are local setup, not examples, real user feedback or prompt text.
  if(group==='P' && arm!=='off'){
    for(let i=1;i<=3;i++){
      const request=randomUUID()
      lab.capture(main,request,'◇',[])
      ledger.admit({session:main,owner:main,request,text:'◇',origin:'chat',task:null})
      lab.preferences.update({action:'rate',sessionId:main,requestId:request,value:arm==='more'?'missed':'excess'})
    }
    assert.equal(lab.preferences.read().effective,arm)
  }
  const switches={guide:group!=='G'||arm==='on',continuity:group==='C'&&arm==='on',personalize:group==='P'&&arm!=='off',audit:false}
  lab.set('custom',true)
  for(const [k,v] of Object.entries(switches))lab.set(k,v)
  lab.set('compare',true)
  return switches
}

export async function runArm({group,turns},arm) {
  assert(apiKey)
  const ctx=new Context()
  const db=await openWorkDatabase(':memory:')
  const root=mkdtempSync(join(tmpdir(),'athena-isolated-'))
  const records=[]
  try{
    for(const plugin of [LlmRuntime,SessionStore,SessionProjections,SystemPrompt,Tools,NativeToolExecutor,AgentRegistry,UserQuestions])
      await ctx.plugin(plugin)
    await ctx.plugin(AskUser,{mode:'legacy'})
    await ctx.plugin(AgentLoop,{agents:[]})
    const store=new WorkStore(db)
    const main=SessionId(randomUUID()), side=SessionId(randomUUID())
    store.addSideSession(main,'s',side)
    const flags=store.atomic(()=>select(store,main,group,arm))
    const adapter=new Metered()
    ctx.llm.registerAdapter([settings.provider],adapter)
    const agent=await ctx.agentLoop.create(side,{provider:settings.provider,model:settings.model})
    ctx.provide('workingDirectory',{set:async()=>{}})
    const runtime=new WorkRuntime(ctx,store,new GoalStore(db,store),undefined,undefined,undefined,undefined,root)
    runtime.install()
    ctx.tools.guard(exec=>exec.agent&&runtime.guardIntent(exec.agent.session.id,exec.name,exec.arguments))
    adapter.cancel=()=>agent.cancel({kind:'user'})
    ctx.on('user-questions/request',request=>{
      adapter.turn.presented=true
      adapter.turn.single=!!singleChoice({questions:request.questions})
      adapter.cancel()
      return {answers:[]}
    })
    for(const text of turns){
      const rpcId=randomUUID()
      const rec={text:'',calls:[],presented:false,single:false}
      adapter.turn=rec
      records.push(rec)
      agent.followup(createUserMessage({source:{kind:'user',rpcId},content:[{type:'text',text}]}))
      await agent.whenIdle()
      if(rec.error || !rec.finish || rec.http!==200 || !rec.usage)
        throw Object.assign(Error(rec.check??rec.error??'No complete response'),{code:rec.error??'INCOMPLETE'})
      assert.equal(rec.guide,flags.guide)
      assert.equal(rec.style,flags.personalize?arm:null)
      assert.equal(rec.brief,flags.continuity && records.length>1)
      if(rec.calls.length || rec.finish!=='stop')break
    }
    const config=store.translation.lab.pinned(side)
    assert(config?.compare && config.isolation===2)
    const {input_digest}=db.prepare('SELECT input_digest FROM tr_experiment WHERE session=?').get(side)
    return {flags,style:config.style,first:input_digest,records}
  }catch(e){
    e.receipts=records
    throw e
  }finally{
    try{await ctx.fiber.dispose()}finally{db.close();rmSync(root,{recursive:true,force:true})}
  }
}
