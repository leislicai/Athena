import { SchedulePlans, planFor } from '../../service/work/schedule-plans.ts'
import { ScheduleManager } from '../../adapters/dsh/host/work/schedule-manager.ts'
import { reminderBatch, reminderText } from '../../service/work/reminder.ts'
import { WorkRuntime } from '../../adapters/dsh/host/work/runtime.ts'
import { GoalStore } from '../../service/goal/store.ts'
import { mkdtempSync, rmSync } from 'node:fs'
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
import { WorkStore } from '../../service/work/store.ts'
import { ScheduleNotices } from '../../service/work/schedule-notices.ts'
import { openWorkDatabase } from '../../service/work/schema.ts'
import { installScheduleDelivery } from '../../adapters/dsh/host/work/schedule-delivery.ts'
import { includeDeliveredSummaries } from '../../adapters/dsh/host/work/main-summary.ts'

async function fixture(prompt?: string) {
  const root = mkdtempSync(join(tmpdir(), 'athena-timer-'))
  const path = join(root, 'db.sqlite')
  const db = await openWorkDatabase(path)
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
  const main = await ctx.agentLoop.create(SessionId('main'), { provider: 'test', model: 'test' })
  const side = await ctx.agentLoop.create(SessionId('side'), { provider: 'test', model: 'test' })
  const store = new WorkStore(db)
  store.addSideSession(main.session.id, 'private', side.session.id)
  const queue = new ScheduleNotices(db)
  const message = createUserMessage({ source: { kind: 'schedule' } as never, content: [{ type: 'text', text: '旁聊私密指令' }] })
  const task = { id: 'task', title: '伸展', target: { kind: 'session' }, lastDelivery: { messageId: message.id, targetSessionId: side.session.id } }
  const catalog = vi.fn(async () => [task])
  const history = vi.fn(async () => ({ records: [{ ...task.lastDelivery, prompt }] }))
  ctx.provide('schedule' as never, { catalog, history } as never)
  vi.spyOn(ctx.sessions, 'flush').mockResolvedValue(true)
  const resolveAgent = vi.fn(async () => main)
  const install = () => installScheduleDelivery(ctx, store, queue, { resolveAgent }, () => main.session.id)
  const start = (target: 'next-step' | 'next-turn' = 'next-turn') => {
    side.session.append('agent/inbox/spliced', { target, start: 0, inserted: [message] })
    side.session.append('turn/start', { turn: 1 })
    side.session.append('user/message', message, { surfaceOp: 'append' })
  }
  const finish = (failed = false) => side.session.append('turn/end', { turn: 1, reason: failed ? { kind: 'blocked' } : { kind: 'completed' } })
  return { ctx, store, db, path, main, side, queue, task, message, catalog, history, resolveAgent, install, start, finish }
}

it.each([false, true])('notifies the idle main chat only after execution, without forwarding prompts or waking a model, failed=%s', async failed => {
  const { main, queue, start, finish, install } = await fixture()
  install()
  start()
  expect(queue.pending()).toHaveLength(0)
  expect(main.inbox.nextStep).toHaveLength(0)
  finish(failed)
  await vi.waitFor(() => expect(main.inbox.nextStep).toHaveLength(1))
  const body = JSON.stringify(main.inbox.nextStep[0]?.content)
  expect(body).toContain(failed ? '本次未完成' : '已执行完毕')
  expect(body).not.toContain('私密')
  expect(queue.pending()).toEqual([])
  expect(main.session.snapshotEvents().some(x => x.type === 'turn/start')).toBe(false)
  main.cancel({ kind: 'user' })
  expect(includeDeliveredSummaries(main, [])).toHaveLength(1)
})

it('does not queue administrative notices or look them up as completed runs', async () => {
  const { queue, catalog, resolveAgent, install, start, finish } = await fixture()
  install()
  start('next-step')
  finish()
  expect(queue.pending()).toEqual([])
  expect(catalog).not.toHaveBeenCalled()
  expect(resolveAgent).not.toHaveBeenCalled()
})

it('does not publish a matching message ID from the wrong session', async () => {
  const { task, catalog, resolveAgent, install, start, finish } = await fixture()
  task.lastDelivery.targetSessionId = SessionId('unrelated')
  install()
  start()
  finish()
  await vi.waitFor(() => expect(catalog).toHaveBeenCalled())
  expect(resolveAgent).not.toHaveBeenCalled()
})

it('recovers pending notices from disk, waits for the main reply and deduplicates an unacknowledged flush', async () => {
  const { main, side, path, queue, install, message, task, catalog } = await fixture()
  const saved = await openWorkDatabase(path)
  new ScheduleNotices(saved).enqueue(main.session.id, side.session.id, message.id, true)
  saved.close()
  const idle = Promise.withResolvers<void>()
  const wait = vi.spyOn(main, 'whenIdle').mockImplementationOnce(() => idle.promise)
  catalog.mockResolvedValue([task, { ...task, id: 'second', title: '喝水' }])
  install()
  await vi.waitFor(() => expect(wait).toHaveBeenCalled())
  expect(main.inbox.nextStep).toHaveLength(0)
  expect(queue.pending()[0]?.body).toContain('「伸展」、「喝水」')
  idle.resolve()
  await vi.waitFor(() => expect(queue.pending()).toEqual([]))
  queue.enqueue(main.session.id, side.session.id, message.id, true)
  install()
  await vi.waitFor(() => expect(queue.pending()).toEqual([]))
  expect(main.inbox.nextStep).toHaveLength(1)
})

it('keeps every step of a scheduled turn out of the selected work and restores the prior binding afterwards', async () => {
  const { ctx, store, db, side, message } = await fixture()
  const sessionId = side.session.id
  const task = store.createTask({ title: '不同的工作', objective: '保留当前进度', sessionId, complex: false })
  store.setFocus(task.task_id)
  const set = vi.fn(async () => { })
  ctx.provide('workingDirectory' as never, { set } as never)
  const runtime = new WorkRuntime(ctx, store, new GoalStore(db, store), undefined, undefined, undefined, undefined, join(tmpdir(), 'work'))
  runtime.install()
  runtime.remember(store.upsertBinding({ requestId: 'earlier', sessionId, taskId: task.task_id, origin: 'human' }))
  side.session.append('agent/inbox/spliced', { target: 'next-turn', start: 0, inserted: [message] })
  side.session.append('turn/start', { turn: 2 })
  for (const messages of [[message], []]) {
    const result = await ctx.waterfall('agent/pre-step', {
      agent: side, messages, turn: 2, step: messages.length ? 1 : 2, signal: new AbortController().signal,
    } as never, async () => ({ kind: 'enter' as const, messages }))
    expect(result.messages).toEqual(messages)
    expect(runtime.bindingOf(sessionId)).toBeUndefined()
  }
  expect(set).toHaveBeenCalledOnce()
  side.session.append('turn/end', { turn: 2, reason: { kind: 'completed' } })
  expect(runtime.bindingOf(sessionId)?.request_id).toBe('earlier')
  expect(store.focusTaskId()).toBe(task.task_id)
})

it.each([
  ['每天早上 8 点提醒我进行打卡', '该打卡了。'],
  ['在主聊中提醒我打卡', '该打卡了。'],
  ['请提醒我喝水', '该喝水了。'],
  ['提醒我下午开会', '提醒你，下午开会。'],
  ['提醒我：别忘了带门卡', '别忘了带门卡。'],
])('delivers the scheduled instruction instead of a generic receipt: %s', async (prompt, expected) => {
  const { history, queue, main, side, message, install, ctx } = await fixture(prompt)
  // Production host plugins append context after downstream pre-step listeners return.
  ctx.on('agent/pre-step', async (_, next) => {
    const decision = await next()
    if (decision.kind !== 'enter') return decision
    const clock = createUserMessage({ source: { kind: 'time-context' } as never, content: [{ type: 'text', text: '09:00' }] })
    return { ...decision, messages: [...decision.messages, clock] }
  }, { prepend: true })
  install()
  side.followup(message)
  await side.whenIdle()
  expect(side.session.snapshotEvents().some(e => e.type === 'request/header')).toBe(false)
  expect(side.session.snapshotEvents().find(e => e.type === 'turn/end')?.data.reason.kind).toBe('completed')
  expect(history).toHaveBeenCalledOnce()
  await vi.waitFor(() => expect(main.inbox.nextStep).toHaveLength(1))
  expect(main.inbox.nextStep[0]?.content).toEqual([{ type: 'text', text: expected }])
  expect(queue.pending()).toEqual([])
})

it.each(['如果下雨，提醒我带伞', '查完天气后提醒我带伞', '提醒我打卡，然后整理出勤记录', '不要提醒我打卡', '检查打卡是否成功', '提醒我打卡了吗？', '在主聊中提醒小王打卡'])('does not bypass work or infer an instruction from %s', prompt => {
  expect(reminderText(prompt)).toBeUndefined()
})

it('keeps the distinct actions in a recurring batch and defers mixed work to the model', () => {
  expect(reminderBatch(['提醒我打卡', '提醒我喝水'])).toBe('该打卡了。\n\n该喝水了。')
  expect(reminderBatch(['提醒我打卡', '查天气'])).toBeUndefined()
})

it('does not add a receipt to an already visible main chat reply', async () => {
  const { main, task, message, install, queue, resolveAgent } = await fixture()
  task.lastDelivery.targetSessionId = main.session.id
  install()
  main.session.append('agent/inbox/spliced', { target: 'next-turn', start: 0, inserted: [message] })
  main.session.append('turn/start', { turn: 1 })
  main.session.append('user/message', message, { surfaceOp: 'append' })
  main.session.append('assistant/message', { message: { id: 'reply', role: 'assistant', content: [{ type: 'text', text: '这是你的日报。' }] } } as never, { surfaceOp: 'append' })
  main.session.append('turn/end', { turn: 1, reason: { kind: 'completed' } })
  expect(queue.pending()).toEqual([])
  expect(resolveAgent).not.toHaveBeenCalled()
})

it('keeps managed reminders local, routes to the chosen chat and records a durable delivery', async () => {
  const { db, ctx, store, queue, side, main, task, message } = await fixture('提醒我喝水')
  const plans = new SchedulePlans(db, store)
  plans.save(task.id, planFor({ action: 'create', mode: 'reminder', destination: 'origin' }, main.session.id, side.session.id))
  const resolveAgent = vi.fn(async (id: string) => id === side.session.id ? side : main)
  const manager = new ScheduleManager(ctx, plans, store, { resolveAgent } as never, () => main.session.id, {} as never, vi.fn())
  installScheduleDelivery(ctx, store, queue, { resolveAgent }, () => main.session.id, manager)
  side.followup(message)
  await side.whenIdle()
  await vi.waitFor(() => expect(plans.history(task.id)[0]?.status).toBe('delivered'))
  expect(side.session.snapshotEvents().some(e => e.type === 'request/header')).toBe(false)
  expect(main.inbox.nextStep).toHaveLength(0)
  expect(side.inbox.nextStep[0]?.content).toEqual([{ type: 'text', text: '该喝水了。' }])
  expect(queue.pending()).toEqual([])
})

it('retains silent results even if provider setup failed before inference', async () => {
  const { ctx, db, store, queue, main, side, task, start, finish, resolveAgent } = await fixture('汇总工作日报')
  const plans = new SchedulePlans(db, store)
  plans.save(task.id, planFor({ action: 'create', mode: 'report', destination: 'silent' }, main.session.id, side.session.id))
  const manager = new ScheduleManager(ctx, plans, store, {} as never, () => main.session.id, {} as never, vi.fn())
  installScheduleDelivery(ctx, store, queue, { resolveAgent }, () => main.session.id, manager)
  start()
  finish(true)
  await vi.waitFor(() => expect(plans.history(task.id)[0]?.status).toBe('failed'))
  expect(main.inbox.nextStep).toHaveLength(0)
  expect(queue.pending()).toEqual([])
  expect(resolveAgent).not.toHaveBeenCalled()
})

it('separates reminder vs report and pins exact material identities without guessing', async () => {
  const { db, store, main, side } = await fixture()
  const plans = new SchedulePlans(db, store)
  const plan = (prompt: string) => planFor({ action: 'create', prompt }, main.session.id, side.session.id)
  expect(plan('提醒我写日报')).toMatchObject({ mode: 'reminder', scope: 'independent' })
  expect(plan('汇总今天的工作生成日报，附 Excel')).toMatchObject({ mode: 'report', scope: 'work', format: 'xlsx', destination: 'main' })
  expect(plan('监控异常，有变化才提醒')).toMatchObject({ mode: 'monitor' })
  const p = { ...plan('汇总工作'), scope: 'task' as const, reference: '练习' }
  expect(() => plans.resolve(p)).toThrow()
  const first = store.createTask({ title: '练习', objective: '一', sessionId: side.session.id, complex: false })
  expect(plans.resolve(p).id).toBe(first.task_id)
  store.createTask({ title: '练习', objective: '二', sessionId: main.session.id, complex: false })
  expect(() => plans.resolve(p)).toThrow()
  expect(plans.resolve({ ...p, reference: first.task_id }).id).toBe(first.task_id)
  expect(plans.resolve({ ...p, scope: 'work' }).data).toHaveLength(2)
})

it('reopens the exact result and attachment once, then clears pending delivery on delete', async () => {
  const { db, store, queue, path } = await fixture()
  const plans = new SchedulePlans(db, store)
  plans.save('s', planFor({ action: 'create', mode: 'report' }, 'main', 'main'))
  const run = { id: 'one', status: 'pending', time: new Date().toISOString(), body: '## 日报', file: { name: '日报.md', fileId: 'f', versionId: 'v' } }
  expect(plans.record('s', 'main', run)).toBe(true)
  expect(plans.record('s', 'main', run)).toBe(false)
  queue.enqueue('main', 'worker', 'one', true, run.body)
  const saved = await openWorkDatabase(path)
  try {
    const persisted = new SchedulePlans(saved, new WorkStore(saved))
    expect(persisted.history('s')).toEqual([run])
    expect(persisted.delivery('one')?.destination).toBe('main')
    persisted.remove('s')
    expect(plans.get('s')).toBeUndefined()
    expect(plans.history('s')).toEqual([])
    expect(queue.pending()).toEqual([])
  } finally { saved.close() }
})
