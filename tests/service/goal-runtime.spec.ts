import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import { afterEach, describe, expect, it } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type { Session } from '@deepseek-ai/dsh-session'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import type { DatabaseSync } from 'node:sqlite'
import { openWorkDatabase } from '../../service/work/schema.ts'
import { LibraryStore } from '../../service/library/store.ts'
import { WorkStore } from '../../service/work/store.ts'
import { GoalStore } from '../../service/goal/store.ts'
import { GoalRuntime } from '../../adapters/dsh/host/goal/runtime.ts'
import { WorkRuntime } from '../../adapters/dsh/host/work/runtime.ts'
import { installWorkTools } from '../../adapters/dsh/host/work/tools.ts'
import { goalMessage } from '../../adapters/dsh/host/goal/message.ts'

interface RegisteredTool {
  readonly name: string
  execute(args: Record<string, unknown>, exec: { agent: Agent }): Promise<unknown>
}

const sessionId = 'athena-runtime-session' as SessionId

describe('Athena goal runtime routing', () => {
  let db: DatabaseSync | undefined
  let dispose: (() => void) | undefined
  let directory: string | undefined
  afterEach(() => {
    dispose?.(); dispose = undefined; db?.close(); db = undefined
    if (directory !== undefined) rmSync(directory, { recursive: true, force: true })
    directory = undefined
  })

  it('labels the reportable artifact id separately from the file digest in model-visible output', () => {
    type Receipt = { name: string; output: { render(args: object, value: object): { text: string }[] } }
    const tools: Receipt[] = []
    installWorkTools({ tools: { register: (tool: Receipt) => { tools.push(tool); return () => undefined } } } as unknown as Context,
      {} as WorkStore, {} as WorkRuntime, {} as LibraryStore)
    const registration = tools.find(tool => tool.name === 'athena_artifact_register')!
    const [block] = registration.output.render({}, {
      workspaceRelativePath: '03_成果/report.md', artifactId: 'artifact-A', sha256: 'a'.repeat(64),
    })
    expect(block?.text).toContain('artifactId=artifact-A')
    expect(block?.text).toContain('sha256=' + 'a'.repeat(64))
  })

  it('releases the stopped execution without interrupting a later turn or creating a result', async () => {
    db = await openWorkDatabase(':memory:')
    const work = new WorkStore(db)
    const ctx = new Context()
    await ctx.plugin(SystemPrompt)
    const runtime = new WorkRuntime(ctx, work, new GoalStore(db, work), undefined, undefined, undefined, undefined, tmpdir())
    dispose = runtime.install()
    const task = work.createTask({ title: 'Export', objective: 'Draft', complex: false, sessionId })
    work.updateTask(task.task_id, { status: 'running' })
    const run = work.startExecution({ taskId: task.task_id, sessionId })
    const session = { id: sessionId } as Session
    ctx.emit('session/event', session, { type: 'turn/start', seq: 21, data: { turn: 2 } } as never)
    runtime.remember(work.upsertBinding({ requestId: 'stop-test', sessionId, turnSeq: 21, taskId: task.task_id,
      executionId: run.execution_id, origin: 'human' }))
    const end = (turn: number): void => {
      ctx.emit('session/event', session, { type: 'turn/end', seq: 28, data: { turn, reason: { kind: 'aborted' } } } as never)
    }
    end(1)
    expect(work.runningExecution(sessionId)?.execution_id).toBe(run.execution_id)
    end(2)
    expect(work.runningExecution(sessionId)).toBeUndefined()
    expect(work.detail(work.task(task.task_id)!)).toMatchObject({ status: 'interrupted', results: [] })
    const seq = work.lastSeq
    end(2)
    expect(work.lastSeq).toBe(seq)
  })

  it('keeps taskless goal turns isolated, then binds a real start message and injects current goal work facts', async () => {
    db = await openWorkDatabase(':memory:')
    const work = new WorkStore(db)
    const goals = new GoalStore(db, work)
    const goal = goals.create({ title: 'Improve first run', expectedOutcome: 'New users finish setup', completionCondition: 'Users finish setup without help' })
    const task = work.createTask({ title: 'Study setup blockers', objective: 'Find the main setup blockers', complex: true,
      goalId: goal.goalId, sessionId, awaitingStart: true })
    work.setFocus(task.task_id)
    const session = { id: sessionId, header: { origin: 'user', cwd: tmpdir() } } as unknown as Session
    let captured: ReturnType<typeof goalMessage> | undefined
    const agent = { session, status: 'idle', followup(message: ReturnType<typeof goalMessage>) { captured = message } } as Agent
    const context = new Context().extend({ sessionController: { resolveAgent: async () => ({ agent }) } })
    await context.plugin(SystemPrompt)
    context.provide('workingDirectory' as never, { set: async () => undefined } as never)
    const goalRuntime = new GoalRuntime(context, goals, work)
    const disposeGoal = goalRuntime.install()
    directory = mkdtempSync(join(tmpdir(), 'athena-goal-runtime-'))
    const runtime = new WorkRuntime(context, work, goals, id => goalRuntime.isGoalTurn(id), undefined, undefined, undefined,
      join(directory, 'workspaces'))
    const disposeWork = runtime.install()
    dispose = () => { disposeWork(); disposeGoal() }

    const priorTask = work.createTask({ title: 'Earlier setup work', objective: 'Complete previous setup analysis', complex: false, sessionId })
    const priorExecution = work.startExecution({ taskId: priorTask.task_id, sessionId })
    work.setExecution(priorExecution.execution_id, { status: 'confirmed', last_seq: 14 })
    runtime.remember(work.upsertBinding({ requestId: 'prior-binding', sessionId, taskId: priorTask.task_id,
      executionId: priorExecution.execution_id, origin: 'plugin-continuation' }))
    const generation = await goalRuntime.suggest(goal.goalId, sessionId)
    expect(captured?.source).toMatchObject({ kind: 'plugin:athena-goal', generationId: generation.generationId })
    expect(captured?.content[0]).toMatchObject({ type: 'text', text: expect.stringContaining('不要复述工具名称、内部 ID') })
    expect(captured?.content[0]).toMatchObject({ type: 'text', text: expect.stringContaining(task.task_id) })
    expect(captured?.content[0]).toMatchObject({ type: 'text', text: expect.stringContaining('matchKind=supplement') })
    expect(JSON.stringify(captured?.content)).not.toContain(priorTask.task_id)
    const goalResult = await context.waterfall('agent/pre-step', {
      agent, messages: [captured!], turn: 1, step: 0, signal: new AbortController().signal,
    } as never, async () => ({ kind: 'enter' as const, messages: [captured!] }))
    expect(goalResult.messages).toEqual([captured])
    if (captured?.source?.kind !== 'plugin:athena-goal') throw new Error('Goal request was not captured')
    expect(work.binding(captured.source.requestId)).toBeUndefined()
    const eventCount = work.events(0).length
    context.emit('session/event', session, { type: 'tool/call', seq: 15, data: { name: 'athena_goal_suggestions' } } as never)
    expect(work.execution(priorExecution.execution_id)).toMatchObject({ last_seq: 14 })
    expect(work.events(0)).toHaveLength(eventCount)
    context.emit('session/event', session, { type: 'turn/end', seq: 16, data: {} } as never)
    expect(goalRuntime.isGoalTurn(sessionId)).toBe(false)

    const human = createUserMessage({ content: [{ type: 'text', text: 'Start planning this task.' }], source: { kind: 'user', rpcId: 'human-start-1' } })
    context.emit('session/event', session, { type: 'user/message', seq: 42, data: { source: { kind: 'user', rpcId: 'human-start-1' } } } as never)
    const humanResult = await context.waterfall('agent/pre-step', {
      agent, messages: [captured!, human], turn: 2, step: 0, signal: new AbortController().signal,
    } as never, async () => ({ kind: 'enter' as const, messages: [captured!, human] }))
    const binding = work.binding('human-start-1')
    expect(binding).toMatchObject({ task_id: task.task_id, user_seq: 42, origin: 'human' })
    const snapshot = humanResult.messages.find((message: ReturnType<typeof createUserMessage>) => message.source?.kind === 'plugin:athena-work')
    expect(snapshot?.content).toMatchObject([{ type: 'text', text: expect.stringContaining('Improve first run') }])
    const snapshotText = snapshot?.content[0]?.type === 'text' ? snapshot.content[0].text : ''
    expect(snapshotText).toContain('New users finish setup')
    expect(snapshotText).toContain('Users finish setup without help')
    expect(snapshotText).toContain(`revision ${String(goal.revision)}`)
    expect(snapshotText).toContain('复杂工作，先提交 athena_work_plan')

    const registered: unknown[] = []
    const toolContext = { tools: { register: (tool: unknown) => { registered.push(tool); return () => undefined } } } as unknown as Context
    installWorkTools(toolContext, work, runtime, new LibraryStore(db, join(directory, 'managed')))
    const start = registered.find(value => (value as { name?: string }).name === 'athena_work_start') as RegisteredTool
    await start.execute({ title: task.title, objective: task.objective, complex: true }, { agent })
    expect(work.tasks(sessionId).map(row => row.task_id)).toContain(task.task_id)
    expect(work.tasks(sessionId)).toHaveLength(2)
    const planTool = registered.find(value => (value as { name?: string }).name === 'athena_work_plan') as RegisteredTool
    await planTool.execute({ summary: 'Study the blockers', steps: [{ title: 'Interview new users' }] }, { agent })
    const detail = work.detail(work.task(task.task_id)!)
    expect(detail).toMatchObject({ taskId: task.task_id, status: 'plan_pending', group: 'needs_you' })
    expect(detail.plan?.sourceUserSeq).toBe(42)
  })

  it('requires an idle Agent and keeps generation isolation active until turn end after the batch is ready', async () => {
    db = await openWorkDatabase(':memory:')
    const eventContext = new Context()
    const work = new WorkStore(db)
    const goals = new GoalStore(db, work)
    const goal = goals.create({ title: 'Improve first run' })
    let status: 'idle' | 'running' = 'running'
    let captured: ReturnType<typeof goalMessage> | undefined
    const session = { id: sessionId, header: { origin: 'user', cwd: tmpdir() } } as unknown as Session
    const agent = {
      session,
      get status() { return status },
      followup(message: ReturnType<typeof goalMessage>) { captured = message },
    } as Agent
    const context = eventContext.extend({ sessionController: { resolveAgent: async () => ({ agent }) } })
    const runtime = new GoalRuntime(context, goals, work)
    dispose = runtime.install()
    await expect(runtime.suggest(goal.goalId, sessionId)).rejects.toThrow(/busy/)
    expect(goals.suggestions(goal.goalId).generations).toEqual([])
    status = 'idle'
    const result = await runtime.suggest(goal.goalId, sessionId)
    expect(result.status).toBe('generating')
    expect(captured?.source).toMatchObject({ kind: 'plugin:athena-goal', generationId: result.generationId, goalId: goal.goalId })
    expect(runtime.isGoalTurn(sessionId)).toBe(true)
    const saved = runtime.submit(sessionId, result.generationId, [])
    expect(saved).toEqual({ saved: true, count: 0 })
    expect(runtime.isGoalTurn(sessionId)).toBe(true)
    eventContext.emit('session/event', session, { type: 'turn/end', seq: 1, data: {} } as never)
    expect(runtime.isGoalTurn(sessionId)).toBe(false)
    expect(goals.suggestions(goal.goalId).generations[0]?.status).toBe('ready')
  })

  it('starts a simple accepted task only after a real user message and reuses its task id', async () => {
    db = await openWorkDatabase(':memory:')
    const context = new Context()
    await context.plugin(SystemPrompt)
    context.provide('workingDirectory' as never, { set: async () => undefined } as never)
    const work = new WorkStore(db)
    const goals = new GoalStore(db, work)
    const goal = goals.create({ title: 'Improve first run' })
    const generation = goals.startGeneration(goal.goalId, sessionId, 'request-simple')
    goals.completeGeneration(generation.generationId, [{ complexity: 'simple', title: 'Clarify setup copy', objective: 'Rewrite the setup helper text.' }])
    const suggestion = goals.suggestions(goal.goalId).suggestions[0]!
    const accepted = goals.accept({ suggestionId: suggestion.suggestionId, expectedRevision: goal.revision, sessionId })
    work.setFocus(accepted.task.taskId)
    directory = mkdtempSync(join(tmpdir(), 'athena-goal-runtime-'))
    const runtime = new WorkRuntime(context, work, goals, undefined, undefined, undefined, undefined, join(directory, 'workspaces'))
    dispose = runtime.install()
    const session = { id: sessionId, header: { origin: 'user', cwd: tmpdir() } } as unknown as Session
    const agent = { session } as Agent
    const human = createUserMessage({ content: [{ type: 'text', text: 'Start this task.' }], source: { kind: 'user', rpcId: 'human-simple' } })
    context.emit('session/event', session, { type: 'user/message', seq: 73, data: { source: { kind: 'user', rpcId: 'human-simple' } } } as never)
    await context.waterfall('agent/pre-step', { agent, messages: [human], turn: 1, step: 0,
      signal: new AbortController().signal } as never, async () => ({ kind: 'enter' as const, messages: [human] }))
    const registered: unknown[] = []
    installWorkTools({ tools: { register: (tool: unknown) => { registered.push(tool); return () => undefined } } } as unknown as Context,
      work, runtime, new LibraryStore(db, join(directory, 'managed')))
    const start = registered.find(value => (value as { name?: string }).name === 'athena_work_start') as RegisteredTool
    await start.execute({ title: accepted.task.title, objective: accepted.task.objective, complex: false }, { agent })
    const detail = work.detail(work.task(accepted.task.taskId)!)
    expect(work.tasks(sessionId)).toHaveLength(1)
    expect(detail).toMatchObject({ status: 'running', complexity: 'simple', goalId: goal.goalId })
    expect(detail.execution).toMatchObject({ taskId: accepted.task.taskId, status: 'running', anchorUserSeq: 73 })
  })
})
