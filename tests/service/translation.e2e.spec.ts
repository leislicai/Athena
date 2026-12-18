import { createHash } from 'node:crypto'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, onTestFinished, vi } from 'vitest'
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
import { LibraryStore } from '../../service/library/store.ts'
import { GoalStore } from '../../service/goal/store.ts'
import { WorkRuntime } from '../../adapters/dsh/host/work/runtime.ts'
import { WorkStore } from '../../service/work/store.ts'
import { openWorkDatabase } from '../../service/work/schema.ts'
import { summaryReview } from '../../adapters/dsh/host/translation/preview-api.ts'
import type { AthenaSummaryReviewRequest } from '../../contracts/types.ts'
import { installMainSummary, reviewCurrentSummary } from '../../adapters/dsh/host/work/main-summary.ts'

function prompt(text: string, rpcId = 'q') {
  return createUserMessage({ source: { kind: 'user', rpcId }, content: [{ type: 'text', text }] })
}

const first = '这次汇报结束后，你希望听众了解进展，还是做出一个决定？'
const follow = '你想让哪个部门先试用？有具体场景的话，我可以用它来写开场。'
const report = '帮我做个知识库的汇报，明天给领导讲。'

async function setup(responses: ReturnType<typeof textResponse>[]) {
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
  await ctx.plugin(AgentLoop, { agents: [] })
  const store = new WorkStore(db)
  const mainId = SessionId('athena-main')
  const sideId = SessionId('athena-side')
  store.addSideSession(mainId, 'visit', sideId)
  const adapter = new MockAdapter(responses)
  ctx.llm.registerAdapter(['mock'], adapter)
  const main = await ctx.agentLoop.create(mainId, { provider: 'mock', model: 'mock' })
  const side = await ctx.agentLoop.create(sideId, { provider: 'mock', model: 'mock' })
  ctx.provide('workingDirectory' as never, { set: async () => {} } as never)
  const runtime = new WorkRuntime(ctx, store, new GoalStore(db, store), undefined, undefined, undefined, undefined, join(root, 'works'))
  runtime.install()
  ctx.tools.guard(exec => exec.agent && runtime.guardIntent(exec.agent.session.id, exec.name, exec.arguments))
  vi.spyOn(runtime, 'resolveAgent').mockResolvedValue(main)
  installMainSummary(ctx, store, runtime, () => mainId)
  const send = async (rpcId: string, text: string) => {
    side.followup(prompt(text, rpcId))
    await side.whenIdle()
  }
  const hints = () => side.session.snapshotEvents().flatMap(event =>
    event.type === 'user/message' && event.data.source.kind === 'plugin:athena-work' ? [event.data.source] : [])
  const toolResults = () => side.session.snapshotEvents().flatMap(event =>
    event.type === 'tool/result' ? [event.data.message] : [])
  return { ctx, store, main, side, send, sideId, mainId, adapter, hints, toolResults, runtime, db, root }
}

it('asks once per decision, stops after two answers and preserves the actual input', async () => {
  const { store, side, main, sideId, send, adapter, hints } = await setup([textResponse(first), textResponse(follow), textResponse('试点开场。')])
  await send('start', report)
  expect(store.translation.report(sideId, null)?.pending).toBe('purpose')
  expect(hints().find(h => h.requestId === 'start' && h.clarification)?.clarification?.options).toContain('先给一版')
  await send('pilot', '想申请再试一个部门。')
  expect(store.translation.report(sideId, null)?.pending).toBe('pilot_department')
  await send('office', '办公室，主要查差旅报销制度。')
  expect(store.translation.report(sideId, null)).toMatchObject({ purpose: 'pilot', departmentKnown: true })
  expect(store.translation.report(sideId, null)?.pending).toBeUndefined()
  expect(JSON.stringify(adapter.requests[0]?.messages)).toContain(first)
  expect(JSON.stringify(adapter.requests[1]?.messages)).toContain(follow)
  expect(JSON.stringify(adapter.requests[2]?.messages)).toContain('直接给可使用的汇报开场或样稿')
  expect(side.session.snapshotEvents().filter(e => e.type === 'user/message' && e.data.source.kind === 'user')).toHaveLength(3)
  expect(main.inbox.nextStep).toHaveLength(0)
})

it('accepts skipping and never interprets a topic switch or approval as answering a pending question', async () => {
  const { store, sideId, send, adapter, main } = await setup([textResponse(first), textResponse('草稿。'), textResponse(first), textResponse('排期。'), textResponse('好。')])
  await send('start', report)
  await send('skip', '我也不知道，先给一版。')
  expect(JSON.stringify(adapter.requests[1]?.messages)).toContain('直接给可使用的汇报开场或样稿')
  await send('restart', report)
  await send('pause', '先聊排期。')
  await send('yes', '可以。')
  expect(store.translation.report(sideId, null)).toBeUndefined()
  expect(main.inbox.nextStep).toHaveLength(0)
})

it('does not inject again after a failed flush, even when the same tool is proposed twice', async () => {
  const post = (key: string) => toolCallResponse(key, 'athena_send_to_main', { summary: '一次。', versionIds: ['forbidden'] })
  const { ctx, store, main, sideId, mainId, send, adapter, hints, toolResults } = await setup([post('fail'), post('retry'), textResponse('已送达且已读。')])
  const original = ctx.sessions.flush.bind(ctx.sessions)
  vi.spyOn(ctx.sessions, 'flush').mockImplementation(async session => {
    if (session === main.session) throw new Error('test interruption')
    return original(session)
  })
  await send('uncertain', '汇总到主聊，只发文字就好')
  expect(store.translation.delivery(sideId, mainId, 'uncertain')).toBe('unknown')
  expect(hints().find(h => h.requestId === 'uncertain')?.summaryReceipt?.unknown).toContain('暂时无法确认主聊是否收到')
  expect(toolResults().map(m => m.isError)).toEqual([true, true])
  expect(main.inbox.nextStep).toHaveLength(1)
  expect(main.inbox.nextStep[0]?.source).toMatchObject({ files: [] })
  expect(JSON.stringify(adapter.requests.at(-1)?.messages)).toContain('暂时无法确认主聊是否收到本次汇总')
  expect(JSON.stringify(adapter.requests.at(-1)?.messages)).not.toContain('本次汇总已送达主聊')
})

it('does not leave an unanswered question when a model already wrote a draft', async () => {
  const { store, sideId, send } = await setup([textResponse('这是汇报初稿。')])
  await send('already', report)
  expect(store.translation.report(sideId, null)).toBeUndefined()
})

it('records a single delivery after correcting an early model claim', async () => {
  const { send, hints, toolResults, main, store, sideId, mainId } = await setup([textResponse('已送达且已读。'),
    toolCallResponse('post', 'athena_send_to_main', { summary: '确认窗口' }), textResponse('已经全部读完。')])
  await send('receipt', '把结论发到主聊，只发文字就好')
  expect(store.translation.delivery(sideId, mainId, 'receipt')).toBe('delivered')
  expect(hints().find(h => h.requestId === 'receipt')?.summaryReceipt?.confirmed).toBe('汇总已送达主聊。')
  expect(toolResults()).toMatchObject([{ toolCallId: 'post', isError: false }])
  expect(main.inbox.nextStep).toHaveLength(1)
})

it('reports an omitted operation when a model twice claims success without a tool call', async () => {
  const { send, hints, toolResults, main, store, sideId, mainId } = await setup([textResponse('已送达。'), textResponse('已经发了。')])
  await send('missing', '汇总到主聊')
  expect(store.translation.delivery(sideId, mainId, 'missing')).toBeUndefined()
  expect(hints().find(h => h.requestId === 'missing')?.summaryReceipt?.omitted).toBe('这次没有向主聊发送汇总。')
  expect(toolResults()).toHaveLength(0)
  expect(main.inbox.nextStep).toHaveLength(0)
})

it.each([
  ['等我确认后再汇总到主聊', { kind: 'draft_only', reason: 'no_direct_request' }],
  ['汇总到主聊，只发文字就好', { kind: 'would_allow', scope: 'text-only', versionIds: [] }],
  ['把讨论汇总到主聊', { kind: 'would_allow', scope: 'summary', versionIds: [] }],
])('checks the original event for a shadow proposal without sending: %s', async (text, expected) => {
  const { ctx, main, mainId, side, sideId, store, runtime, send } = await setup([textResponse('草稿'), textResponse('草稿')])
  const draft = { id: 'draft', revision: 1, destinationId: mainId, versionIds: [] }
  const body = '送审稿，未经确认。'
  const host = { agent: side, runtime, store, currentMain: () => mainId,
    readDraft: () => ({ ...draft, body, restriction: 'none' as const }) }
  const proposal = { schema: 1, requestId: 'shadow', sessionId: sideId, action: 'deliver_summary',
    timing: 'now', scope: 'summary', draft: { ...draft, bodySha256: createHash('sha256').update(body).digest('hex') } }
  const observed: ReturnType<typeof reviewCurrentSummary>[] = []
  ctx.on('session/event', (session, event) => {
    if (session.id !== sideId || event.type !== 'assistant/message' || observed.length) return
    observed.push(reviewCurrentSummary(proposal, host),
      reviewCurrentSummary(proposal, { ...host, readDraft: () => ({ ...host.readDraft(), body: '另一份正文' }) }),
      reviewCurrentSummary({ ...proposal, requestId: 'forged' }, host))
  })
  await send('shadow', text)
  expect(observed).toEqual([expected, { kind: 'reject', reason: 'stale' }, { kind: 'reject', reason: 'identity' }])
  expect(reviewCurrentSummary(proposal, host).kind).toBe('reject')
  expect(main.inbox.nextStep).toHaveLength(0)
  expect(store.translation.delivery(sideId, mainId, 'shadow')).toBeUndefined()
})

it('keeps the active design restriction across unrelated turns and only clears it on an explicit human change', async () => {
  const replies = ['分析。','方案。','工作详情。','细化方案。','之前说过先别写代码。这次是继续完善方案，还是允许开始写代码？','好的。','继续。']
  const { send, sideId, store, adapter, runtime, hints } = await setup(replies.map(t => textResponse(t)))
  await send('r1', '帮我研究一下这个产品，看看我们有没有机会做，先别写代码。')
  await send('r2', '参考 Muse，先看方案，别动代码。')
  await send('r3', '我说的是工作详情，资料库别改。')
  await send('r4', '可以，继续。')
  await send('r5', '开始吧。')
  expect(hints().find(h => h.requestId === 'r5' && h.clarification)?.clarification?.options).toContain('现在可以写代码')
  expect(JSON.stringify(adapter.requests.at(-1)?.messages)).toContain('禁止工程写入')
  expect(store.translation.intent(sideId, null)?.active.target?.quote).toBe('工作详情')
  await send('r6', '可以。')
  for (const name of ['bash','write','edit','apply_patch','athena_work_start','spawn_agent']) {
    expect(runtime.guardIntent(sideId, name, {})).toBeTruthy()
  }
  expect(runtime.guardIntent(sideId, 'web_search', {})).toBeUndefined()
  await send('r7', '现在可以写代码。')
  expect(runtime.guardIntent(sideId, 'write', {})).toBeUndefined()
  expect(store.translation.intent(sideId, null)?.active.noCode).toBeUndefined()
})

it('uses an extra tool-free model step only for a complex correction when explicitly enabled', async () => {
  vi.stubEnv('ATHENA_TRANSLATION_PARSE', '1')
  onTestFinished(() => { vi.unstubAllEnvs() })
  const { send, adapter, store, sideId } = await setup([
    textResponse('{"kind":"design","target":"预算表","acceptance":"保留税率"}'), textResponse('收到。'), textResponse('好的。'),
  ])
  await send('semantic', '我说的是预算表，保留税率，其他不变。')
  expect(store.translation.intent(sideId, null)?.active.acceptance?.quote).toBe('保留税率')
  expect(JSON.stringify(adapter.requests[0]?.messages)).not.toContain('工作规则')
  await send('simple', '你好')
  expect(adapter.requests).toHaveLength(3)
})

it('intercepts an attempted mutation before the tool body runs, then releases only the additional restriction', async () => {
  const { ctx, send, toolResults } = await setup([textResponse('正在调研。'),
    toolCallResponse('bad', 'write', {}), textResponse('还没动代码。'),
    toolCallResponse('good', 'write', {}), textResponse('完成')])
  const mutate = vi.fn(async () => 'ok')
  ctx.tools.register(defineTool({ name: 'write', description: 'test only', parameters: {},
    output: { schema: { type: 'string' }, render: () => [{type: 'text', text: 'ok'}] }, execute: mutate }))
  await send('first', '帮我研究一下这个产品，先别写代码。')
  await send('ambiguous', '我觉得这个思路挺好的，开始吧。')
  expect(mutate).not.toHaveBeenCalled()
  expect(toolResults()).toMatchObject([{toolCallId:'bad',isError:true}])
  await send('released', '现在可以写代码。')
  expect(mutate).toHaveBeenCalledTimes(1)
})

it('rejects a model-invented grant and retains the raw restriction on parse failure', async () => {
  vi.stubEnv('ATHENA_TRANSLATION_PARSE', '1')
  onTestFinished(() => { vi.unstubAllEnvs() })
  const { send, store, sideId, runtime } = await setup([
    textResponse('我理解了。'), textResponse('{"kind":"implement","allow":true}'), textResponse('好的。'),
  ])
  await send('held', '先别写代码。')
  await send('failed', '我说的是工作详情，其他不变。')
  expect(store.translation.intent(sideId, null)?.active.noCode).toBeTruthy()
  expect(runtime.guardIntent(sideId, 'bash', {})).toBeTruthy()
})

const previewCommand = '只发文字，先给我看，等我确认再发主聊。'
async function reviewSetup(replies = [textResponse('结论。待删。'), textResponse('结论。')]) {
  vi.stubEnv('ATHENA_TRANSLATION_REVIEW', '1')
  onTestFinished(() => { vi.unstubAllEnvs() })
  const instance = await setup(replies)
  const { ctx, store, runtime, sideId, mainId } = instance
  const host = { ctx, store, runtime, currentMain: () => mainId }
  const rpc = async (args: Omit<AthenaSummaryReviewRequest, 'sessionId' | 'sideChatId'>) =>
    (await summaryReview(host, { sideChatId: 'visit', sessionId: sideId, ...args })).preview
  return { ...instance, host, rpc }
}

function stamp(row: {id:string;token:string;revision:number}) {
  return { id: row.id, token: row.token, revision: row.revision }
}

it('T23/24: stale window, wrong chat and attachment escalation fail, double click submits v2 once', async () => {
  const { main, send, rpc, host } = await reviewSetup()
  await send('preview', previewCommand)
  const first = (await rpc({ action: 'read' }))!
  expect(first).toMatchObject({ status: 'draft', revision: 1, textOnly: true, files: [] })
  await send('edit', '最后一句删了。')
  const second = (await rpc({ action: 'read' }))!
  expect(second).toMatchObject({ status: 'draft', revision: 2, body: '结论。' })
  await expect(rpc({ action: 'send', ...stamp(first) })).rejects.toThrow()
  await expect(rpc({ action: 'save', ...stamp(second), body: '变更', versionIds: ['fake'] })).rejects.toThrow()
  await expect(rpc({ action: 'send', ...stamp(second), body: '伪造' })).rejects.toThrow()
  expect(await summaryReview(host, { sideChatId: 'visit', sessionId: 'other', action: 'send', ...stamp(second) })).toEqual({})
  expect(main.inbox.nextStep).toHaveLength(0)
  await Promise.all([rpc({ action:'send', ...stamp(second) }),rpc({ action:'send', ...stamp(second) })])
  expect((await rpc({action:'read'}))?.status).toBe('delivered')
  expect(main.inbox.nextStep).toHaveLength(1)
  expect(main.inbox.nextStep[0]?.source).toMatchObject({ files: [], requestId: second.id })
  expect(JSON.stringify(main.inbox.nextStep)).not.toContain('待删')
})

it('T24: a version-specific human confirmation posts the pinned original even when the model replaces it', async () => {
  const { send, rpc, main } = await reviewSetup([textResponse('第一版'), textResponse('核对过的第二版'),
    toolCallResponse('confirmed','athena_send_to_main',{summary:'模型擅自修改',versionIds:['fake']}), textResponse('好了')])
  await send('draft1', previewCommand)
  await send('draft2', '内容改成第二版。')
  const second = (await rpc({action:'read'}))!
  expect(second.revision).toBe(2)
  await send('approved', '确认，发第二版到主聊。')
  expect(main.inbox.nextStep).toHaveLength(1)
  expect(JSON.stringify(main.inbox.nextStep)).toContain('核对过的第二版')
  expect(JSON.stringify(main.inbox.nextStep)).not.toContain('模型擅自修改')
  expect((await rpc({action:'read'}))?.status).toBe('delivered')
})

it('T25/26: unknown receipt and subsequent stop are reconciled by lookup without resubmitting', async () => {
  const { send, main, rpc, ctx } = await reviewSetup()
  await send('preview', previewCommand)
  const key = stamp((await rpc({action:'read'}))!)
  const flush = vi.spyOn(ctx.sessions,'flush').mockRejectedValue(new Error('timeout'))
  expect((await rpc({action:'send', ...key}))?.status).toBe('unknown')
  expect((await rpc({action:'check', ...key}))?.status).toBe('unknown')
  expect((await rpc({action:'cancel', ...key}))?.stopRequested).toBe(true)
  flush.mockRestore()
  expect(await rpc({action:'check', ...key})).toMatchObject({status:'delivered',stopRequested:true})
  expect(main.inbox.nextStep).toHaveLength(1)
})

it('rejects a click if cancelled while waiting for the main chat and preserves the rollback path', async () => {
  const { send, main, rpc } = await reviewSetup()
  await send('preview', previewCommand)
  const first = (await rpc({ action:'read' }))!
  const edited = (await rpc({ action:'save', ...stamp(first), body:'手工修改', versionIds:[] }))!
  expect(edited.revision).toBe(2)
  vi.stubEnv('ATHENA_TRANSLATION_REVIEW','0')
  await expect(rpc({ action:'send', ...stamp(edited) })).rejects.toThrow()
  vi.stubEnv('ATHENA_TRANSLATION_REVIEW','1')
  const latch = Promise.withResolvers<void>()
  vi.spyOn(main, 'whenIdle').mockImplementationOnce(() => latch.promise)
  const attempt = rpc({action:'send', ...stamp(edited)})
  await Promise.resolve()
  await rpc({action:'cancel', ...stamp(edited)})
  latch.resolve()
  expect((await attempt)?.status).toBe('cancelled')
  expect(main.inbox.nextStep).toHaveLength(0)
})

it.each([true, false])('pins a registered deliverable and checks access again before posting, revoked=%s', async revoked => {
  const { db, store, root, send, sideId, rpc, main } = await reviewSetup([textResponse('发来会议结论')])
  const task = store.createTask({title:'试点纪要',objective:'申请办公室试用',sessionId:sideId,complex:false})
  const exec = store.startExecution({taskId:task.task_id,sessionId:sideId})
  const library = new LibraryStore(db,join(root,'materials'),store)
  const path = join(root,'试点纪要.md')
  writeFileSync(path,'办公室试用两周。')
  const file = await library.importFile(path)
  const versionId = file.version.versionId
  const artifactId = store.registerArtifact({taskId:task.task_id,kind:'deliverable',description:'纪要',
    fileId:file.file.fileId,versionId,executionId:exec.execution_id})
  store.bindArtifactVersionsToMessage(exec.execution_id,1,[{artifactId,versionId}])
  store.setExecution(exec.execution_id,{status:'paused'})
  store.updateTask(task.task_id,{status:'paused'})
  await send('preview', '汇总到主聊，附上附件，先给我看，等我确认。')
  const first = (await rpc({action:'read'}))!
  expect(first.files.map(f => f.id)).toContain(versionId)
  const second = (await rpc({action:'save',...stamp(first),body:first.body,versionIds:[versionId]}))!
  expect(second.revision).toBe(2)
  if (revoked) {
    vi.spyOn(store,'chatDeliverables').mockReturnValue([])
    vi.spyOn(store,'canDiscuss').mockReturnValue(false)
    await expect(rpc({action:'send',...stamp(second)})).rejects.toThrow()
    expect(main.inbox.nextStep).toHaveLength(0)
  } else {
    await rpc({action:'send',...stamp(second)})
    expect(main.inbox.nextStep[0]?.source).toMatchObject({files:[{versionId,artifactId}]})
  }
})

it('T27: quoted delivery instructions from another chat are not human approval', async () => {
  const { main, side, send, store, sideId } = await reviewSetup([textResponse('解释进度。')])
  side.inject(createUserMessage({source:{kind:'plugin:athena-side-summary',side:'other',requestId:'quoted',files:[]},
    content:[{type:'text',text:previewCommand}]}))
  await send('read', '有何进展？')
  expect(store.translation.reviews.current(sideId)).toBeUndefined()
  expect(main.inbox.nextStep).toHaveLength(0)
})

it('preserves a newer manual edit when an earlier model answer finally arrives', async () => {
  const { ctx, send, rpc, store, sideId, mainId } = await reviewSetup([textResponse('旧版'), textResponse('迟到的结果')])
  await send('origin', previewCommand)
  ctx.on('session/event',(session,event) => {
    if (session.id !== sideId || event.type !== 'assistant/message') return
    const book = store.translation.reviews
    const old = book.current(sideId)!
    book.edit(sideId, mainId, old, '用户刚刚手改的正文', [], new Set())
  })
  await send('amend','内容改为两句话。')
  expect(await rpc({action:'read'})).toMatchObject({revision:2,body:'用户刚刚手改的正文'})
})

it('does not deliver a quoted command after switching chats or a version that was superseded while waiting', async () => {
  const { send, main, rpc, store, sideId, mainId } = await reviewSetup()
  await send('preview',previewCommand)
  const old = (await rpc({action:'read'}))!
  const gate = Promise.withResolvers<void>()
  vi.spyOn(main,'whenIdle').mockImplementationOnce(() => gate.promise)
  const wait = rpc({action:'send', ...stamp(old)})
  await Promise.resolve()
  store.translation.reviews.edit(sideId,mainId,old,'正在修改',[],new Set())
  gate.resolve()
  await expect(wait).rejects.toThrow()
  expect(main.inbox.nextStep).toHaveLength(0)
  expect(store.translation.delivery(sideId,mainId,old.id)).toBeUndefined()
})

it('admits a single literal preference for the current human request and blocks unsolicited memory writes', async () => {
  vi.stubEnv('ATHENA_TRANSLATION_SCOPED_MEMORY','1')
  onTestFinished(() => { vi.unstubAllEnvs() })
  const explicit = 'athena_memory_remember_explicit'
  const suggest = 'athena_memory_suggest'
  const content = '以后给领导的项目周报，开头先讲本周阻碍。'
  const { ctx,send,toolResults }=await setup([
    toolCallResponse('auto',suggest,{content}),textResponse('本次不记录。'),
    toolCallResponse('changed',explicit,{content:'周报先讲阻碍。'}),
    toolCallResponse('literal',explicit,{content}),toolCallResponse('again',explicit,{content}),textResponse('已保存。'),
    toolCallResponse('stale',explicit,{content}),textResponse('未保存。'),
  ])
  const save=vi.fn(async(_args: {content:string})=> 'ok')
  for (const name of [explicit,suggest]) ctx.tools.register(defineTool({ name, description:'test',
    parameters:{content:{type:'string',required:true}},
    output:{schema:{type:'string'},render:()=>[{type:'text',text:'ok'}]},execute:save }))
  await send('oneoff','这次先讲方法。')
  await send('explicit','记住，'+content)
  await send('late','好的。')
  expect(save).toHaveBeenCalledTimes(1)
  expect(save.mock.calls[0]?.[0]).toEqual({content})
  expect(toolResults().filter(r=>r.isError).map(r=>r.toolCallId)).toEqual(['auto','changed','again','stale'])
})

it('disabling the preview pilot does not publish a draft or reuse its consent', async()=>{
  const {send,rpc,main}=await reviewSetup([textResponse('未发送的正文。')])
  await send('draft',previewCommand)
  const old=(await rpc({action:'read'}))!
  vi.stubEnv('ATHENA_TRANSLATION_REVIEW','0')
  await expect(rpc({action:'send',...stamp(old)})).rejects.toThrow()
  expect((await rpc({action:'cancel',...stamp(old)}))?.status).toBe('cancelled')
  expect(main.inbox.nextStep).toHaveLength(0)
})
