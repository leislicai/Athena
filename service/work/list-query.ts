/** The work page searches public labels only. Never infer a submitted version from a file's current pointer. */
import type { DatabaseSync } from 'node:sqlite'
import type { AthenaTaskFilters, AthenaTaskQueryRequest, AthenaTaskStatus } from '../../contracts/types.ts'
import type { TaskRow } from './store.ts'

const statuses = new Set<AthenaTaskStatus>([
  'awaiting_start', 'planning', 'plan_pending', 'running', 'paused',
  'blocked', 'interrupted', 'awaiting_confirm', 'confirmed', 'cancelled',
])

/** Bind the trusted main session twice. A removed chat's durable work remains in scope, a Lab comparison stays separate. */
export const personalWorkScope = `(t.session_id=? OR t.session_id IN (
  SELECT s.session_id FROM athena_side_chats s WHERE s.main_session=?
    AND NOT EXISTS (SELECT 1 FROM tr_experiment x WHERE x.session=s.session_id)))`

// Both the search predicate and the links shown on a row use this same execution and report.
// Never substitute earlier drafts when the most recent attempt is missing its pins.
export const latestExecutionRow = `SELECT rowid FROM executions WHERE task_id=t.task_id
  ORDER BY started_at DESC,rowid DESC LIMIT 1`
// json_each also walks objects and scalar values. Only array positions have integer keys.
// Use the checked input (ref.json) and guard string elements before applying JSON paths.
const pin = "CASE WHEN ref.type='object' THEN ref.value END"
export const submittedFiles = `JOIN json_each(CASE WHEN json_valid(e.result_ref_json) THEN e.result_ref_json END, '$.report.artifactVersions') ref
    ON typeof(ref.key)='integer' AND json_extract(ref.json,'$.executionId')=e.execution_id
      AND json_extract(ref.json,'$.report.status')='done'
  JOIN athena_artifact_versions av ON av.task_id=t.task_id AND av.execution_id=e.execution_id AND av.kind='deliverable'
    AND av.artifact_id=json_extract(${pin},'$.artifactId') AND av.version_id=json_extract(${pin},'$.versionId')
  JOIN athena_artifacts a ON a.artifact_id=av.artifact_id AND a.task_id=t.task_id
  JOIN library_files f ON f.file_id=a.file_id
  JOIN library_file_versions v ON v.file_id=f.file_id AND v.version_id=av.version_id`

export const currentFiles = `FROM executions e ${submittedFiles}
  WHERE e.rowid=(${latestExecutionRow}) AND e.status=t.status
    AND ((t.status='confirmed' AND json_type(ref.json,'$.accepted')='true')
      OR (t.status='awaiting_confirm' AND json_type(ref.json,'$.accepted') IS NULL))`
const delivered = "t.status IN ('awaiting_confirm','confirmed')"
const scopes = new Set<AthenaTaskQueryRequest['scope']>(['recent', 'all', 'pinned', 'goal', 'goal-link'])

/** Length-independent keyset pages. A cursor from another filter must never silently skip rows. */
export function queryTasks(db: DatabaseSync, scope: AthenaTaskQueryRequest['scope'], limit: number,
  goalId?: string, cursor?: string, main?: string, options?: AthenaTaskFilters): { rows: TaskRow[]; nextCursor?: string } {
  if (!scopes.has(scope)) throw new Error('athena-work: invalid scope')
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100) throw new Error('athena-work: invalid task page size')
  const scoped = scope === 'goal' || scope === 'goal-link'
  if (scoped ? !goalId || typeof goalId !== 'string' : goalId !== undefined) throw new Error('athena-work: invalid goal scope')
  if (scope === 'recent' && cursor !== undefined) throw new Error('athena-work: recent scope does not accept a cursor')
  if (options !== undefined) {
    if (scope !== 'all' && scope !== 'pinned') throw new Error('athena-work: invalid filter scope')
    if (!options || typeof options !== 'object' || Array.isArray(options)
      || (options.search !== undefined && (typeof options.search !== 'string' || options.search.length > 256))
      || (options.history !== undefined && typeof options.history !== 'boolean')
      || (options.hasFiles !== undefined && typeof options.hasFiles !== 'boolean')) throw new Error('athena-work: invalid filters')
  }
  const search = options?.search?.trim().normalize('NFC').toLowerCase() ?? ''
  const relation = options?.relation
  const status = options?.status
  if (relation !== undefined && relation !== 'linked' && relation !== 'independent') throw new Error('athena-work: invalid relation')
  if (status !== undefined && (!statuses.has(status) || (options?.history && status !== 'confirmed' && status !== 'cancelled'))) {
    throw new Error('athena-work: invalid status')
  }
  const filterKey = options?.history || relation || search || status || options?.hasFiles
    ? JSON.stringify([!!options?.history, relation, search, status, !!options?.hasFiles]) : undefined
  if (scope === 'recent') return { rows: db.prepare('SELECT * FROM tasks ORDER BY updated_at DESC, task_id DESC LIMIT 20').all() as unknown as TaskRow[] }
  let after: { updatedAt: string; taskId: string } | undefined
  if (cursor !== undefined) {
    try {
      const decoded = JSON.parse(Buffer.from(cursor, 'base64url').toString()) as { scope: string; goalId?: string; updatedAt: string; taskId: string; filterKey?: string }
      if (decoded.filterKey !== filterKey || decoded.scope !== scope || decoded.goalId !== goalId || typeof decoded.updatedAt !== 'string' || typeof decoded.taskId !== 'string') throw new Error()
      after = decoded
    } catch { throw new Error('athena-work: invalid or mismatched task cursor') }
  }
  if (scope === 'goal-link' && !main) throw new Error('athena-work: missing session')
  const filters: string[] = []
  const args: (string | number)[] = []
  function add(sql: string, ...values: string[]) { filters.push(sql); args.push(...values) }
  if (scope === 'pinned') add('t.pinned=1')
  if (scope === 'goal') add('t.goal_id=?', goalId ?? '')
  if (scope === 'goal-link') add('(t.goal_id IS NULL OR t.goal_id=?)', goalId ?? '')
  if (scoped && main) add(personalWorkScope, main, main)
  if (status) add('t.status=?', status)
  else if (options?.history) add("t.status IN ('confirmed','cancelled')")
  if (relation) add(relation === 'linked' ? 't.goal_id IS NOT NULL' : 't.goal_id IS NULL')
  if (options?.hasFiles) add(`${delivered} AND EXISTS (SELECT 1 ${currentFiles})`)
  if (search) {
    add(`(instr(athena_fold(t.title),?)>0
      OR EXISTS (SELECT 1 FROM goals g WHERE g.goal_id=t.goal_id AND instr(athena_fold(g.title),?)>0)
      OR (${delivered} AND EXISTS (SELECT 1 ${currentFiles} AND instr(athena_fold(f.name),?)>0)))`, search, search, search)
  }
  if (after) add('(t.updated_at,t.task_id) < (?,?)', after.updatedAt, after.taskId)
  const where = filters.length ? 'WHERE ' + filters.join(' AND ') : ''
  const found = db.prepare(`SELECT t.* FROM tasks t ${where} ORDER BY t.updated_at DESC,t.task_id DESC LIMIT ?`)
    .all(...args, limit + 1) as unknown as TaskRow[]
  const rows = found.slice(0, limit)
  const last = rows.at(-1)
  if (found.length <= limit || !last) return { rows }
  const token = { scope, filterKey, ...(scoped ? { goalId } : {}), updatedAt: last.updated_at, taskId: last.task_id }
  return { rows, nextCursor: Buffer.from(JSON.stringify(token)).toString('base64url') }
}
