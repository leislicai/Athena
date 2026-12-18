/** Personal library projection. Filing metadata never owns versions or execution inputs. */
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

// A submitted work version may differ from the latest editable copy of the same file.
const deliveries = `LEFT JOIN (
  SELECT a.file_id, av.version_id, a.artifact_id, COALESCE(e.ended_at,av.created_at) delivered_at,
    ROW_NUMBER() OVER (PARTITION BY a.file_id ORDER BY COALESCE(e.ended_at,av.created_at) DESC, e.execution_id DESC) rn
  FROM executions e JOIN json_each(CASE WHEN json_valid(e.report_json) THEN e.report_json END,'$.artifactVersions') ref
  JOIN athena_artifact_versions av ON av.execution_id=e.execution_id AND av.task_id=e.task_id
    AND av.artifact_id=json_extract(ref.value,'$.artifactId') AND av.version_id=json_extract(ref.value,'$.versionId')
  JOIN athena_artifacts a ON a.artifact_id=av.artifact_id AND a.task_id=e.task_id
  WHERE av.kind='deliverable' AND e.status IN ('awaiting_confirm','confirmed')
) d ON d.file_id=f.file_id AND d.rn=1`

function projection(results = false) {
  const version = results ? 'COALESCE(d.version_id,f.current_version_id)' : 'f.current_version_id'
  const updated = results ? 'COALESCE(d.delivered_at,f.updated_at)' : 'f.updated_at'
  return `SELECT f.file_id,f.name,f.source_kind,f.created_at,${updated} updated_at,${version} current_version_id, s.display_path,s.source_path,s.root_id,s.relative_path,
  CASE WHEN s.root_id IS NULL OR r.status='offline' OR p.source_change='missing' THEN 'missing' ELSE 'online' END source_status,
  v.version_number current_version_number,v.mime_type current_mime_type,v.bytes,
  p.pinned_at,p.opened_at,p.removed_at,p.source_change,
  CASE WHEN a.artifact_id IS NOT NULL THEN 'work' ELSE COALESCE(p.origin,f.source_kind) END origin,
  t.task_id work_id,t.title work_title,t.status work_status,${results ? 'd.version_id IS NOT NULL' : "a.kind='deliverable'"} delivered,
  NULLIF(MAX(IFNULL(p.opened_at,''),IFNULL(usage.last_use,'')), '') last_used_at
  FROM library_files f JOIN library_sources s USING(file_id)
  ${results ? deliveries : ''}
  JOIN library_file_versions v ON v.file_id=f.file_id AND v.version_id=${version}
  LEFT JOIN library_roots r ON r.root_id=s.root_id
  LEFT JOIN library_preferences p ON p.file_id=f.file_id
  LEFT JOIN athena_artifacts a ON a.artifact_id=${results ? 'd.artifact_id' : `(
    SELECT ax.artifact_id FROM athena_artifacts ax WHERE ax.file_id=f.file_id
    ORDER BY ax.kind='deliverable' DESC, ax.created_at DESC,ax.artifact_id LIMIT 1)`}
  LEFT JOIN tasks t ON t.task_id=a.task_id`
}
const usageJoin = ` LEFT JOIN (SELECT file_id,MAX(used_at) last_use FROM (
  SELECT file_id,created_at used_at FROM resource_links WHERE target_kind='message'
  UNION ALL SELECT i.file_id,m.frozen_at FROM execution_file_inputs i JOIN execution_input_manifests m USING(execution_id)
) GROUP BY file_id) usage ON usage.file_id=f.file_id`
const format = `CASE
  WHEN lower(name) GLOB '*.docx' OR lower(name) GLOB '*.doc' THEN 'document'
  WHEN lower(name) GLOB '*.xls*' OR lower(name) GLOB '*.csv' OR lower(name) GLOB '*.tsv' THEN 'sheet'
  WHEN lower(name) GLOB '*.ppt*' THEN 'slides'
  WHEN lower(name) GLOB '*.pdf' THEN 'pdf'
  WHEN current_mime_type LIKE 'image/%' THEN 'image'
  WHEN current_mime_type LIKE 'text/%' OR current_mime_type IN ('application/json','application/xml') THEN 'text'
  ELSE 'other' END`

export function catalogFile(db: DatabaseSync, id: string): FileRow | undefined {
  return db.prepare(projection() + ' LEFT JOIN (SELECT NULL last_use) usage ON 1 WHERE f.file_id=?').get(id) as FileRow | undefined
}

/** Filter before paging. Exact directory scope uses literal prefixes, even with %, _ or mixed case. */
export function catalogRows(db: DatabaseSync, request: AthenaLibraryListRequest, directory?: string) {
  const offset = Number(request.cursor ?? 0)
  const limit = Math.max(1, Math.min(100, request.limit ?? 50))
  if (!Number.isSafeInteger(offset) || offset < 0 || !Number.isInteger(limit)) throw new Error('athena-library: invalid page')
  const filters = [request.view === 'removed' ? 'removed_at IS NOT NULL' : 'removed_at IS NULL']
  const values: string[] = []
  const add = (rule: string, value: string) => { filters.push(rule); values.push(value) }
  if (request.query?.trim()) add('instr(lower(name),lower(?))>0', request.query.trim())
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
  if (request.view === 'results') filters.push("(delivered=1 OR origin='schedule')")
  const order = request.sort === 'name' ? 'name COLLATE NOCASE ASC' : request.sort === 'created' ? 'created_at DESC'
    : request.sort === 'used' || request.view === 'recent' ? 'last_used_at DESC'
      : request.view === 'pinned' && !request.sort ? 'pinned_at DESC' : request.view === 'removed' && !request.sort ? 'removed_at DESC' : 'updated_at DESC'
  const rows = db.prepare(`SELECT * FROM (${projection(request.view === 'results')}${usageJoin}) WHERE ${filters.join(' AND ')}
    ORDER BY ${order},file_id DESC LIMIT ? OFFSET ?`).all(...values, limit + 1, offset) as unknown as FileRow[]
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
  const statement = db.prepare(`INSERT INTO library_preferences(file_id,pinned_at,removed_at) VALUES(?,?,?)
    ON CONFLICT(file_id) DO UPDATE SET ${update}`)
  for (const id of ids) {
    const file = catalogFile(db,id)
    if (!file || (file.removed_at && action === 'pin')) throw new Error('athena-library: file unavailable')
    statement.run(id, action === 'pin' ? stamp : null, action === 'remove' ? stamp : null)
  }
  return { updated: ids.length }
}
