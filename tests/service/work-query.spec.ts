import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { DatabaseSync } from 'node:sqlite'
import { openWorkDatabase } from '../../service/work/schema.ts'
import { WorkStore } from '../../service/work/store.ts'

describe('Athena task query persistence', () => {
  let db: DatabaseSync | undefined
  afterEach(() => { db?.close(); db = undefined })

  it('rejects unknown scopes and invalid wire filters without falling back to a broader page', async () => {
    db = await openWorkDatabase(':memory:')
    const store = new WorkStore(db)
    for (const scope of ['ALL', 'goals', '', null]) expect(() => store.queryTasks(scope as never, 30)).toThrow(/scope/)
    for (const limit of [-1, 0, 30.5, Number.NaN, 101]) expect(() => store.queryTasks('all', limit)).toThrow(/size/)
    for (const filter of [null, [], 'all', { search: false }, { search: 'x'.repeat(257) }, { hasFiles: 'false' }, { history: 1 }]) {
      expect(() => store.queryTasks('all', 30, undefined, undefined, undefined, filter as never)).toThrow(/filter/)
    }
    expect(() => store.queryTasks('goal', 30)).toThrow(/goal/)
    expect(() => store.queryTasks('recent', 20, undefined, 'older')).toThrow(/cursor/)
    expect(() => store.queryTasks('pinned', 30, 'wrong-goal')).toThrow(/goal/)
  })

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

  it('partitions all ten states, keeps old pending items and filters before paging', async () => {
    db = await openWorkDatabase(':memory:')
    const store = new WorkStore(db)
    const statuses = ['awaiting_start','planning','running','blocked','interrupted','paused','plan_pending','awaiting_confirm','confirmed','cancelled'] as const
    const ids = statuses.map((status, i) => {
      const task = store.createTask({ title: 'Athena 10%_' + i, objective: 'test', complex: false, sessionId: 's' })
      store.updateTask(task.task_id, { status })
      return task.task_id
    })
    db.prepare("UPDATE tasks SET updated_at = '2024-01-01'").run()
    const open = Object.values(store.today().groups).flat().map(row => row.status)
    expect(open.sort()).toEqual(statuses.slice(0, 8).sort())
    store.setPinned(ids[8]!, true)
    db.prepare("UPDATE tasks SET goal_id = 'goal' WHERE task_id = ?").run(ids[8]!)
    const filters = { history: true, search: 'athena 10%_' }
    const first = store.queryTasks('all', 1, undefined, undefined, undefined, filters)
    expect(first.rows[0]?.status).toBe('confirmed')
    expect(first.nextCursor).toBeDefined()
    const second = store.queryTasks('all', 1, undefined, first.nextCursor, undefined, filters)
    expect(second.rows[0]?.status).toBe('cancelled')
    expect(second.nextCursor).toBeUndefined()
    expect(() => store.queryTasks('all', 1, undefined, first.nextCursor)).toThrow(/cursor/)
    expect(() => store.queryTasks('all', 1, undefined, first.nextCursor, undefined, { ...filters, search: 'new' })).toThrow(/cursor/)
    expect(store.queryTasks('all', 30, undefined, undefined, undefined, { search: '10%X' }).rows).toEqual([])
    expect(store.queryTasks('pinned', 30, undefined, undefined, undefined, { ...filters, relation: 'linked' }).rows).toHaveLength(1)
    expect(store.queryTasks('all', 30, undefined, undefined, undefined, { ...filters, relation: 'independent' }).rows[0]?.status).toBe('cancelled')
    expect(store.queryTasks('all', 30).rows).toHaveLength(10)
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

  it('counts distinct daily work before pagination, with local dates and the same visibility rules as the timeline', async () => {
    db = await openWorkDatabase(':memory:')
    const store = new WorkStore(db)
    const first = store.createTask({title:'Existing',objective:'one',complex:false,sessionId:'s'})
    const old = new Date()
    old.setDate(old.getDate()-100)
    old.setHours(0,5,0,0)
    db.prepare('UPDATE business_events SET at = ?').run(old.toISOString())
    const second = store.createTask({title:'Today',objective:'two',complex:false,sessionId:'s'})
    store.addRequirement(second.task_id,'Private review','result-review')
    for(let i=0;i<60;i++) store.setPinned(second.task_id,i%2===0)
    const days=store.activityCalendar()
    expect(days).toHaveLength(2)
    expect(days[0]).toMatchObject({works:1,events:1})
    expect(days[1]).toMatchObject({works:1,events:61})
    const key=[old.getFullYear(),String(old.getMonth()+1).padStart(2,'0'),String(old.getDate()).padStart(2,'0')].join('-')
    expect(days[0]!.day).toBe(key)
    expect(store.activityPage('before',store.lastSeq+1,50,true,false,key).items.map(row=>row.taskId)).toEqual([first.task_id])
    const recent=store.activityPage('before',store.lastSeq+1,50,true,false,days[1]!.day)
    expect(store.activityPage('before',recent.nextBeforeSeq!,50,false,false,days[1]!.day).items).toHaveLength(11)
  })

  it('pages current deliveries independently of activity traffic and previous review decisions', async () => {
    db = await openWorkDatabase(':memory:')
    const store = new WorkStore(db)
    const add = (title: string) => store.createTask({ title, objective: title, complex: false, sessionId: 's' }).task_id
    const first = add('早期成果'), second = add('待核对'), cancelled = add('已取消')
    const submit = (taskId: string, executionId: string) =>
      store.append('task.awaiting_confirm', { taskId, executionId, payload: {} })
    submit(first, 'one')
    store.append('task.confirmed', { taskId: first, executionId: 'one', payload: {} })
    submit(second, 'two')
    store.append('task.changes_requested', { taskId: second, executionId: 'two', payload: {} })
    submit(second, 'three')
    submit(cancelled, 'four')
    store.append('task.cancelled', { taskId: cancelled, executionId: 'four', payload: {} })
    for (let i = 0; i < 55; i++) store.append('task.pinned', { taskId: first, payload: {} })

    const latest = store.lastSeq + 1
    expect(store.activityPage('before', latest, 50).items.every(row => row.type === 'task.pinned')).toBe(true)
    const preview = store.activityPage('before', latest, 1, true, true)
    expect(preview.items).toMatchObject([{ taskTitle: '待核对', type: 'task.awaiting_confirm', executionId: 'three' }])
    expect(preview.nextBeforeSeq).toBeDefined()
    const older = store.activityPage('before', preview.nextBeforeSeq!, 1, false, true)
    expect(older.items).toMatchObject([{ taskTitle: '早期成果', type: 'task.confirmed', executionId: 'one' }])
    expect(older.nextBeforeSeq).toBeUndefined()
    expect(store.activityPage('before', latest, 100).items.filter(row => row.type === 'task.awaiting_confirm')).toHaveLength(4)
  })

  it('persists the seen cursor and does not consume newer deliveries or re-alert on acceptance', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'athena-reads-'))
    const path = join(dir, 'work.sqlite')
    try {
      db = await openWorkDatabase(path)
      const store = new WorkStore(db)
      const submit = (title: string) => {
        const taskId = store.createTask({ title, objective: title, complex: false, sessionId: 's' }).task_id
        store.append('task.awaiting_confirm', { taskId, executionId: title, payload: {} })
        return { seq: store.lastSeq, taskId }
      }
      const first = submit('one'), second = submit('two')
      store.resultsSeen(first.seq)
      store.append('task.confirmed', { taskId: first.taskId, executionId: 'one', payload: {} })
      expect(store.activityPage('before', store.lastSeq + 1, 1, true, true).items[0]?.seq).toBe(second.seq)
      db.close()
      db = await openWorkDatabase(path)
      const reopened = new WorkStore(db)
      expect(reopened.today().unreadResultSeq).toBe(second.seq)
      reopened.resultsSeen(second.seq)
      reopened.resultsSeen(first.seq)
      expect(reopened.today().unreadResultSeq).toBe(0)
      db.close()
      db = await openWorkDatabase(path)
      expect(new WorkStore(db).today().unreadResultSeq).toBe(0)
    } finally {
      db?.close()
      db = undefined
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('previews only the submitted summary and keeps the timeline event text', async () => {
    db = await openWorkDatabase(':memory:')
    const store = new WorkStore(db)
    const task = store.createTask({ title: '验收资料', objective: '整理', complex: false, sessionId: 's' })
    const execution = store.startExecution({ taskId: task.task_id, sessionId: 's' })
    store.finalizeResult(execution.execution_id, { messageSeq: 2, report: { status: 'done', summary: '已收齐三份资料' } })
    const query = () => store.activityPage('before', store.lastSeq + 1, 20, true, true).items
    expect(query()).toMatchObject([{ summary: '已收齐三份资料', type: 'task.awaiting_confirm' }])
    const delivery = query()[0]!
    expect(store.today().unreadResultSeq).toBe(delivery.seq)
    expect(store.resultsSeen(delivery.seq + 1)).toBe(0)
    expect(store.resultsSeen(delivery.seq)).toBe(delivery.seq)
    store.approveResult(task.task_id, execution.execution_id)
    expect(query()[0]).toMatchObject({ seq: delivery.seq, at: delivery.at })
    expect(store.today().unreadResultSeq).toBe(0)
    expect(query()).toMatchObject([{ summary: '已收齐三份资料', type: 'task.confirmed' }])
    expect(store.activityPage('before', store.lastSeq + 1, 20).items.at(-1)?.summary).toBe('已确认任务成果')
  })
})
