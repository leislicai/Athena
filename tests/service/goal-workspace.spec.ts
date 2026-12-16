import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, onTestFinished } from 'vitest'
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
  return { db, work, goals, goalId, main, side, read, save, planning, file }
}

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
