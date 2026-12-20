import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, onTestFinished, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import * as NativeToolExecutor from '@deepseek-ai/dsh-tool-executor-native'
import AgentRegistry from '@deepseek-ai/dsh-agent'
import AgentLoop from '@deepseek-ai/dsh-agent-loop'
import LlmRuntime, { createUserMessage, type StreamChunk } from '@deepseek-ai/dsh-llm'
import SessionStore, { SessionId } from '@deepseek-ai/dsh-session'
import SessionProjections from '@deepseek-ai/dsh-session-projection'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import Tools, { defineTool } from '@deepseek-ai/dsh-tools'
import UserQuestions from '../../../interaction/user-questions/src/index.ts'
import * as AskUser from '../../../interaction/tool-ask-user/src/index.ts'
import { MockAdapter, textResponse, toolCallResponse } from '../../../core/agent-loop/tests/mock-adapter.ts'
import { draftAnswer,unknownAnswer } from '../../contracts/clarification.ts'
import { GoalStore } from '../../service/goal/store.ts'
import { LibraryStore } from '../../service/library/store.ts'
import { WorkRuntime } from '../../adapters/dsh/host/work/runtime.ts'
import { ConversationWork } from '../../adapters/dsh/host/work/conversation-work.ts'
import { WorkStore } from '../../service/work/store.ts'
import { openWorkDatabase } from '../../service/work/schema.ts'

const title = '整理试点汇报'
const office = '办公室试点'
const finance = '财务部试点'
const advance = (id: string, taskRef: string) => toolCallResponse(id, 'athena_conversation_work', { action: 'continue', taskRef })

async function setup(mode: 'native' | 'custom' | 'smart' = 'smart', options: { disabled?: boolean; count?: number } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'athena-work-choice-'))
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
  if (!options.disabled) await ctx.plugin(AskUser, {mode:'legacy'})
  await ctx.plugin(AgentLoop, { agents: [] })
  const sessionId = SessionId('athena-work-choice')
  const script: ConstructorParameters<typeof MockAdapter>[0] = []
  const adapter = new MockAdapter(script)
  ctx.llm.registerAdapter(['mock'], adapter)
  const agent = await ctx.agentLoop.create(sessionId, { provider: 'mock', model: 'mock' })
  ctx.provide('workingDirectory' as never, { set: async () => {} } as never)
  const store = new WorkStore(db)
  const goals = new GoalStore(db, store)
  const library = new LibraryStore(db, join(root, 'materials'), store)
  const runtime = new WorkRuntime(ctx, store, goals, undefined, undefined, undefined, undefined, join(root, 'works'))
  runtime.install()
  store.translation.lab.set(mode, true)
  if (mode === 'custom') store.translation.lab.set('guide', false)
  const create = (objective: string, name = title) => store.createTask({ title: name, objective, sessionId, complex: true, awaitingStart: true }).task_id
  const a = create(office)
  const b = create(finance)
  for (let i = 2; i < (options.count ?? 2); i++) create('试点 ' + i)
  store.createTask({ title, objective: '其他空间', sessionId: 'unknown', complex: true, awaitingStart: true })
  const dispatch = vi.spyOn(runtime, 'followup').mockResolvedValue(undefined)
  const router = new ConversationWork(ctx, store, goals, library, runtime, async () => { throw Error('Unexpected resume') })
  router.install()
  ctx.tools.guard(exec => exec.agent && runtime.guardIntent(exec.agent.session.id, exec.name, exec.arguments))
  const results: string[] = []
  const metadata: unknown[] = []
  const questions: string[] = []
  const endings: string[] = []
  ctx.on('session/event', (_, event) => {
    if (event.type === 'tool/result') {
      results.push(event.data.message.content.map(part => part.type === 'text' ? part.text : '').join(''))
      metadata.push(event.data.meta)
    }
    if (event.type === 'turn/end') endings.push(event.data.reason.kind)
  })
  const answer = (kind: 'choose' | 'custom' | 'wrong' | 'cancel' | 'noSelection' = 'choose', before?: () => void) => {
    ctx.on('user-questions/request', async request => {
      const q = request.questions[0]!
      questions.push(q.id)
      expect(q.id).toMatch(/^athena-work-/u)
      expect(q.options?.map(row => row.label).sort()).toEqual([office, finance].sort())
      expect(JSON.stringify(q)).not.toContain('其他空间')
      before?.()
      if (kind === 'cancel') agent.cancel({kind:'user'})
      const id = kind === 'wrong' ? 'unrelated' : q.id
      if (kind === 'custom') return {answers:[{id,selected:[],custom:'我还不确定'}]}
      if (kind === 'noSelection') return {answers:[{id,selected:[],custom:finance}]}
      return {answers:[{id,selected:[finance]}]}
    })
  }
  const send = async (rpcId: string, ...steps: (StreamChunk[] | (() => StreamChunk[]))[]) => {
    script.push(...steps, textResponse('结束。'))
    agent.followup(createUserMessage({ source: { kind: 'user', rpcId }, content: [{ type: 'text', text: '继续整理试点汇报。' }] }))
    await agent.whenIdle()
    await new Promise(resolve => setImmediate(resolve))
    return store.conversationActions(sessionId).map(card => card.taskId)
  }
  return { a, b, ctx, store, agent, sessionId, create, send, answer, dispatch, questions, results, metadata, endings, runtime }
}

it.each(['smart', 'native', 'custom'] as const)('requires a live choice even for an initial ID in %s and permits exactly one correction', async mode => {
  const { a, b, send, answer, dispatch, questions, results, metadata, endings } = await setup(mode)
  answer()
  expect(await send('r', advance('first', a), advance('opposite', a), advance('correct', b), advance('reuse', b))).toEqual([b])
  expect(questions).toHaveLength(1)
  expect(metadata[0]).toEqual({athenaWorkChoice:{id:questions[0],question:'这次要继续哪项工作？',answer:finance}})
  expect(metadata.slice(1).every(value => value == null)).toBe(true)
  expect(results[0]).toContain(b)
  expect(results[1]).toContain('不符')
  expect(results[2]).toContain('已排队')
  expect(dispatch.mock.calls.map(([task]) => task.task_id)).toEqual([b])
  expect(endings).toEqual(['completed'])
})

it.each(['custom', 'wrong', 'noSelection'] as const)('never substitutes an ID for a %s answer or asks twice', async kind => {
  const { a, b, send, answer, dispatch, questions, metadata } = await setup()
  answer(kind)
  expect(await send('r', advance('find', title), advance('first', a), advance('second', b))).toEqual([])
  if (kind === 'wrong') expect(metadata[0] == null).toBe(true)
  else expect(metadata[0]).toMatchObject({athenaWorkChoice:{answer:kind==='custom'?'我还不确定':finance}})
  expect(questions).toHaveLength(1)
  expect(dispatch).not.toHaveBeenCalled()
})

it('does not let a read-only lookup select a work item or accept repeated mismatches', async () => {
  const { a, b, send, answer, questions, results } = await setup()
  answer()
  const read = toolCallResponse('lookup', 'athena_conversation_work', {action:'summary',taskRef:a})
  expect(await send('r', read, advance('find', title), advance('bad', a), advance('again', a), advance('late', b))).toEqual([])
  expect(results[0]).toContain(office)
  expect(questions).toHaveLength(1)
  expect(results[3]).toContain('再次')
})

it('does not carry an unused answer into another request', async () => {
  const { b, send, answer, questions } = await setup()
  answer()
  expect(await send('r1', advance('find', title))).toEqual([])
  expect(await send('r2', advance('direct', b))).toEqual([])
  expect(new Set(questions).size).toBe(2)
})

it.each(['disabled', 'missing', 'many'] as const)('falls back to work details with %s interaction', async kind => {
  const { a, b, send, questions, results, answer } = await setup('native', {disabled:kind==='disabled',count:kind==='many'?5:2})
  if (kind !== 'missing') answer()
  expect(await send('r', advance('find', title), advance('a', a), advance('b', b))).toEqual([])
  expect(questions).toEqual([])
  expect(results[0]).toContain('工作详情')
  expect(results[0]).not.toContain('其他空间')
})

it('rejects cancellation even when the answerer also returns a valid option', async () => {
  const { b, send, answer, dispatch, questions, endings } = await setup()
  answer('cancel')
  expect(await send('r', advance('find', title), advance('submit', b))).toEqual([])
  expect(questions).toHaveLength(1)
  expect(endings).toEqual(['aborted'])
  expect(dispatch).not.toHaveBeenCalled()
})

it.each(['waiting', 'beforeInsert', 'beforeDrain'] as const)('requires an unchanged complete set at %s', async phase => {
  const { a, b, store, send, answer, dispatch, questions, results } = await setup()
  const change = () => store.updateTask(a, {title:'已更名'})
  answer('choose', () => { if (phase === 'waiting') change() })
  const cards = await send('r', advance('find', title), () => {
    if (phase === 'beforeInsert') change()
    return advance('submit', b)
  }, () => {
    if (phase === 'beforeDrain') change()
    return textResponse('结束。')
  })
  expect(cards).toEqual(phase === 'beforeDrain' ? [b] : [])
  if (phase !== 'beforeDrain') expect(results.join('')).toContain('变化')
  expect(questions).toHaveLength(1)
  expect(dispatch).not.toHaveBeenCalled()
})

it('blocks both a premature side effect and the choice when proposed together', async () => {
  const { a, ctx, send, answer, questions, results } = await setup()
  answer()
  const write = vi.fn(async () => 'saved')
  ctx.tools.register(defineTool({
    name: 'write_test', description: 'Write test.', parameters: {},
    output: { schema: { type: 'string' }, render: (_args, value) => [{ type:'text', text:value }] },
    execute: write,
  }))
  const first = toolCallResponse('premature', 'write_test', {}).slice(0, -2)
  const second = advance('mixed', a).map(chunk => 'index' in chunk ? { ...chunk, index:1 } : chunk)
  expect(await send('r', [...first, ...second])).toEqual([])
  expect(results.join('')).toContain('单独调用')
  expect(write).not.toHaveBeenCalled()
  expect(questions).toEqual([])
})

it('preserves independent work in the same request when the other item remains undecided', async () => {
  const { a, create, send, answer, dispatch, questions } = await setup()
  const unique = create('形成清单', '预算核对')
  answer('custom')
  expect(await send('r', advance('find', title), advance('unique', unique), advance('guess', a))).toEqual([unique])
  expect(dispatch.mock.calls.map(([task]) => task.task_id)).toEqual([unique])
  expect(questions).toHaveLength(1)
})

it.each(['draft','unknown'])('revokes a queued action when the same request switches to chat only, %s', async kind => {
  const { ctx, create, send, dispatch, store, sessionId } = await setup()
  const task = create('核对清单', '核对预算')
  ctx.on('user-questions/request', async () => ({ answers: [{ id: 'purpose', selected: [], custom: kind==='draft'?draftAnswer.zh:unknownAnswer.zh }] }))
  await send('draft', advance('queue', task), toolCallResponse('ask','ask_user_question',{
    questions:[{id:'purpose',question:'用途？',...(kind==='draft'?{options:[{label:'甲'},{label:'乙'}]}:{})}],
  }))
  expect(store.conversationActions(sessionId)).toMatchObject([{taskId:task,status:'failed'}])
  expect(dispatch).not.toHaveBeenCalled()
})

it('observes a newer source-chat pause already admitted while waiting for idle',async()=>{
  const { create, send, dispatch, store, agent, sessionId } = await setup()
  const task = create('核对清单', '核对预算')
  await send('queue',advance('queue',task),()=>{
    agent.followup(createUserMessage({source:{kind:'user',rpcId:'pause'},content:[{type:'text',text:'暂停执行'}]}))
    return textResponse('等待')
  })
  expect(store.translation.intent(sessionId,null)?.active.noCode).toBeTruthy()
  expect(store.conversationActions(sessionId)).toMatchObject([{taskId:task,status:'failed'}])
  expect(dispatch).not.toHaveBeenCalled()
})
