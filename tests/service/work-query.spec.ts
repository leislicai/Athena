import { afterEach, describe, expect, it } from 'vitest'
import type { DatabaseSync } from 'node:sqlite'
import { openWorkDatabase } from '../../service/work/schema.ts'
import { WorkStore } from '../../service/work/store.ts'

describe('Athena task query persistence', () => {
  let db: DatabaseSync | undefined
  afterEach(() => { db?.close(); db = undefined })

  it('migrates schema, exposes pinned summaries, and pages with scope-bound cursors', async () => {
    db = await openWorkDatabase(':memory:')
    const store = new WorkStore(db)
    const first = store.createTask({ title: 'first', objective: 'one', complex: false, sessionId: 's' })
    store.setPinned(first.task_id, true)
    const second = store.createTask({ title: 'second', objective: 'two', complex: false, sessionId: 's' })
    expect(store.summary(store.task(first.task_id)!)).toMatchObject({ pinned: true })
    const page = store.queryTasks('all', 1)
    expect(page.rows).toHaveLength(1)
    expect(page.nextCursor).toBeDefined()
    expect(store.queryTasks('all', 1, undefined, page.nextCursor).rows[0]?.task_id).not.toBe(page.rows[0]?.task_id)
    expect(() => store.queryTasks('pinned', 1, undefined, page.nextCursor)).toThrow(/cursor/)
    expect(store.queryTasks('pinned', 50).rows.map(row => row.task_id)).toContain(first.task_id)
    expect(second.task_id).not.toBe(first.task_id)
  })

  it('pages activity by matching sequence and omits result-review requirements with useful step text', async () => {
    db = await openWorkDatabase(':memory:')
    const store = new WorkStore(db)
    const task = store.createTask({ title: 'Activity task', objective: 'work', complex: true, sessionId: 's' })
    const plan = store.createPlan(task.task_id, 'Plan', [{ stepId: 'step-1', title: 'Prepare report' }])
    store.approvePlan(plan.plan_id, plan.version)
    store.updateStep(plan.plan_id, plan.version, 'step-1', 'completed')
    store.addRequirement(task.task_id, 'User requirement', 'user')
    store.addRequirement(task.task_id, 'Internal review note', 'result-review')

    const initial = store.activityPage('before', store.lastSeq + 1, 2, true)
    expect(initial.items).toHaveLength(2)
    expect(initial.items.map(item => item.seq)).toEqual([...initial.items].map(item => item.seq).sort((a, b) => a - b))
    expect(initial.nextBeforeSeq).toBeDefined()
    expect(initial.nextAfterSeq).toBe(initial.items.at(-1)?.seq)
    const older = store.activityPage('before', initial.nextBeforeSeq!, 2)
    expect(older.items.at(-1)!.seq).toBeLessThan(initial.items[0]!.seq)

    const increment = store.activityPage('after', older.items[0]!.seq, 2)
    expect(increment.items).toHaveLength(2)
    expect(increment.items[0]!.seq).toBeGreaterThan(older.items[0]!.seq)
    const all = store.activityPage('before', store.lastSeq + 1, 100, true)
    expect(all.items.some(item => item.summary === 'Prepare report：已完成')).toBe(true)
    expect(all.items.some(item => item.summary.includes('Internal review note'))).toBe(false)
    expect(all.items.some(item => item.summary.includes('User requirement'))).toBe(true)
  })
})
