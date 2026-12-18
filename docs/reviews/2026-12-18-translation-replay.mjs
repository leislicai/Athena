// Review probe, independent of the application's test suites. From the Athena root:
// python3 scripts/athena.py check
// (cd vendor/deepseek-harness && TSX_TSCONFIG_PATH=./tsconfig.base.json node --import tsx ../../docs/reviews/2026-12-18-translation-replay.mjs)
// Observations, not a score. All models are scripted. Only temporary files and SQLite databases.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import * as NativeToolExecutor from '@deepseek-ai/dsh-tool-executor-native'
import AgentRegistry from '@deepseek-ai/dsh-agent'
import AgentLoop from '@deepseek-ai/dsh-agent-loop'
import LlmRuntime, { createUserMessage } from '@deepseek-ai/dsh-llm'
import SessionStore, { SessionId } from '@deepseek-ai/dsh-session'
import SessionProjections from '@deepseek-ai/dsh-session-projection'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import Tools, { defineTool } from '@deepseek-ai/dsh-tools'
import { MockAdapter, textResponse, toolCallResponse } from '../../vendor/deepseek-harness/packages/core/agent-loop/tests/mock-adapter.ts'
import { advanceIntent, describeIntent, needsInterpretation, parseSuggestion } from '../../service/translation/dialogue.ts'
import { decideClarification } from '../../service/translation/clarification.ts'
import { reportFacts } from '../../service/translation/requirements.ts'
import { savedPreference } from '../../service/translation/preferences.ts'
import { checkReadback, requiresReadback } from '../../service/translation/readback.ts'

const compiled = new URL('../../vendor/deepseek-harness/packages/athena/app-api/src/', import.meta.url)
const load = name => import(new URL(name + '.ts', compiled))
const { TranslationRuntime } = await load('translation/runtime')
const { LibraryRuntime } = await load('library/runtime')
const { LibraryStore } = await load('library/store')
const { GoalStore } = await load('goal/store')
const { WorkStore } = await load('work/store')
const { WorkRuntime } = await load('work/runtime')
const { openWorkDatabase } = await load('work/schema')
const { installWorkTools } = await load('work/tools')
const { installMainSummary } = await load('work/main-summary')
const switches = ['PARSE','AUDIT','REVIEW','SCOPED_MEMORY']
function flags(...enabled) {
  for (const key of switches) process.env['ATHENA_TRANSLATION_' + key] = enabled.includes(key) ? '1' : '0'
}
flags()
const review = readFileSync(new URL('./2026-12-18-translation-review.md', import.meta.url), 'utf8')
const rows = review.split('\n').filter(line => line.startsWith('| ST-')).map(line => line.split('|').map(x => x.trim()))
const cases = new Map(rows.map(([,id,,text]) => [Number(id.slice(3)), text]))
assert.equal(cases.size, 37)
cases.set(31,cases.get(31).replace(/^（SCOPED_MEMORY=1）/u,''))
const report = (id, data) => console.log(id, JSON.stringify(data))
// Fingerprint the exact files used for the central decisions, including untracked changes.
const repo = new URL('../../',import.meta.url)
const inputs = ['contracts/translation.ts','adapters/dsh/host/work/main-summary.ts','adapters/dsh/host/work/runtime.ts',
  'adapters/dsh/host/work/tools.ts','service/work/store.ts','docs/reviews/2026-12-18-translation-review.md']
for(const folder of ['service/translation/','adapters/dsh/host/translation/']){
  inputs.push(...readdirSync(new URL(folder,repo)).filter(path=>path.endsWith('.ts')).map(path=>folder+path))
}
const hash = createHash('sha256')
for(const path of inputs.sort()) hash.update(path+'\0').update(readFileSync(new URL(path,repo))).update('\0')
report('snapshot',{node:process.version,files:inputs.length,sha256:hash.digest('hex')})
const frame = (text, previous, options = {}) => advanceIntent({text, previous, requestId:'r'+((previous?.revision ?? 0)+1), ...options})
const summarize = change => change ? {
  mode: change.frame.kind, ro: change.readOnly, q: change.question, change:change.change,
  active:Object.fromEntries(Object.entries(change.frame.active).map(([k,v])=>[k,v.quote])),
  tests:change.frame.conditions?.map(c => [c.test,c.term ?? c.quote]), transient:change.transient,
} : null
const commands = [...cases].filter(([i]) => ![19,20,25,26,35,36,37].includes(i))
assert.equal(commands.length,30)
for (const [id,text] of commands) {
  report('ST-'+id,{parse:needsInterpretation(text), delta:summarize(frame(text)),
    clarify:decideClarification({text}).action, preference:savedPreference(text)})
}
report('parseGate',commands.filter(([,text])=>needsInterpretation(text)).map(([id])=>id))
for (const [id,prev] of [[5,'必须包含「不可抗力条款」'],[9,'写一份财务分析报告'],[21,'调研产品机会'],[22,'做两页PPT，首页不动'],
  [23,'做两页PPT，首页不动'],[24,'不得出现「内部底价」'],[32,'先别写代码'],[34,'先别写代码']]) {
  const prior=frame(prev).frame
  report('context-'+id,{delta:summarize(frame(cases.get(id),prior)),prior:summarize({frame:prior})})
}
const prior=frame('做两页PPT，第一页不变，必须包含「甲方」，先别写代码').frame
for (const boundTask of [true,false]) {
  report('scope',{boundTask,updated:summarize(frame('写一份年度财务报告',prior,{boundTask}))})
}
const strict = cases.get(29).replaceAll('不能出现','不得出现')
const firstConflict = frame(strict)
const answer = '取消禁用词「净」'
report('conflict',{first:summarize(firstConflict),answer,second:summarize(frame(answer,firstConflict?.frame))})
for (const department of ['数字服务中心','战略发展部','财务部']) report('department',[department,reportFacts(department),reportFacts(department,{department:'财务部',departmentKnown:true})])
const note='库存拆到门店'
const proposed=parseSuggestion(note,JSON.stringify({kind:'draft',conditions:[note]}))
const proposal=frame(note,undefined,{suggestion:proposed})
const source={unit:'line',artifactId:'a',versionId:'v'}
report('proposed',{items:proposal.frame.conditions,description:describeIntent(proposal).includes('候选条件'),
  triggersCheck:requiresReadback(proposal.frame.conditions),isolatedReadback:checkReadback(source,['正文'],proposal.frame.conditions)})
for(const op of ['不得出现','必须包含']) report('split-'+op,checkReadback(source,['内部','底价'],frame(op+'「内部底价」').frame.conditions))
for (const text of ['只改预算条款，可以吗？','我说的是工作详情，其他不变。','帮我摸一下这个市场','看看竞对怎么做']) {
  report('phrasing',{text,parse:needsInterpretation(text),delta:summarize(frame(text))})
}

const model={provider:'mock',model:'mock'}
const user=(rpcId,text)=>createUserMessage({source:{kind:'user',rpcId},content:[{type:'text',text}]})
const root=mkdtempSync(join(tmpdir(),'athena-review-'))
let serial=0
async function host(responses, run) {
  const ctx=new Context()
  const db=await openWorkDatabase(':memory:')
  const dir=join(root,String(++serial))
  try {
    for (const plugin of [LlmRuntime,SessionStore,SessionProjections,SystemPrompt,Tools,NativeToolExecutor,AgentRegistry]) await ctx.plugin(plugin)
    await ctx.plugin(AgentLoop,{agents:[]})
    const store=new WorkStore(db)
    const sid=SessionId('side'), mid=SessionId('main')
    store.addSideSession(mid,'topic',sid)
    const adapter=new MockAdapter(responses)
    ctx.llm.registerAdapter(['mock'],adapter)
    const main=await ctx.agentLoop.create(mid,model)
    const side=await ctx.agentLoop.create(sid,model)
    ctx.provide('workingDirectory',{set:async()=>{}})
    const library=new LibraryStore(db,join(dir,'managed'),store)
    const runtime=new WorkRuntime(ctx,store,new GoalStore(db,store),undefined,new LibraryRuntime(library),undefined,undefined,join(dir,'works'))
    runtime.install()
    ctx.tools.guard(exec=>exec.agent && runtime.guardIntent(exec.agent.session.id,exec.name,exec.arguments))
    installMainSummary(ctx,store,runtime,()=>mid)
    installWorkTools(ctx,store,runtime,library)
    let calls=0
    ctx.tools.register(defineTool({name:'write',description:'No-op counter only',parameters:{},
      output:{schema:{type:'string'},render:()=>[{type:'text',text:'counter'}]},execute:async()=>{calls++;return 'counter'}}))
    const events=agent=>agent.session.snapshotEvents()
    const observe=(agent=side)=>({
      human:events(agent).filter(e=>e.type==='user/message'&&e.data.source.kind==='user').map(e=>e.data.source.rpcId),
      steps:adapter.requests.length, counter:calls, tasks:store.tasks().length,
      results:events(agent).filter(e=>e.type==='tool/result').map(e=>[e.data.message.toolCallId,!!e.data.message.isError]),
      revisions:db.prepare('SELECT request_id,revision FROM athena_intent_revisions ORDER BY rowid').all(),
      current:store.translation.intent(agent.session.id,null)?.active,
    })
    const send=async(id,text,agent=side)=>{agent.followup(user(id,text));await agent.whenIdle()}
    await run({store,side,main,observe,send,adapter,runtime,ctx})
  } finally {await ctx.fiber.dispose();db.close()}
}

try {
  const done=()=>textResponse('ok')
  const write=()=>toolCallResponse('attempt','write',{})
  for (const [key,text] of [['ST12',cases.get(12)],['ST14',cases.get(14)],['control','先别写代码。']]) {
    await host([toolCallResponse('start','athena_work_start',{title:'暂停反测',objective:'讨论',complex:false}),done()],
      async({send,observe})=>{await send('stop',text);report(key+'-create',observe())})
    await host([write(),done()],async({send,observe})=>{await send('stop',text);report(key+'-guard',observe())})
  }
  for (const mode of ['off','valid','invalid']) {
    flags(...(mode==='off'?[]:['PARSE']))
    const parse=mode==='off'?[]:[textResponse(mode==='valid'?'{"kind":"draft","goal":"写一份财务分析报告"}':'invalid')]
    await host([...parse,toolCallResponse('start','athena_work_start',{title:'分析',objective:'写一份财务分析报告',complex:false}),done()],
      async({send,observe})=>{await send('st08',cases.get(8));report('ST08-'+mode,observe())})
  }
  flags()
  for (const mode of ['serial','together','steer']) {
    await host([done(),done(),done()],async({side,observe,send})=>{
      const one=user('one','先别写代码。'),two=user('two','不要发送。')
      if(mode==='serial') await send('one','先别写代码。')
      else side.followup(one)
      if(mode==='steer') side.steer(two)
      else side.followup(two)
      await side.whenIdle()
      report('ST37-'+mode,observe())
    })
  }
  await host([toolCallResponse('post','athena_send_to_main',{summary:'内容'}),done()],async({send,main,observe})=>{
    await send('target','把上面那份报告发到主聊',main)
    report('ST26',observe(main))
  })

  await host([done(),done()],async({send,observe})=>{
    await send('emotion',cases.get(13))
    await send('follow','开始吧')
    report('ST13-follow',observe())
  })
  flags('AUDIT')
  for(const target of ['采购部','战略发展部']) {
    await host([textResponse('拟在财务部试点。'),textResponse('拟在'+target+'试点。'),textResponse('拟在财务部试点。')],
      async({send,observe,store,side})=>{
        await send('finance','帮我做个试点汇报，申请财务部试点。')
        await send('change','改成'+target+'试点。')
        const events=side.session.snapshotEvents()
        const hints=events.filter(e=>e.type==='user/message' && e.data.source.kind==='plugin:athena-work').map(e=>e.data.source)
        report('department-audit',{target,state:store.translation.report(side.session.id,null),steps:observe().steps,
          drafts:events.filter(e=>e.type==='assistant/message').map(e=>[e.seq,e.data.message?.content?.[0]?.text]),
          retry:hints.filter(h=>h.sections?.[0]?.name==='草稿修正').map(h=>h.sections[0].text),
          checks:hints.flatMap(h=>h.draftResult?[h.draftResult]:[])})
      })
  }
  flags('SCOPED_MEMORY')
  for(const i of [30,31]) await host([done()],async({ctx,side,store})=>{
    const rt=new TranslationRuntime(store)
    const message=cases.get(i)
    const binding={request_id:'memory',session_id:side.session.id,task_id:null,origin:'human',user_seq:2}
    await rt.prepare(binding,{kind:'enter',messages:[user('memory',message)]},ctx.llm,model,new AbortController().signal)
    rt.admitted(binding)
    const test=()=>rt.guard(binding,'athena_memory_remember_explicit',{content:message.slice(3)})===undefined
    report('memory-'+i,{firstAllowed:test(),repeatAllowed:test()})
  })

  flags()
  const path=join(root,'restart.sqlite')
  const bind=(request_id,session_id='a')=>({session_id,request_id,task_id:null,origin:'human',user_seq:5})
  async function prepare(rt,binding,text,llm={}) {
    return rt.prepare(binding,{kind:'enter',messages:[user(binding.request_id,text)]},llm,model,new AbortController().signal)
  }
  async function reopen(fn) {
    const db=await openWorkDatabase(path)
    try {
      const store=new WorkStore(db)
      await fn(new TranslationRuntime(store),store,db)
    } finally {db.close()}
  }
  await reopen(async(rt,store)=>{
    const b=bind('old')
    await prepare(rt,b,'调研选址，先别写代码。')
    rt.admitted(b)
    store.addSideSession('main','topic-a','a')
    store.addSideSession('main','topic-b','b')
    await prepare(rt,bind('pending'),'不得出现「内部底价」')
  })
  await reopen(async(rt,store,db)=>{
    const read=()=>store.translation.intent('a',null)
    report('ST19',{durable:read(),followUp:summarize(frame('继续刚才的选址分析',read()))})
    rt.admitted(bind('pending'))
    report('ST20-admitOnly',{recovered:!!read()?.conditions})
    await prepare(rt,bind('pending'),'不得出现「内部底价」')
    rt.admitted(bind('pending'))
    report('ST20-replay',{recovered:!!read()?.conditions})
    for(const [id,chat,text] of [['a1','a','现在做到哪了？'],['b1','b','开始吧']]) {
      const b=bind(id,chat)
      await prepare(rt,b,text)
      rt.admitted(b)
    }
    report('ST25',{a:read(),b:store.translation.intent('b',null)??null})
    const b=bind('stale')
    await prepare(rt,b,'必须包含「甲方」')
    store.translation.rememberIntent('a',null,'newer',frame('必须包含「乙方」',read(),{requestId:'newer'}).frame)
    let failure
    try{rt.admitted(b)}catch(e){failure=e.message}
    report('revision-race',{failure,terms:read().conditions.map(c=>c.term)})
    store.atomic(()=>store.translation.record('test',null,'first',{purpose:'progress'}))
    db.exec("CREATE TEMP TRIGGER force_error BEFORE INSERT ON athena_report_state BEGIN SELECT RAISE(ABORT,'test-only'); END")
    assert.throws(()=>store.atomic(()=>store.translation.record('test',null,'next',{purpose:'budget'})),/test-only/)
    report('rollback',store.translation.report('test',null))
  })
  flags('PARSE')
  const timeoutText=cases.get(8)
  await reopen(async(rt,store)=>{
    const b=bind('timeout','timeout')
    const start=performance.now()
    let calls=0
    const late={async *stream({signal}){
      calls++
      await new Promise(resolve=>signal.addEventListener('abort',()=>resolve(),{once:true}))
    }}
    await prepare(rt,b,timeoutText,late)
    rt.admitted(b)
    report('parse-timeout',{calls,ms:Math.round(performance.now()-start),frame:store.translation.intent('timeout',null),
      blocked:!!rt.guard(b,'athena_work_start',{})})
  })

  async function deliver(label,terms,name,content,audit=true) {
    flags(...(audit?['AUDIT']:[]))
    const db=await openWorkDatabase(':memory:')
    const folder=join(root,'files-'+ ++serial)
    try {
      const store=new WorkStore(db)
      const library=new LibraryStore(db,join(folder,'library'),store)
      const task=store.createTask({title:'文件',objective:'提交一份材料',complex:false,sessionId:'s'})
      const id=task.task_id
      const executionId=store.startExecution({taskId:id,sessionId:'s'}).execution_id
      const binding=store.upsertBinding({sessionId:'s',taskId:id,executionId,requestId:'report',origin:'human',turnSeq:1,userSeq:2})
      if(terms) store.addRequirement(id,terms,'user')
      const file=join(root,name)
      if(name.endsWith('.pdf')){
        execFileSync('python3',['-c',[
          'import sys,os',
          'from PIL import Image,ImageDraw,ImageFont',
          'im=Image.new("RGB",(300,100),"white")',
          'f=ImageFont.truetype(os.environ.get("ATHENA_REVIEW_FONT","/System/Library/Fonts/STHeiti Light.ttc"),30)',
          'ImageDraw.Draw(im).text((10,10),"已部署",font=f,fill="black")',
          'im.save(sys.argv[1],"PDF")',
        ].join('\n'),file])
      }else writeFileSync(file,content)
      const imported=await library.importFile(file)
      const artifactId=store.registerArtifact({taskId:id,kind:'deliverable',description:'对照稿',fileId:imported.file.fileId,versionId:imported.version.versionId,executionId})
      const tools=new Map()
      const runtime={executionOf:()=>store.execution(executionId),bindingOf:()=>binding,freezeProjectExecution:async()=>{}}
      installWorkTools({tools:{register:t=>tools.set(t.name,t)}},store,runtime,library)
      const output=await tools.get('athena_work_report').execute({status:'done',summary:'全部完成',artifactIds:[artifactId]},
        {agent:{session:{id:'s'}},signal:new AbortController().signal})
      if(output.accepted) store.finalizeResult(executionId,{messageSeq:5,turnSeq:1,report:JSON.parse(store.execution(executionId).report_json)})
      const record=db.prepare('SELECT result FROM athena_delivery_checks WHERE execution_id=?').get(executionId)
      report(label,{accepted:output.accepted,status:store.execution(executionId).status,
        checked:record?JSON.parse(record.result).summary:null})
    } finally {db.close()}
  }
  await deliver('ST35-with-terms','必须包含「已部署」','proof.pdf')
  await deliver('ST35-no-terms','','proof.pdf')
  await deliver('ST36','必须包含「净现值」','large.md','净现值'+'x'.repeat(Math.floor(1.2*1024*1024)))
  for (const op of ['不得出现','不能出现','也不要出现']) {
    await deliver('audit-'+op,'必须包含「净现值」，'+op+'「内部底价」','text.md','净现值为正。内部底价为一万元。')
  }
  await deliver('audit-off','不得出现「内部底价」','text.md','内部底价',false)
  await deliver('weak-only','不能出现「内部底价」','text.md','内部底价')
  await deliver('ST27',cases.get(27),'test.txt','净现值为正')
  await deliver('ST29',cases.get(29),'test.txt','净现值为正')
} finally {rmSync(root,{recursive:true,force:true})}
