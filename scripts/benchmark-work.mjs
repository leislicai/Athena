/** In-memory, synthetic read benchmark. Run with node --experimental-transform-types scripts/benchmark-work.mjs */
import assert from 'node:assert/strict'
import { performance } from 'node:perf_hooks'
import { openWorkDatabase } from '../service/work/schema.ts'
import { WorkStore } from '../service/work/store.ts'

const db = await openWorkDatabase(':memory:')
const work = new WorkStore(db)
const archived = 2000
const open = 40
const rounds = 11

try {
  // Equal timestamps also exercise the deterministic task-id tie break.
  db.exec('BEGIN')
  const add = db.prepare(`INSERT INTO tasks(task_id,title,objective,status,complexity,require_plan,session_id,created_at,updated_at)
    VALUES (?,?,?,?,'simple',0,?,'2026-01-01','2026-01-01')`)
  const execute = db.prepare(`INSERT INTO executions(execution_id,task_id,session_id,status,started_at,report_json,result_ref_json)
    VALUES (?,?,?,?,'2026-01-01',?,?)`)
  for (let i = 0; i < 10; i++) {
    work.addSideSession('main', String(i), 'side-' + i)
    work.nameSideChat('side-' + i, 'Project ' + i)
  }
  for (let i = 0; i < archived + open; i++) {
    const id = 'task-' + String(i).padStart(5, '0')
    const session = i % 11 ? 'side-' + (i % 10) : 'main'
    const status = i < archived ? 'confirmed' : 'running'
    const report = { status: 'done', summary: 'Summary for ' + id }
    add.run(id, 'Work ' + i, 'Prepare report', status, session)
    execute.run(id, id, session, status, i < archived ? JSON.stringify(report) : null, i < archived
      ? JSON.stringify({ executionId: id, report, messageSeq: i + 1, messageId: String(i + 1), accepted: true }) : null)
  }
  db.exec('COMMIT')

  function measure(name, read, expected) {
    assert.equal(read(), expected)
    const prepare = db.prepare
    let calls = 0
    db.prepare = function (sql) { calls++; return prepare.call(this, sql) }
    try { assert.equal(read(), expected) } finally { db.prepare = prepare }
    const times = []
    for (let i = 0; i < rounds; i++) {
      const start = performance.now()
      const count = read()
      times.push(performance.now() - start)
      assert.equal(count, expected)
    }
    times.sort((a, b) => a - b)
    return { name, rows: expected, prepares: calls, medianMs: Number(times[Math.floor(rounds / 2)].toFixed(2)) }
  }

  const tests = [
    measure('today', () => work.today().groups.active.length, open),
    measure('conversation', () => {
      const value = work.conversation('main')
      return value.tasks.length + value.sideChats.reduce((n, chat) => n + chat.tasks.length, 0)
    }, archived + open),
    measure('history', () => {
      const { rows } = work.queryTasks('all', 30, undefined, undefined, undefined, { history: true })
      return (work.listSummaries ? work.listSummaries(rows) : rows.map(row => work.summary(row))).length
    }, 30),
  ]
  console.log(JSON.stringify({ node: process.version, archived, open, rounds, tests }, null, 2))
} finally {
  db.close()
}
