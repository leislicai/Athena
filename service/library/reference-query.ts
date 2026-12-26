/** Read exact version labels and citations without loading file bodies or the whole catalog. */
import type { DatabaseSync } from 'node:sqlite'
import { isDeepStrictEqual } from 'node:util'
import { resourceRef } from '../../contracts/resource-reference.ts'
import type {
  AthenaDocumentBlockValue, AthenaExecutionFileInputValue, AthenaExecutionFileInputsValue,
  AthenaResourceLinkValue, AthenaResourceRef, AthenaResourceTarget,
} from '../../contracts/types.ts'

interface ReferenceRow {
  file_id: string
  file_name: string
  version_id: string
  version_file_id: string
  version_number: number
  purpose: string
  excerpt: string | null
  source_request_id: string | null
  source_extraction_id: string | null
  block_ids_json: string | null
  location_json: string | null
  excerpt_sha256: string | null
}

interface LinkRow extends ReferenceRow {
  link_id: string
  target_kind: AthenaResourceTarget
  target_id: string
  created_at: string
}

interface InputRow extends ReferenceRow {
  execution_id: string
  sha256: string
}

function reference(row: ReferenceRow) {
  if (row.version_file_id !== row.file_id) throw new Error('athena-library: unknown file version')
  return {
    fileId: row.file_id, fileName: row.file_name, versionId: row.version_id, versionNumber: row.version_number,
    purpose: row.purpose,
    ...(row.excerpt === null ? {} : { excerpt: row.excerpt }),
    ...(row.source_extraction_id === null ? {} : { sourceExtractionId: row.source_extraction_id }),
    ...(row.block_ids_json === null ? {} : { blockIds: JSON.parse(row.block_ids_json) as string[] }),
    ...(row.location_json === null ? {} : { location: JSON.parse(row.location_json) as AthenaDocumentBlockValue['location'] }),
    ...(row.excerpt_sha256 === null ? {} : { excerptSha256: row.excerpt_sha256 }),
  }
}

function linkValue(row: LinkRow): AthenaResourceLinkValue {
  return { ...reference(row), linkId: row.link_id, targetKind: row.target_kind, targetId: row.target_id, createdAt: row.created_at }
}

function inputValue(row: InputRow): AthenaExecutionFileInputValue {
  return { ...reference(row), executionId: row.execution_id, sha256: row.sha256,
    ...(row.source_request_id === null ? {} : { sourceRequestId: row.source_request_id }) }
}

const links = `SELECT l.*,f.name AS file_name,v.file_id AS version_file_id,v.version_number
  FROM resource_links l JOIN library_files f USING(file_id) JOIN library_file_versions v USING(version_id)`
const byTarget = links + ' WHERE l.target_kind=? AND l.target_id=? ORDER BY l.created_at,l.link_id'

/** Keep the numeric cursor contract. Only the visible page needs citation JSON decoded. */
function page<T, V>(cursor: string | undefined, requested: number, read: (count: number, offset: number) => T[], project: (row: T) => V) {
  const offset = Number(cursor ?? 0)
  if (!Number.isSafeInteger(offset) || offset < 0) throw new Error('athena-library: invalid page cursor')
  if (!Number.isSafeInteger(requested)) throw new Error('athena-library: invalid page size')
  const limit = Math.max(1, Math.min(100, requested))
  const rows = read(limit + 1, offset)
  const items = rows.slice(0, limit).map(project)
  return rows.length > limit ? { items, nextCursor: String(offset + limit) } : { items }
}

export function linkById(db: DatabaseSync, id: string): AthenaResourceLinkValue {
  const row = db.prepare(links + ' WHERE l.link_id=?').get(id) as unknown as LinkRow | undefined
  if (!row) throw new Error('athena-library: missing resource link')
  return linkValue(row)
}

export function linkPage(db: DatabaseSync, target: AthenaResourceTarget, id: string, cursor: string | undefined, limit: number) {
  return page(cursor, limit, (count, offset) => db.prepare(byTarget + ' LIMIT ? OFFSET ?')
    .all(target, id, count, offset) as unknown as LinkRow[], linkValue)
}

/** Goal planning and revision checks need the complete ordered selection in one read. */
export function goalMaterials(db: DatabaseSync, goalId: string): AthenaResourceLinkValue[] {
  return (db.prepare(byTarget).all('goal', goalId) as unknown as LinkRow[]).map(linkValue)
}

function boundSubmission(db: DatabaseSync, sessionId: string, requestId: string) {
  const send = db.prepare("SELECT message_seq,refs_json FROM resource_sends WHERE request_id=? AND session_id=? AND status='bound'")
    .get(requestId, sessionId) as { message_seq: number | null; refs_json: string } | undefined
  if (send?.message_seq == null) return
  return { seq: send.message_seq, refs: JSON.parse(send.refs_json) as AthenaResourceRef[] }
}

const refKey = (ref: AthenaResourceRef) => JSON.stringify([ref.fileId, ref.versionId, ref.purpose])

/** Only the final submission can be reused in chat. Match its original order and exact citation scope. */
export function messageLinks(db: DatabaseSync, sessionId: string, messageSeqs: readonly number[], lastRequestId?: string) {
  const seqs = [...new Set(messageSeqs)].filter(seq => Number.isSafeInteger(seq) && seq > 0)
  if (seqs.length > 500) throw new Error('athena-library: too many message sequences')
  const result: Record<string, AthenaResourceLinkValue[]> = Object.fromEntries(seqs.map(seq => [String(seq), []]))
  if (!seqs.length) return result
  const targetIds = seqs.map(seq => `${sessionId}:${String(seq)}`)
  const rows = db.prepare(`${links} WHERE l.target_kind='message' AND l.target_id IN (SELECT value FROM json_each(?))
    ORDER BY l.created_at,l.link_id`).all(JSON.stringify(targetIds)) as unknown as LinkRow[]
  const send = lastRequestId && rows.some(row => row.source_request_id === lastRequestId)
    ? boundSubmission(db, sessionId, lastRequestId) : undefined
  const positions = new Map(send?.refs.map((ref, index) => [refKey(ref), index]))
  for (const row of rows) {
    const seq = row.target_id.slice(sessionId.length + 1)
    const link = linkValue(row)
    if (send && lastRequestId && row.source_request_id === lastRequestId && send.seq === Number(seq)) {
      const index = positions.get(refKey(link))
      if (index !== undefined && isDeepStrictEqual(send.refs[index], resourceRef(link))) {
        result[seq]?.push({ ...link, submittedRequestId: lastRequestId, submission: { index, count: send.refs.length } })
        continue
      }
    }
    result[seq]?.push(link)
  }
  if (send) result[String(send.seq)]?.sort((a, b) =>
    (a.submission?.index ?? send.refs.length) - (b.submission?.index ?? send.refs.length))
  return result
}

/** Editable links must never turn an original passage into a whole file or add a new source. */
export function messageRefs(db: DatabaseSync, sessionId: string, requestId: string, expectedSeq?: number) {
  const send = boundSubmission(db, sessionId, requestId)
  if (!send) return []
  if (expectedSeq !== undefined && send.seq !== expectedSeq) throw new Error('athena-library: different request message')
  const links = messageLinks(db, sessionId, [send.seq])[String(send.seq)] ?? []
  const linked = new Map(links.map(link => [refKey(link), resourceRef(link)]))
  if (send.refs.some(ref => !isDeepStrictEqual(ref, linked.get(refKey(ref))))) {
    throw new Error('athena-library: original message citation changed')
  }
  return send.refs
}

export function executionInputPage(db: DatabaseSync, executionId: string, cursor: string | undefined, limit: number): AthenaExecutionFileInputsValue {
  const manifest = db.prepare('SELECT selection_revision FROM execution_input_manifests WHERE execution_id=?')
    .get(executionId) as { selection_revision: number } | undefined
  if (!manifest) return { executionId, frozen: false, items: [] }
  const result = page(cursor, limit, (count, offset) => db.prepare(`SELECT i.*,f.name AS file_name,v.file_id AS version_file_id,v.version_number
      FROM execution_file_inputs i JOIN library_files f USING(file_id) JOIN library_file_versions v USING(version_id)
      WHERE i.execution_id=? ORDER BY f.name,i.file_id LIMIT ? OFFSET ?`)
    .all(executionId, count, offset) as unknown as InputRow[], inputValue)
  return { executionId, frozen: true, selectionRevision: manifest.selection_revision, ...result }
}

/** Preserve the submitted order, including different versions of the same file. A broken reference must fail the whole selection. */
export function taskSelection(db: DatabaseSync, taskId: string): { revision: number; refs: AthenaResourceLinkValue[] } {
  const row = db.prepare('SELECT selection_revision,refs_json,updated_at FROM task_file_input_selections WHERE task_id=?')
    .get(taskId) as { selection_revision: number; refs_json: string; updated_at: string } | undefined
  if (!row) return { revision: 0, refs: [] }
  const refs = JSON.parse(row.refs_json) as AthenaResourceRef[]
  if (!Array.isArray(refs)) throw new Error('athena-library: invalid task selection')
  if (!refs.length) return { revision: row.selection_revision, refs: [] }
  const labels = db.prepare(`SELECT v.version_number, current.version_id AS current_id, f.name
    FROM json_each(?) ids
    LEFT JOIN library_file_versions v ON v.version_id=json_extract(ids.value,'$[1]') AND v.file_id=json_extract(ids.value,'$[0]')
    LEFT JOIN library_sources s ON s.file_id=v.file_id
    LEFT JOIN library_files f ON f.file_id=s.file_id
    LEFT JOIN library_file_versions current ON current.version_id=f.current_version_id AND current.file_id=f.file_id
    ORDER BY ids.key`).all(JSON.stringify(refs.map(ref => [ref.fileId, ref.versionId]))) as
    { version_number: number | null; current_id: string | null; name: string | null }[]
  return { revision: row.selection_revision, refs: refs.map((ref, index) => {
    const label = labels[index]
    if (label?.version_number == null) throw new Error('athena-library: unknown file version')
    if (label.name === null || label.current_id === null) throw new Error('athena-library: unknown file')
    return { ...resourceRef(ref), linkId: '', fileName: label.name, versionNumber: label.version_number,
      targetKind: 'task', targetId: taskId, createdAt: row.updated_at }
  }) }
}
