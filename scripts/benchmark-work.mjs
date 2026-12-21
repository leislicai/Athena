/** In-memory, synthetic read benchmark. Run with node --experimental-transform-types scripts/benchmark-work.mjs */
import assert from 'node:assert/strict'
import { performance } from 'node:perf_hooks'
import { GoalStore } from '../service/goal/store.ts'
import { catalogRows } from '../service/library/catalog.ts'
import { openWorkDatabase } from '../service/work/schema.ts'
import { WorkStore } from '../service/work/store.ts'

const db = await openWorkDatabase(':memory:')
const work = new WorkStore(db)
const archived = 2000
const open = 40
const rounds = 11
const goalCount = 100

// The timing baseline above and below uses the same file-free task set. Populate a second
// scenario afterwards to exercise a worst-position name hit, a miss and the goal list.
function seedDeliveries() {
  db.exec('BEGIN')
  const goal = db.prepare(`INSERT INTO goals(goal_id,title,status,revision,created_at,updated_at)
    VALUES (?,?,'active',1,'2026-01-01','2026-01-01')`)
  for (let i = 0; i < goalCount; i++) goal.run('goal-' + i, 'Café 试点 ' + i)
  db.exec(`UPDATE tasks SET goal_id='goal-' || (CAST(substr(task_id,6) AS INTEGER) % ${goalCount});
    INSERT INTO library_files(file_id,name,source_kind,current_version_id,created_at,updated_at)
      SELECT task_id,'复核_' || substr(task_id,6) || '%.md','imported','v2-' || task_id,created_at,updated_at
      FROM tasks WHERE status='confirmed';
    INSERT INTO library_sources(file_id,source_key,display_path)
      SELECT file_id,file_id,name FROM library_files;
    INSERT INTO library_preferences(file_id) SELECT file_id FROM library_files;
    INSERT INTO library_file_versions(version_id,file_id,version_number,sha256,bytes,mime_type,storage_locator,created_at)
      SELECT 'v1-' || file_id,file_id,1,'first',10,'text/markdown','synthetic',created_at FROM library_files
      UNION ALL
      SELECT current_version_id,file_id,2,'second',12,'text/markdown','synthetic',created_at FROM library_files;
    INSERT INTO athena_artifacts(artifact_id,task_id,kind,file_id,current_version_id,description,created_at)
      SELECT file_id,file_id,'deliverable',file_id,'v1-' || file_id,'report',created_at FROM library_files;
    INSERT INTO athena_artifact_versions(artifact_id,version_id,task_id,execution_id,kind,description,created_at)
      SELECT artifact_id,current_version_id,task_id,task_id,kind,description,created_at FROM athena_artifacts;
    UPDATE executions SET result_ref_json=json_set(result_ref_json,'$.report.artifactVersions',
      json_array(json_object('artifactId',task_id,'versionId','v1-' || task_id))) WHERE status='confirmed';
    UPDATE executions SET report_json=json_extract(result_ref_json,'$.report') WHERE status='confirmed';
    INSERT INTO business_events(type,at,task_id,execution_id,payload_json)
      SELECT 'task.awaiting_confirm',started_at,task_id,execution_id,'{}' FROM executions WHERE status='confirmed';
    INSERT INTO business_events(type,at,task_id,execution_id,payload_json)
      SELECT 'task.confirmed',started_at,task_id,execution_id,'{}' FROM executions WHERE status='confirmed';
    COMMIT`)
}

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
  seedDeliveries()
  const goals = new GoalStore(db, work, () => 'main')
  const count = goals.list().reduce((n, item) => n + item.progress.linkedTaskCount, 0)
  assert.equal(count, archived + open)
  const deliveries = [
    measure('goals', () => goals.list().length, goalCount),
    measure('activityResults', () => {
      const page = work.activityPage('before', archived * 2 + 1, 50, true, true)
      return page.items.filter(row => row.type === 'task.confirmed' && row.files?.[0]?.versionId === 'v1-' + row.taskId).length
    }, 50),
    measure('catalogResults', () => catalogRows(db, { view: 'results', limit: 50 }).rows
      .filter(row => row.current_version_number === 1).length, 50),
  ]
  if (work.listSummaries) {
    function listed(filters) {
      const { rows } = work.queryTasks('all', 30, undefined, undefined, undefined, filters)
      const matches = work.listSummaries(rows)
      for (const row of matches) {
        assert.equal(row.deliveryFiles?.[0]?.versionId, 'v1-' + row.taskId)
        assert.equal(row.deliveryFiles[0].versionNumber, 1)
      }
      return matches.length
    }
    deliveries.push(
      measure('withFiles', () => listed({ hasFiles: true }), 30),
      measure('lastFilename', () => listed({ search: '复核_00000%' }), 1),
      measure('missingFilename', () => listed({ search: '未交付.md' }), 0),
      measure('associatedGoal', () => listed({ history: true, search: 'CAFE\u0301 试点 98' }), archived / goalCount),
    )
  }
  const otherFiles = 10000
  db.exec(`BEGIN;
    INSERT INTO library_files(file_id,name,source_kind,current_version_id,created_at,updated_at)
      WITH RECURSIVE counter(n) AS (SELECT 1 UNION ALL SELECT n+1 FROM counter WHERE n<${otherFiles})
      SELECT 'other-' || n,'Import ' || n,'imported','v-' || n,'2026-02-01','2026-02-01' FROM counter;
    INSERT INTO library_file_versions(version_id,file_id,version_number,sha256,bytes,mime_type,storage_locator,created_at)
      SELECT current_version_id,file_id,1,'initial',10,'text/markdown','synthetic',created_at
      FROM library_files WHERE file_id LIKE 'other-%';
    INSERT INTO library_sources(file_id,source_key,display_path)
      SELECT file_id,file_id,name FROM library_files WHERE file_id LIKE 'other-%';
    INSERT INTO library_preferences(file_id) SELECT file_id FROM library_files WHERE file_id LIKE 'other-%';
    COMMIT`)
  const mixed = measure('mixedCatalog', () => catalogRows(db, { view: 'results', limit: 50 }).rows
    .filter(row => row.current_version_id === 'v1-' + row.file_id).length, 50)
  console.log(JSON.stringify({ node: process.version, archived, open, rounds, tests, mixedLibrary: { otherFiles, test: mixed },
    withDeliveries: { goals: goalCount, submittedFiles: archived, tests: deliveries } }, null, 2))
} finally {
  db.close()
}
