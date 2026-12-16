import { createHash } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { Context } from '@deepseek-ai/cordis'
import type { DatabaseSync } from 'node:sqlite'
import { openWorkDatabase } from '../../service/work/schema.ts'
import { WorkStore } from '../../service/work/store.ts'
import { GoalStore } from '../../service/goal/store.ts'
import { WorkRuntime } from '../../adapters/dsh/host/work/runtime.ts'
import { LibraryStore } from '../../service/library/store.ts'
import { normalizeProjectScope } from '../../service/work/project-path.ts'

describe('Athena selected project execution persistence', () => {
  let db: DatabaseSync | undefined
  let directory: string | undefined
  afterEach(() => {
    db?.close()
    db = undefined
    if (directory !== undefined) rmSync(directory, { recursive: true, force: true })
    directory = undefined
  })

  it('normalizes project-internal absolute scope paths and rejects paths outside the selected root', () => {
    const normalized = normalizeProjectScope('/private/tmp/project', { displayPath: '/not-authoritative', summary: 'inspect',
      paths: ['/private/tmp/project/src/a.ts'], actions: ['read'], commands: [] })
    expect(normalized).toMatchObject({ displayPath: '/private/tmp/project', paths: ['src/a.ts'] })
    expect(() => normalizeProjectScope('/private/tmp/project', { displayPath: '/private/tmp/project', summary: 'inspect',
      paths: ['/private/tmp/other/a.ts'], actions: [], commands: [] })).toThrow(/inside the selected project/)
  })

  it('keeps the approved scope, actual command result and file changes on one execution', async () => {
    db = await openWorkDatabase(':memory:')
    const store = new WorkStore(db)
    const task = store.createTask({ title: 'Project check', objective: 'Update one file and run its test', complex: true, sessionId: 'project-session' })
    const selection = store.setProjectSelection({ sessionId: 'project-session', requestId: 'project-request', sourcePath: '/tmp/project', displayName: 'project', displayPath: '/tmp/project' })
    expect(selection.displayPath).toBe('/tmp/project')
    store.associateProjectSelection('project-request', 'project-session', task.task_id)
    const scope = { displayPath: '/tmp/project', summary: 'Update one file and verify it.', paths: ['src/sample.ts'], actions: ['Edit the function'], commands: ['npm test -- sample'] }
    const plan = store.createPlan(task.task_id, 'Update and verify.', [{ title: 'Edit and test' }], undefined, scope)
    expect(store.planValue(plan).projectScope).toEqual(scope)
    store.approvePlan(plan.plan_id, plan.version)
    const execution = store.startExecution({ taskId: task.task_id, sessionId: task.session_id,
      planId: plan.plan_id, planVersion: plan.version })
    store.bindProjectExecution({ executionId: execution.execution_id, taskId: task.task_id, projectRoot: '/tmp/project', planId: plan.plan_id,
      planVersion: plan.version, scope, approvedAt: '2026-11-14T00:00:00.000Z' })
    store.saveProjectBaseline(execution.execution_id, 'src/sample.ts', 'before\n', 'before-sha')
    store.saveProjectCommand(execution.execution_id, 'call-1', 'npm test -- sample', { cwd: '/tmp/project', exitCode: 0, timedOut: false, aborted: false,
      stdout: { text: 'passed', truncated: false }, stderr: { text: '', truncated: false } })
    store.saveProjectChange(execution.execution_id, 'src/sample.ts', 'before-sha', 'after-sha', ['-before', '+after'])

    expect(store.projectExecution(execution.execution_id)).toMatchObject({ taskId: task.task_id, executionId: execution.execution_id,
      project: { planId: plan.plan_id, planVersion: plan.version, scope }, commands: [{ toolCallId: 'call-1', command: 'npm test -- sample', cwd: '/tmp/project', exitCode: 0, stdout: { text: 'passed' } }],
      changes: [{ path: 'src/sample.ts', beforeSha256: 'before-sha', afterSha256: 'after-sha', diff: ['-before', '+after'] }] })
    expect(store.projectExecution('legacy-execution')).toBeUndefined()
  })

  it('freezes a real project file diff at report time and never rewrites completed history', async () => {
    directory = mkdtempSync(join(tmpdir(), 'athena-m4c-project-'))
    const file = join(directory, 'src', 'sample.ts')
    mkdirSync(join(directory, 'src'))
    writeFileSync(file, 'const value = 1\n')
    db = await openWorkDatabase(':memory:')
    const store = new WorkStore(db)
    const task = store.createTask({ title: 'Edit project', objective: 'Change one value', complex: true, sessionId: 'project-session' })
    store.setProjectSelection({ sessionId: 'project-session', requestId: 'project-request', sourcePath: directory, displayName: 'project', displayPath: directory })
    store.associateProjectSelection('project-request', 'project-session', task.task_id)
    const command = 'node -e \'process.stdout.write("project-check-ok\\n")\''
    const scope = { displayPath: directory, summary: 'Change one value', paths: ['src/sample.ts'], actions: ['Edit value'], commands: [command] }
    const plan = store.createPlan(task.task_id, 'Change and verify', [{ title: 'Edit and verify' }], undefined, scope)
    store.approvePlan(plan.plan_id, plan.version)
    const execution = store.startExecution({ taskId: task.task_id, sessionId: task.session_id,
      planId: plan.plan_id, planVersion: plan.version })
    store.bindProjectExecution({ executionId: execution.execution_id, taskId: task.task_id, projectRoot: directory, planId: plan.plan_id,
      planVersion: plan.version, scope, approvedAt: '2026-11-14T00:00:00.000Z' })
    const before = 'const value = 1\n'
    store.saveProjectBaseline(execution.execution_id, 'src/sample.ts', before, createHash('sha256').update(before).digest('hex'))
    const commandResult = spawnSync('bash', ['-c', command], { cwd: directory, encoding: 'utf8' })
    expect(commandResult.status).toBe(0)
    store.saveProjectCommand(execution.execution_id, 'call-1', command, { cwd: directory, exitCode: commandResult.status, signal: commandResult.signal,
      timedOut: false, aborted: false, stdout: { text: commandResult.stdout, truncated: false },
      stderr: { text: commandResult.stderr, truncated: false } })
    writeFileSync(file, 'const value = 2\n')
    const runtime = new WorkRuntime({} as Context, store, new GoalStore(db, store), undefined, undefined, undefined, undefined,
      join(directory, 'workspaces'))
    await runtime.freezeProjectExecution(execution.execution_id)
    const frozen = store.projectExecution(execution.execution_id)
    expect(frozen?.changes[0]?.path).toBe('src/sample.ts')
    expect(frozen?.changes[0]?.diff).toEqual(['-const value = 1', '+const value = 2'])
    expect(frozen?.commands[0]).toMatchObject({ command, cwd: directory, exitCode: 0, stdout: { text: 'project-check-ok\n' } })
    const processFolder = join(directory, 'taskRoot', '02_过程')
    mkdirSync(processFolder, { recursive: true })
    store.taskWorkspace(task.task_id, 'taskRoot')
    store.markTaskWorkspaceReady(task.task_id, 'taskRoot')
    const artifactFile = join(processFolder, 'verification.md')
    writeFileSync(artifactFile, 'project-check-ok\n')
    const imported = await new LibraryStore(db, join(directory, 'managed'), store).importFile(artifactFile)
    const artifactId = store.registerArtifact({ taskId: task.task_id, kind: 'process', fileId: imported.file.fileId, versionId: imported.version.versionId,
      description: 'Project test command result', executionId: execution.execution_id, planId: plan.plan_id, planVersion: plan.version })
    expect((db.prepare('SELECT execution_id FROM athena_artifact_versions WHERE artifact_id=?').get(artifactId) as { execution_id: string }).execution_id).toBe(execution.execution_id)
    writeFileSync(file, 'const value = 3\n')
    expect(store.projectExecution(execution.execution_id)?.changes[0]?.diff).toEqual(['-const value = 1', '+const value = 2'])
  })
})
