/** Read only the facts used by lists. The detail view still owns full plans and execution history. */
import { currentFiles, latestExecutionRow } from './delivery-query.ts'
import type { DatabaseSync } from 'node:sqlite'
import type { AthenaResultRef, AthenaWorkConversationValue, AthenaWorkReport } from '../../contracts/types.ts'
import type { ExecutionRow, PlanRow, TaskRow } from './store.ts'

/** Tolerate unreadable rows only for list projections. Detail, recovery and decisions keep their strict checks. */
function readProjection<T>(text: string | null): T | undefined {
  if (text === null) return undefined
  try { return JSON.parse(text) as T } catch { return undefined }
}

export function blockedReport(text: string | null) {
  const report = readProjection<AthenaWorkReport>(text)
  if (report?.status === 'blocked' && typeof report.summary === 'string') return report
  return undefined
}

interface SummaryFacts {
  taskId: string
  approved: number | null
  proposed: number | null
  total: number
  done: number
  inProgress: string | null
  resultCount: number
  lastSession: string | null
  report: string | null
  files: string | null
  goalTitle: string | null
  sourceDeleted: number
  lastDeleted: number
}

/** One bound list avoids per-task statements and SQLite's variable limit. No facts are cached between reads. */
export function summaryFacts(db: DatabaseSync, tasks: readonly TaskRow[], list: boolean): Map<string, SummaryFacts> {
  if (!tasks.length) return new Map()
  const rows = db.prepare(`SELECT t.task_id AS taskId, approved.version AS approved,
      (SELECT version FROM plan_versions WHERE task_id=t.task_id AND status='proposed' ORDER BY version DESC LIMIT 1) AS proposed,
      (SELECT count(*) FROM plan_steps WHERE plan_id=approved.plan_id) AS total,
      (SELECT count(*) FROM plan_steps WHERE plan_id=approved.plan_id AND status='completed') AS done,
      (SELECT title FROM plan_steps WHERE plan_id=approved.plan_id AND status='in_progress' ORDER BY seq LIMIT 1) AS inProgress,
      (SELECT count(*) FROM executions WHERE task_id=t.task_id AND result_ref_json IS NOT NULL) AS resultCount,
      last.session_id AS lastSession,
      CASE WHEN t.status='blocked' THEN last.report_json END AS report,
      CASE WHEN t.status='awaiting_confirm' ${list ? "OR t.status='confirmed'" : ''} THEN (
        SELECT json_group_array(DISTINCT json_object('fileId',f.file_id,'versionId',v.version_id,
          'name',f.name,'versionNumber',v.version_number) ORDER BY ref.key) ${currentFiles}
      ) END AS files,
      ${list ? '(SELECT title FROM goals WHERE goal_id=t.goal_id)' : 'NULL'} AS goalTitle,
      EXISTS (SELECT 1 FROM athena_side_state WHERE session_id=t.session_id AND state='deleted') AS sourceDeleted,
      EXISTS (SELECT 1 FROM athena_side_state WHERE session_id=last.session_id AND state='deleted') AS lastDeleted
    FROM json_each(?) ids JOIN tasks t ON t.task_id=ids.value
    LEFT JOIN plan_versions approved ON approved.rowid=(
      SELECT rowid FROM plan_versions WHERE task_id=t.task_id AND status='approved' ORDER BY version DESC LIMIT 1)
    LEFT JOIN executions last ON last.rowid=(${latestExecutionRow})`)
    .all(JSON.stringify(tasks.map(row => row.task_id))) as unknown as SummaryFacts[]
  return new Map(rows.map(row => [row.taskId, row]))
}

/** Keep session-local message numbers inside the authorized task set and original chat. */
export function conversationCards(db: DatabaseSync, session: string, tasks: readonly TaskRow[]):
  Pick<AthenaWorkConversationValue, 'plans' | 'results'> {
  if (!tasks.length) return { plans: [], results: [] }
  const ids = JSON.stringify(tasks.map(row => row.task_id))
  const plans = db.prepare(`SELECT p.task_id, p.plan_id, p.version, p.status, p.source_user_seq
    FROM json_each(?) ids JOIN tasks t ON t.task_id=ids.value JOIN plan_versions p ON p.task_id=t.task_id
    LEFT JOIN athena_plan_chats c ON c.plan_id=p.plan_id
    WHERE coalesce(c.session_id,t.session_id)=? AND (p.source_user_seq IS NOT NULL OR p.status='approved')
    ORDER BY ids.key,p.version DESC`).all(ids, session) as unknown as Pick<PlanRow, 'task_id' | 'plan_id' | 'version' | 'status' | 'source_user_seq'>[]
  const results = db.prepare(`SELECT e.task_id,e.execution_id,e.status,e.result_ref_json
    FROM json_each(?) ids JOIN executions e ON e.task_id=ids.value
    WHERE e.session_id=? AND e.result_ref_json IS NOT NULL ORDER BY ids.key,e.started_at,e.rowid`)
    .all(ids, session) as unknown as Pick<ExecutionRow, 'task_id' | 'execution_id' | 'status' | 'result_ref_json'>[]
  return {
    plans: plans.map(plan => ({
      taskId: plan.task_id, planId: plan.plan_id, version: plan.version, status: plan.status,
      ...(plan.source_user_seq === null ? {} : { sourceUserSeq: plan.source_user_seq, sourceMessageId: String(plan.source_user_seq) }),
    })),
    results: results.flatMap(execution => {
      const ref = readProjection<AthenaResultRef>(execution.result_ref_json)
      if (ref?.executionId !== execution.execution_id || ref.report?.status !== 'done'
        || !Number.isSafeInteger(ref.messageSeq) || ref.messageSeq < 0 || ref.messageId !== String(ref.messageSeq)
        || (ref.accepted !== undefined && typeof ref.accepted !== 'boolean')) return []
      return [{
        taskId: execution.task_id, executionId: execution.execution_id,
        messageSeq: ref.messageSeq, messageId: ref.messageId,
        ...(ref.accepted === undefined ? {} : { accepted: ref.accepted }), status: execution.status,
      }]
    }),
  }
}
