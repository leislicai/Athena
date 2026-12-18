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
import { MockAdapter } from '../../../core/agent-loop/tests/mock-adapter.ts'
import { openWorkDatabase } from '../../service/work/schema.ts'
import { WorkStore } from '../../service/work/store.ts'
import { GoalStore } from '../../service/goal/store.ts'
import { LibraryStore } from '../../service/library/store.ts'
import { SchedulePlans, planFor } from '../../service/work/schedule-plans.ts'
import { ScheduleManager } from '../../adapters/dsh/host/work/schedule-manager.ts'
import { deleteSideChat } from '../../adapters/dsh/host/work/side-chat.ts'
import { TranslationRuntime } from '../../adapters/dsh/host/translation/runtime.ts'
import { WorkRuntime } from '../../adapters/dsh/host/work/runtime.ts'

async function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'athena-side-delete-'))
  const path = join(root, 'test.sqlite')
  const db = await openWorkDatabase(path)
  const ctx = new Context()
  onTestFinished(async () => {
    await ctx.fiber.dispose()
    if (db.isOpen) db.close()
    rmSync(root, { recursive: true, force: true })
  })
  const store = new WorkStore(db)
  const library = new LibraryStore(db, join(root, 'files'), store)
  const goals = new GoalStore(db, store)
  const plans = new SchedulePlans(db, store)
  store.addSideSession('main', 'a', 'side')
  store.nameSideChat('side', '原旁聊')
  const runtime = new WorkRuntime(ctx, store, goals, undefined, undefined, undefined, undefined, join(root, 'works'))
  const currentMain = () => 'main'
  const schedules = new ScheduleManager(ctx, plans, store, runtime, currentMain, library, async () => { throw Error() })
  const sessionId = SessionId('side')
  const host = {
    currentMain, schedules,
    activity: () => ctx.waterfall('workspace/session-activity', { sessionId }, () => Promise.resolve([])),
    stop: vi.fn(async () => { await ctx.parallel('workspace/session-stop', { sessionId }) })
  }
  const preview = async () => (await deleteSideChat(store, 'main', { id: 'a', action: 'previewDelete' }, host)).impact!
  const remove = (revision: string) => deleteSideChat(store, 'main', { id: 'a', action: 'delete', revision }, host)
  const create = (sessionId = 'side') => store.createTask({ title: '工作', objective: '整理', sessionId, complex: false })
  return { db, root, path, store, ctx, runtime, library, goals, sessionId, host, create, preview, remove, plans }
}

it('archives an unreviewed deliverable and preserves history and file contents across restart', async () => {
  const { db, root, path, store, library, preview, remove, create } = await fixture()
  const task = create()
  const taskId = task.task_id
  const executionId = store.startExecution({ taskId, sessionId: 'side' }).execution_id
  store.setFocus(taskId)
  const file = join(root, 'result.md')
  writeFileSync(file, '原始成果')
  const doc = await library.importFile(file)
  const fileId = doc.file.fileId, versionId = doc.version.versionId
  const artifactId = store.registerArtifact({ executionId, taskId, fileId, versionId, kind: 'deliverable', description: '文档' })
  store.finalizeResult(executionId, { messageSeq: 7, report: { status: 'done', summary: '初稿', artifactVersions: [{ artifactId, versionId }] } })
  const impact = await preview()
  expect(impact).toMatchObject({ active: 0, pending: 1, files: 1, reports: 0 })
  expect(store.today().groups.needsYou).toHaveLength(1)
  expect(await remove(impact.revision)).toEqual({ changed: true })
  expect(store.focusTaskId()).toBeUndefined()
  expect(store.conversation('side')).toMatchObject({ tasks: [], bindings: [], results: [] })
  expect(() => store.approveResult(taskId, executionId)).toThrow()
  expect(() => store.startExecution({ taskId, sessionId: 'main' })).toThrow()
  expect(() => store.finalizeResult(executionId, { messageSeq: 8, report: { status: 'done', summary: '晚到' } })).toThrow()
  db.close()
  const reopened = await openWorkDatabase(path)
  try {
    const next = new WorkStore(reopened)
    next.recoverInterrupted()
    expect(next.today()).toMatchObject({ groups: { needsYou: [], active: [], needsResume: [], needsMaterials: [] }, unreadResultSeq: 0 })
    const past = next.queryTasks('all', 20, undefined, undefined, 'main', { history: true }).rows
    expect(past).toHaveLength(1)
    const detail = next.detail(past[0]!)
    expect(detail).toMatchObject({ sourceDeleted: true, status: 'cancelled', results: [{ report: { summary: '初稿' } }] })
    expect(detail.results[0]?.accepted).toBeUndefined()
    expect(next.taskArtifactRecords(taskId).rows[0]).toMatchObject({ file_id: fileId, version_id: versionId })
    const files = new LibraryStore(reopened, join(root, 'files'), next)
    expect((await files.readAllContent(fileId, versionId)).content).toContain('原始成果')
    expect(next.events(0).filter(e => e.type === 'task.cancelled')).toHaveLength(1)
  } finally { reopened.close() }
})

it('rejects a stale confirmation, protects a shared continuation and never treats a mere mention as a handoff', async () => {
  const { store, host, create, preview, remove } = await fixture()
  const initial = await preview()
  const only = create()
  store.beginDiscussion('main', 'ask')
  store.discussTask('main', 'ask', only)
  const plan = store.createPlan(only.task_id, '计划', [{title: '核对'}])
  store.addSideSession('main', 'b', 'other')
  store.nameSideChat('other', '接手旁聊')
  const shared = create()
  store.atomic(() => store.translation.ledger.admit({ session: 'side', owner: 'side', task: shared.task_id,
    request: 'limit', origin: 'chat', text: '只读' }))
  const other = store.startExecution({ taskId: shared.task_id, sessionId: 'other' })
  const unrelated = create('main')
  const stale = await remove(initial.revision)
  expect(stale).toMatchObject({ changed: false, reason: 'changed', impact: { shared: 1, pending: 1 } })
  expect(host.stop).not.toHaveBeenCalled()
  expect(store.isDeletedChat('side')).toBe(false)
  expect(await remove(stale.impact!.revision)).toEqual({ changed: true })
  expect(store.task(only.task_id)?.status).toBe('cancelled')
  expect(() => store.approvePlan(plan.plan_id, plan.version)).toThrow()
  expect(store.execution(other.execution_id)?.status).toBe('running')
  expect(store.summary(store.task(shared.task_id)!)).toMatchObject({ sourceDeleted: true, continuationSideId: 'b' })
  expect(store.deliverySession(shared)).toBe('other')
  const owner = store.instructionSession('other', shared.task_id)
  expect(store.translation.intent(owner, shared.task_id)?.active.noCode).toMatchObject({ quote: '只读', requestId: 'limit' })
  const binding = store.upsertBinding({ sessionId: 'other', requestId: 'next', taskId: shared.task_id, origin: 'human' })
  const guard = new TranslationRuntime(store)
  expect(guard.guard(binding, 'write', {})).toContain('用户限制')
  expect(guard.guard(binding, 'read', {})).toBeUndefined()
  expect(store.translation.ledger.pending('side', 'limit')).toBe(false)
  expect(store.task(unrelated.task_id)?.status).toBe('running')
  expect(host.stop).not.toHaveBeenCalled()
})

it('keeps accepted work, a long-term goal and an unrelated unread result intact', async () => {
  const { store, goals, create, preview, remove } = await fixture()
  const goal = goals.create({ title: '长期目标', expectedOutcome: '交付' })
  const task = store.createTask({ title: '已完成', objective: '交付', sessionId: 'side', complex: false, goalId: goal.goalId })
  for (const item of [task, create('main')]) {
    const id = store.startExecution({ taskId: item.task_id, sessionId: item.session_id }).execution_id
    store.finalizeResult(id, { messageSeq: 1, report: { status: 'done', summary: '说明' } })
    if (item === task) store.approveResult(task.task_id, id)
  }
  const unread = store.today().unreadResultSeq
  expect(await remove((await preview()).revision)).toEqual({ changed: true })
  expect(store.today().unreadResultSeq).toBe(unread)
  expect(store.today().groups.needsYou).toHaveLength(1)
  expect(store.detail(store.task(task.task_id)!)).toMatchObject({ goalId: goal.goalId, status: 'confirmed', results: [{ accepted: true }] })
})

it('keeps a failed stop retryable, blocks concurrent admission and never repeats a successful cancellation', async () => {
  const { store, host, create, preview, remove } = await fixture()
  const task = create()
  store.startExecution({ taskId: task.task_id, sessionId: 'side' })
  const { revision } = await preview()
  host.stop.mockImplementationOnce(async () => {
    expect(store.inTransaction()).toBe(false)
    expect(() => create()).toThrow()
    expect(await remove(revision)).toMatchObject({ changed: false, reason: 'busy' })
    checked = true
    throw Error('stop failed')
  })
  let checked = false
  expect(await remove(revision)).toMatchObject({ changed: false, reason: 'stop_failed' })
  expect(checked).toBe(true)
  expect(store.chatUnavailable('side')).toBe(false)
  expect(store.task(task.task_id)?.status).toBe('running')
  expect(await remove(revision)).toEqual({ changed: true })
  expect(await remove(revision)).toEqual({ changed: true })
  expect(host.stop).toHaveBeenCalledTimes(2)
  expect(store.events(0).filter(e => e.type === 'task.cancelled')).toHaveLength(1)
})

it('pauses dependent reminders while independent schedules keep their original destination and history', async () => {
  const { ctx, preview, remove, plans } = await fixture()
  const entries = ['independent', 'origin', 'chat'].map(id => ({ id, status: 'active', target: { kind: 'new' } }))
  const edit = vi.fn(async ({ id }: { id: string }) => {
    const row = entries.find(t => t.id === id)!
    row.status = 'paused'
    return row
  })
  ctx.provide('schedule' as never, { catalog: async () => entries, edit } as never)
  for (const { id } of entries) plans.save(id, planFor({ action: 'create', prompt: '定时执行',
    scope: id === 'chat' ? 'chat' : 'independent', destination: id === 'origin' ? 'origin' : 'main' }, 'main', 'side'))
  const impact = await preview()
  expect(impact).toMatchObject({ keepSchedules: 1, pauseSchedules: 2 })
  expect(edit).not.toHaveBeenCalled()
  expect(await remove(impact.revision)).toEqual({ changed: true })
  expect(entries.find(t => t.id === 'independent')?.status).toBe('active')
  expect(plans.get('independent')).toMatchObject({ origin: 'main', destination: 'main', scope: 'independent' })
  expect(edit).toHaveBeenCalledTimes(2)
})

it('reconciles pre-upgrade deleted chats once and leaves archived work active', async () => {
  const { db, store, create } = await fixture()
  const orphan = create()
  store.addSideSession('main', 'b', 'archive')
  const kept = create('archive')
  store.changeSideChat('main', { id: 'b', action: 'archive' })
  db.prepare("INSERT INTO athena_side_state VALUES ('side','deleted')").run()
  store.recoverInterrupted()
  store.recoverInterrupted()
  expect(store.task(orphan.task_id)?.status).toBe('cancelled')
  expect(store.task(kept.task_id)?.status).toBe('running')
  expect(store.events(0).filter(e => e.type === 'task.cancelled')).toHaveLength(1)
})

it('waits for a real DSH turn to stop before removing its side chat', async () => {
  const { ctx, runtime, sessionId, store, preview, remove, host } = await fixture()
  await ctx.plugin(LlmRuntime)
  await ctx.plugin(SessionStore)
  await ctx.plugin(SessionProjections)
  await ctx.plugin(SystemPrompt)
  await ctx.plugin(Tools)
  await ctx.plugin(NativeToolExecutor)
  await ctx.plugin(AgentRegistry)
  await ctx.plugin(AgentLoop, { agents: [] })
  ctx.provide('workingDirectory' as never, { set: async () => {} } as never)
  runtime.install()
  const adapter = new MockAdapter(['hang-slow'])
  ctx.llm.registerAdapter(['mock'], adapter)
  const agent = await ctx.agentLoop.create(sessionId, { provider: 'mock', model: 'mock' })
  agent.followup(createUserMessage({ source: { kind: 'user', rpcId: 'test-turn' }, content: [{ type: 'text', text: '你好' }] }))
  await vi.waitFor(() => expect(adapter.requests).toHaveLength(1))
  const impact = await preview()
  expect(impact.processing).toBe(true)
  expect(await remove(impact.revision)).toEqual({ changed: true })
  expect(host.stop).toHaveBeenCalledOnce()
  expect(agent.status).toBe('idle')
  expect(store.isDeletedChat(sessionId)).toBe(true)
  expect(await host.activity()).toEqual([])
})


it('rolls back all work transitions and notifications if the final delete cannot commit', async () => {
  const { db, create, store, remove, preview } = await fixture()
  const first = create()
  const second = create()
  const observed = vi.fn()
  store.onEvent(observed)
  db.exec("CREATE TRIGGER reject_close BEFORE INSERT ON athena_side_state BEGIN SELECT RAISE(ABORT, 'test'); END")
  expect(await remove((await preview()).revision)).toMatchObject({ changed: false, reason: 'stop_failed' })
  expect(store.chatUnavailable('side')).toBe(false)
  expect(store.today().groups.active.map(row => row.taskId).sort()).toEqual([first.task_id, second.task_id].sort())
  expect(observed).not.toHaveBeenCalled()
  db.exec('DROP TRIGGER reject_close')
  expect(await remove((await preview()).revision)).toEqual({ changed: true })
  expect(store.today().groups.active).toEqual([])
})
