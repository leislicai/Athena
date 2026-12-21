/** Athena library metadata, immutable text versions, and execution input manifests. */

import { createHash, randomUUID } from 'node:crypto'
import { createReadStream, readFileSync } from 'node:fs'
import { access, constants, chmod, mkdir, open, readFile, readdir, realpath, rename, rm, stat } from 'node:fs/promises'
import { basename, dirname, extname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import { isDeepStrictEqual } from 'node:util'
import { documentMarker, isPassage, resourceRef } from '../../contracts/resource-reference.ts'
import { RemoteError } from '@athena/platform/typert-protocol'
import type {
  AthenaExecutionFileInputValue, AthenaExecutionFileInputsValue, AthenaLibraryBrowseEntry, AthenaLibraryFileValue,
  AthenaLibraryListRequest, AthenaLibraryManagedEditRequest, AthenaLibraryOrganizeRequest, AthenaLibraryRootValue, AthenaLibraryVersionValue,
  AthenaDocumentBlockValue, AthenaExtractionState, AthenaLibraryDocumentReadValue,
  AthenaResourceLinkValue, AthenaResourceRef, AthenaResourceTarget,
} from '../../contracts/types.ts'
import { editLocalDirectory, writableDirectory } from './local-directories.ts'
import { catalogFile, catalogRows, organizeFiles, type FileRow } from './catalog.ts'
import type { WorkStore } from '../work/store.ts'
import { AthenaWorkingDirectory } from '../working-directory.ts'
import {
  checkRelocationTarget, copyVerified, rebaseExternalRoots, rebaseLibraryPaths, rebaseProjectPaths, refuseTarget,
} from './relocate.ts'

const MANAGED_ROOT_ID = 'athena-managed-library'
const IMPORT_DIR = '00_待整理'
const BLOB_DIR = join('.athena', 'library', 'blobs')
const MAX_TEXT_BYTES = 32 * 1024 * 1024
const MAX_PAGE_LINES = 5000
const MIME_BY_EXTENSION: Readonly<Record<string, string>> = {
  '.txt': 'text/plain', '.md': 'text/markdown', '.markdown': 'text/markdown',
  '.csv': 'text/csv', '.json': 'application/json', '.ts': 'text/typescript',
  '.tsx': 'text/typescript', '.js': 'text/javascript', '.jsx': 'text/javascript',
  '.mjs': 'text/javascript', '.cjs': 'text/javascript', '.py': 'text/x-python',
  '.rs': 'text/x-rust', '.go': 'text/x-go', '.java': 'text/x-java', '.sql': 'text/x-sql',
  '.html': 'text/html', '.css': 'text/css', '.yml': 'text/yaml', '.yaml': 'text/yaml',
  '.xml': 'application/xml', '.sh': 'text/x-shellscript', '.toml': 'text/x-toml',
  '.tsv': 'text/tab-separated-values', '.doc': 'application/msword', '.xls': 'application/vnd.ms-excel',
  '.ppt': 'application/vnd.ms-powerpoint', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.gif': 'image/gif', '.webp': 'image/webp', '.bmp': 'image/bmp', '.ico': 'image/x-icon', '.svg': 'image/svg+xml',
  '.pdf': 'application/pdf', '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
}

interface RootRow { root_id: string; root_kind: 'managed' | 'external'; display_name: string; absolute_path: string; status: 'online' | 'offline'; attached_at: string }
interface VersionRow {
  version_id: string
  file_id: string
  version_number: number
  sha256: string
  bytes: number
  mime_type: string
  storage_locator: string
  source_modified_at: string | null
  created_at: string
}
interface LinkRow {
  link_id: string
  file_id: string
  file_name: string
  version_id: string
  version_number: number
  target_kind: AthenaResourceTarget
  target_id: string
  purpose: string
  excerpt: string | null
  source_request_id: string | null
  source_extraction_id: string | null
  block_ids_json: string | null
  location_json: string | null
  excerpt_sha256: string | null
  created_at: string
}
interface InputRow {
  execution_id: string
  file_id: string
  file_name: string
  version_id: string
  version_number: number
  sha256: string
  purpose: string
  excerpt: string | null
  source_request_id: string | null
  source_extraction_id: string | null
  block_ids_json: string | null
  location_json: string | null
  excerpt_sha256: string | null
}
interface SendRow { request_id: string; session_id: string; mode: 'queue' | 'steer'; refs_json: string; status: string; message_seq: number | null; created_at: string }
interface ExtractionRow {
  extraction_id: string
  file_id: string
  version_id: string
  extractor_name: string
  extractor_version: string
  state: AthenaExtractionState
  error_code: string | null
  error_message: string | null
}
type Citation = Omit<AthenaResourceRef, 'fileId' | 'versionId' | 'purpose'>
type BlockRow = { block_id: string; ordinal: number; kind: AthenaDocumentBlockValue['kind']; text: string; location_json: string }

function documentBlock(row: BlockRow): AthenaDocumentBlockValue {
  return { blockId:row.block_id, ordinal:row.ordinal, kind:row.kind, text:row.text, location:JSON.parse(row.location_json) }
}

function documentContent(extraction: ExtractionRow, selected: readonly AthenaDocumentBlockValue[], excerpt?: string): LibraryContentValue {
  const content = excerpt ?? selected.map(block => block.text + documentMarker(block.blockId,block.location)).join('\n\n')
  return { content, extractionId:extraction.extraction_id, extractorName:extraction.extractor_name, extractorVersion:extraction.extractor_version,
    blockIds:selected.map(block => block.blockId), locations:selected.map(block => block.location),
    ...(excerpt === undefined ? {} : { excerptSha256:sha256(Buffer.from(content)) }) }
}
export interface LibraryDocumentParser {
  readonly name: string
  readonly version: string
  extract(path: string, mimeType: string, name: string): Promise<readonly Omit<AthenaDocumentBlockValue, 'blockId' | 'ordinal'>[]>
}
export interface LibraryContentValue {
  readonly content: string
  readonly extractionId?: string
  readonly extractorName?: string
  readonly extractorVersion?: string
  readonly blockIds?: readonly string[]
  readonly locations?: readonly AthenaDocumentBlockValue['location'][]
  readonly excerptSha256?: string
}
export interface AthenaLibraryPageValue<T> { items: readonly T[]; nextCursor?: string }

/** Owns stable library entities and immutable, content-verified text snapshots. */
export class LibraryStore {
  private readonly extractionJobs = new Map<string, Promise<void>>()
  private writeDepth = 0
  /** True while `relocateManagedRoot` runs, so that a second move is refused instead of racing the first. */
  private relocating = false
  private parserProvider: (() => Promise<LibraryDocumentParser>) | undefined
  private readonly directory: AthenaWorkingDirectory

  /**
   * @param db - open work database.
   * @param managedRoot - the working directory shared with the work runtime; a string names a fixed folder.
   * @param work - work store whose transaction library writes join.
   */
  constructor(
    private readonly db: DatabaseSync,
    managedRoot: string | AthenaWorkingDirectory,
    private readonly work?: WorkStore,
  ) {
    this.directory = typeof managedRoot === 'string' ? new AthenaWorkingDirectory(managedRoot) : managedRoot
  }

  /** Current managed root; follows completed relocations. */
  private get managedRootPath(): string { return this.directory.root() }

  /**
   * Read the working directory recorded by an earlier start.
   * @param db - work database.
   * @returns the recorded absolute path, or undefined for a new data set.
   */
  static recordedManagedRoot(db: DatabaseSync): string | undefined {
    const row = db.prepare('SELECT absolute_path FROM library_roots WHERE root_id=?').get(MANAGED_ROOT_ID) as
      { absolute_path: string } | undefined
    return row?.absolute_path
  }

  /** Create the working directory and record its location when this data set has none. */
  async recordManagedRoot(): Promise<void> { await this.ensureManagedRoot() }

  /**
   * Move the working directory and everything in it to an empty location.
   *
   * The folder is copied and verified first, the stored paths are rewritten in one transaction, and only then does the working
   * directory switch and the old folder get deleted. A failure before the switch leaves the old folder, the database and the
   * working directory unchanged and removes what the copy created. Once the switch has happened the move is complete: a
   * failed deletion of the old folder is reported through `oldRootRemoved`, not as an error.
   * @param target - chosen location; must be missing or empty.
   * @param protectedRoots - canonical directories the working directory must stay out of.
   * @param remove - deletes the old folder after the switch; injectable for tests.
   * @returns the canonical new root and whether the old folder was deleted.
   * @throws `athena-working-directory/busy` while documents are being read or another move runs, or when a work is active
   * once the copy is done (the new folder is cleaned), `athena-working-directory/invalid-target` when the current folder is
   * missing or contains a protected directory, or the location is refused, and `athena-working-directory/copy-failed` when
   * copying or verifying fails.
   */
  async relocateManagedRoot(
    target: string,
    protectedRoots: readonly string[],
    remove: (path: string) => Promise<void> = path => rm(path, { recursive: true, force: true }),
  ): Promise<{ root: string; oldRootRemoved: boolean }> {
    if (this.relocating || this.extractionJobs.size > 0) {
      throw new RemoteError('athena-working-directory/busy', 'athena-working-directory: documents are being read or a move is running',
        { taskIds: [] })
    }
    this.relocating = true
    try {
      await this.saving
      return await this.moveManagedRoot(target, protectedRoots, remove)
    } finally {
      this.relocating = false
    }
  }

  private async moveManagedRoot(
    target: string,
    protectedRoots: readonly string[],
    remove: (path: string) => Promise<void>,
  ): Promise<{ root: string; oldRootRemoved: boolean }> {
    const recorded = this.managedRootPath
    let current: string
    try { current = await realpath(recorded) } catch (missing) {
      throw refuseTarget(recorded, 'source-missing', missing)
    }
    const next = await checkRelocationTarget({ current, target, protectedRoots })
    const created = !(await pathExists(next))
    const cleanup = async (): Promise<void> => {
      if (created) await rm(next, { recursive: true, force: true })
      else for (const name of await readdir(next)) await rm(join(next, name), { recursive: true, force: true })
    }
    try { await copyVerified(current, next) } catch (copyError) {
      await cleanup()
      throw new RemoteError('athena-working-directory/copy-failed', 'athena-working-directory: copy failed', { path: next },
        { cause: copyError })
    }
    // The copy can take long enough for a work to start in the old folder; the check and the commit below run without an await between.
    const started = this.work?.activeTaskIds() ?? []
    if (started.length > 0) {
      await cleanup()
      throw new RemoteError('athena-working-directory/busy', 'athena-working-directory: a work started during the copy',
        { taskIds: started })
    }
    try {
      this.write(() => {
        // Paths recorded before the first move may use a non-canonical spelling of the root (a symlinked parent, say).
        for (const old of new Set([recorded, current])) {
          rebaseLibraryPaths(this.db, old, next)
          rebaseProjectPaths(this.db, old, next)
          rebaseExternalRoots(this.db, old, next)
        }
        this.db.prepare("UPDATE library_roots SET absolute_path=?, status='online' WHERE root_id=?").run(next, MANAGED_ROOT_ID)
      })
    } catch (dbError) {
      await cleanup()
      throw dbError
    }
    this.directory.moveTo(next)
    let oldRootRemoved = true
    try { await remove(current) } catch (removeError) {
      // The move is committed; the leftover folder is reported through `oldRootRemoved` instead of failing the move.
      void removeError
      oldRootRemoved = false
    }
    return { root: next, oldRootRemoved }
  }

  /**
   * Run synchronous library writes in one transaction, or join the transaction
   * already owning this connection. SQLite refuses a nested `BEGIN`, and these
   * methods are reached both from inside `WorkStore.atomic()` and from one
   * another (`adoptRefsToTask` calls `setSelection`), so the counter decides
   * which call commits.
   */
  private write<T>(operation: () => T): T {
    if (this.writeDepth > 0 || this.work?.inTransaction() === true) return operation()
    this.db.exec('BEGIN IMMEDIATE')
    this.writeDepth = 1
    try {
      const value = operation()
      this.db.exec('COMMIT')
      return value
    } catch (error) {
      this.db.exec('ROLLBACK')
      throw error
    } finally {
      this.writeDepth = 0
    }
  }

  setDocumentParserProvider(provider: () => Promise<LibraryDocumentParser>): void { this.parserProvider = provider }

  async documentParser(): Promise<LibraryDocumentParser> {
    if (this.parserProvider === undefined) throw new Error('athena-library: Desktop Office runtime provider is unavailable in this profile')
    return this.parserProvider()
  }

  /** Return exact text or a parser-cited projection of one exact binary version. */
  async readAllContent(fileId: string, versionId: string, citation?: Citation): Promise<LibraryContentValue> {
    const version = this.version(fileId, versionId)
    const ref = { ...citation, fileId, versionId, purpose:'read' }
    const pinned = this.validateReference(ref, true)
    if (pinned) return documentContent(pinned.extraction,pinned.blocks,ref.excerpt)
    if (isTextMime(version.mime_type)) {
      const content = citation?.excerpt ?? await this.readAllText(fileId, versionId)
      return { content, ...(citation?.excerpt === undefined ? {} : { excerptSha256: sha256(Buffer.from(content)) }) }
    }
    const first = await this.readDocument({ fileId, versionId, limit:1 }, await this.documentParser())
    if (first.error) throw new Error(`athena-library: ${first.error.message}`)
    if (!first.readable || !first.extractionId) throw new Error(`athena-library: document version is not readable (${first.extractionState})`)
    const full = this.documentCitation({ ...ref, sourceExtractionId:first.extractionId })
    return documentContent(full.extraction,full.blocks)
  }

  /** List the virtual managed root and explicitly attached roots. */
  async roots(): Promise<readonly AthenaLibraryRootValue[]> {
    const rows = this.db.prepare(`SELECT r.*, c.checked_at FROM library_roots r
      LEFT JOIN library_root_checks c USING(root_id) ORDER BY root_kind, display_name, root_id`).all() as unknown as
      (RootRow & { checked_at: string | null })[]
    const managed = rows.find(row => row.root_kind === 'managed')
    const preference = this.db.prepare('SELECT label, sidebar_hidden FROM library_local_preferences WHERE id=1').get() as
      {label:string | null;sidebar_hidden:number} | undefined
    const managedValue: AthenaLibraryRootValue = {
      ...(preference?.sidebar_hidden ? { sidebarHidden:true } : {}),
      ...(preference?.label ? { customLabel:true } : {}),
      rootId: MANAGED_ROOT_ID, kind: 'managed', displayName: preference?.label ?? 'Athena资料库', displayPath: this.managedRootPath,
      status: await pathExists(this.managedRootPath) ? 'online' : 'offline', attachedAt: managed?.attached_at ?? '',
    }
    const external = await Promise.all(rows.filter(row => row.root_kind === 'external').map(async row => {
      let reason: AthenaLibraryRootValue['unavailableReason']
      try {
        if (await realpath(row.absolute_path) !== row.absolute_path) reason = 'redirected'
        else if (!(await stat(row.absolute_path)).isDirectory()) reason = 'missing'
        else await access(row.absolute_path, constants.R_OK | constants.X_OK)
      } catch (error) {
        reason = ['EACCES', 'EPERM'].includes((error as NodeJS.ErrnoException).code ?? '') ? 'permission' : 'missing'
      }
      const status = reason ? 'offline' : 'online'
      if (row.status !== status) this.db.prepare('UPDATE library_roots SET status=? WHERE root_id=?').run(status,row.root_id)
      return { ...rootValue({ ...row, status }), ...(reason ? { unavailableReason: reason } : {}),
        ...(row.checked_at ? { lastCheckedAt: row.checked_at } : {}) }
    }))
    const totals = this.db.prepare(`SELECT s.root_id, COUNT(DISTINCT s.file_id) files, SUM(v.bytes) bytes
      FROM library_sources s JOIN library_file_versions v USING(file_id) GROUP BY s.root_id`).all() as unknown as
      { root_id: string | null; files: number; bytes: number }[]
    const totalVersionBytes = totals.reduce((sum, item) => sum + item.bytes, 0)
    return [managedValue, ...external].map(root => {
      const usage = totals.find(item => item.root_id === root.rootId)
      return { ...root, savedFiles: usage?.files ?? 0, savedBytes: usage?.bytes ?? 0,
        ...(root.kind === 'managed' ? { totalVersionBytes } : {}) }
    })
  }

  /** Local presentation changes do not require the working directory to be mounted. */
  editManaged(request: AthenaLibraryManagedEditRequest) {
    return this.save(async () => {
      const {action} = request
      if (action === 'label' || action === 'reset') {
        const label = action === 'reset' ? null : request.name?.trim() ?? ''
        if (label !== null && (!label || label.length > 128 || /[\u0000-\u001f\u007f]/.test(label))) {
          throw new Error('athena-library: invalid label')
        }
        this.db.prepare('INSERT INTO library_local_preferences(id,label) VALUES(1,?) ON CONFLICT(id) DO UPDATE SET label=excluded.label').run(label)
      } else if (action === 'hide' || action === 'show') {
        this.db.prepare('INSERT INTO library_local_preferences(id,sidebar_hidden) VALUES(1,?) ON CONFLICT(id) DO UPDATE SET sidebar_hidden=excluded.sidebar_hidden')
          .run(action === 'hide' ? 1 : 0)
      } else {
        const root = await this.ensureManagedRoot()
        await editLocalDirectory(this.db, root.absolute_path, MANAGED_ROOT_ID, IMPORT_DIR, request,
          operation => this.write(operation), () => !!this.work?.activeTaskIds().length)
      }
      return this.roots()
    })
  }

  /** Register one user-selected external root without walking its contents. */
  async attachRoot(sourcePath: string, displayName?: string, reconnectId?: string): Promise<AthenaLibraryRootValue> {
    const absolutePath = await this.externalPath(sourcePath)
    return this.attachExternal(absolutePath,displayName,reconnectId)
  }

  private async externalPath(sourcePath: string) {
    const absolutePath = await realpath(sourcePath)
    if (!isAbsolute(sourcePath) || !(await stat(absolutePath)).isDirectory()) throw new Error('athena-library: selected root must be an existing directory')
    if (resolve(absolutePath) === resolve(this.managedRootPath)) throw new Error('athena-library: managed library root cannot be attached as an external root')
    if (isWithin(await this.internalPath(),absolutePath)) throw new Error('athena-library: private folder')
    await access(absolutePath, constants.R_OK | constants.X_OK)
    return absolutePath
  }

  private async attachExternal(absolutePath: string, displayName?: string, reconnectId?: string) {
    const existing = this.db.prepare('SELECT * FROM library_roots WHERE absolute_path = ?').get(absolutePath) as RootRow | undefined
    if (reconnectId) {
      if (existing && existing.root_id !== reconnectId) throw new Error('athena-library: location is already connected')
      return this.save(() => this.reconnect(reconnectId,absolutePath))
    }
    if (existing !== undefined) {
      if (existing.root_kind !== 'external') throw new Error('athena-library: selected path is the managed library root')
      this.db.prepare("UPDATE library_roots SET status = 'online' WHERE root_id = ?").run(existing.root_id)
      return rootValue({ ...existing, status: 'online' })
    }
    const root: RootRow = {
      root_id: randomUUID(), root_kind: 'external', display_name: displayName?.trim() || basename(absolutePath),
      absolute_path: absolutePath, status: 'online', attached_at: new Date().toISOString(),
    }
    this.db.prepare('INSERT INTO library_roots(root_id, root_kind, display_name, absolute_path, status, attached_at) VALUES (?, ?, ?, ?, ?, ?)')
      .run(root.root_id, root.root_kind, root.display_name, root.absolute_path, root.status, root.attached_at)
    return rootValue(root)
  }

  /** A label-only change must also work when the original drive is offline. */
  updateRoot(rootId: string, displayName: string, sourcePath?: string): Promise<AthenaLibraryRootValue> {
    return this.save(async () => {
      const name = displayName.trim()
      if (!name || name.length > 128 || /[\u0000-\u001f\u007f]/.test(name)) throw new Error('athena-library: invalid folder label')
      const root = this.root(rootId)
      if (root.root_kind !== 'external') throw new Error('athena-library: cannot edit managed root')
      if (sourcePath !== undefined) {
        const next = await this.externalPath(sourcePath)
        if (this.db.prepare('SELECT 1 FROM library_roots WHERE absolute_path=? AND root_id<>?').get(next,rootId)) {
          throw new Error('athena-library: location is already connected')
        }
        return this.reconnect(rootId,next,name)
      }
      this.db.prepare("UPDATE library_roots SET display_name=? WHERE root_id=? AND root_kind='external'").run(name,rootId)
      return this.updatedRoot(rootId)
    })
  }

  /** Only an explicit edit may replace an online root. Both flows verify every saved source before writing. */
  private async reconnect(rootId: string, next: string, displayName?: string): Promise<AthenaLibraryRootValue> {
    const root = this.root(rootId)
    if (root.root_kind !== 'external' || (displayName === undefined && root.absolute_path !== next && await pathExists(root.absolute_path))) {
      throw new Error('athena-library: original folder is still connected')
    }
    const rows = this.db.prepare(`SELECT s.file_id,s.relative_path,v.sha256 FROM library_sources s
      JOIN library_files f USING(file_id) JOIN library_file_versions v ON v.version_id=f.current_version_id
      WHERE s.root_id=?`).all(rootId) as unknown as { file_id: string; relative_path: string; sha256: string }[]
    const checked = new Map<string,string>()
    for (const row of rows) {
      const path = await this.checkedPath({...root,absolute_path:next},row.relative_path)
      if (!(await stat(path)).isFile() || sha256(await readFile(path))!==row.sha256) {
        throw new Error('athena-library: file does not match the saved version')
      }
      checked.set(row.file_id,path)
    }
    this.write(()=>{
      if (this.root(rootId).absolute_path!==root.absolute_path) throw new Error('athena-library: root has changed')
      this.db.prepare("UPDATE library_roots SET absolute_path=?,display_name=?,status='online' WHERE root_id=?")
        .run(next,displayName ?? root.display_name,rootId)
      this.db.prepare('DELETE FROM library_root_checks WHERE root_id=?').run(rootId)
      for (const [fileId,path] of checked) {
        this.db.prepare('UPDATE library_sources SET source_key=?,source_path=?,display_path=? WHERE file_id=? AND root_id=?')
          .run('external:'+path,path,path,fileId,rootId)
        this.db.prepare('UPDATE library_preferences SET source_change=NULL WHERE file_id=?').run(fileId)
      }
    })
    return this.updatedRoot(rootId)
  }

  private async updatedRoot(rootId: string) {
    const result = (await this.roots()).find(item=>item.rootId===rootId)
    if (!result) throw new Error('athena-library: disconnected root')
    return result
  }

  /** Detach one external root without deleting source files or cached versions. */
  detachRoot(rootId: string): void {
    if (rootId === MANAGED_ROOT_ID) throw new Error('athena-library: the managed library root cannot be detached')
    this.write(() => {
      const root = this.db.prepare("SELECT root_id FROM library_roots WHERE root_id=? AND root_kind='external'").get(rootId)
      if (root === undefined) throw new Error('athena-library: unknown external root')
      this.db.prepare('UPDATE library_sources SET root_id=NULL WHERE root_id=?').run(rootId)
      this.db.prepare("DELETE FROM library_roots WHERE root_id=? AND root_kind='external'").run(rootId)
    })
  }

  /** List one direct directory level under a managed or explicitly attached root. */
  async browse(rootId: string, relativePath = '', cursor?: string, limit = 100, excludeRegistered = false, query = ''): Promise<AthenaLibraryPageValue<AthenaLibraryBrowseEntry>> {
    const root = this.root(rootId)
    const base = safeRootJoin(root.absolute_path, relativePath)
    if (!(await pathExists(base))) return { items: [] }
    const directory = await this.checkedPath(root,relativePath)
    const rows = await readdir(directory, { withFileTypes: true })
    const registered = new Set((this.db.prepare('SELECT relative_path FROM library_sources WHERE root_id=?').all(rootId) as unknown as
      { relative_path: string }[]).map(row => row.relative_path))
    const needle = query.trim().normalize('NFC').toLowerCase()
    const visible = rows.filter(entry => entry.name !== '.athena' && !entry.isSymbolicLink()
      && entry.name.normalize('NFC').toLowerCase().includes(needle)
      && (!excludeRegistered || root.root_kind !== 'managed' || entry.isDirectory())
      && (!excludeRegistered || !registered.has(relativePath ? relativePath + '/' + entry.name : entry.name)))
      .map(entry => ({
        name: entry.name,
        kind: entry.isDirectory() ? 'directory' as const : entry.isFile() ? supportedExtension(entry.name) ? 'file' as const : 'unsupported' as const : 'unsupported' as const,
        relativePath: relativePath === '' ? entry.name : `${relativePath}/${entry.name}`,
      })).sort((a, b) => a.name.localeCompare(b.name))
    return page(visible, cursor, limit)
  }

  /** Serialize snapshot commits so concurrent selections share one identity and version. */
  private saving: Promise<void> = Promise.resolve()
  private save<T>(operation: () => Promise<T>): Promise<T> {
    if (this.relocating) return Promise.reject(new Error('athena-library: move in progress'))
    const result = this.saving.then(operation)
    this.saving = result.then(() => {}, () => {})
    return result
  }

  /** Import the chosen file. Never write to its original location. */
  importFile(sourcePath: string, displayName?: string, origin?: 'schedule' | 'chat', destination?: string) {
    return this.save(async () => {
      const source = await realpath(sourcePath)
      const root = await this.ensureManagedRoot()
      if (destination !== undefined) writableDirectory(this.db,root.absolute_path,destination)
      return this.snapshot(root, source, displayName?.trim() || basename(source), origin, destination)
    })
  }

  /** The only operation that adopts new bytes from an attached folder. */
  registerExternalFile(rootId: string, relativePath: string) {
    return this.save(async () => {
      const root = this.root(rootId)
      if (root.root_kind !== 'external') throw new Error('athena-library: file registration requires an external root')
      const source = await this.checkedPath(root, relativePath)
      return this.snapshot(root, source, basename(source))
    })
  }

  private async snapshot(root: RootRow, source: string, name: string, origin?: 'schedule' | 'chat', destination?: string) {
    const external = root.root_kind === 'external'
    const kind = external ? 'external' : 'imported'
    const key = kind + ':' + source
    const info = await stat(source)
    if (!info.isFile()) throw new Error('athena-library: selected entry must be a regular file')
    const bytes = new Uint8Array(await readFile(source))
    const mime = fileMime(name,bytes)
    const hash = sha256(bytes)
    const existing = this.db.prepare('SELECT file_id,display_path FROM library_sources WHERE source_key=?').get(key) as
      { file_id: string; display_path: string } | undefined
    const id = existing?.file_id ?? randomUUID()
    const prior = this.db.prepare('SELECT * FROM library_file_versions WHERE file_id=? AND sha256=?').get(id, hash) as VersionRow | undefined
    const versionId = prior?.version_id ?? randomUUID()
    const path = external ? source : existing?.display_path ?? join(root.absolute_path, destination ?? IMPORT_DIR, managedName(name, id))
    const locator = prior ? undefined : await this.writeBlob(id, versionId, bytes)
    let createdCopy = false
    try {
      if (!external) {
        if (destination === undefined || existing) await mkdir(dirname(path), { recursive: true, mode: 0o700 })
        else writableDirectory(this.db,root.absolute_path,destination)
        await this.checkedPath(root, normalizeRelative(root.absolute_path, dirname(path)))
        if (existing && await pathExists(path)) {
          const current = this.file(id)
          const previous = this.version(id,current.currentVersionId)
          const visible = sha256(await readFile(await this.checkedPath(root,normalizeRelative(root.absolute_path,path))))
          if (visible !== hash && visible !== previous.sha256) {
            throw new Error('athena-library: managed copy contains unsaved edits')
          }
          if (visible !== hash) await replaceVisibleCopy(path, bytes)
        } else { await writeExclusive(path, bytes); createdCopy = true }
      }
      this.write(() => {
        // A folder may have been disconnected while the file was being read.
        if (this.root(root.root_id).absolute_path !== root.absolute_path) throw new Error('athena-library: location changed')
        const now = new Date().toISOString()
        if (!existing) {
          this.db.prepare('INSERT INTO library_files(file_id,name,source_kind,current_version_id,created_at,updated_at) VALUES (?,?,?,?,?,?)')
            .run(id,name,kind,versionId,now,now)
          this.db.prepare('INSERT INTO library_sources(file_id,source_key,display_path,source_path,root_id,relative_path) VALUES (?,?,?,?,?,?)')
            .run(id,key,path,source,root.root_id,normalizeRelative(root.absolute_path,path))
        } else {
          this.db.prepare('UPDATE library_sources SET root_id=?,relative_path=? WHERE file_id=?')
            .run(root.root_id,normalizeRelative(root.absolute_path,path),id)
          this.db.prepare('UPDATE library_files SET name=?,current_version_id=?,updated_at=? WHERE file_id=? AND (current_version_id<>? OR name<>?)')
            .run(name,versionId,now,id,versionId,name)
        }
        if (locator !== undefined) {
          this.db.prepare(`INSERT INTO library_file_versions(version_id,file_id,version_number,sha256,bytes,mime_type,storage_locator,source_modified_at,created_at)
            VALUES (?,?,(SELECT COALESCE(MAX(version_number),0)+1 FROM library_file_versions WHERE file_id=?),?,?,?,?,?,?)`)
            .run(versionId,id,id,hash,bytes.byteLength,mime,locator,info.mtime.toISOString(),now)
        }
        this.db.prepare(`INSERT INTO library_preferences(file_id,origin) VALUES(?,?)
          ON CONFLICT(file_id) DO UPDATE SET source_change=NULL,removed_at=NULL,origin=COALESCE(library_preferences.origin,excluded.origin)`).run(id,origin ?? null)
      })
    } catch (error) {
      if (locator) await rm(this.blobPath(locator), { force: true }).catch(() => {})
      if (createdCopy && !existing) await rm(path, { force: true }).catch(() => {})
      throw error
    }
    return { file: this.file(id), version: this.versionValueFor(id,versionId), created: !existing }
  }

  /** Resolve links before enumerating a directory or reading a source. */
  private async checkedPath(root: RootRow, relativePath: string) {
    const target = safeRootJoin(root.absolute_path, relativePath)
    const realRoot = await realpath(root.absolute_path)
    if (root.root_kind === 'external' && realRoot !== root.absolute_path) throw new Error('athena-library: attached location changed')
    const path = await realpath(target)
    if (!isWithin(realRoot,path) || isWithin(await this.internalPath(),path)) throw new Error('athena-library: path outside permitted library')
    return path
  }

  private async internalPath() {
    const base = await realpath(this.managedRootPath).catch(() => resolve(this.managedRootPath))
    return join(base,'.athena')
  }

  /** Refresh only known files. Never register a directory or advance a version from refresh. */
  async refresh(rootId: string, relativePath = ''): Promise<readonly AthenaLibraryFileValue[]> {
    const root = this.root(rootId)
    if (root.root_kind !== 'external') throw new Error('athena-library: refresh requires an external root')
    const scope = normalizeLibraryRelativePath(relativePath)
    const rows = this.db.prepare(`SELECT s.file_id,s.relative_path,v.sha256,v.version_id FROM library_sources s
      JOIN library_files f USING(file_id) JOIN library_file_versions v ON v.version_id=f.current_version_id
      LEFT JOIN library_preferences p ON p.file_id=s.file_id WHERE s.root_id=? AND p.removed_at IS NULL`).all(rootId) as unknown as
      { file_id: string; relative_path: string; sha256: string; version_id: string }[]
    const changed: AthenaLibraryFileValue[] = []
    for (const row of rows) {
      const parent = row.relative_path.slice(0,Math.max(0,row.relative_path.lastIndexOf('/')))
      if (scope !== row.relative_path && scope !== parent) continue
      this.root(rootId)
      let status: 'changed' | 'missing' | null
      try {
        const path = await this.checkedPath(root,row.relative_path)
        if (!(await stat(path)).isFile()) throw new Error('athena-library: file unavailable')
        status = sha256(await readFile(path)) === row.sha256 ? null : 'changed'
      } catch { status = 'missing' }
      const file = this.file(row.file_id)
      if (file.rootId !== rootId || file.currentVersionId !== row.version_id) continue
      this.db.prepare(`INSERT INTO library_preferences(file_id,source_change) VALUES(?,?)
        ON CONFLICT(file_id) DO UPDATE SET source_change=excluded.source_change`).run(row.file_id,status)
      if (status) changed.push(this.file(row.file_id))
    }
    // Revalidate the attachment after the last asynchronous read. Never resurrect a detached root.
    if (this.root(rootId).absolute_path !== root.absolute_path) throw new Error('athena-library: location changed')
    this.db.prepare(`INSERT INTO library_root_checks(root_id,checked_at) VALUES(?,?)
      ON CONFLICT(root_id) DO UPDATE SET checked_at=excluded.checked_at`).run(rootId, new Date().toISOString())
    return changed
  }

  organize(request: AthenaLibraryOrganizeRequest) {
    return this.write(() => organizeFiles(this.db,request))
  }

  async list(request: AthenaLibraryListRequest): Promise<AthenaLibraryPageValue<AthenaLibraryFileValue>> {
    const { rows, ...cursor } = catalogRows(this.db,request,request.relativePath === undefined ? undefined : normalizeLibraryRelativePath(request.relativePath))
    return { items: rows.map(row => this.fileValue(row)), ...cursor }
  }

  file(fileId: string): AthenaLibraryFileValue {
    const row = catalogFile(this.db,fileId)
    if (!row) throw new Error('athena-library: unknown file')
    return this.fileValue(row)
  }

  private fileValue(row: FileRow): AthenaLibraryFileValue {
    return {
      fileId: row.file_id, name: row.name, kind: isTextMime(row.current_mime_type) ? 'text'
        : previewMime(row.name)?.startsWith('image/') ? 'image'
          : isDocumentMime(row.current_mime_type, row.name) || previewMime(row.name) ? 'office' : 'unsupported',
      supported: isTextMime(row.current_mime_type) || isDocumentMime(row.current_mime_type, row.name), sourceKind: row.source_kind,
      currentVersionId: row.current_version_id, currentVersionNumber: row.current_version_number, displayPath: row.display_path,
      ...(row.source_path === null ? {} : { sourcePath: row.source_path }),
      ...(row.root_id === null ? {} : { rootId: row.root_id }), ...(row.relative_path === null ? {} : { relativePath: row.relative_path }),
      sourceStatus: row.source_status, updatedAt: row.updated_at, createdAt: row.created_at, bytes: row.bytes, origin: row.origin,
      ...(row.pinned_at ? { pinnedAt: row.pinned_at } : {}),
      ...(row.removed_at ? { removedAt: row.removed_at } : {}),
      ...(row.work_id ? { workId: row.work_id } : {}),
      ...(row.work_title ? { workTitle: row.work_title } : {}),
      ...(row.work_status ? { workStatus: row.work_status } : {}),
      ...(row.source_change ? { sourceChange: row.source_change } : {}),
      ...(row.last_used_at ? { lastUsedAt: row.last_used_at } : {}),
    }
  }

  /** Get a file value and all immutable versions, newest first. */
  async fileDetail(fileId: string, opened = false): Promise<{ file: AthenaLibraryFileValue; versions: readonly AthenaLibraryVersionValue[] }> {
    const versions = this.db.prepare('SELECT * FROM library_file_versions WHERE file_id = ? ORDER BY version_number DESC').all(fileId) as unknown as VersionRow[]
    if (opened && versions.length) {
      this.db.prepare(`INSERT INTO library_preferences(file_id,opened_at) VALUES(?,?)
        ON CONFLICT(file_id) DO UPDATE SET opened_at=excluded.opened_at`).run(fileId,new Date().toISOString())
    }
    return { file: this.file(fileId), versions: versions.map(row => this.versionDisplay(row)) }
  }

  /** Read one version's display fields after verifying that it belongs to the file. */
  versionValueFor(fileId: string, versionId: string): AthenaLibraryVersionValue {
    return this.versionDisplay(this.version(fileId, versionId))
  }

  /** Validate the bounded source once per read. Do not retain file contents across requests. */
  private async verifiedText(version: VersionRow): Promise<string> {
    if (version.bytes > MAX_TEXT_BYTES) throw new Error('athena-library: text version exceeds the readable size limit')
    const text = new TextDecoder('utf-8', { fatal: true }).decode(await this.verifiedBytes(version))
    if (text.includes('\0')) throw new Error('athena-library: binary files are not readable as text')
    return text
  }

  /** Model inputs use the same line endings as quoted passages, with a single verified read. */
  async readAllText(fileId: string, versionId: string): Promise<string> {
    const text = await this.verifiedText(this.version(fileId, versionId))
    return text.replace(/\r\n/g, '\n')
  }

  /** Read an exact version with bounded 1-based line paging and content-hash verification. */
  async readText(fileId: string, versionId: string, offset = 1, limit = 500): Promise<{
    fileId: string
    versionId: string
    sha256: string
    offset: number
    text: string
    lines: number
    eof: boolean
  }> {
    if (!Number.isSafeInteger(offset) || offset < 1 || !Number.isSafeInteger(limit) || limit < 1 || limit > MAX_PAGE_LINES) throw new Error('athena-library: invalid text page')
    const version = this.version(fileId, versionId)
    const text = await this.verifiedText(version)
    return { fileId, versionId, sha256: version.sha256, offset, ...textPage(text, offset, limit) }
  }

  /** Read a bounded byte range from a verified immutable version. */
  async readVersionBytes(fileId: string, versionId: string, offset: number, limit = 256 * 1024): Promise<{
    fileId: string
    versionId: string
    sha256: string
    mimeType: string
    offset: number
    nextOffset?: number
    eof: boolean
    bytesBase64: string
  }> {
    if (!Number.isSafeInteger(offset) || offset < 0 || !Number.isSafeInteger(limit) || limit < 1 || limit > 1024 * 1024) {
      throw new Error('athena-library: invalid binary page')
    }
    const version = this.version(fileId, versionId)
    const bytes = await this.verifiedBytes(version)
    if (offset > bytes.byteLength) throw new Error('athena-library: binary offset exceeds version size')
    const end = Math.min(bytes.byteLength, offset + limit)
    return {
      fileId, versionId, sha256: version.sha256, mimeType: version.mime_type, offset,
      ...(end < bytes.byteLength ? { nextOffset: end } : {}), eof: end === bytes.byteLength,
      bytesBase64: Buffer.from(bytes.subarray(offset, end)).toString('base64'),
    }
  }

  private async verifiedBytes(version: VersionRow, signal?: AbortSignal): Promise<Uint8Array> {
    const bytes = await readFile(this.blobPath(version.storage_locator), { signal })
    if (bytes.byteLength !== version.bytes || sha256(bytes) !== version.sha256) throw new Error('athena-library: immutable version integrity check failed')
    return bytes
  }

  /** Read back an exact output version without buffering a potentially large file in memory. */
  async verifyDeliveryFile(fileId: string, versionId: string, signal?: AbortSignal) {
    const version = this.version(fileId, versionId)
    const decoder = isTextMime(version.mime_type)
      ? new TextDecoder('utf-8', { fatal:true }) : undefined
    const hash = createHash('sha256')
    let size = 0
    let hasText = false
    const contents = createReadStream(this.blobPath(version.storage_locator), signal ? { signal } : {})
    for await (const chunk of contents) {
      hash.update(chunk)
      size += chunk.length
      if (decoder) {
        const text = decoder.decode(chunk, { stream:true })
        if (text.includes('\0')) throw new Error('athena-library: binary content in a text file')
        if (text.trim()) hasText = true
      }
    }
    if (decoder?.decode().trim()) hasText = true
    if (size !== version.bytes || hash.digest('hex') !== version.sha256)
      throw new Error('athena-library: immutable version integrity check failed')
    return size > 0 && (!decoder || hasText)
  }

  /** Check membership before cache lookup. Defer disk access until converter admission. */
  previewSource(fileId: string, versionId: string) {
    const version = this.version(fileId, versionId)
    const name = this.file(fileId).name
    if (!previewMime(name)) throw new Error('athena-library: unsupported preview')
    const extension = extname(name).slice(1).toLowerCase()
    const limit = /^(xlsx?|csv|tsv)$/u.test(extension) ? 16 : 50
    if (version.bytes > limit * 1024 * 1024) throw new Error('athena-library: preview too large')
    return {
      extension, bytes: version.bytes, version: version.sha256,
      read: async (signal: AbortSignal, maxBytes: number) => {
        if (version.bytes > maxBytes) throw new Error('athena-library: preview exceeds admission')
        const bytes = await this.verifiedBytes(version, signal)
        return { bytes: new Uint8Array(bytes), version: version.sha256 }
      },
    }
  }

  /** Materialize one verified immutable version for an OS open/reveal action. */
  async materializeVersion(fileId: string, versionId: string): Promise<string> {
    const version = this.version(fileId, versionId)
    const file = this.file(fileId)
    const bytes = await this.verifiedBytes(version)
    const safeName = basename(file.name).replace(/[\\/:*?"<>|\u0000-\u001f]/gu, '_') || 'file'
    const directory = join(this.managedRootPath, '.athena', 'library', 'opened', fileId, versionId)
    await mkdir(directory, { recursive: true, mode: 0o700 })
    const target = join(directory, safeName)
    if (await pathExists(target)) {
      const existing = new Uint8Array(await readFile(target))
      if (sha256(existing) !== version.sha256) throw new Error('athena-library: immutable materialization path was altered')
      return target
    }
    const temporary = `${target}.${randomUUID()}.tmp`
    await writeExclusive(temporary, bytes)
    try { await rename(temporary, target) } catch (error) {
      if (await pathExists(target)) await rm(temporary, { force: true })
      else throw error
    }
    return target
  }

  /** Materialize only the frozen scope. A citation is a text input, never a copy of the entire original. */
  async copyInput(input: AthenaExecutionFileInputValue, inputDirectory: string): Promise<string> {
    const {fileId,versionId} = input
    const version = this.version(fileId, versionId)
    const file = this.file(fileId)
    if (input.sha256 !== version.sha256) throw new Error('athena-library: input manifest does not match version')
    const partial = isPassage(input)
    let bytes: Uint8Array
    if (partial) {
      const content = await this.readAllContent(fileId,versionId,input)
      bytes = Buffer.from(content.content)
    } else {
      bytes = await this.verifiedBytes(version)
    }
    const checksum = partial ? sha256(bytes) : version.sha256
    const extension = extname(file.name)
    const stem = basename(file.name, extension).replace(/[\\/:*?"<>|\u0000-\u001f]/gu, '_') || 'file'
    const suffix = partial ? `__选段_${checksum.slice(0,12)}.txt` : extension
    const target = join(inputDirectory, `${stem}__${fileId.slice(0, 8)}${suffix}`)
    await mkdir(inputDirectory, { recursive: true, mode: 0o700 })
    if (await pathExists(target)) {
      const existing = new Uint8Array(await readFile(target))
      if (sha256(existing) !== checksum) throw new Error('athena-library: fixed input version copy was altered')
      return target
    }
    const temporary = `${target}.${randomUUID()}.tmp`
    await writeExclusive(temporary, bytes)
    await chmod(temporary, 0o400)
    try { await rename(temporary, target) } catch (error) {
      if (await pathExists(target)) await rm(temporary, { force: true })
      else throw error
    }
    return target
  }

  /** Read an exact parser cache or lazily extract the requested immutable binary version. */
  async readDocument(input: { fileId: string; versionId: string; extractionId?: string; cursor?: string; limit?: number },
    parser: { name: string; version: string; extract(path: string, mimeType: string, name: string): Promise<readonly Omit<AthenaDocumentBlockValue, 'blockId' | 'ordinal'>[]> }): Promise<AthenaLibraryDocumentReadValue> {
    const file = this.file(input.fileId)
    const version = this.version(input.fileId, input.versionId)
    if (!isDocumentMime(version.mime_type, file.name)) return { fileId: input.fileId, versionId: input.versionId,
      extractionState: 'unsupported', readable: false, blocks: [], error: { code: 'UNSUPPORTED_FORMAT', message: `No bundled extractor supports ${file.name}.` } }
    const limit = input.limit ?? 100
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 500) throw new Error('athena-library: invalid document page size')
    const extractionSql = input.extractionId === undefined
      ? 'SELECT * FROM library_document_extractions WHERE file_id=? AND version_id=? AND extractor_name=? AND extractor_version=?'
      : 'SELECT * FROM library_document_extractions WHERE file_id=? AND version_id=? AND extraction_id=?'
    const extractionArgs = input.extractionId === undefined
      ? [input.fileId, input.versionId, parser.name, parser.version] : [input.fileId, input.versionId, input.extractionId]
    let extraction = this.db.prepare(extractionSql).get(...extractionArgs) as ExtractionRow | undefined
    if (input.extractionId !== undefined && extraction === undefined) throw new Error('athena-library: unknown extraction for this immutable version')
    if (input.extractionId === undefined && (extraction === undefined || extraction.state === 'failed' || extraction.state === 'extracting')) {
      const key = `${input.fileId}:${input.versionId}:${parser.name}:${parser.version}`
      let pending = this.extractionJobs.get(key)
      if (pending === undefined) {
        const extractionId = extraction?.extraction_id ?? randomUUID()
        const at = new Date().toISOString()
        this.db.prepare(`INSERT INTO library_document_extractions(extraction_id,file_id,version_id,extractor_name,extractor_version,state,created_at,updated_at)
          VALUES(?,?,?,?,?,'extracting',?,?) ON CONFLICT(file_id,version_id,extractor_name,extractor_version)
          DO UPDATE SET state='extracting',error_code=NULL,error_message=NULL,updated_at=excluded.updated_at`)
          .run(extractionId, input.fileId, input.versionId, parser.name, parser.version, at, at)
        pending = (async () => {
          try {
            const path = await this.materializeVersion(input.fileId, input.versionId)
            const blocks = await parser.extract(path, version.mime_type, file.name)
            const record = this.db.prepare('SELECT extraction_id FROM library_document_extractions WHERE file_id=? AND version_id=? AND extractor_name=? AND extractor_version=?')
              .get(input.fileId, input.versionId, parser.name, parser.version) as { extraction_id: string }
            const state = this.write(() => {
              this.db.prepare('DELETE FROM library_document_blocks WHERE extraction_id=?').run(record.extraction_id)
              const insert = this.db.prepare('INSERT INTO library_document_blocks(extraction_id,block_id,ordinal,kind,text,location_json) VALUES(?,?,?,?,?,?)')
              blocks.forEach((block, ordinal) => {
                const blockId = createHash('sha256').update(`${ordinal}\0${block.kind}\0${JSON.stringify(block.location)}\0${block.text}`).digest('hex').slice(0, 32)
                insert.run(record.extraction_id, blockId, ordinal, block.kind, block.text, JSON.stringify(block.location))
              })
              const nextState = blocks.length === 0 ? 'no_text' : 'ready'
              this.db.prepare('UPDATE library_document_extractions SET state=?,updated_at=? WHERE extraction_id=?').run(nextState, new Date().toISOString(), record.extraction_id)
              return nextState
            })
            this.work?.append('library.extraction.ready', { payload: { fileId: input.fileId, versionId: input.versionId, extractionId: record.extraction_id, extractionState: state } })
          } catch (error) {
            const message = error instanceof Error ? error.message : String(error)
            this.db.prepare("UPDATE library_document_extractions SET state='failed',error_code='EXTRACTION_FAILED',error_message=?,updated_at=? WHERE file_id=? AND version_id=? AND extractor_name=? AND extractor_version=?")
              .run(message.slice(0, 2000), new Date().toISOString(), input.fileId, input.versionId, parser.name, parser.version)
          }
        })().finally(() => this.extractionJobs.delete(key))
        this.extractionJobs.set(key, pending)
      }
      await pending
      extraction = this.db.prepare(extractionSql).get(...extractionArgs) as ExtractionRow | undefined
    }
    if (extraction === undefined) throw new Error('athena-library: extraction state was not recorded')
    const offset = documentOffset(input.cursor, extraction.extraction_id)
    const rows = this.db.prepare(`SELECT block_id,ordinal,kind,text,location_json FROM library_document_blocks
      WHERE extraction_id=? AND ordinal>=? ORDER BY ordinal LIMIT ?`).all(extraction.extraction_id,offset,limit+1) as BlockRow[]
    const blocks = rows.slice(0,limit).map(documentBlock)
    const readable = (extraction.state === 'ready' || extraction.state === 'partial') && rows.length > 0
    return { fileId: input.fileId, versionId: input.versionId, extractionId: extraction.extraction_id,
      extractorName: extraction.extractor_name, extractorVersion: extraction.extractor_version, extractionState: extraction.state,
      readable, blocks, ...(rows[limit] ? { nextCursor: Buffer.from(JSON.stringify({ extractionId: extraction.extraction_id, offset:rows[limit].ordinal })).toString('base64url') } : {}),
      ...(extraction.error_code === null ? {} : { error: { code: extraction.error_code, message: extraction.error_message ?? 'Extraction failed.' } }),
    }
  }

  /** List file versions with service-owned display labels. */
  versions(fileId: string): readonly AthenaLibraryVersionValue[] {
    return (this.db.prepare('SELECT * FROM library_file_versions WHERE file_id = ? ORDER BY version_number DESC').all(fileId) as unknown as VersionRow[]).map(versionValue)
  }

  /** Add an idempotent resource link to a file version. */
  link(
    input: AthenaResourceRef & { targetKind: AthenaResourceTarget; targetId: string; sourceRequestId?: string },
  ): AthenaResourceLinkValue {
    this.version(input.fileId, input.versionId)
    this.validateReference(input)
    const prior = this.db.prepare('SELECT link_id FROM resource_links WHERE file_id=? AND version_id=? AND target_kind=? AND target_id=? AND purpose=?')
      .get(input.fileId, input.versionId, input.targetKind, input.targetId, input.purpose) as { link_id: string } | undefined
    const linkId = prior?.link_id ?? randomUUID()
    const citation = [input.sourceExtractionId ?? null, input.blockIds === undefined ? null : JSON.stringify(input.blockIds),
      input.location === undefined ? null : JSON.stringify(input.location), input.excerptSha256 ?? null]
    if (prior === undefined) this.db.prepare(`INSERT INTO resource_links(link_id,file_id,version_id,target_kind,target_id,purpose,excerpt,source_request_id,created_at,
      source_extraction_id,block_ids_json,location_json,excerpt_sha256) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`)
      .run(linkId, input.fileId, input.versionId, input.targetKind, input.targetId, input.purpose, input.excerpt ?? null,
        input.sourceRequestId ?? null, new Date().toISOString(), ...citation)
    else this.db.prepare('UPDATE resource_links SET excerpt=?,source_request_id=?,source_extraction_id=?,block_ids_json=?,location_json=?,excerpt_sha256=? WHERE link_id=?')
      .run(input.excerpt ?? null, input.sourceRequestId ?? null, ...citation, linkId)
    return this.linkById(linkId)
  }

  /** Remove one relation without deleting its file. */
  unlink(linkId: string): boolean { return this.db.prepare('DELETE FROM resource_links WHERE link_id=?').run(linkId).changes > 0 }

  /** Page references and attach display labels for the referenced version. */
  links(targetKind: AthenaResourceTarget, targetId: string, cursor?: string, limit = 50): AthenaLibraryPageValue<AthenaResourceLinkValue> {
    const rows = this.db.prepare(`SELECT l.link_id,l.file_id,f.name AS file_name,l.version_id,v.version_number,l.target_kind,l.target_id,l.purpose,l.excerpt,l.source_request_id,
      l.source_extraction_id,l.block_ids_json,l.location_json,l.excerpt_sha256,l.created_at
      FROM resource_links l JOIN library_files f USING(file_id) JOIN library_file_versions v USING(version_id)
      WHERE l.target_kind=? AND l.target_id=? ORDER BY l.created_at,l.link_id`).all(targetKind, targetId) as unknown as LinkRow[]
    return page(rows.map(linkValue), cursor, limit)
  }

  /** Read a bounded transcript page. Only the last requested send needs an identity lookup. */
  messageLinksForSequences(
    sessionId: string,
    messageSeqs: readonly number[],
    lastRequestId?: string,
  ): Readonly<Record<string, readonly AthenaResourceLinkValue[]>> {
    const seqs = [...new Set(messageSeqs)].filter(seq => Number.isSafeInteger(seq) && seq > 0)
    if (seqs.length > 500) throw new Error('athena-library: too many message sequences')
    const result: Record<string, AthenaResourceLinkValue[]> = Object.fromEntries(seqs.map(seq => [String(seq), []]))
    if (seqs.length === 0) return result
    const targetIds = seqs.map(seq => `${sessionId}:${String(seq)}`)
    const placeholders = targetIds.map(() => '?').join(',')
    const rows = this.db.prepare(`SELECT l.link_id,l.file_id,f.name AS file_name,l.version_id,v.version_number,l.target_kind,l.target_id,l.purpose,l.excerpt,l.source_request_id,
      l.source_extraction_id,l.block_ids_json,l.location_json,l.excerpt_sha256,l.created_at
      FROM resource_links l JOIN library_files f USING(file_id) JOIN library_file_versions v USING(version_id)
      WHERE l.target_kind='message' AND l.target_id IN (${placeholders}) ORDER BY l.created_at,l.link_id`).all(...targetIds) as unknown as LinkRow[]
    const submitted = lastRequestId && rows.some(row => row.source_request_id===lastRequestId)
      ? this.boundSubmission(sessionId,lastRequestId) : undefined
    for (const row of rows) {
      const seq = row.target_id.slice(sessionId.length + 1)
      const link = linkValue(row)
      if (lastRequestId && submitted && row.source_request_id === lastRequestId && submitted.seq === Number(seq)) {
        const index = submitted.refs.findIndex(ref => ref.fileId===link.fileId &&
          ref.versionId===link.versionId && isDeepStrictEqual(ref,resourceRef(link)))
        if (index !== -1) {
          result[seq]?.push({...link,submittedRequestId:lastRequestId,submission:{index,count:submitted.refs.length}})
          continue
        }
      }
      result[seq]?.push(link)
    }
    // Newly attached files can share a millisecond. Never use random link IDs
    // to decide the order of the original submission in the transcript.
    if (submitted) result[String(submitted.seq)]?.sort((a,b)=>
      (a.submission?.index ?? submitted.refs.length) - (b.submission?.index ?? submitted.refs.length))
    return result
  }

  /** Persist a resource-send request before invoking the real Session prompt. */
  stageSend(request: { requestId: string; sessionId: string; mode: 'queue' | 'steer'; refs: readonly AthenaResourceRef[] }): void {
    const refs = this.normalizeRefs(request.refs)
    const existing = this.db.prepare('SELECT * FROM resource_sends WHERE request_id=?').get(request.requestId) as SendRow | undefined
    if (existing !== undefined) {
      if (existing.session_id !== request.sessionId || existing.refs_json !== JSON.stringify(refs)) throw new Error('athena-library: requestId was already used for another resource send')
      return
    }
    this.db.prepare('INSERT INTO resource_sends(request_id,session_id,mode,refs_json,status,created_at) VALUES (?,?,?,?,?,?)')
      .run(request.requestId, request.sessionId, request.mode, JSON.stringify(refs), 'sending', new Date().toISOString())
  }

  /** Mark prompt accepted; the durable user event later binds its sequence. */
  acceptedSend(requestId: string): void { this.db.prepare("UPDATE resource_sends SET status=CASE WHEN message_seq IS NULL THEN 'accepted' ELSE 'bound' END WHERE request_id=? AND status='sending'").run(requestId) }
  /** Delete a send that did not become an accepted durable user message. */
  failedSend(requestId: string): void { this.db.prepare("DELETE FROM resource_sends WHERE request_id=? AND status='sending'").run(requestId) }

  /** Link a staged send to the exact durable message sequence once. */
  bindSendMessage(requestId: string, sessionId: string, seq: number): readonly AthenaResourceLinkValue[] {
    const row = this.db.prepare("SELECT * FROM resource_sends WHERE request_id=? AND session_id=? AND status IN ('accepted','sending')").get(requestId, sessionId) as SendRow | undefined
    if (row === undefined) return []
    if (row.message_seq !== null) return this.links('message', `${sessionId}:${String(row.message_seq)}`).items
    const refs = JSON.parse(row.refs_json) as AthenaResourceRef[]
    const targetId = `${sessionId}:${String(seq)}`
    const created: AthenaResourceLinkValue[] = []
    this.write(() => {
      for (const ref of refs) created.push(this.link({ ...ref, targetKind: 'message', targetId, sourceRequestId: requestId }))
      this.db.prepare('UPDATE resource_sends SET status=?, message_seq=? WHERE request_id=?').run('bound', seq, requestId)
    })
    return created
  }

  private boundSubmission(sessionId:string, requestId:string) {
    const send = this.db.prepare("SELECT message_seq,refs_json FROM resource_sends WHERE request_id=? AND session_id=? AND status='bound'")
      .get(requestId, sessionId) as Pick<SendRow,'message_seq'|'refs_json'> | undefined
    if (send?.message_seq == null) return
    return { seq:send.message_seq, refs:JSON.parse(send.refs_json) as AthenaResourceRef[] }
  }

  /** Read durable message refs for the exact requestId that submitted the prompt. */
  messageRefsForRequest(sessionId: string, requestId: string, expectedSeq?: number): readonly AthenaResourceRef[] {
    const send = this.boundSubmission(sessionId,requestId)
    if (!send) return []
    if (expectedSeq !== undefined && send.seq !== expectedSeq) throw new Error('athena-library: different request message')
    // Use the submitted order, not link timestamps. Editable links must never turn
    // a passage into a whole file or add a different source to this request.
    const {refs,seq} = send
    const links = this.messageLinksForSequences(sessionId,[seq])[String(seq)] ?? []
    const linked = new Map(links.map(link => [JSON.stringify([link.fileId,link.versionId,link.purpose]),resourceRef(link)]))
    if (refs.some(ref => !isDeepStrictEqual(ref,linked.get(JSON.stringify([ref.fileId,ref.versionId,ref.purpose])))))
      throw new Error('athena-library: original message citation changed')
    return refs
  }

  /** Read refs for the exact in-flight request before its user message gets a durable sequence. */
  requestRefsForContext(sessionId: string, requestId: string): readonly AthenaResourceRef[] {
    const send = this.db.prepare('SELECT status,refs_json FROM resource_sends WHERE request_id=? AND session_id=?')
      .get(requestId, sessionId) as { status: string; refs_json: string } | undefined
    if (send === undefined || !['sending', 'accepted', 'bound'].includes(send.status)) return []
    if (send.status === 'bound') return this.messageRefsForRequest(sessionId, requestId)
    return JSON.parse(send.refs_json) as AthenaResourceRef[]
  }

  /** Read the fixed execution inputs, or the selected inputs and exact attachments for this work request. */
  workRefsForContext(binding: { session_id: string; request_id: string; task_id: string | null; execution_id: string | null }): readonly AthenaResourceRef[] {
    const frozen = binding.execution_id === null ? undefined : this.executionInputs(binding.execution_id)
    if (frozen?.frozen) return frozen.items
    const selected = binding.task_id === null ? [] : this.selection(binding.task_id).refs
    return [...new Map([...selected, ...this.requestRefsForContext(binding.session_id, binding.request_id)]
      .map(item => [`${item.fileId}:${item.versionId}`, item])).values()]
  }

  /** Link message refs to a task and initialize the task's next-run selection once. */
  attachMessageToTask(sessionId: string, seq: number, requestId: string, taskId: string): void {
    this.adoptRefsToTask(requestId, taskId, this.messageRefsForRequest(sessionId,requestId,seq))
  }

  /** Adopt this exact request's accepted refs before message persistence, once per task/request. */
  adoptRequestToTask(sessionId: string, requestId: string, taskId: string): void {
    this.adoptRefsToTask(requestId, taskId, this.requestRefsForContext(sessionId, requestId))
  }

  private adoptRefsToTask(requestId: string, taskId: string, refs: readonly AthenaResourceRef[]): void {
    if (refs.length === 0) return
    this.write(() => {
      const adopted = this.db.prepare('SELECT 1 AS present FROM task_input_message_adoptions WHERE task_id=? AND request_id=?').get(taskId, requestId)
      if (adopted !== undefined) return
      const current = this.selection(taskId)
      this.setSelection(taskId, refs, current.revision)
      for (const ref of refs) this.link({ ...ref, targetKind: 'task', targetId: taskId, sourceRequestId: requestId })
      this.db.prepare('INSERT INTO task_input_message_adoptions(task_id,request_id,adopted_at) VALUES (?,?,?)')
        .run(taskId, requestId, new Date().toISOString())
    })
  }

  /** Replace a task's next-execution input selection under a compare-and-set revision. */
  setSelection(
    taskId: string,
    refs: readonly AthenaResourceRef[],
    expectedRevision?: number,
  ): { taskId: string; selectionRevision: number; refs: readonly AthenaResourceLinkValue[] } {
    const normalized = this.normalizeRefs(refs)
    const current = this.selection(taskId)
    if (expectedRevision !== undefined && current.revision !== expectedRevision) throw new Error('athena-library: input selection revision conflict')
    if (isDeepStrictEqual(current.refs.map(resourceRef), normalized)) {
      return { taskId, selectionRevision: current.revision, refs: current.refs }
    }
    const next = current.revision + 1
    const stamp = new Date().toISOString()
    this.db.prepare(`INSERT INTO task_file_input_selections(task_id,selection_revision,refs_json,updated_at) VALUES (?,?,?,?)
      ON CONFLICT(task_id) DO UPDATE SET selection_revision=excluded.selection_revision,refs_json=excluded.refs_json,updated_at=excluded.updated_at`)
      .run(taskId, next, JSON.stringify(normalized), stamp)
    const linkValues = normalized.map(ref => this.link({ ...ref, targetKind: 'task', targetId: taskId }))
    this.work?.bumpDetailRevision(taskId)
    return { taskId, selectionRevision: next, refs: linkValues }
  }

  /** Read the explicit next-run selection, including an empty revision-zero selection. */
  selection(taskId: string): { revision: number; refs: readonly AthenaResourceLinkValue[] } {
    const row = this.db.prepare('SELECT selection_revision,refs_json,updated_at FROM task_file_input_selections WHERE task_id=?').get(taskId) as { selection_revision: number; refs_json: string; updated_at: string } | undefined
    if (row === undefined) return { revision: 0, refs: [] }
    const refs = JSON.parse(row.refs_json) as AthenaResourceRef[]
    return { revision: row.selection_revision, refs: refs.map((ref) => {
      const version = this.version(ref.fileId, ref.versionId)
      return { ...resourceRef(ref), linkId: '', fileName: this.file(ref.fileId).name,
        versionNumber: version.version_number, targetKind: 'task', targetId: taskId, createdAt: row.updated_at }
    }) }
  }

  /** Create one immutable execution manifest, including a durable zero-input record. */
  freezeExecution(
    executionId: string,
    taskId: string,
    sourceRequestId?: string,
    refsOverride?: readonly AthenaResourceRef[],
  ): { selectionRevision: number; refs: readonly AthenaExecutionFileInputValue[] } {
    const manifest = this.db.prepare('SELECT selection_revision FROM execution_input_manifests WHERE execution_id=?').get(executionId) as { selection_revision: number } | undefined
    if (manifest !== undefined) return { selectionRevision: manifest.selection_revision, refs: this.executionInputs(executionId).items }
    const selection = this.selection(taskId)
    this.write(() => this.freezeExecutionInTransaction(executionId, taskId, sourceRequestId, refsOverride))
    return { selectionRevision: selection.revision, refs: this.executionInputs(executionId).items }
  }

  /** Freeze file inputs under a WorkStore-owned transaction without opening a nested SQLite transaction. */
  freezeExecutionInTransaction(
    executionId: string,
    taskId: string,
    sourceRequestId?: string,
    refsOverride?: readonly AthenaResourceRef[],
  ): { selectionRevision: number; refs: readonly AthenaExecutionFileInputValue[] } {
    const manifest = this.db.prepare('SELECT selection_revision FROM execution_input_manifests WHERE execution_id=?').get(executionId) as { selection_revision: number } | undefined
    if (manifest !== undefined) return { selectionRevision: manifest.selection_revision, refs: this.executionInputs(executionId).items }
    const selection = this.selection(taskId)
    const refs = this.normalizeRefs(refsOverride ?? selection.refs)
    this.db.prepare('INSERT INTO execution_input_manifests(execution_id,selection_revision,source_request_id,frozen_at) VALUES (?,?,?,?)')
      .run(executionId, selection.revision, sourceRequestId ?? null, new Date().toISOString())
    for (const ref of refs) {
      const version = this.version(ref.fileId, ref.versionId)
      this.db.prepare(`INSERT INTO execution_file_inputs(execution_id,file_id,version_id,sha256,purpose,excerpt,source_request_id,
        source_extraction_id,block_ids_json,location_json,excerpt_sha256) VALUES (?,?,?,?,?,?,?,?,?,?,?)`)
        .run(executionId, ref.fileId, ref.versionId, version.sha256, ref.purpose, ref.excerpt ?? null, sourceRequestId ?? null,
          ref.sourceExtractionId ?? null, ref.blockIds === undefined ? null : JSON.stringify(ref.blockIds),
          ref.location === undefined ? null : JSON.stringify(ref.location), ref.excerptSha256 ?? null)
    }
    return { selectionRevision: selection.revision, refs: this.executionInputs(executionId).items }
  }

  /** Read the manifest's immutable file inputs with display labels. */
  executionInputs(executionId: string, cursor?: string, limit = 100): AthenaExecutionFileInputsValue {
    const manifest = this.db.prepare('SELECT selection_revision FROM execution_input_manifests WHERE execution_id=?').get(executionId) as { selection_revision: number } | undefined
    if (manifest === undefined) return { executionId, frozen: false, items: [] }
    const rows = this.db.prepare(`SELECT i.execution_id,i.file_id,f.name AS file_name,i.version_id,v.version_number,i.sha256,i.purpose,i.excerpt,i.source_request_id,
      i.source_extraction_id,i.block_ids_json,i.location_json,i.excerpt_sha256
      FROM execution_file_inputs i JOIN library_files f USING(file_id) JOIN library_file_versions v USING(version_id)
      WHERE i.execution_id=? ORDER BY f.name,i.file_id`).all(executionId) as unknown as InputRow[]
    const result = page(rows.map(inputValue), cursor, limit)
    return { executionId, frozen: true, selectionRevision: manifest.selection_revision, ...result }
  }

  /** Return frozen manifest state and selection revision for plan confirmation. */
  selectionForPlan(taskId: string): { selectionRevision: number; refs: readonly AthenaResourceLinkValue[] } {
    const current = this.selection(taskId)
    return { selectionRevision: current.revision, refs: current.refs }
  }

  /** Compare-and-set plan confirmation input selection before freezing. */
  assertSelectionRevision(taskId: string, expectedRevision?: number): number {
    const selection = this.selection(taskId)
    if (selection.refs.length > 0 && expectedRevision === undefined) throw new Error('athena-library: selected inputs must be confirmed with the plan')
    if (expectedRevision !== undefined && expectedRevision !== selection.revision) throw new Error('athena-library: input selection changed; refresh the plan confirmation')
    return selection.revision
  }

  /** Resolve an exact file version row and verify that it belongs to the file. */
  private version(fileId: string, versionId: string): VersionRow {
    const row = this.db.prepare('SELECT * FROM library_file_versions WHERE file_id=? AND version_id=?').get(fileId, versionId) as VersionRow | undefined
    if (row === undefined) throw new Error('athena-library: unknown file version')
    return row
  }

  private versionDisplay(row: VersionRow): AthenaLibraryVersionValue {
    const value = versionValue(row)
    if (isTextMime(row.mime_type)) return value
    const extraction = this.db.prepare('SELECT extraction_id,state FROM library_document_extractions WHERE file_id=? AND version_id=? ORDER BY updated_at DESC LIMIT 1')
      .get(row.file_id, row.version_id) as { extraction_id: string; state: AthenaExtractionState } | undefined
    return { ...value, extractionState: extraction?.state ?? (value.supported ? 'not_extracted' : 'unsupported'),
      ...(extraction === undefined ? {} : { extractionId: extraction.extraction_id }) }
  }

  private async writeBlob(fileId: string, versionId: string, bytes: Uint8Array): Promise<string> {
    const locator = join(BLOB_DIR, fileId.slice(0, 2), `${versionId}.blob`)
    const absolute = this.blobPath(locator)
    await mkdir(dirname(absolute), { recursive: true, mode: 0o700 })
    const handle = await open(absolute, 'wx', 0o600)
    try { await handle.writeFile(bytes) } finally { await handle.close() }
    return locator
  }

  private blobPath(locator: string): string {
    if (isAbsolute(locator) || locator.split(/[\\/]/).includes('..')) throw new Error('athena-library: invalid blob locator')
    const base = resolve(this.managedRootPath)
    const result = resolve(base, locator)
    if (!isWithin(base, result)) throw new Error('athena-library: blob path escaped managed storage')
    return result
  }

  private async ensureManagedRoot(): Promise<RootRow> {
    const existing = this.db.prepare('SELECT * FROM library_roots WHERE root_id=?').get(MANAGED_ROOT_ID) as RootRow | undefined
    if (existing !== undefined) return existing
    const createdAt = new Date().toISOString()
    const root: RootRow = { root_id: MANAGED_ROOT_ID, root_kind: 'managed', display_name: 'Athena资料库', absolute_path: this.managedRootPath, status: 'online', attached_at: createdAt }
    await mkdir(this.managedRootPath, { recursive: true, mode: 0o700 })
    this.db.prepare('INSERT INTO library_roots(root_id,root_kind,display_name,absolute_path,status,attached_at) VALUES (?,?,?,?,?,?)')
      .run(root.root_id, root.root_kind, root.display_name, root.absolute_path, root.status, root.attached_at)
    return root
  }

  private root(rootId: string): RootRow {
    if (rootId === MANAGED_ROOT_ID) return { root_id: MANAGED_ROOT_ID, root_kind: 'managed', display_name: 'Athena资料库', absolute_path: this.managedRootPath, status: 'online', attached_at: '' }
    const root = this.db.prepare('SELECT * FROM library_roots WHERE root_id=?').get(rootId) as RootRow | undefined
    if (root === undefined) throw new Error('athena-library: unknown attached root')
    return root
  }

  private normalizeRefs(refs: readonly AthenaResourceRef[]): AthenaResourceRef[] {
    const result: AthenaResourceRef[] = []
    const seen = new Set<string>()
    for (const ref of refs) {
      const purpose = ref.purpose.trim()
      if (!purpose || purpose.length > 256) throw new Error('athena-library: each resource needs a short purpose')
      this.version(ref.fileId, ref.versionId)
      this.validateReference(ref)
      const key = `${ref.fileId}:${ref.versionId}`
      if (seen.has(key)) continue
      seen.add(key)
      result.push(resourceRef({...ref,purpose}))
      if (result.length > 100) throw new Error('athena-library: too many resource refs')
    }
    return result
  }

  /** Require a user-selected excerpt to occur in the exact immutable text version. */
  private validateReference(ref: AthenaResourceRef, reading = false) {
    const version = this.version(ref.fileId, ref.versionId)
    if (ref.excerpt !== undefined && (!ref.excerpt.trim() || ref.excerpt.length > 2000))
      throw new Error('athena-library: excerpt must contain at most 2000 characters of selected text')
    if (ref.excerptSha256 !== undefined && (ref.excerpt === undefined || sha256(Buffer.from(ref.excerpt)) !== ref.excerptSha256))
      throw new Error('athena-library: excerpt hash does not match its text')
    if (isTextMime(version.mime_type)) {
      if (ref.sourceExtractionId !== undefined || ref.blockIds !== undefined || ref.location !== undefined) throw new Error('athena-library: text references cannot carry Office extraction citations')
      this.validateExcerpt(ref.fileId, ref.versionId, ref.excerpt)
      return
    }
    if (ref.sourceExtractionId === undefined) {
      if (ref.excerpt !== undefined || ref.blockIds !== undefined || ref.location !== undefined || ref.excerptSha256 !== undefined) throw new Error('athena-library: document excerpts require an exact extraction id')
      return
    }
    return this.documentCitation({...ref,sourceExtractionId:ref.sourceExtractionId}, reading)
  }

  /** Validate the same rows we actually read. Pinned citations never run a new extractor. */
  private documentCitation(ref: AthenaResourceRef & {sourceExtractionId:string}, reading = true) {
    const extractionId = ref.sourceExtractionId
    const extraction = this.db.prepare('SELECT * FROM library_document_extractions WHERE extraction_id=? AND file_id=? AND version_id=?')
      .get(extractionId, ref.fileId, ref.versionId) as ExtractionRow | undefined
    if (extraction === undefined || !['ready', 'partial'].includes(extraction.state)) throw new Error('athena-library: citation extraction is not readable for this exact version')
    if (!reading && !isPassage(ref))
      return { extraction, blocks:[] }
    const ids = ref.blockIds ?? []
    if (ref.blockIds !== undefined && !ids.length && ref.excerpt === undefined && ref.location === undefined)
      throw new Error('athena-library: empty block selection')
    const query = 'SELECT block_id,ordinal,kind,text,location_json FROM library_document_blocks WHERE extraction_id=?'
    const rows = (ids.length
      ? this.db.prepare(query+' AND block_id IN (SELECT value FROM json_each(?)) ORDER BY ordinal').all(extractionId,JSON.stringify(ids))
      : this.db.prepare(query+' ORDER BY ordinal').all(extractionId)) as BlockRow[]
    if (ids.length && rows.length !== new Set(ids).size) throw new Error('athena-library: citation block does not belong to this exact extraction')
    let blocks = rows.map(documentBlock)
    if (ref.location !== undefined) {
      // With explicit IDs this is the start address. By itself it bounds the selection.
      if (!ids.length) blocks = blocks.filter(block => isDeepStrictEqual(block.location,ref.location))
      if (!isDeepStrictEqual(blocks[0]?.location,ref.location))
        throw new Error('athena-library: citation location does not belong to this exact extraction')
    }
    if (!blocks.length) throw new Error('athena-library: empty document extraction')
    const excerpt = ref.excerpt?.trim()
    if (excerpt !== undefined && !blocks.some(block => block.text.includes(excerpt))) {
      const contiguous = blocks.every((block, i) => block.ordinal === blocks[0]!.ordinal + i)
      if (!contiguous || !blocks.map(block => block.text).join('\n').includes(excerpt))
        throw new Error('athena-library: excerpt does not belong to the selected document blocks')
    }
    return { extraction, blocks }
  }

  private validateExcerpt(fileId: string, versionId: string, excerpt: string | undefined): void {
    if (excerpt === undefined) return
    const selected = excerpt.trim()
    if (selected.length === 0 || selected.length > 2000) throw new Error('athena-library: excerpt must contain at most 2000 characters of selected text')
    const version = this.version(fileId, versionId)
    if (version.bytes > MAX_TEXT_BYTES) throw new Error('athena-library: excerpt source exceeds the readable size limit')
    const bytes = readFileSync(this.blobPath(version.storage_locator))
    if (bytes.byteLength !== version.bytes || sha256(bytes) !== version.sha256) throw new Error('athena-library: immutable version integrity check failed')
    const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
    // readText presents Windows line endings as LF. Accept that same representation only.
    const present = text.includes(selected) || (selected.includes('\n') && text.replace(/\r\n/g, '\n').includes(selected))
    if (text.includes('\0') || !present) throw new Error('athena-library: excerpt does not belong to the selected file version')
  }

  private linkById(linkId: string): AthenaResourceLinkValue {
    const row = this.db.prepare(`SELECT l.link_id,l.file_id,f.name AS file_name,l.version_id,v.version_number,l.target_kind,l.target_id,l.purpose,l.excerpt,l.source_request_id,
      l.source_extraction_id,l.block_ids_json,l.location_json,l.excerpt_sha256,l.created_at
      FROM resource_links l JOIN library_files f USING(file_id) JOIN library_file_versions v USING(version_id) WHERE l.link_id=?`).get(linkId) as unknown as LinkRow | undefined
    if (row === undefined) throw new Error('athena-library: missing resource link')
    return linkValue(row)
  }

}

/** Keep the final empty line after a delimiter. Allocate strings only for the requested page. */
function textPage(text: string, offset: number, limit: number) {
  let start = 0
  for (let skipped = 1; skipped < offset; skipped++) {
    const end = text.indexOf('\n', start)
    if (end === -1) return { text: '', lines: 0, eof: true }
    start = end + 1
  }
  const lines: string[] = []
  while (lines.length < limit) {
    const end = text.indexOf('\n', start)
    if (end === -1) {
      lines.push(text.slice(start))
      return { text: lines.join('\n'), lines: lines.length, eof: true }
    }
    lines.push(text.slice(start, text[end - 1] === '\r' ? end - 1 : end))
    start = end + 1
  }
  return { text: lines.join('\n'), lines: lines.length, eof: false }
}

/** Normalize root-relative paths and reject traversal before filesystem access. */
function safeRootJoin(root: string, relativePath: string): string {
  const normalized = relativePath.replace(/\\/g, '/')
  if (normalized.startsWith('/') || normalized.split('/').some(part => part === '..')) throw new Error('athena-library: path must stay within the selected root')
  const target = resolve(root, ...normalized.split('/').filter(part => part !== '' && part !== '.'))
  if (!isWithin(root, target)) throw new Error('athena-library: path must stay within the selected root')
  return target
}
function normalizeLibraryRelativePath(path: string): string {
  const normalized = path.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '')
  if (normalized === '') return ''
  if (normalized.split('/').some(segment => segment === '.' || segment === '..' || segment === '')) {
    throw new Error('athena-library: invalid relative path')
  }
  return normalized
}
function normalizeRelative(root: string, target: string): string { return relative(root, target).split(sep).join('/') }
function isWithin(root: string, target: string): boolean { const rel = relative(resolve(root), resolve(target)); return rel === '' || (!rel.startsWith(`..${sep}`) && rel !== '..' && !isAbsolute(rel)) }
function supportedExtension(path: string): boolean { return Object.hasOwn(MIME_BY_EXTENSION, extname(path).toLowerCase()) }
function isTextMime(mime: string): boolean { return mime.startsWith('text/') || ['application/json', 'application/xml'].includes(mime) }
function textMime(name: string, bytes: Uint8Array): string {
  const mime = MIME_BY_EXTENSION[extname(name).toLowerCase()]
  if (mime === undefined || bytes.byteLength > MAX_TEXT_BYTES) throw new Error('athena-library: only bounded UTF-8 text, Markdown, CSV, JSON, and source files are supported')
  if (bytes.includes(0)) throw new Error('athena-library: binary content is not supported in M3A')
  try { new TextDecoder('utf-8', { fatal: true }).decode(bytes) } catch { throw new Error('athena-library: source file is not valid UTF-8') }
  return mime
}
function fileMime(name: string, bytes: Uint8Array): string {
  const extension = extname(name).toLowerCase()
  const mime = MIME_BY_EXTENSION[extension]
  if (mime === undefined) return 'application/octet-stream'
  if (isTextMime(mime)) return textMime(name, bytes)
  return mime
}
function previewMime(name: string): string | undefined {
  return /\.(pdf|docx?|pptx?|xlsx?|csv|tsv|png|jpe?g|gif|webp|bmp|ico|svg)$/iu.test(name)
    ? MIME_BY_EXTENSION[extname(name).toLowerCase()] : undefined
}
function isDocumentMime(mime: string, name: string): boolean {
  return mime === 'application/pdf' || mime.startsWith('application/vnd.openxmlformats-officedocument.')
    || ['.pdf', '.docx', '.xlsx', '.pptx'].includes(extname(name).toLowerCase())
}
function sha256(bytes: Uint8Array): string { return createHash('sha256').update(bytes).digest('hex') }
function managedName(name: string, fileId: string): string {
  const extension = extname(name)
  const stem = basename(name, extension).replace(/[\\/:*?"<>|]/g, '_').slice(0, 100) || '资料'
  return `${stem}__${fileId.slice(0, 8)}${extension}`
}
async function writeExclusive(path: string, bytes: Uint8Array): Promise<void> {
  const handle = await open(path, 'wx', 0o600)
  try { await handle.writeFile(bytes) } finally { await handle.close() }
}
async function replaceVisibleCopy(path: string, bytes: Uint8Array): Promise<void> {
  const temporary = `${path}.${randomUUID()}.tmp`
  await writeExclusive(temporary, bytes)
  try { await rename(temporary, path) } finally { await rm(temporary, { force: true }).catch(() => {}) }
}
async function pathExists(path: string): Promise<boolean> { try { await stat(path); return true } catch { return false } }
function page<T>(rows: readonly T[], cursor: string | undefined, requestedLimit: number): AthenaLibraryPageValue<T> {
  const limit = Math.max(1, Math.min(100, requestedLimit))
  const offset = cursor === undefined ? 0 : Number(cursor)
  if (!Number.isSafeInteger(offset) || offset < 0) throw new Error('athena-library: invalid page cursor')
  const items = rows.slice(offset, offset + limit)
  return offset + items.length < rows.length ? { items, nextCursor: String(offset + items.length) } : { items }
}
function documentOffset(cursor: string | undefined, extractionId: string): number {
  if (cursor === undefined) return 0
  try {
    const value = JSON.parse(Buffer.from(cursor, 'base64url').toString()) as { extractionId: string; offset: number }
    if (value.extractionId !== extractionId || !Number.isSafeInteger(value.offset) || value.offset < 0) throw new Error()
    return value.offset
  } catch { throw new Error('athena-library: invalid or mismatched document cursor') }
}
function rootValue(root: RootRow): AthenaLibraryRootValue {
  return { rootId: root.root_id, kind: root.root_kind, displayName: root.display_name, displayPath: root.absolute_path,
    status: root.status, attachedAt: root.attached_at }
}
function versionValue(row: VersionRow): AthenaLibraryVersionValue {
  return { versionId: row.version_id, versionNumber: row.version_number, sha256: row.sha256, bytes: row.bytes,
    mimeType: row.mime_type, createdAt: row.created_at,
    ...(row.source_modified_at === null ? {} : { sourceModifiedAt: row.source_modified_at }),
    contentKind: isTextMime(row.mime_type) ? 'utf8' : 'binary', supported: isTextMime(row.mime_type) || isDocumentMime(row.mime_type, ''),
    ...(isTextMime(row.mime_type) ? {} : { extractionState: 'not_extracted' as const }), readable: isTextMime(row.mime_type) }
}
function linkValue(row: LinkRow): AthenaResourceLinkValue {
  return { linkId: row.link_id, fileId: row.file_id, fileName: row.file_name, versionId: row.version_id,
    versionNumber: row.version_number, targetKind: row.target_kind, targetId: row.target_id, purpose: row.purpose,
    ...(row.excerpt === null ? {} : { excerpt: row.excerpt }),
    ...(row.source_extraction_id === null ? {} : { sourceExtractionId: row.source_extraction_id }),
    ...(row.block_ids_json === null ? {} : { blockIds: JSON.parse(row.block_ids_json) as string[] }),
    ...(row.location_json === null ? {} : { location: JSON.parse(row.location_json) as AthenaDocumentBlockValue['location'] }),
    ...(row.excerpt_sha256 === null ? {} : { excerptSha256: row.excerpt_sha256 }), createdAt: row.created_at }
}
function inputValue(row: InputRow): AthenaExecutionFileInputValue {
  return { executionId: row.execution_id, fileId: row.file_id, fileName: row.file_name, versionId: row.version_id,
    versionNumber: row.version_number, sha256: row.sha256, purpose: row.purpose,
    ...(row.excerpt === null ? {} : { excerpt: row.excerpt }),
    ...(row.source_extraction_id === null ? {} : { sourceExtractionId: row.source_extraction_id }),
    ...(row.block_ids_json === null ? {} : { blockIds: JSON.parse(row.block_ids_json) as string[] }),
    ...(row.location_json === null ? {} : { location: JSON.parse(row.location_json) as AthenaDocumentBlockValue['location'] }),
    ...(row.excerpt_sha256 === null ? {} : { excerptSha256: row.excerpt_sha256 }),
    ...(row.source_request_id === null ? {} : { sourceRequestId: row.source_request_id }) }
}
