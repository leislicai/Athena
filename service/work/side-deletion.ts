import type { DatabaseSync } from 'node:sqlite'
import type { TaskRow } from './store.ts'

// A mention, a search hit, or a link to a long-term goal does not transfer work.
// An execution, plan, or accepted work action in a surviving chat does.
const participation = `
  SELECT task_id,session_id FROM tasks
  UNION ALL SELECT task_id,session_id FROM executions
  UNION ALL SELECT task_id,session_id FROM conversation_work_actions WHERE status <> 'failed'
  UNION ALL SELECT p.task_id,c.session_id FROM athena_plan_chats c JOIN plan_versions p USING(plan_id)
    WHERE p.status <> 'superseded'`

export function survivingChat(db: DatabaseSync, taskId: string, excluded: string): string | undefined {
  const row = db.prepare(`SELECT session_id FROM (${participation}) WHERE task_id=? AND session_id<>?
    AND session_id NOT IN (SELECT session_id FROM athena_side_state WHERE state='deleted') LIMIT 1`)
    .get(taskId, excluded)
  return row?.session_id as string | undefined
}

/** Snapshot for preview and final commit. Count a document once even if several versions exist. */
export function sideDeletionScope(db: DatabaseSync, session: string) {
  const open = db.prepare(`SELECT t.* FROM tasks t WHERE t.status NOT IN ('cancelled','confirmed')
    AND t.task_id IN (SELECT task_id FROM (${participation}) WHERE session_id=?) ORDER BY t.task_id`)
    .all(session) as unknown as TaskRow[]
  const exclusive: string[] = []
  const shared: string[] = []
  let active = 0
  for (const task of open) {
    if (survivingChat(db, task.task_id, session)) shared.push(task.task_id)
    else {
      exclusive.push(task.task_id)
      if (task.status === 'running' || task.status === 'planning') active++
    }
  }
  const files = db.prepare(`SELECT DISTINCT a.file_id FROM athena_artifact_versions v
    JOIN athena_artifacts a USING(artifact_id) JOIN executions e ON e.execution_id=v.execution_id
    WHERE e.session_id=? AND v.kind='deliverable' ORDER BY a.file_id`).all(session)
  const reports = db.prepare(`SELECT execution_id FROM executions e WHERE session_id=? AND result_ref_json IS NOT NULL
    AND NOT EXISTS (SELECT 1 FROM athena_artifact_versions v WHERE v.execution_id=e.execution_id AND v.kind='deliverable')
    ORDER BY execution_id`).all(session)
  const actions = db.prepare(`SELECT action_id,status FROM conversation_work_actions
    WHERE session_id=? AND status IN ('queued','running') ORDER BY action_id`).all(session)
  const running = db.prepare("SELECT execution_id FROM executions WHERE session_id=? AND status='running' ORDER BY execution_id").all(session)
  return {
    exclusive, shared, active, pending: exclusive.length - active, files: files.length, reports: reports.length,
    processing: running.length > 0 || actions.length > 0,
    snapshot: { session, tasks: open.map(t => [t.task_id, t.status, t.detail_revision]), exclusive, files, reports, actions, running }
  }
}
