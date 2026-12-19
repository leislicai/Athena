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
import Tools from '@deepseek-ai/dsh-tools'
import { MockAdapter, textResponse, toolCallResponse } from '../../../core/agent-loop/tests/mock-adapter.ts'
import { LibraryRuntime } from '../../adapters/dsh/host/library/runtime.ts'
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
  const library = new LibraryStore(db, join(root,'managed'),store)
  const runtime = new WorkRuntime(ctx, store, new GoalStore(db, store), undefined, new LibraryRuntime(library), undefined, undefined, join(root, 'works'))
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
  return { ctx, store, library, main, side, send, sideId, mainId, adapter, hints, toolResults, runtime, db, root }
}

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

it('records a single delivery with an explicit command', async () => {
  const { send, hints, toolResults, main, store, sideId, mainId } = await setup([toolCallResponse('post', 'athena_send_to_main', { summary: '确认窗口' }), textResponse('已经全部读完。')])
  await send('receipt', '/summary text')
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
  ['/summary', { kind: 'would_allow', scope: 'summary', versionIds: [] }],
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

const previewCommand = 'X'
const previewCall=(key:string,summary:string)=>toolCallResponse(key,'athena_send_to_main',{previewOnly:true,summary})
async function reviewSetup(replies = [previewCall('p1','结论。待删。'),textResponse('X'),previewCall('p2','结论。'),textResponse('Y')]) {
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
  const { send, rpc, main } = await reviewSetup([previewCall('p1','第一版'),textResponse('X'),previewCall('p2','核对过的第二版'),textResponse('Y'),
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
  const latch = Promise.withResolvers<void>()
  vi.spyOn(main, 'whenIdle').mockImplementationOnce(() => latch.promise)
  const attempt = rpc({action:'send', ...stamp(edited)})
  await Promise.resolve()
  await rpc({action:'cancel', ...stamp(edited)})
  latch.resolve()
  expect((await attempt)?.status).toBe('cancelled')
  expect(main.inbox.nextStep).toHaveLength(0)
})

it('refuses attachment access for a preview without a human request', async () => {
  const { store, sideId, mainId, rpc, main } = await reviewSetup([])
  store.translation.reviews.preview(sideId, mainId, 'unbound', 'X', 'summary')
  await expect(rpc({ action: 'read' })).rejects.toThrow('原请求无效')
  expect(main.inbox.nextStep).toHaveLength(0)
})

it.each([true, false])('pins a registered deliverable and checks access again before posting, revoked=%s', async revoked => {
  const { db, store, root, sideId, mainId, rpc, main } = await reviewSetup([])
  const task = store.createTask({title:'X',objective:'X',sessionId:sideId,complex:false})
  const exec = store.startExecution({taskId:task.task_id,sessionId:sideId})
  const library = new LibraryStore(db,join(root,'materials'),store)
  const path = join(root,'X.md')
  writeFileSync(path,'X')
  const file = await library.importFile(path)
  const versionId = file.version.versionId
  const artifactId = store.registerArtifact({taskId:task.task_id,kind:'deliverable',description:'纪要',
    fileId:file.file.fileId,versionId,executionId:exec.execution_id})
  store.bindArtifactVersionsToMessage(exec.execution_id,1,[{artifactId,versionId}])
  store.setExecution(exec.execution_id,{status:'paused'})
  store.updateTask(task.task_id,{status:'paused'})
  store.upsertBinding({requestId:'preview',sessionId:sideId,origin:'human'})
  store.translation.reviews.preview(sideId,mainId,'preview','X','summary')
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
  const { ctx, send, rpc, store, sideId, mainId } = await reviewSetup([previewCall('p','旧版'),textResponse('X'),textResponse('迟到的结果')])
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

it('a queued prohibition blocks confirmation of a previously valid preview before its turn starts',async()=>{
  const {send,rpc,sideId,store}=await reviewSetup()
  await send('preview',previewCommand)
  const preview=store.translation.reviews.current(sideId)!
  store.atomic(()=>store.translation.ledger.receive({session:sideId,owner:sideId,task:null,request:'stop',
    origin:'chat',text:'先别发主聊。'}))
  await expect(rpc({action:'send',...stamp(preview)})).rejects.toThrow('用户已限制投递')
  expect(store.translation.reviews.current(sideId)?.status).toBe('draft')
})
