/** Personal library projection. Filing metadata never owns versions or execution inputs. */
import { reviewableDelivery, submittedFiles } from '../work/delivery-query.ts'
import type { DatabaseSync } from 'node:sqlite'
import type { AthenaLibraryListRequest, AthenaLibraryOrganizeRequest } from '../../contracts/types.ts'

export interface FileRow {
  file_id: string; name: string; source_kind: 'imported' | 'external'; current_version_id: string
  current_version_number: number; current_mime_type: string; created_at: string; updated_at: string
  display_path: string; source_path: string | null; root_id: string | null; relative_path: string | null
  source_status: 'online' | 'missing'; pinned_at: string | null; opened_at: string | null; removed_at: string | null
  source_change: 'changed' | 'missing' | null; last_used_at: string | null; bytes: number
  origin: 'imported' | 'external' | 'work' | 'schedule' | 'chat'
  work_id: string | null; work_title: string | null; work_status: string | null; delivered: number
}

// Start with verified deliveries and scheduled outputs, so unrelated library imports do not enter the result sort.
// A submitted work version takes precedence over a scheduled file's newer editable copy.
const deliveries = `WITH candidates AS (
    SELECT a.file_id, av.version_id, a.artifact_id, COALESCE(e.ended_at,av.created_at) delivered_at,
      e.rowid execution_order, ref.key position
    FROM executions e JOIN tasks t ON t.task_id=e.task_id ${submittedFiles}
    WHERE ${reviewableDelivery}
    UNION ALL
    SELECT f.file_id,v.version_id,NULL,f.updated_at,NULL,NULL
    FROM library_preferences p JOIN library_files f ON f.file_id=p.file_id
    JOIN library_file_versions v ON v.file_id=f.file_id AND v.version_id=f.current_version_id
    WHERE p.origin='schedule'
  ), ranked AS (
    SELECT *, ROW_NUMBER() OVER (PARTITION BY file_id ORDER BY artifact_id IS NOT NULL DESC,
      delivered_at DESC, execution_order DESC, position) rn FROM candidates
  )
  SELECT file_id,version_id,artifact_id,delivered_at FROM ranked WHERE rn=1`

// Only the unfiltered results view can select the page before reading full file metadata.
const deliveryPage = `AND file_id IN (SELECT file_id FROM library_sources)
  AND file_id NOT IN (SELECT file_id FROM library_preferences WHERE file_id IS NOT NULL AND removed_at IS NOT NULL)
  ORDER BY delivered_at DESC,file_id DESC LIMIT ? OFFSET ?`

// Indexed lookups let the default view stop after a page even with a large message history.
const lastUse = `NULLIF(MAX(IFNULL(p.opened_at,''),
  IFNULL((SELECT MAX(l.created_at) FROM resource_links l WHERE l.file_id=f.file_id AND l.target_kind='message'),''),
  IFNULL((SELECT MAX(m.frozen_at) FROM execution_file_inputs i JOIN execution_input_manifests m USING(execution_id)
    WHERE i.file_id=f.file_id),'')), '')`

// Ordering by use needs one timestamp per file. Recent can also skip unused imports entirely.
const groupedUse = `JOIN (
  SELECT file_id,NULLIF(MAX(stamp),'') last_use FROM (
    SELECT file_id,opened_at stamp FROM library_preferences WHERE opened_at IS NOT NULL
    UNION ALL SELECT file_id,MAX(created_at) FROM resource_links INDEXED BY athena_message_file_use
      WHERE target_kind='message' GROUP BY file_id
    UNION ALL SELECT i.file_id,MAX(m.frozen_at) FROM execution_file_inputs i
      JOIN execution_input_manifests m USING(execution_id) GROUP BY i.file_id
  ) GROUP BY file_id
) u ON u.file_id=f.file_id`

function projection(view: AthenaLibraryListRequest['view'] | 'file', sort?: AthenaLibraryListRequest['sort'], pageFirst = false) {
  const results = view === 'results'
  const version = results ? 'd.version_id' : 'f.current_version_id'
  const updated = results ? 'd.delivered_at' : 'f.updated_at'
  const usage = view === 'recent' ? groupedUse : sort === 'used' ? 'LEFT ' + groupedUse : ''
  const usedAt = usage ? 'u.last_use' : view === 'file' ? "NULLIF(p.opened_at,'')" : lastUse
  return `SELECT f.file_id,f.name,f.source_kind,f.created_at,${updated} updated_at,${version} current_version_id, s.display_path,s.source_path,s.root_id,s.relative_path,
  CASE WHEN s.root_id IS NULL OR r.status='offline' OR p.source_change='missing' THEN 'missing' ELSE 'online' END source_status,
  v.version_number current_version_number,v.mime_type current_mime_type,v.bytes,
  p.pinned_at,p.opened_at,p.removed_at,p.source_change,
  CASE WHEN a.artifact_id IS NOT NULL THEN 'work' ELSE COALESCE(p.origin,f.source_kind) END origin,
  t.task_id work_id,t.title work_title,t.status work_status,${results ? 'd.artifact_id IS NOT NULL' : "a.kind='deliverable'"} delivered,
  ${usedAt} last_used_at
  FROM ${results ? `(${deliveries} ${pageFirst ? deliveryPage : ''}) d JOIN library_files f ON f.file_id=d.file_id` : 'library_files f'}
  JOIN library_sources s ON s.file_id=f.file_id
  JOIN library_file_versions v ON v.file_id=f.file_id AND v.version_id=${version}
  LEFT JOIN library_roots r ON r.root_id=s.root_id
  LEFT JOIN library_preferences p ON p.file_id=f.file_id
  LEFT JOIN athena_artifacts a ON a.artifact_id=${results ? 'd.artifact_id' : `(
    SELECT ax.artifact_id FROM athena_artifacts ax WHERE ax.file_id=f.file_id
    ORDER BY ax.kind='deliverable' DESC, ax.created_at DESC,ax.artifact_id LIMIT 1)`}
  LEFT JOIN tasks t ON t.task_id=a.task_id
  ${usage}`
}
const format = `CASE
  WHEN lower(name) GLOB '*.docx' OR lower(name) GLOB '*.doc' THEN 'document'
  WHEN lower(name) GLOB '*.xls*' OR lower(name) GLOB '*.csv' OR lower(name) GLOB '*.tsv' THEN 'sheet'
  WHEN lower(name) GLOB '*.ppt*' THEN 'slides'
  WHEN lower(name) GLOB '*.pdf' THEN 'pdf'
  WHEN current_mime_type LIKE 'image/%' THEN 'image'
  WHEN current_mime_type LIKE 'text/%' OR current_mime_type IN ('application/json','application/xml') THEN 'text'
  ELSE 'other' END`

export function catalogFile(db: DatabaseSync, id: string): FileRow | undefined {
  return db.prepare(projection('file') + ' WHERE f.file_id=?').get(id) as FileRow | undefined
}

/** Filter before paging. Exact directory scope uses literal prefixes, even with %, _ or mixed case. */
export function catalogRows(db: DatabaseSync, request: AthenaLibraryListRequest, directory?: string) {
  const offset = Number(request.cursor ?? 0)
  const limit = Math.max(1, Math.min(100, request.limit ?? 50))
  if (!Number.isSafeInteger(offset) || offset < 0 || !Number.isInteger(limit)) throw new Error('athena-library: invalid page')
  const filters = [request.view === 'removed' ? 'removed_at IS NOT NULL' : 'removed_at IS NULL']
  const values: string[] = []
  const add = (rule: string, value: string) => { filters.push(rule); values.push(value) }
  if (request.query?.trim()) add('instr(athena_fold(name),athena_fold(?))>0', request.query.trim())
  if (request.rootId !== undefined) add('root_id=?', request.rootId)
  if (request.sourceKind) add('source_kind=?', request.sourceKind)
  if (request.origin) add('origin=?', request.origin)
  if (request.format) add(format + '=?', request.format)
  if (directory !== undefined) {
    const prefix = directory ? directory + '/' : ''
    filters.push("substr(relative_path,1,length(?))=? AND instr(substr(relative_path,length(?)+1),'/')=0")
    values.push(prefix, prefix, prefix)
  }
  if (request.view === 'recent') filters.push('last_used_at IS NOT NULL')
  if (request.view === 'pinned') filters.push('pinned_at IS NOT NULL')
  const results = request.view === 'results'
  const pageFirst = results && filters.length === 1 && (!request.sort || request.sort === 'updated')
  const order = request.sort === 'name' ? 'name COLLATE NOCASE ASC' : request.sort === 'created' ? 'created_at DESC'
    : request.sort === 'used' || request.view === 'recent' ? 'last_used_at DESC'
      : request.view === 'pinned' && !request.sort ? 'pinned_at DESC' : request.view === 'removed' && !request.sort ? 'removed_at DESC' : 'updated_at DESC'
  const source = projection(request.view, request.sort, pageFirst)
  const rows = db.prepare(`SELECT * FROM (${source}) WHERE ${filters.join(' AND ')}
    ORDER BY ${order},file_id DESC ${pageFirst ? '' : 'LIMIT ? OFFSET ?'}`).all(...values, limit + 1, offset) as unknown as FileRow[]
  return { rows: rows.slice(0, limit), ...(rows.length > limit ? { nextCursor: String(offset + limit) } : {}) }
}

/** Caller owns the transaction so a missing ID cannot leave a partially organized selection. */
export function organizeFiles(db: DatabaseSync, request: AthenaLibraryOrganizeRequest) {
  const ids = [...new Set(request.fileIds)]
  if (!ids.length || ids.length > 500) throw new Error('athena-library: invalid selection')
  const action = request.action
  if (!['pin','unpin','remove','restore'].includes(action)) throw new Error('athena-library: invalid operation')
  const stamp = new Date().toISOString()
  const update = action === 'pin' || action === 'unpin' ? 'pinned_at=excluded.pinned_at'
    : 'removed_at=excluded.removed_at,pinned_at=NULL'
  const batch = JSON.stringify(ids)
  const available = db.prepare(`SELECT COUNT(*) AS n FROM json_each(?) ids
    JOIN library_files f ON f.file_id=ids.value JOIN library_sources s ON s.file_id=f.file_id
    JOIN library_file_versions v ON v.version_id=f.current_version_id AND v.file_id=f.file_id
    LEFT JOIN library_preferences p ON p.file_id=f.file_id
    WHERE ids.type='text' AND (?<>'pin' OR p.removed_at IS NULL)`).get(batch, action)
  if (available?.n !== ids.length) throw new Error('athena-library: file unavailable')
  db.prepare(`INSERT INTO library_preferences(file_id,pinned_at,removed_at)
    SELECT value,?,? FROM json_each(?) WHERE true
    ON CONFLICT(file_id) DO UPDATE SET ${update}`)
    .run(action === 'pin' ? stamp : null, action === 'remove' ? stamp : null, batch)
  return { updated: ids.length }
}
