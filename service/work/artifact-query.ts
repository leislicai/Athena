import type { DatabaseSync } from 'node:sqlite'
import type { ArtifactRecordRow } from './store.ts'

type Scope = 'task' | 'versions'
type Cursor = { scope: Scope; id: string; before: string | number; artifactId?: string }

function position(scope: Scope, id: string, cursor: string) {
  try {
    const value = JSON.parse(Buffer.from(cursor, 'base64url').toString()) as Cursor
    if (value.scope !== scope || value.id !== id) throw new Error()
    if (scope === 'task' && typeof value.before === 'string' && typeof value.artifactId === 'string') {
      return [value.before, value.artifactId]
    }
    if (scope === 'versions' && typeof value.before === 'number' && Number.isSafeInteger(value.before) && value.before > 0) {
      return [value.before]
    }
  } catch { /* Invalid and foreign positions have the same public error. */ }
  throw new Error('athena-work: invalid or mismatched artifact cursor')
}

/** Only fetch the visible page and its lookahead. Newer deliveries cannot shift a saved position. */
export function artifactPage(db: DatabaseSync, scope: Scope, id: string, cursor: string | undefined, limit: number) {
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100) throw new Error('athena-work: invalid artifact page size')
  const after = cursor === undefined ? [] : position(scope, id, cursor)
  const task = scope === 'task'
  const owner = task ? 'av.task_id=? AND av.version_id=a.current_version_id' : 'a.artifact_id=?'
  const boundary = task ? '(av.created_at,av.artifact_id) < (?,?)' : 'v.version_number < ?'
  const order = task ? 'av.created_at DESC,av.artifact_id DESC' : 'v.version_number DESC'
  const rows = db.prepare(`SELECT av.artifact_id,av.kind,a.file_id,v.version_id,f.name,v.version_number,v.mime_type,v.sha256,av.task_id,
    av.execution_id,av.plan_id,av.plan_version,av.step_id,av.request_id,av.request_series,av.request_snapshot_id,av.baseline_id,
    av.tool_call_id,av.message_seq,av.created_at,av.description FROM athena_artifact_versions av
    JOIN athena_artifacts a ON a.artifact_id=av.artifact_id AND a.task_id=av.task_id
    JOIN library_files f ON f.file_id=a.file_id
    JOIN library_file_versions v ON v.version_id=av.version_id AND v.file_id=a.file_id
    WHERE ${owner} ${after.length ? 'AND ' + boundary : ''} ORDER BY ${order} LIMIT ?`)
    .all(id, ...after, limit + 1) as unknown as ArtifactRecordRow[]
  if (rows.length <= limit) return { rows }
  rows.pop()
  const last = rows.at(-1)!
  const token: Cursor = task ? { scope, id, before: last.created_at, artifactId: last.artifact_id }
    : { scope, id, before: last.version_number }
  return { rows, nextCursor: Buffer.from(JSON.stringify(token)).toString('base64url') }
}
