import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, onTestFinished, vi } from 'vitest'
import { SessionId } from '@deepseek-ai/dsh-session'
import { GoalPlanning } from '../../service/goal/planning.ts'
import { GoalStore } from '../../service/goal/store.ts'
import { goalOverview, replaceGoalMaterials } from '../../service/goal/workspace.ts'
import { LibraryStore } from '../../service/library/store.ts'
import { WorkStore } from '../../service/work/store.ts'
import { openWorkDatabase } from '../../service/work/schema.ts'

async function fixture() {
  const db = await openWorkDatabase(':memory:')
  const root = mkdtempSync(join(tmpdir(), 'athena-goals-'))
  onTestFinished(() => { db.close(); rmSync(root, { recursive: true, force: true }) })
  const work = new WorkStore(db)
  const goals = new GoalStore(db, work)
  const { goalId } = goals.create({ title: 'Follow up' })
  const main = SessionId('main')
  const side = SessionId('side')
  work.addSideSession(main, 'topic', side)
  const library = new LibraryStore(db, join(root, 'managed'), work)
  const planning = new GoalPlanning(() => root, library, work)
  const read = () => goalOverview(work, main, goalId, planning.materials(goalId))
  const save = (expectedSelection: string, files: { fileId: string; versionId: string }[]) =>
    replaceGoalMaterials(work, goals, library, planning, { goalId, expectedSelection, files })
  const file = async (name: string, text: string) => {
    const path = join(root, name)
    writeFileSync(path, text)
    const value = await library.importFile(path)
    return { fileId: value.file.fileId, versionId: value.version.versionId }
  }
  return { db, work, goals, goalId, main, side, read, save, planning, file, library }
}

it('batches only visible goal history with the same result, requirement and attachment order as detail', async () => {
  const { db, work, main, side, goalId } = await fixture()
  const create = (title: string, sessionId: string, goal = goalId) =>
    work.createTask({ title, sessionId, goalId: goal, objective: title, complex: false }).task_id
  const primary = create('Visible', side)
  const first = work.startExecution({ taskId: primary, sessionId: side }).execution_id
  work.finalizeResult(first, { messageSeq: 2, report: { status: 'done', summary: 'First attempt' } })
  work.requestChanges(primary, first, 'Update')
  const second = work.startExecution({ taskId: primary, sessionId: side }).execution_id
  work.finalizeResult(second, { messageSeq: 3, report: { status: 'done', summary: 'Second attempt' } })
  work.addRequirement(primary, 'Check', 'user')
  db.exec("UPDATE executions SET started_at='same'; UPDATE task_requirements SET created_at='same'")
  const prepare = vi.spyOn(db, 'prepare')
  const read = () => {
    prepare.mockClear()
    const history = work.goalHistory(goalId, main)
    return { history, count: prepare.mock.calls.length }
  }
  try {
    const before = read()
    for (let n = 0; n < 55; n++) create('Linked ' + n, main)
    create('Another goal', main, 'different')
    create('Foreign', 'other-main')
    work.addSideSession(main, 'compare', 'experiment')
    db.exec("INSERT INTO tr_experiment VALUES ('experiment','{}','first','digest')")
    create('Comparison', 'experiment')
    db.exec(`INSERT INTO library_files(file_id,name,source_kind,current_version_id,created_at,updated_at)
      WITH RECURSIVE files(n) AS (VALUES(1) UNION ALL SELECT n+1 FROM files WHERE n<57)
      SELECT 'f'||n,'Memo '||n,'imported','v'||n,'a','a' FROM files;
      INSERT INTO library_file_versions(version_id,file_id,version_number,sha256,bytes,mime_type,storage_locator,created_at)
        SELECT current_version_id,file_id,1,'test',10,'text/plain','unused','a' FROM library_files`)
    for (let n = 1; n <= 57; n++) work.registerArtifact({ taskId: primary, executionId: second, fileId: 'f' + n,
      versionId: 'v' + n, description: 'Memo', kind: n % 2 ? 'process' : 'deliverable' })
    const { history, count } = read()
    expect(count).toBe(before.count)
    const visible = work.personalTasks(main).filter(task => task.goal_id === goalId)
    expect(visible).toHaveLength(56)
    expect(history.outcomes).toEqual(visible.map(task => {
      const { title, objective, status, results, requirements } = work.detail(task)
      return { title, objective, status, results, requirements }
    }))
    expect(history.sources).toEqual(work.taskArtifactRecords(primary, undefined, 100).rows.map(row => ({
      fileId: row.file_id, versionId: row.version_id, name: row.name,
    })))
    expect(work.goalHistory(goalId, side)).toEqual(history)
    db.prepare("INSERT INTO athena_side_state VALUES (?,'deleted')").run(side)
    expect(work.goalHistory(goalId, side)).toEqual({ outcomes: [], sources: [] })
    db.prepare("UPDATE executions SET result_ref_json='invalid' WHERE execution_id=?").run(first)
    expect(() => work.goalHistory(goalId, main)).toThrow()
  } finally { prepare.mockRestore() }
})

it('keeps an explicit excerpt when the same exact version is also a work output', async () => {
  const { work, library, file, planning, side, main, goalId } = await fixture()
  const ref = await file('notes.md', 'Allowed sentence. Hidden remainder.')
  const taskId = work.createTask({ title: 'Linked', sessionId: side, goalId, objective: 'Read', complex: false }).task_id
  const executionId = work.startExecution({ taskId, sessionId: side }).execution_id
  work.registerArtifact({ taskId, executionId, ...ref, description: 'Note', kind: 'process' })
  library.link({ ...ref, targetKind: 'goal', targetId: goalId, purpose: 'passage', excerpt: 'Allowed sentence.' })
  const context = await planning.prepare(goalId, main)
  expect(context.sources).toEqual([{ ...ref, name: 'notes.md' }])
  expect(context.text.match(/Allowed sentence\./g)).toHaveLength(1)
  expect(context.text).not.toContain('Hidden remainder')
})

it('invalidates an open goal material selection when the passage changes in place', async () => {
  const { goalId, library, file, read, save, planning } = await fixture()
  const ref = await file('notes.md','early statement\nupdated statement')
  const write = (excerpt:string) => library.link({ ...ref, targetKind:'goal', targetId:goalId, purpose:'note', excerpt })
  const first = write('early statement')
  const before = read().selection
  expect(write('updated statement').linkId).toBe(first.linkId)
  expect(read().selection).not.toBe(before)
  expect(() => save(before, [])).toThrow(/selection changed/)
  expect((await planning.prepare(goalId)).text).not.toContain('early statement')
})

it('finds the next task across pages and filters link candidates before pagination', async () => {
  const { db, work, goals, goalId, main, side, read } = await fixture()
  const task = work.createTask({ title: 'Old', objective: 'Old', complex: false, sessionId: side })
  goals.linkTask(goalId, task.task_id, main)
  db.prepare("UPDATE tasks SET updated_at='2000' WHERE task_id=?").run(task.task_id)
  for (let i = 0; i < 51; i++) {
    const row = work.createTask({ title: 'Done', objective: 'Done', complex: false, sessionId: main, goalId })
    work.updateTask(row.task_id, { status: 'confirmed' })
  }
  const foreign = work.createTask({ title: 'Private', objective: 'Private', complex: false, sessionId: 'other' })
  expect(() => goals.linkTask(goalId, foreign.task_id, main)).toThrow(/another session/)
  expect(work.queryTasks('goal', 50, goalId).rows.every(row => row.status === 'confirmed')).toBe(true)
  expect(read().nextTask?.taskId).toBe(task.task_id)
  const first = work.queryTasks('goal-link', 50, goalId, undefined, main)
  expect(first.rows).toHaveLength(50)
  expect(first.nextCursor).toBeDefined()
  const second = work.queryTasks('goal-link', 50, goalId, first.nextCursor, main)
  expect(second.rows).toHaveLength(2)
  expect(second.rows.at(-1)?.task_id).toBe(task.task_id)
  expect(second.nextCursor).toBeUndefined()
  expect(() => work.queryTasks('goal-link', 50, 'other', first.nextCursor, main)).toThrow(/cursor/)
  expect(() => work.queryTasks('goal', 50, goalId, first.nextCursor, main)).toThrow(/cursor/)
})

it('counts only the same main and side work as the overview and pages, even after a pointer change', async () => {
  const { db, work, goalId, main, side, read } = await fixture()
  let owner: string | undefined = main
  const goals = new GoalStore(db, work, () => owner)
  const create = (sessionId: string) => work.createTask({ sessionId, goalId, title: 'Plan', objective: 'Check',
    complex: false, awaitingStart: true }).task_id
  const done = create(main)
  work.updateTask(done, { status: 'confirmed' })
  const next = create(side)
  create('previous')
  work.addSideSession(main, 'compare', 'experiment')
  create('experiment')
  db.exec("INSERT INTO tr_experiment VALUES ('experiment','{}','first','digest')")
  const visible = work.queryTasks('goal', 50, goalId, undefined, main)
  expect(visible.rows.map(row => row.task_id).sort()).toEqual([done, next].sort())
  expect(read().nextTask?.taskId).toBe(next)
  expect(goals.list()[0]!.progress).toMatchObject({ linkedTaskCount: 2, pendingCount: 1, countsByStatus: { confirmed: 1, awaiting_start: 1 } })
  expect(goals.value(goals.get(goalId)!).progress).toEqual(goals.list()[0]!.progress)
  expect(() => goals.deleteGoal({ goalId, expectedRevision: 1, expectedLinkedTaskCount: 2 }, main)).toThrow(/changed or unavailable/)
  owner = 'previous'
  expect(goals.list()[0]!.progress).toMatchObject({ linkedTaskCount: 1, pendingCount: 1, countsByStatus: { awaiting_start: 1 } })
  owner = undefined
  expect(goals.list()[0]!.progress).toMatchObject({ linkedTaskCount: 0, pendingCount: 0, countsByStatus: {} })
})

it('counts progress for many goals in a fixed number of queries and keeps achieved progress read-only', async () => {
  const { db, work, main, side, goalId } = await fixture()
  const goals = new GoalStore(db, work, () => main)
  for (let i = 0; i < 65; i++) goals.create({ title: 'Empty ' + i })
  work.createTask({ sessionId: side, goalId, title: 'Check', objective: 'Plan', complex: false, awaitingStart: true })
  goals.confirmAchieved(goalId, 1)
  const prepare = vi.spyOn(db, 'prepare')
  try {
    const rows = goals.list()
    expect(prepare.mock.calls.length).toBeLessThanOrEqual(2)
    expect(rows).toHaveLength(66)
    expect(rows.filter(row => row.progress.linkedTaskCount === 0)).toHaveLength(65)
    expect(rows.find(row => row.goalId === goalId)?.progress).toMatchObject({ linkedTaskCount: 1, pendingCount: 0 })
  } finally { prepare.mockRestore() }
})

it('accepts side work from the main chat, without accepting another space or starting twice', async () => {
  const { work, goals, goalId, main, side } = await fixture()
  const task = work.createTask({ title: 'Check', objective: 'Check', complex: false, sessionId: side })
  const generation = goals.startGeneration(goalId, main, 'req')
  goals.completeGeneration(generation.generationId, [{ complexity: 'simple', title: 'Check', objective: 'Check' }])
  const request = { suggestionId: goals.suggestions(goalId).suggestions[0]!.suggestionId, expectedRevision: 1, linkTaskId: task.task_id }
  const accept = (sessionId: SessionId) => goals.accept({ ...request, sessionId })
  expect(() => accept(SessionId('other'))).toThrow()
  expect(accept(main).task.taskId).toBe(task.task_id)
  expect(accept(main).task.executions).toHaveLength(0)
  expect(() => accept(SessionId('other'))).toThrow()
})

it('reads the approved side-chat version even after v2 replaces the file pointer', async () => {
  const { work, goalId, side, file, read } = await fixture()
  const taskId = work.createTask({ title: 'Report', objective: 'Report', complex: false, sessionId: side, goalId }).task_id
  for (const n of [1, 2]) {
    const executionId = work.startExecution({ taskId, sessionId: side }).execution_id
    const item = await file('draft.md', String(n))
    const artifactId = work.registerArtifact({ ...item, taskId, executionId, kind: 'deliverable', description: 'draft' })
    work.finalizeResult(executionId, { messageSeq: n, report: { summary: 'done', status: 'done', artifactVersions: [{ artifactId, versionId: item.versionId }] } })
    if (n === 1) work.approveResult(taskId, executionId)
  }
  expect(read().acceptedFiles.map(row => row.versionNumber)).toEqual([1])
})

it('never promotes malformed, unpinned or wrong-execution files to goal outcomes', async () => {
  const { db, work, goalId, main, file, read } = await fixture()
  const taskId = work.createTask({ title: 'Delivery', objective: 'Check', sessionId: main, goalId, complex: false }).task_id
  const executionId = work.startExecution({ taskId, sessionId: main }).execution_id
  const ref = await file('result.md', 'Approved')
  const artifactId = work.registerArtifact({ taskId, executionId, ...ref, kind: 'deliverable', description: 'Final' })
  const report = { status: 'done', summary: 'Sent', artifactVersions: [{ artifactId, versionId: ref.versionId }] } as const
  work.finalizeResult(executionId, { messageSeq: 4, report })
  work.approveResult(taskId, executionId)
  const raw = JSON.parse(work.execution(executionId)!.result_ref_json!)
  const replace = (value: unknown) => db.prepare('UPDATE executions SET result_ref_json=? WHERE execution_id=?')
    .run(typeof value === 'string' ? value : JSON.stringify(value), executionId)
  for (const invalid of ['invalid-json', { ...raw, executionId: 'other' }, { ...raw, accepted: 1 },
    { ...raw, report: { ...report, artifactVersions: ['bad'] } }, { ...raw, report: { status: 'done' } }]) {
    replace(invalid)
    expect(read().acceptedFiles).toEqual([])
  }
  replace(raw)
  expect(read().acceptedFiles.map(row => row.versionId)).toEqual([ref.versionId])
})

it('rolls back partial edits, rejects stale edits and safely replays the same selection', async () => {
  const { file, read, save, goals, goalId, planning } = await fixture()
  const a = await file('a.md', 'one')
  const b = await file('b.md', 'two')
  const original = read().selection
  const first = save(original, [a])
  expect(save(original, [a, a])).toEqual(first)
  expect(() => save(original, [b])).toThrow(/selection changed/)
  expect(() => save(first.selection, [b, { fileId: 'missing', versionId: 'missing' }])).toThrow()
  expect(read().selection).toBe(first.selection)
  expect(planning.materials(goalId).map(item => item.fileId)).toEqual([a.fileId])
  save(first.selection, [b])
  goals.confirmAchieved(goalId, 1)
  expect(() => save(read().selection, [])).toThrow(/read-only/)
})

it('batches the three latest interruptions and the highest priority next step without swapping their order', async () => {
  const { db, work, goalId, main, side } = await fixture()
  const ids = Array.from({ length: 5 }, (_, i) => {
    const task = work.createTask({ title: 'Item ' + i, objective: 'Check', complex: false, sessionId: i % 2 ? side : main, goalId })
    db.prepare('UPDATE tasks SET status=?, updated_at=? WHERE task_id=?')
      .run(i === 0 ? 'blocked' : 'interrupted', String(i), task.task_id)
    return task.task_id
  })
  const prepare = vi.spyOn(db, 'prepare')
  try {
    const overview = goalOverview(work, main, goalId, [])
    expect(overview.nextTask?.taskId).toBe(ids[0])
    expect(overview.blockedTasks?.map(item => item.taskId)).toEqual([ids[4], ids[3], ids[2]])
    expect(prepare.mock.calls.length).toBeLessThanOrEqual(4)
  } finally { prepare.mockRestore() }
})

it('ranks personal actions before recency, includes earlier pages, and never infers achievement', async () => {
  const { db, work, goals, goalId, main, side, read } = await fixture()
  expect(read().action).toBe('empty')
  const create = (sessionId: string) => work.createTask({ title: 'Step', objective: 'Check', complex: false, sessionId, goalId }).task_id
  const review = create(side)
  work.updateTask(review, { status: 'awaiting_confirm' })
  db.prepare("UPDATE tasks SET updated_at='2000' WHERE task_id=?").run(review)
  const start = create(main)
  work.updateTask(start, { status: 'awaiting_start' })
  const running = create(main)
  expect(read()).toMatchObject({action: 'review', nextTask: {taskId: review}})
  expect(goals.value(goals.get(goalId)!).progress.pendingCount).toBe(2)
  work.updateTask(running, { status: 'blocked' })
  expect(read()).toMatchObject({action: 'attention', nextTask: {taskId: running}, blockedTasks: [{taskId: running}]})
  work.updateTask(running, { status: 'running' })
  work.updateTask(review, { status: 'confirmed' })
  expect(read().action).toBe('start')
  work.updateTask(start, { status: 'cancelled' })
  expect(read().action).toBe('progress')
  work.updateTask(running, { status: 'confirmed' })
  expect(read().action).toBe('review')
  expect(read().nextTask).toBeUndefined()
  expect(goals.get(goalId)?.status).toBe('active')
  expect(goalOverview(work, main, goalId, [], true).action).toBe('achieved')
})

it('blocks stale cancellation after approval without altering focus, history or the accepted version', async () => {
  const { work, goalId, side, file, read } = await fixture()
  const taskId = work.createTask({ title: 'Report', objective: 'Report', complex: false, sessionId: side, goalId }).task_id
  const executionId = work.startExecution({ taskId, sessionId: side }).execution_id
  const item = await file('report.md', 'Final')
  const artifactId = work.registerArtifact({ ...item, taskId, executionId, kind: 'deliverable', description: 'report' })
  work.finalizeResult(executionId, { messageSeq: 1, report: { summary: 'done', status: 'done', artifactVersions: [{ artifactId, versionId: item.versionId }] } })
  work.setFocus(taskId)
  expect(work.canCancelTask(taskId)).toBe(true)
  work.atomic(() => work.approveResult(taskId, executionId))
  const events = work.events(0)
  expect(() => work.cancelTask(taskId)).toThrow(/confirmed/)
  expect(work.task(taskId)?.status).toBe('confirmed')
  expect(work.execution(executionId)?.status).toBe('confirmed')
  expect(work.focusTaskId()).toBe(taskId)
  expect(work.events(0)).toEqual(events)
  expect(read().acceptedFiles.map(row => row.versionId)).toEqual([item.versionId])
})

it('cancels once without accepting or deleting the draft or clearing unrelated focus', async () => {
  const { work, goalId, side, main, file, read } = await fixture()
  const taskId = work.createTask({ title: 'Draft', objective: 'Draft', complex: false, sessionId: side, goalId }).task_id
  const executionId = work.startExecution({ taskId, sessionId: side }).execution_id
  const item = await file('draft.md', 'Draft')
  const artifactId = work.registerArtifact({ ...item, taskId, executionId, kind: 'deliverable', description: 'draft' })
  work.finalizeResult(executionId, { messageSeq: 1, report: { summary: 'done', status: 'done', artifactVersions: [{ artifactId, versionId: item.versionId }] } })
  const other = work.createTask({ title: 'Current', objective: 'Current', complex: false, sessionId: main, awaitingStart: true })
  work.setFocus(other.task_id)
  work.cancelTask(taskId)
  work.cancelTask(taskId)
  expect(work.events(0).filter(event => event.type === 'task.cancelled')).toHaveLength(1)
  expect(work.task(taskId)?.status).toBe('cancelled')
  expect(work.execution(executionId)?.status).toBe('cancelled')
  expect(work.artifactRecord(artifactId)?.version_id).toBe(item.versionId)
  expect(work.focusTaskId()).toBe(other.task_id)
  expect(() => work.approveResult(taskId, executionId)).toThrow(/no longer pending/)
  expect(() => work.requestChanges(taskId, executionId, 'update')).toThrow(/no longer pending/)
  expect(read().acceptedFiles).toEqual([])
  work.cancelTask(other.task_id)
  expect(work.focusTaskId()).toBeUndefined()
})

it('unlinks work only from its current goal and permits later association elsewhere', async () => {
  const { work, goals, goalId, main, side, read } = await fixture()
  const other = goals.create({ title: 'Other goal' })
  const task = work.createTask({ title: 'A', objective: 'Untouched', complex: true, sessionId: side, goalId, awaitingStart: true })
  expect(() => goals.unlinkTask(goalId, task.task_id, SessionId('outsider'))).toThrow()
  expect(goals.unlinkTask(goalId, task.task_id, main).progress.linkedTaskCount).toBe(0)
  expect(read().action).toBe('empty')
  expect(work.queryTasks('all', 30, undefined, undefined, undefined, { relation: 'independent' }).rows.map(row => row.task_id)).toContain(task.task_id)
  expect(work.task(task.task_id)).toMatchObject({ goal_id: null, status: task.status, objective: task.objective, session_id: side })
  goals.linkTask(other.goalId, task.task_id, main)
  expect(() => goals.unlinkTask(goalId, task.task_id, main)).toThrow()
  expect(work.task(task.task_id)?.goal_id).toBe(other.goalId)
  expect(work.events(0).filter(e => e.type === 'goal.task_unlinked')).toHaveLength(1)
})

it('deletes a reviewed goal across pages without losing side-chat work, sources or accepted results', async () => {
  const { db, work, goals, goalId, main, side, file, save, read, planning } = await fixture()
  const taskId = work.createTask({ title: 'Report', objective: 'Deliver', complex: false, sessionId: side, goalId }).task_id
  const executionId = work.startExecution({ taskId, sessionId: side }).execution_id
  const item = await file('report.md', 'version one')
  const artifactId = work.registerArtifact({ ...item, taskId, executionId, kind: 'deliverable', description: 'report' })
  work.finalizeResult(executionId, { messageSeq: 1, report: { summary: 'done', status: 'done', artifactVersions: [{ artifactId, versionId: item.versionId }] } })
  work.approveResult(taskId, executionId)
  save(read().selection, [item])
  for (let i = 0; i < 50; i++) work.createTask({ title: 'W', objective: 'O', complex: false, sessionId: main, goalId, awaitingStart: true })
  const request = { goalId, expectedRevision: 1, expectedLinkedTaskCount: 51 }
  const gen = goals.startGeneration(goalId, main, 'test')
  expect(() => goals.deleteGoal(request, main)).toThrow(/in progress/)
  goals.completeGeneration(gen.generationId, [{ complexity: 'simple', title: 'Proposal', objective: 'Review' }])
  expect(() => goals.deleteGoal({ ...request, expectedRevision: 2 }, main)).toThrow(/revision/)
  expect(() => goals.deleteGoal({ ...request, expectedLinkedTaskCount: 50 }, main)).toThrow()
  expect(() => goals.deleteGoal(request, SessionId('foreign'))).toThrow()
  expect(work.task(taskId)?.goal_id).toBe(goalId)
  expect(planning.materials(goalId)).toHaveLength(1)
  const finished = goals.confirmAchieved(goalId, 1)
  goals.deleteGoal({ ...request, expectedRevision: finished.revision }, main)
  expect(goals.list()).toHaveLength(0)
  expect(goals.generation(gen.generationId)).toBeUndefined()
  expect(db.prepare('SELECT 1 FROM athena_goal_suggestions WHERE goal_id=?').get(goalId)).toBeUndefined()
  expect(planning.materials(goalId)).toHaveLength(0)
  expect(work.personalTasks(main)).toHaveLength(51)
  expect(work.personalTasks(main).every(t => t.goal_id === null)).toBe(true)
  const history = work.queryTasks('all', 30, undefined, undefined, undefined, { relation: 'independent', history: true })
  expect(history.rows.map(row => row.task_id)).toEqual([taskId])
  expect(work.today().groups.needsYou).toHaveLength(50)
  expect(work.task(taskId)).toMatchObject({ status: 'confirmed', session_id: side })
  expect(work.artifactRecord(artifactId)?.version_id).toBe(item.versionId)
  expect(work.events(0).at(-1)?.type).toBe('goal.deleted')
})
