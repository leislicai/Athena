/** Run after scripts/athena.py sync. All data lives in memory or in a fresh temporary directory. */
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { performance } from 'node:perf_hooks'
import { GoalPlanning } from '../vendor/deepseek-harness/packages/athena/app-api/src/goal/planning.ts'
import { goalOverview } from '../vendor/deepseek-harness/packages/athena/app-api/src/goal/workspace.ts'
import { LibraryStore } from '../vendor/deepseek-harness/packages/athena/app-api/src/library/store.ts'
import { openWorkDatabase } from '../vendor/deepseek-harness/packages/athena/app-api/src/work/schema.ts'
import { WorkStore } from '../vendor/deepseek-harness/packages/athena/app-api/src/work/store.ts'

const rounds = 11
const tasks = 200
const plans = 80
const files = 1000
const messages = 20000
const sparseFiles = 10000
const frozenAt = '2026-01-02T00:00:00Z'
const db = await openWorkDatabase(':memory:')
const directory = await mkdtemp(join(tmpdir(), 'athena-reads-'))
const work = new WorkStore(db)
const library = new LibraryStore(db, directory)
const planning = new GoalPlanning(() => directory, library, work)

function seed() {
  db.exec(`BEGIN;
    CREATE TEMP TABLE numbers(n INTEGER PRIMARY KEY);
    INSERT INTO numbers WITH RECURSIVE series(n) AS (VALUES(1) UNION ALL SELECT n+1 FROM series WHERE n<${messages})
      SELECT n FROM series;
    INSERT INTO goals(goal_id,title,status,revision,created_at,updated_at)
      VALUES ('goal','History','active',1,'day','day'),('materials','Materials','active',1,'day','day');
    INSERT INTO tasks(task_id,title,objective,goal_id,status,complexity,session_id,created_at,updated_at)
      SELECT 'task-'||n,'Project '||n,'Prepare report','goal','running','complex','main','day','day' FROM numbers WHERE n<=${tasks};
    UPDATE tasks SET status='blocked' WHERE task_id='task-2';
    UPDATE tasks SET status='interrupted' WHERE task_id IN ('task-3','task-4','task-5');
    INSERT INTO task_requirements(requirement_id,task_id,text,source,status,created_at)
      SELECT task_id,task_id,'Check '||task_id,'user','open','day' FROM tasks;
    INSERT INTO executions(execution_id,task_id,session_id,status,started_at,result_ref_json)
      SELECT task_id,task_id,'main','confirmed','day',json_object('executionId',task_id,'messageSeq',1,'messageId','1',
        'report',json_object('status','done','summary','Submitted '||task_id)) FROM tasks;
    INSERT INTO plan_versions(plan_id,task_id,version,status,summary,created_at)
      SELECT 'plan-'||n,'task-1',n,CASE WHEN n=${plans} THEN 'proposed' ELSE 'superseded' END,'Plan '||n,'day'
      FROM numbers WHERE n<=${plans};
    INSERT INTO plan_steps(plan_id,step_id,seq,title)
      SELECT plan_id,'step-'||n,n,'Step '||n FROM plan_versions CROSS JOIN numbers WHERE n<=5 ORDER BY n DESC;
    INSERT INTO library_files(file_id,name,source_kind,current_version_id,created_at,updated_at)
      SELECT printf('f%04d',n),printf('Report %04d.md',n),'imported','v'||n,'day','day' FROM numbers WHERE n<=${files};
    INSERT INTO library_sources(file_id,source_key,display_path) SELECT file_id,file_id,name FROM library_files;
    INSERT INTO library_file_versions(version_id,file_id,version_number,sha256,bytes,mime_type,storage_locator,created_at)
      SELECT current_version_id,file_id,1,'test',10,'text/markdown','synthetic','day' FROM library_files;
    INSERT INTO resource_links(link_id,file_id,version_id,target_kind,target_id,purpose,created_at)
      SELECT file_id,file_id,current_version_id,'goal','materials','read','day' FROM library_files;
    INSERT INTO resource_links(link_id,file_id,version_id,target_kind,target_id,purpose,created_at)
      SELECT 'm'||n,printf('f%04d',1+n%${files}),'v'||(1+n%${files}),'message','main:'||n,'read',
        strftime('%Y-%m-%dT%H:%M:%SZ','2026-01-01',n||' seconds') FROM numbers;
    INSERT INTO execution_input_manifests(execution_id,selection_revision,frozen_at) VALUES ('task-1',1,'${frozenAt}');
    INSERT INTO execution_file_inputs(execution_id,file_id,version_id,sha256,purpose)
      SELECT 'task-1',file_id,current_version_id,'test','read' FROM library_files;
    INSERT INTO task_file_input_selections(task_id,selection_revision,refs_json,updated_at)
      SELECT 'task-1',1,json_group_array(json_object('fileId',file_id,'versionId',current_version_id,'purpose','read')
        ORDER BY file_id DESC),'day' FROM library_files WHERE file_id>'f0900';
    COMMIT`)
}

// An imported folder may have thousands of files but only a handful of actual uses.
function makeSparseCatalog() {
  db.exec(`BEGIN;
    DELETE FROM execution_file_inputs WHERE file_id>'f0010';
    DELETE FROM resource_links WHERE target_kind='message' AND CAST(substr(link_id,2) AS INTEGER)>100;
    INSERT INTO library_files(file_id,name,source_kind,current_version_id,created_at,updated_at)
      SELECT 'extra-'||n,'Extra '||n||'.md','imported','v'||n,'day','day' FROM numbers WHERE n>${files} AND n<=${sparseFiles};
    INSERT INTO library_sources(file_id,source_key,display_path)
      SELECT file_id,file_id,name FROM library_files WHERE file_id LIKE 'extra-%';
    INSERT INTO library_file_versions(version_id,file_id,version_number,sha256,bytes,mime_type,storage_locator,created_at)
      SELECT current_version_id,file_id,1,'test',10,'text/markdown','synthetic','day' FROM library_files WHERE file_id LIKE 'extra-%';
    COMMIT`)
}

async function measure(name, read, verify) {
  verify(await read())
  const prepare = db.prepare
  let prepares = 0
  db.prepare = function (sql) { prepares++; return prepare.call(this, sql) }
  try { verify(await read()) } finally { db.prepare = prepare }
  const times = []
  for (let i = 0; i < rounds; i++) {
    const start = performance.now()
    const value = await read()
    times.push(performance.now() - start)
    verify(value)
  }
  times.sort((a, b) => a - b)
  return { name, prepares, medianMs: Number(times[Math.floor(rounds / 2)].toFixed(3)) }
}

try {
  seed()
  const task = work.task('task-1')
  function verifyPage(page) {
    assert.equal(page.items.length, 50)
    assert.equal(page.items[0].fileId, 'f0001')
    assert.equal(page.items[49].versionId, 'v50')
    assert.equal(page.nextCursor, '50')
  }
  const tests = [
    await measure('taskDetail', () => work.detail(task), value => {
      assert.equal(value.plan.version, plans)
      assert.equal(value.plans.length, plans)
      assert.deepEqual(value.plans.at(-1).steps.map(step => step.seq), [1, 2, 3, 4, 5])
      assert.equal(value.results[0].report.summary, 'Submitted task-1')
    }),
    await measure('goalContext', () => planning.prepare('goal', 'main'), value => {
      assert.equal(value.text.match(/"objective":"Prepare report"/g)?.length, tasks)
      assert.ok(value.text.includes('Submitted task-200') && value.text.includes('Check task-1'))
    }),
    await measure('goalOverview', () => goalOverview(work, 'main', 'goal', []), value => {
      assert.equal(value.nextTask.taskId, 'task-2')
      assert.deepEqual(value.blockedTasks.map(row => row.taskId), ['task-5', 'task-4', 'task-3'])
    }),
    await measure('goalLinksPage', () => library.links('goal', 'materials'), verifyPage),
    await measure('goalLinksAll', () => planning.materials('materials'), rows => {
      assert.equal(rows.length, files)
      assert.equal(rows.at(-1).fileId, 'f1000')
    }),
    await measure('frozenInputs', () => library.executionInputs('task-1', undefined, 50), verifyPage),
    await measure('selection', () => library.selection('task-1'), value => {
      assert.equal(value.refs.length, 100)
      assert.equal(value.refs[0].fileName, 'Report 1000.md')
      assert.equal(value.refs.at(-1).versionId, 'v901')
    }),
    await measure('catalog', () => library.list({ limit: 50 }), page => {
      assert.equal(page.items.length, 50)
      assert.equal(page.items[0].fileId, 'f1000')
      assert.equal(page.items[0].lastUsedAt, frozenAt)
    }),
    await measure('recent', () => library.list({ view: 'recent', limit: 50 }), page => {
      assert.equal(page.items.length, 50)
      assert.equal(page.items[49].fileId, 'f0951')
      assert.equal(page.items[49].lastUsedAt, frozenAt)
    }),
  ]
  makeSparseCatalog()
  tests.push(await measure('sparseRecent', () => library.list({ view: 'recent', limit: 50 }), page => {
    assert.equal(page.items.length, 50)
    assert.equal(page.items[0].fileId, 'f0010')
    assert.equal(page.items[10].fileId, 'f0101')
  }))
  tests.push(await measure('sparseUsed', () => library.list({ sort: 'used', limit: 50, cursor: '100' }), page => {
    assert.equal(page.items.length, 50)
    assert.equal(page.items[0].fileId, 'f0011')
    assert.equal(page.items[1].lastUsedAt, undefined)
  }))
  console.log(JSON.stringify({ node: process.version, sqlite: process.versions.sqlite, tasks, plans, files, messages, sparseFiles, rounds, tests }, null, 2))
} finally {
  db.close()
  await rm(directory, { recursive: true, force: true })
}
