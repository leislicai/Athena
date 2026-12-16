import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import type { DatabaseSync } from 'node:sqlite'
import { openWorkDatabase } from '../../service/work/schema.ts'
import { WorkStore } from '../../service/work/store.ts'

let directory: string | undefined
let db: DatabaseSync | undefined

afterEach(() => {
  db?.close()
  db = undefined
  if (directory !== undefined) rmSync(directory, { recursive: true, force: true })
  directory = undefined
})

it('restores interrupted progress on the same task and execution without starting a continuation', async () => {
  directory = mkdtempSync(join(tmpdir(), 'athena-work-recovery-'))
  const path = join(directory, 'work.sqlite')
  db = await openWorkDatabase(path)
  const first = new WorkStore(db)
  const task = first.createTask({ title: 'Continue the report', objective: 'Finish the saved plan', complex: true, sessionId: 'session-recovery' })
  const plan = first.createPlan(task.task_id, 'Prepare and publish the report', [
    { stepId: 'prepare', title: 'Prepare the report' },
    { stepId: 'publish', title: 'Publish the report' },
  ])
  first.approvePlan(plan.plan_id, plan.version)
  first.updateStep(plan.plan_id, plan.version, 'prepare', 'completed')
  first.updateStep(plan.plan_id, plan.version, 'publish', 'in_progress')
  first.updateTask(task.task_id, { status: 'running' })
  const execution = first.startExecution({ taskId: task.task_id, sessionId: task.session_id, planId: plan.plan_id, planVersion: plan.version })
  const priorEventSeq = first.lastSeq
  db.close()

  db = await openWorkDatabase(path)
  const reopened = new WorkStore(db)
  reopened.recoverInterrupted()

  const detail = reopened.detail(reopened.task(task.task_id)!)
  expect(detail).toMatchObject({ status: 'interrupted', group: 'needs_resume' })
  expect(detail.executions.map(item => item.executionId)).toEqual([execution.execution_id])
  expect(detail.executions[0]).toMatchObject({ status: 'interrupted', sessionId: task.session_id })
  expect(detail.plans[0]?.steps.map(step => step.status)).toEqual(['completed', 'in_progress'])
  expect(reopened.events(priorEventSeq).map(event => ({ type: event.type, taskId: event.taskId, executionId: event.executionId })))
    .toEqual([{ type: 'execution.interrupted', taskId: task.task_id, executionId: execution.execution_id }])
})
