import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, onTestFinished } from 'vitest'
import { SessionId } from '@deepseek-ai/dsh-session'
import { GoalStore, type GoalSuggestionInput } from '../../service/goal/store.ts'
import { openWorkDatabase } from '../../service/work/schema.ts'
import { WorkStore } from '../../service/work/store.ts'

const main = SessionId('main'), side = SessionId('side')
const base = { title: '整理资料', objective: '形成一份可交付的资料清单', complexity: 'simple' } as const
async function fixture() {
  const dir = mkdtempSync(join(tmpdir(), 'goal-match-'))
  const path = join(dir, 'work.sqlite')
  let db = await openWorkDatabase(path)
  onTestFinished(() => { db.close(); rmSync(dir, { recursive: true, force: true }) })
  const work = new WorkStore(db)
  const goals = new GoalStore(db, work)
  const { goalId } = goals.create({ title: '目标' })
  work.addSideSession(main, 'topic', side)
  const task = (overrides: Partial<Parameters<WorkStore['createTask']>[0]> = {}) =>
    work.createTask({ ...base, awaitingStart: true, complex: false, sessionId: side, ...overrides })
  let seq = 0
  const propose = (overrides: Partial<GoalSuggestionInput> = {}) => {
    const { generationId } = goals.startGeneration(goalId, main, String(seq++))
    goals.completeGeneration(generationId, [{ ...base, ...overrides }])
    const read = (store = goals) => store.suggestions(goalId, main).suggestions.find(s => s.generationId === generationId)!
    const suggestion = read()
    const request = { sessionId: main, expectedRevision: 1, suggestionId: suggestion.suggestionId, decisionToken: suggestion.decision!.token }
    return { decision: suggestion.decision!, request, read }
  }
  const reopen = async () => {
    db.close()
    db = await openWorkDatabase(path)
    return new GoalStore(db, new WorkStore(db))
  }
  return { db, work, goals, goalId, task, propose, reopen }
}

it('finds an unlinked side-chat item beyond the first page and reuses it without duplicate links or starts', async () => {
  const { work, goals, task, propose } = await fixture()
  const target = task()
  for (let i = 0; i < 53; ++i) task({ title: 'Other ' + i, objective: 'Other' })
  const { request, decision } = propose({ objective: base.objective + '。' })
  expect(decision.kind).toBe('link')
  const first = goals.accept(request)
  expect(first.task).toMatchObject({ taskId: target.task_id, status: 'awaiting_start', executions: [] })
  expect(goals.accept(request).disposition).toBe('linked')
  const repeat = propose()
  expect(repeat.decision.kind).toBe('reuse')
  expect(goals.accept(repeat.request).task.taskId).toBe(target.task_id)
  expect(work.events(0).filter(e => e.type === 'goal.task_linked')).toHaveLength(1)
  expect(work.tasks()).toHaveLength(54)
})

it('keeps model hints through a restart and applies only one extra requirement', async () => {
  const { goalId, task, propose, reopen } = await fixture()
  const target = task({ goalId, complex: true })
  const { request, read } = propose({ title: '增加核对步骤', objective: '另附一份核对记录',
    matchTaskId: target.task_id, matchKind: 'supplement' })
  const restarted = await reopen()
  expect(read(restarted).decision?.kind).toBe('supplement')
  expect(restarted.accept(request).disposition).toBe('supplemented')
  const repeat = restarted.accept(request)
  expect(repeat.task).toMatchObject({ taskId: target.task_id, objective: base.objective,
    requirements: [{ text: '另附一份核对记录' }], plans: [], executions: [], status: 'awaiting_start' })
  expect(read(restarted).decision).toBeUndefined()
})

it('asks for a choice on competing or uncertain matches, allowing an explicit link or separate work', async () => {
  const { goals, task, propose } = await fixture()
  const a = task({ objective: '整理其他内容' })
  expect(propose().decision.reason).toBe('checkScope')
  task()
  const choice = propose()
  expect(choice.decision).toMatchObject({ kind: 'choose', reason: 'ambiguous' })
  expect(() => goals.accept(choice.request)).toThrow(/clarify/)
  expect(goals.accept({ ...choice.request, linkTaskId: a.task_id }).task.taskId).toBe(a.task_id)
  const another = propose({ complexity: 'complex' })
  expect(goals.accept({ ...another.request, forceCreate: true })).toMatchObject({
    disposition: 'created', task: { complexity: 'complex', status: 'awaiting_start', plans: [], executions: [] },
  })
})

it('rejects stale previews when another action creates or closes work, including a manual override', async () => {
  const { goals, work, task, propose } = await fixture()
  const initial = propose()
  expect(initial.decision.kind).toBe('create')
  const target = task()
  expect(() => goals.accept(initial.request)).toThrow(/work changed/)
  const second = propose()
  work.updateTask(target.task_id, { status: 'confirmed' })
  expect(() => goals.accept(second.request)).toThrow(/work changed/)
  expect(() => goals.accept({ ...initial.request, linkTaskId: target.task_id })).toThrow(/no longer available/)
  expect(work.tasks()).toHaveLength(1)
})

it('excludes closed, foreign and other-goal work even when suggested by ID', async () => {
  const { goals, goalId, work, task, propose } = await fixture()
  const foreign = task({ sessionId: 'private' })
  const other = task({ goalId: goals.create({ title: 'Other' }).goalId })
  const closed = task()
  work.updateTask(closed.task_id, { status: 'cancelled' })
  for (const row of [foreign, other, closed]) {
    const { decision, request } = propose({ matchTaskId: row.task_id, matchKind: 'same' })
    expect(decision).toMatchObject({ kind: 'create', candidates: [] })
    expect(() => goals.accept({ ...request, linkTaskId: row.task_id })).toThrow()
    expect(() => goals.accept({ ...request, sessionId: SessionId('private') })).toThrow()
    expect(goals.suggestions(goalId, 'private').suggestions).toEqual([])
  }
})

it('does not steer running work, lower the planning threshold, or treat a semantic alias as new', async () => {
  const { goals, work, task, goalId, propose } = await fixture()
  const target = task({ goalId })
  const hint = { title: '归档', objective: '归集文档目录', matchTaskId: target.task_id } as const
  expect(propose({ ...hint, matchKind: 'same' }).decision.kind).toBe('reuse')
  expect(propose({ ...hint, complexity: 'complex', matchKind: 'supplement' }).decision.kind).toBe('choose')
  work.updateTask(target.task_id, { status: 'running' })
  const current = propose({ ...hint, matchKind: 'supplement' })
  expect(current.decision.kind).toBe('choose')
  expect(() => goals.accept(current.request)).toThrow()
  expect(work.requirements(target.task_id)).toHaveLength(0)
})

it('migrates proposals without model hints and preserves accepted work when an older DB reopens', async () => {
  const { db, goals, task, propose, reopen } = await fixture()
  const target = task()
  const saved = propose()
  goals.accept(saved.request)
  const pending = propose()
  db.exec('ALTER TABLE athena_goal_suggestions DROP COLUMN match_kind')
  db.exec('ALTER TABLE athena_goal_suggestions DROP COLUMN match_task_id')
  const migrated = await reopen()
  expect(saved.read(migrated)).toMatchObject({ status: 'accepted', taskId: target.task_id })
  expect(pending.read(migrated).decision?.kind).toBe('reuse')
  expect(migrated.accept(pending.request).task.taskId).toBe(target.task_id)
})

it('links and supplements an explicit extension once across separate batches, even without model hints', async () => {
  const { goals, task: create, work, propose, goalId } = await fixture()
  const task = create()
  for (let i = 0; i < 2; i++) {
    const next = propose({ objective: base.objective + '，并补充负责人信息' })
    expect(next.decision.kind).toBe('supplement')
    expect(goals.accept(next.request).task.taskId).toBe(task.task_id)
  }
  expect(work.task(task.task_id)?.objective).toBe(base.objective)
  expect(work.requirements(task.task_id)).toHaveLength(1)
  expect(work.task(task.task_id)?.goal_id).toBe(goalId)
})
