import type { DatabaseSync } from 'node:sqlite'
import type { ArtifactRecordRow } from './store.ts'

type Scope = 'task' | 'versions'
type Cursor = { scope: Scope; id: string; before: string | number; artifactId?: string }

const artifactFields = `av.artifact_id,av.kind,a.file_id,v.version_id,f.name,v.version_number,v.mime_type,v.sha256,av.task_id,
    av.execution_id,av.plan_id,av.plan_version,av.step_id,av.request_id,av.request_series,av.request_snapshot_id,av.baseline_id,
    av.tool_call_id,av.created_at,av.description`

// The captured task and file must both match, even when a version ID is otherwise valid.
const artifactOwner = `JOIN athena_artifacts a ON a.artifact_id=av.artifact_id AND a.task_id=av.task_id
    JOIN library_files f ON f.file_id=a.file_id
    JOIN library_file_versions v ON v.version_id=av.version_id AND v.file_id=a.file_id`

/** Goal prompts include the current process files and deliverables, in task and then artifact order. */
export function planningSources(db: DatabaseSync, taskIds: string) {
  return db.prepare(`SELECT a.file_id AS fileId, v.version_id AS versionId, f.name
    FROM json_each(?) ids JOIN athena_artifact_versions av ON av.task_id=ids.value
    ${artifactOwner} WHERE av.version_id=a.current_version_id
    ORDER BY ids.key, av.created_at DESC,av.artifact_id DESC`)
    .all(taskIds) as { fileId: string; versionId: string; name: string }[]
}

/** Keep the message's own sequence when the same version appears in several turns. */
export function messageArtifacts(db: DatabaseSync, sessionId: string, messageSeqs: readonly number[]) {
  const result = new Map<number, ArtifactRecordRow[]>()
  if (!messageSeqs.length) return result
  if (messageSeqs.length > 200 || messageSeqs.some(seq => !Number.isSafeInteger(seq) || seq < 0)) {
    throw new Error('athena-work: invalid message artifact batch')
  }
  const rows = db.prepare(`SELECT ${artifactFields},m.message_seq FROM message_artifact_versions m
    JOIN athena_artifact_versions av ON av.artifact_id=m.artifact_id AND av.version_id=m.version_id
    ${artifactOwner}
    WHERE m.session_id=? AND m.message_seq IN (SELECT value FROM json_each(?))
    ORDER BY m.message_seq,av.created_at,av.artifact_id`)
    .all(sessionId, JSON.stringify(messageSeqs)) as unknown as (ArtifactRecordRow & { message_seq: number })[]
  for (const row of rows) {
    const group = result.get(row.message_seq)
    if (group) group.push(row)
    else result.set(row.message_seq, [row])
  }
  return result
}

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
  const rows = db.prepare(`SELECT ${artifactFields},av.message_seq FROM athena_artifact_versions av
    ${artifactOwner}
    WHERE ${owner} ${after.length ? 'AND ' + boundary : ''} ORDER BY ${order} LIMIT ?`)
    .all(id, ...after, limit + 1) as unknown as ArtifactRecordRow[]
  if (rows.length <= limit) return { rows }
  rows.pop()
  const last = rows.at(-1)!
  const token: Cursor = task ? { scope, id, before: last.created_at, artifactId: last.artifact_id }
    : { scope, id, before: last.version_number }
  return { rows, nextCursor: Buffer.from(JSON.stringify(token)).toString('base64url') }
}
