/** Full history projections. Unlike list summaries, a malformed result or plan must fail the detail read. */
import type { DatabaseSync } from 'node:sqlite'
import type {
  AthenaExecutionValue, AthenaPlanStepValue, AthenaPlanValue, AthenaProjectPlanScope, AthenaResultRef,
  AthenaTaskDetail, AthenaWorkReport,
} from '../../contracts/types.ts'
import type { ExecutionRow, PlanRow, RequirementRow, StepRow, TaskRow } from './store.ts'
import { planningSources } from './artifact-query.ts'

export function stepValue(row: StepRow): AthenaPlanStepValue {
  return {
    stepId: row.step_id, seq: row.seq, title: row.title,
    ...(row.detail === null ? {} : { detail: row.detail }),
    ...(row.expected_output === null ? {} : { expectedOutput: row.expected_output }),
    status: row.status,
  }
}

export function planValue(row: PlanRow, steps: readonly StepRow[]): AthenaPlanValue {
  return {
    planId: row.plan_id, taskId: row.task_id, version: row.version, status: row.status,
    summary: row.summary, steps: steps.map(stepValue),
    ...(row.project_scope_json === null || row.project_scope_json === undefined ? {}
      : { projectScope: JSON.parse(row.project_scope_json) as AthenaProjectPlanScope }),
    ...(row.source_user_seq === null ? {} : { sourceUserSeq: row.source_user_seq }),
    createdAt: row.created_at, ...(row.approved_at === null ? {} : { approvedAt: row.approved_at }),
  }
}

export function executionValue(row: ExecutionRow): AthenaExecutionValue {
  return {
    executionId: row.execution_id, taskId: row.task_id, sessionId: row.session_id,
    ...(row.plan_id === null ? {} : { planId: row.plan_id }),
    ...(row.plan_version === null ? {} : { planVersion: row.plan_version }),
    status: row.status,
    ...(row.anchor_user_seq === null ? {} : { anchorUserSeq: row.anchor_user_seq }),
    ...(row.anchor_turn_seq === null ? {} : { anchorTurnSeq: row.anchor_turn_seq }),
    ...(row.last_seq === null ? {} : { lastSeq: row.last_seq }),
    startedAt: row.started_at, ...(row.ended_at === null ? {} : { endedAt: row.ended_at }),
    ...(row.report_json === null ? {} : { report: JSON.parse(row.report_json) as AthenaWorkReport }),
    ...(row.result_ref_json === null ? {} : { resultRef: JSON.parse(row.result_ref_json) as AthenaResultRef }),
  }
}

export function requirementValue(row: RequirementRow): AthenaTaskDetail['requirements'][number] {
  return { requirementId: row.requirement_id, text: row.text, status: row.status, source: row.source }
}

/** Limit planning to the supplied, already visible tasks. The prompt needs no plans, bindings or instructions. */
export function planningHistory(db: DatabaseSync, tasks: readonly TaskRow[]) {
  const outcomes = tasks.map(task => ({
    title: task.title, objective: task.objective, status: task.status,
    results: [] as AthenaResultRef[], requirements: [] as AthenaTaskDetail['requirements'][number][],
  }))
  if (!tasks.length) return { outcomes, sources: [] }
  const ids = JSON.stringify(tasks.map(task => task.task_id))
  const results = db.prepare(`SELECT ids.key AS position,e.result_ref_json FROM json_each(?) ids
    JOIN executions e ON e.task_id=ids.value WHERE e.result_ref_json IS NOT NULL
    ORDER BY ids.key,e.started_at,e.rowid`).all(ids) as { position: number; result_ref_json: string }[]
  for (const row of results) outcomes[row.position]!.results.push(JSON.parse(row.result_ref_json) as AthenaResultRef)
  const requirements = db.prepare(`SELECT ids.key AS position,r.* FROM json_each(?) ids
    JOIN task_requirements r ON r.task_id=ids.value ORDER BY ids.key,r.created_at,r.rowid`)
    .all(ids) as unknown as (RequirementRow & { position: number })[]
  for (const row of requirements) outcomes[row.position]!.requirements.push(requirementValue(row))
  return { outcomes, sources: planningSources(db, ids) }
}

/** Read steps once even for a task with many revised plans. Step IDs may repeat across revisions. */
export function planHistory(db: DatabaseSync, plans: readonly PlanRow[]): AthenaPlanValue[] {
  if (!plans.length) return []
  const steps = db.prepare(`SELECT s.* FROM json_each(?) ids JOIN plan_steps s ON s.plan_id=ids.value
    ORDER BY ids.key,s.seq,s.step_id`).all(JSON.stringify(plans.map(plan => plan.plan_id))) as unknown as StepRow[]
  const byPlan = new Map<string, StepRow[]>()
  for (const step of steps) {
    const list = byPlan.get(step.plan_id)
    if (list) list.push(step)
    else byPlan.set(step.plan_id, [step])
  }
  return plans.map(plan => planValue(plan, byPlan.get(plan.plan_id) ?? []))
}

/** A request can predate its task binding. Only expose a position in the original, surviving human chat. */
export function instructionPositions(db: DatabaseSync, task: TaskRow, instructions: readonly {
  requestId: string; key: string; quote: string; previous?: string
}[]): NonNullable<AthenaTaskDetail['currentInstructions']> {
  if (!instructions.length) return []
  const rows = db.prepare(`SELECT request_id,user_seq FROM turn_bindings
    WHERE request_id IN (SELECT value FROM json_each(?)) AND session_id=? AND origin='human'
      AND (task_id=? OR task_id IS NULL) AND user_seq IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM athena_side_state WHERE session_id=? AND state='deleted')`)
    .all(JSON.stringify(instructions.map(item => item.requestId)), task.session_id, task.task_id, task.session_id) as
    { request_id: string; user_seq: number }[]
  const sequence = new Map(rows.map(row => [row.request_id, row.user_seq]))
  return instructions.map(({ requestId, ...item }) => {
    const userSeq = sequence.get(requestId)
    return userSeq === undefined ? item : { ...item, userSeq }
  })
}
