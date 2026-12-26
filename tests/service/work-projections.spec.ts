import { expect, it, onTestFinished, vi } from 'vitest'
import { openWorkDatabase } from '../../service/work/schema.ts'
import { WorkStore } from '../../service/work/store.ts'

async function setup() {
  const db = await openWorkDatabase(':memory:')
  onTestFinished(() => db.close())
  const store = new WorkStore(db)
  const create = (title: string, sessionId = 'main') =>
    store.createTask({ title, sessionId, objective: title, complex: false, originUserSeq: 7 }).task_id
  return { db, store, create }
}

it('loads all plan steps in one query and keeps the current version separate from the latest approval', async () => {
  const { db, store, create } = await setup()
  const taskId = create('Many plans')
  const approved = store.createPlan(taskId, 'First', [{ stepId: 'a', title: 'First step' }], 1)
  store.approvePlan(approved.plan_id, 1)
  let proposal = store.createPlan(taskId, 'Next', [{ stepId: 'a', title: 'Second step' }], 2)
  const prepare = vi.spyOn(db, 'prepare')
  function read() {
    prepare.mockClear()
    const detail = store.detail(store.task(taskId)!)
    return { detail, count: prepare.mock.calls.length }
  }
  try {
    const before = read()
    const loadHistory = vi.spyOn(store, 'plans')
    for (let i = 3; i <= 30; i++) {
      proposal = store.revisePlan(proposal.plan_id, proposal.version, 'Plan ' + i,
        [{ stepId: 'z', title: 'First ' + i }, { stepId: 'a', title: 'Last ' + i }])
    }
    expect(loadHistory).not.toHaveBeenCalled()
    loadHistory.mockRestore()
    const { detail, count } = read()
    expect(count).toBe(before.count)
    expect(detail.plans).toHaveLength(30)
    expect(detail.plan).toEqual(detail.plans[0])
    expect(detail.plan?.steps.map(step => step.title)).toEqual(['First 30', 'Last 30'])
    expect(detail.plans.at(-1)?.steps[0]?.title).toBe('First step')
    expect(store.taskPlan(taskId)).toEqual(proposal)
    expect(store.taskPlan(taskId, 1)?.plan_id).toBe(approved.plan_id)
    expect(store.taskPlan(taskId, 31)).toBeUndefined()
    expect(store.taskPlan(taskId, 1.5)).toBeUndefined()
    expect(store.taskPlan(create('Unrelated'), 1)).toBeUndefined()
  } finally { prepare.mockRestore() }
})

it('looks up replaced instructions once, within their original task and session', async () => {
  const { db, store, create } = await setup()
  const task = create('Changed instructions')
  const previous = { revision: 1, kind: 'draft', active: {
    pages: { id: 'one/pages', key: 'pages', requestId: 'one', quote: '10' },
    input: { id: 'one/input', key: 'input', requestId: 'one', quote: 'v1' },
  } } as const
  store.translation.rememberIntent('main', task, 'one', previous)
  store.translation.rememberIntent('main', task, 'two', { revision: 2, kind: 'draft', active: {
    target: { id: 'two/target', key: 'target', requestId: 'two', quote: 'pilot' },
  } })
  for (const [session, taskId] of [['side', task], ['main', create('Unrelated')]] as const) {
    store.translation.rememberIntent(session, taskId, 'other', { revision: 1, kind: 'draft', active: {
      goal: { id: 'other/goal', key: 'goal', requestId: 'other', quote: 'private' },
    } })
  }
  store.translation.rememberIntent('main', task, 'three', { revision: 3, kind: 'draft', active: {
    goal: { id: 'three/goal', key: 'goal', requestId: 'three', quote: 'goal', replaces: 'other/goal' },
    pages: { id: 'three/pages', key: 'pages', requestId: 'three', quote: '6', replaces: 'one/pages' },
    input: { id: 'three/input', key: 'input', requestId: 'three', quote: 'v2', replaces: 'one/input' },
    target: { id: 'three/target', key: 'target', requestId: 'three', quote: 'final', replaces: 'two/target' },
  } })
  const prepare = vi.spyOn(db, 'prepare')
  try {
    const items = store.translation.currentInstructions('main', task)
    expect(items.map(item => [item.key, item.previous])).toEqual([
      ['pages', '10'], ['input', 'v1'], ['target', 'pilot'], ['goal', undefined],
    ])
    expect(prepare.mock.calls.filter(([sql]) => sql.includes('FROM athena_intent_revisions'))).toHaveLength(2)
  } finally { prepare.mockRestore() }
})

it('attaches instruction positions only to the right human request, task and surviving chat', async () => {
  const { db, store, create } = await setup()
  const id = create('Linked')
  const task = store.task(id)!
  const sources = ['own', 'before', 'continuation', 'other-task', 'other-chat', 'missing']
  const instructions = vi.spyOn(store.translation, 'currentInstructions').mockReturnValue(
    sources.map(requestId => ({ key: 'condition', requestId, quote: requestId })))
  try {
    store.upsertBinding({ requestId: 'own', sessionId: 'main', taskId: id, origin: 'human', userSeq: 1 })
    store.upsertBinding({ requestId: 'before', sessionId: 'main', origin: 'human', userSeq: 2 })
    store.upsertBinding({ requestId: 'continuation', sessionId: 'main', taskId: id, origin: 'plugin-continuation', userSeq: 3 })
    store.upsertBinding({ requestId: 'other-task', sessionId: 'main', taskId: create('Other'), origin: 'human', userSeq: 4 })
    store.upsertBinding({ requestId: 'other-chat', sessionId: 'side', taskId: id, origin: 'human', userSeq: 5 })
    const read = () => store.detail(task).currentInstructions!
    expect(read().map(item => item.userSeq)).toEqual([1, 2, undefined, undefined, undefined, undefined])
    expect(read().some(item => 'requestId' in item)).toBe(false)
    db.exec("INSERT INTO athena_side_state VALUES ('main','deleted')")
    expect(read().every(item => item.userSeq === undefined)).toBe(true)
  } finally { instructions.mockRestore() }
})

it('reads only open work for Today and batches the visible side-chat and main projections', async () => {
  const { db, store, create } = await setup()
  store.addSideSession('main', 'topic', 'side')
  store.nameSideChat('side', 'Topic')
  const first = create('Open')
  const second = create('Other', 'side')
  const prepare = vi.spyOn(db, 'prepare')
  function read() {
    prepare.mockClear()
    const { active } = store.today().groups
    const today = prepare.mock.calls.length
    expect(active.map(task => task.taskId).sort()).toEqual([first, second].sort())
    const chat = store.conversation('main')
    return { today, chat, total: prepare.mock.calls.length }
  }
  try {
    const initial = read()
    for (let i = 0; i < 80; i++) {
      const id = create('Archived ' + i, i % 2 ? 'main' : 'side')
      store.updateTask(id, { status: i % 3 ? 'confirmed' : 'cancelled' })
    }
    const after = read()
    expect(after.today).toBe(initial.today)
    expect(after.total).toBe(initial.total)
    expect(after.chat.tasks).toHaveLength(41)
    expect(after.chat.sideChats?.[0]?.tasks).toHaveLength(41)
    expect(store.summaries([])).toEqual([])
  } finally { prepare.mockRestore() }
})

it('keeps the current plan, in-progress step and submitted plan distinct, without leaking source positions', async () => {
  const { store, create } = await setup()
  const id = create('Plan')
  const plan = store.createPlan(id, 'First', [{ title: 'Done', stepId: 'done' }, { title: 'Review', stepId: 'review' }], 7)
  store.approvePlan(plan.plan_id, plan.version)
  store.updateStep(plan.plan_id, plan.version, 'done', 'completed')
  store.updateStep(plan.plan_id, plan.version, 'review', 'in_progress')
  store.updateTask(id, { status: 'running' })
  const current = () => store.summaries([store.task(id)!], 'other')[0]!
  expect(current()).toMatchObject({ nextText: 'Review', stepCounts: { total: 2, done: 1 }, planVersion: 1 })
  expect(current().originUserSeq).toBeUndefined()
  store.createPlan(id, 'Next', [{ title: 'Follow up' }], 8)
  expect(current()).toMatchObject({ pendingKind: 'plan', pendingPlanVersion: 2, nextText: '等待你确认计划 v2' })
  expect(store.conversation('main').plans.map(plan => plan.sourceUserSeq)).toEqual([8, 7])
})

it('resolves same-time executions by insertion order and retains each result only in its own chat', async () => {
  const { db, store, create } = await setup()
  store.addSideSession('main', 'topic', 'side')
  store.nameSideChat('side', 'Review')
  const taskId = create('Draft')
  const start = (sessionId: string) => store.startExecution({ taskId, sessionId }).execution_id
  const first = start('main')
  store.finalizeResult(first, { messageSeq: 23, report: { status: 'done', summary: 'v1' } })
  store.requestChanges(taskId, first, 'Update')
  const last = start('side')
  store.upsertBinding({ sessionId: 'side', requestId: 'r', taskId, origin: 'human' })
  store.report(last, { status: 'blocked', reasonKind: 'materials', summary: 'Names' })
  db.prepare("UPDATE executions SET started_at='2026-12-01' WHERE task_id=?").run(taskId)
  expect(store.latestExecution(taskId)?.execution_id).toBe(last)
  expect(store.detail(store.task(taskId)!).execution?.executionId).toBe(last)
  expect(store.today().groups.needsMaterials).toMatchObject([{ taskId, resultCount: 1, nextText: '等待资料：Names' }])
  expect(store.conversation('main').results).toMatchObject([{ executionId: first, accepted: false }])
  expect(store.conversation('side').results).toEqual([])
})

it('finds literal Unicode goal and task names before paging and binds cursors to status and file filters', async () => {
  const { db, store, create } = await setup()
  const ids = [create('CAFÉ 10%_2'), create('Plan B'), create('Plan C'), create('Plan D')]
  db.exec("INSERT INTO goals(goal_id,title,status,revision,created_at,updated_at) VALUES('goal','Café 10%_2','active',1,'2026','2026')")
  db.prepare('UPDATE tasks SET goal_id=? WHERE task_id<>?').run('goal', ids[0]!)
  for (const [i, id] of ids.entries()) {
    store.updateTask(id, { status: i === 2 ? 'cancelled' : 'confirmed' })
    store.setPinned(id, i !== 3)
  }
  const filter = { search: 'cafe\u0301 10%_', history: true, status: 'confirmed' } as const
  const page = (cursor?: string, changes = {}) => store.queryTasks('pinned', 1, undefined, cursor, undefined, { ...filter, ...changes })
  const first = page()
  expect(first.nextCursor).toBeDefined()
  const last = page(first.nextCursor)
  expect(last.nextCursor).toBeUndefined()
  expect([...first.rows, ...last.rows].map(task => task.task_id).sort()).toEqual(ids.slice(0, 2).sort())
  expect(page(undefined, { relation: 'linked' }).rows.map(t => t.task_id)).toEqual([ids[1]])
  expect(page(undefined, { search: '10%X' }).rows).toHaveLength(0)
  expect(page(undefined, { hasFiles: true }).rows).toHaveLength(0)
  expect(() => page(first.nextCursor, { hasFiles: true })).toThrow(/cursor/)
  expect(() => page(first.nextCursor, { status: 'cancelled' })).toThrow(/cursor/)
  expect(() => page(undefined, { status: 'running' })).toThrow(/status/)
  expect(() => page(undefined, { history: false, status: 'missing' })).toThrow(/status/)
  expect(store.listSummaries([store.task(ids[1]!)!])[0]?.goalTitle).toBe('Café 10%_2')
  expect(store.summary(store.task(ids[1]!)!)).not.toHaveProperty('goalTitle')
  db.exec("UPDATE tasks SET goal_id=NULL")
  expect(page(undefined, { relation: 'linked' }).rows).toHaveLength(0)
})

it('does not present a broken historical report as an approved file', async () => {
  const { db, store, create } = await setup()
  const taskId = create('Archived')
  const execution = store.startExecution({ taskId, sessionId: 'main' })
  store.finalizeResult(execution.execution_id, { messageSeq: 9, report: { status: 'done', summary: 'Done' } })
  store.approveResult(taskId, execution.execution_id)
  const result = JSON.parse(store.execution(execution.execution_id)!.result_ref_json!)
  for (const value of ['bad-json', ...['bad', ['bad', null, 4], { item: 'bad' }].map(artifactVersions =>
    JSON.stringify({ ...result, report: { ...result.report, artifactVersions } }))]) {
    db.prepare('UPDATE executions SET result_ref_json=?').run(value)
    expect(store.listSummaries([store.task(taskId)!])[0]?.deliveryFiles).toBeUndefined()
    expect(store.queryTasks('all', 10, undefined, undefined, undefined, { hasFiles: true }).rows).toHaveLength(0)
    expect(store.queryTasks('all', 10, undefined, undefined, undefined, { search: 'bad' }).rows).toHaveLength(0)
  }
})

it('ignores an unusable result card without losing the other messages or their tasks', async () => {
  const { db, store, create } = await setup()
  const submit = (title: string, messageSeq: number) => {
    const taskId = create(title)
    const id = store.startExecution({ taskId, sessionId: 'main' }).execution_id
    store.finalizeResult(id, { messageSeq, report: { status: 'done', summary: title } })
    return id
  }
  const first = submit('First', 4)
  const second = submit('Second', 8)
  const raw = JSON.parse(store.execution(second)!.result_ref_json!)
  for (const value of ['{', 'null', ...[{ executionId: first }, { messageSeq: 4 }, { messageSeq: 1.5, messageId: '1.5' },
    { accepted: 'true' }, { report: null }].map(change => JSON.stringify({ ...raw, ...change }))]) {
    db.prepare('UPDATE executions SET result_ref_json=? WHERE execution_id=?').run(value, second)
    const chat = store.conversation('main')
    expect(chat.tasks).toHaveLength(2)
    expect(chat.results).toMatchObject([{ executionId: first, messageId: '4' }])
    expect(store.execution(second)!.result_ref_json).toBe(value)
  }
})

it('keeps a blocked task visible if its reason is unreadable, without inferring a request for materials', async () => {
  const { db, store, create } = await setup()
  const taskId = create('Blocked')
  create('Still running')
  const id = store.startExecution({ taskId, sessionId: 'main' }).execution_id
  store.report(id, { status: 'blocked', reasonKind: 'materials', summary: 'List' })
  for (const text of ['{', '{"status":"blocked","summary":{},"reasonKind":"materials"}', '{"status":"done","reasonKind":"materials"}']) {
    db.prepare('UPDATE executions SET report_json=? WHERE execution_id=?').run(text, id)
    const { active, needsMaterials, needsYou } = store.today().groups
    expect(active).toHaveLength(1)
    expect(needsMaterials).toHaveLength(0)
    expect(needsYou).toMatchObject([{ taskId, nextText: '需要你决定如何继续' }])
    expect(needsYou[0]?.blocker).toBeUndefined()
  }
})

it('reads one whole activity page including step labels and delivery links in a single statement', async () => {
  const { db, store, create } = await setup()
  const taskId = create('Steps')
  const plan = store.createPlan(taskId, 'Steps', [{ title: 'Prepare', stepId: 'prep' }])
  store.approvePlan(plan.plan_id, plan.version)
  store.updateStep(plan.plan_id, plan.version, 'prep', 'completed')
  for (let index = 0; index < 12; index++) {
    const item = create('Delivery ' + index)
    const id = store.startExecution({ taskId: item, sessionId: 'main' }).execution_id
    store.finalizeResult(id, { messageSeq: index + 1, report: { status: 'done', summary: 'Submitted' } })
  }
  const prepare = vi.spyOn(db, 'prepare')
  try {
    const { items } = store.activityPage('before', store.lastSeq + 1, 100)
    expect(items.find(item => item.type === 'step.updated')?.summary).toContain('Prepare')
    expect(items.filter(item => item.files)).toHaveLength(12)
    expect(prepare).toHaveBeenCalledTimes(1)
    prepare.mockClear()
    const results = store.activityPage('before', store.lastSeq + 1, 100, true, true)
    expect(results.items).toHaveLength(12)
    expect(prepare).toHaveBeenCalledTimes(1)
  } finally { prepare.mockRestore() }
})
