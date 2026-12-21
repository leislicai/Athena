import type {
  AthenaLibraryFileValue, AthenaLibraryLinkAddRequest, AthenaLibraryLinkRemoveRequest,
  AthenaLibraryLinksListRequest, AthenaLibraryListRequest, AthenaLibraryPage,
  AthenaLibraryVersionValue, AthenaMessageResourcesGetRequest,
  AthenaMessageResourcesBatchGetRequest, AthenaResourceLinkValue, AthenaResourceRef,
  AthenaDocumentLocation, AthenaLibraryVersionActionRequest, AthenaLibraryManagedEditRequest, AthenaLibraryRootUpdateRequest
} from '@athena/contracts'
import * as browse from './library/browse.ts'
import { isLibraryVersionSelectable } from './library/contracts.ts'
import * as roots from './library/roots.ts'
import * as reader from './library/reader.ts'
import * as draft from './library/draft.ts'
import * as inputs from './library/inputs.ts'
import { type LibraryRemoteFace, type LibraryState, type LibraryDraftResource, type LibraryFolderSource } from './library/contracts.ts'

export * from './library/contracts.ts'

/** State and actions shared by the library operations. */
export type LibraryStoreAccess = ReturnType<LibraryStore['createAccess']>


const INITIAL: LibraryState = {
  catalogRevision: 0, roots: [], selectedRootId: null, relativePath: '', entries: [], entryCursor: undefined, files: [], fileCursor: undefined, listView: 'all',
  query: '', selectedFile: null, versions: [], versionsByFileId: {}, draftResources: [], draftQuoteRevision: 0, readVersionId: null, readText: '', readLines: 0,
  readOffset: 1, readEof: true, readBlocks: [], readExtractionId: null, readExtractionState: null,
  readBlockCursor: undefined, readErrorMessage: null,
  selectionRevision: null, inputTaskId: null, pendingInputs: [], runningExecutionId: null,
  executionInputs: [], executionManifest: null, loading: false, reading: false, error: null,
  relocation: { phase: 'idle' },
}

/** Store for the pages and interactions that read Athena library facts. */
export class LibraryStore {
  private readonly access = this.createAccess()

  private createAccess() {
    const owner = this
    return {
      get draftSignal() { return owner.draftSignal },
      get quoteRequestId() { return owner.quoteRequestId },
      set quoteRequestId(value: number) { owner.quoteRequestId = value },
      get executionRequestId() { return owner.executionRequestId },
      set executionRequestId(value: LibraryStore['executionRequestId']) { owner.executionRequestId = value },
      fail: owner.fail.bind(owner),
      invalidateStaleVersionCaches: owner.invalidateStaleVersionCaches.bind(owner),
      loadFiles: owner.loadFiles.bind(owner),
      loadLocation: owner.loadLocation.bind(owner),
      loadRoots: owner.loadRoots.bind(owner),
      patch: owner.patch.bind(owner),
      get queryTimer() { return owner.queryTimer },
      set queryTimer(value: LibraryStore['queryTimer']) { owner.queryTimer = value },
      readDocumentMore: owner.readDocumentMore.bind(owner),
      readMore: owner.readMore.bind(owner),
      get readerRequestId() { return owner.readerRequestId },
      set readerRequestId(value: LibraryStore['readerRequestId']) { owner.readerRequestId = value },
      reloadCurrent: owner.reloadCurrent.bind(owner),
      get remote() { return owner.remote },
      get requestId() { return owner.requestId },
      set requestId(value: LibraryStore['requestId']) { owner.requestId = value },
      setDraftResources: owner.setDraftResources.bind(owner),
      get state() { return owner.state },
      set state(value: LibraryStore['state']) { owner.state = value },
      get taskInputRequestId() { return owner.taskInputRequestId },
      set taskInputRequestId(value: LibraryStore['taskInputRequestId']) { owner.taskInputRequestId = value },
    }
  }

  private state: LibraryState = INITIAL
  private readonly listeners = new Set<() => void>()
  private requestId = 0
  private readerRequestId = 0
  private quoteRequestId = 0
  private draftLifetime = new AbortController()
  private executionRequestId = 0
  private taskInputRequestId = 0
  private queryTimer: ReturnType<typeof setTimeout> | undefined

  /** @param remote - generated Athena library Remote methods. */
  constructor(private readonly remote: LibraryRemoteFace) {}

  /** @returns the latest Host-backed state. */
  getSnapshot = (): LibraryState => this.state

  /** @param listener - React subscription callback. @returns unsubscribe. */
  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  /** Stop pending local debounce work and release subscribers. */
  dispose(): void {
    this.requestId += 1
    this.readerRequestId += 1
    this.draftLifetime.abort()
    if (this.queryTimer !== undefined) clearTimeout(this.queryTimer)
    this.queryTimer = undefined
    this.listeners.clear()
  }

  /** Isolated catalog queries do not move an active picker to a different directory. */
  async catalog(request: AthenaLibraryListRequest) {
    const response = await this.remote.libraryList(request)
    if (!response.ok) throw new Error(response.error.code)
    return response.value
  }

  async organize(request: import('@athena/contracts').AthenaLibraryOrganizeRequest) {
    const response = await this.remote.libraryOrganize?.(request)
    if (!response?.ok) throw new Error('library-organize')
  }

  async adopt(rootId: string, relativePath: string) {
    const response = await this.remote.libraryRootRegisterFile({rootId, relativePath})
    if (!response.ok) throw new Error(response.error.code)
    this.invalidateStaleVersionCaches([response.value.file])
    this.patch({ catalogRevision: this.state.catalogRevision + 1 })
    return response.value.file
  }

  /** Keep the picker and the library on the same root identity after editing. */
  async updateRoot(request: AthenaLibraryRootUpdateRequest) {
    const result = await this.remote.libraryRootUpdate(request)
    if (!result.ok) throw new Error(result.error.code)
    const root = result.value
    this.patch({ roots: this.state.roots.map(item => item.rootId === root.rootId ? root : item),
      catalogRevision: this.state.catalogRevision + 1 })
    if (request.sourcePath && this.state.selectedRootId === root.rootId) await this.loadLocation(root.rootId, '')
  }

  async editManaged(request: AthenaLibraryManagedEditRequest) {
    const result = await this.remote.libraryManagedEdit(request)
    if (!result.ok) throw new Error(result.error.code)
    this.patch({ roots: result.value.roots, catalogRevision: this.state.catalogRevision + 1 })
    if (['rename','deleteEmpty','moveFile','create'].includes(request.action) &&
      this.state.roots.some(root => root.kind === 'managed' && root.rootId === this.state.selectedRootId)) {
      const path = this.state.relativePath
      if (request.relativePath && (path === request.relativePath || path.startsWith(request.relativePath + '/')) &&
          (request.action === 'rename' || request.action === 'deleteEmpty')) {
        await this.selectDirectory(this.state.selectedRootId!,this.state.roots)
      } else await this.reloadCurrent()
    }
  }

  /** Update usage and availability without resetting a picker or its directory. */
  async refreshRoots() {
    const result = await this.remote.libraryRootList()
    if (!result.ok) throw new Error(result.error.code)
    this.patch({ roots: result.value.roots })
  }

  /** Compare only the selected external source. Existing citations stay pinned to their version. */
  async checkSource(file: AthenaLibraryFileValue): Promise<AthenaLibraryFileValue> {
    if (file.sourceKind !== 'external' || !file.rootId || !file.relativePath || file.removedAt) return file
    const result = await this.remote.libraryRefresh({ rootId: file.rootId, relativePath: file.relativePath })
    if (!result.ok) throw new Error(result.error.code)
    const changed = result.value.changed.find(item => item.fileId === file.fileId)
    if (changed) return changed
    const { sourceChange, ...current } = file
    return current
  }

  /** Folder navigation in the library is independent from the picker in a parallel chat. */
  selectDirectory(rootId: string, roots: LibraryState['roots']) {
    if (this.queryTimer !== undefined) clearTimeout(this.queryTimer)
    this.patch({ roots, query: '' })
    return this.selectRoot(rootId)
  }

  async syncDirectory(roots: LibraryState['roots']) {
    this.patch({ roots })
    await this.reloadCurrent()
  }

  async refreshDirectory(owner: LibraryStore) {
    try {
      await this.refresh()
      await owner.refreshRoots()
    } catch (error) {
      this.fail('load', error)
    }
  }

  directoryBrowser() {
    const browser = new LibraryStore(this.remote)
    browser.patch({ roots: this.state.roots })
    return browser
  }

  /** A global picker query has no folder constraint. Keep roots available for switching back. */
  async loadAll() {
    if (this.queryTimer !== undefined) clearTimeout(this.queryTimer)
    this.patch({ selectedRootId: null, relativePath: '', entries: [], entryCursor: undefined, listView: 'all', files: [], fileCursor: undefined })
    await this.loadFiles(false, 'all')
  }

  /** Load attached roots then the default managed library view. */
  start(): Promise<void> {
    return browse.start(this.access)
  }

  async openFolders() {
    const id = this.state.selectedRootId ?? this.state.roots[0]?.rootId
    if (id) await this.selectRoot(id)
    else await this.start()
  }

  /** Select one visible root and reset to its top-level directory. */
  selectRoot(rootId: string): Promise<void> {
    return browse.selectRoot(this.access, rootId)
  }

  /** Browse one exact root-relative directory. */
  loadLocation(rootId: string, relativePath: string, append = false): Promise<void> {
    return browse.loadLocation(this.access, rootId, relativePath, append)
  }

  /** Load the next server page without filtering or reordering locally. */
  loadMore(): Promise<void> {
    return browse.loadMore(this.access)
  }

  /** Load the Host-ranked recent view without local sorting or root filtering. */
  loadRecent(): Promise<void> {
    return browse.loadRecent(this.access)
  }

  /** Query server-side names only, with a short input debounce. */
  setQuery(query: string): void {
    return browse.setQuery(this.access, query)
  }

  /** Refresh only the current root-relative directory. */
  refresh(): Promise<void> {
    return browse.refresh(this.access)
  }

  /** Attach one directory returned by the existing native directory picker. */
  attachRoot(sourcePath: string, reconnectId?:string): Promise<boolean> {
    return roots.attachRoot(this.access, sourcePath,reconnectId)
  }

  /** Return one pinned reference to the calling pane, without mutating another draft. */
  async importChatFile(sourcePath: string): Promise<LibraryDraftResource> {
    const result = await this.remote.libraryFilePickImport({ sourcePath, origin: 'chat' })
    if (!result.ok) throw new Error(result.error.code)
    const { file, version } = result.value
    this.patch({ catalogRevision: this.state.catalogRevision + 1 })
    if (!isLibraryVersionSelectable(file, version)) throw new Error('unsupported-file')
    return { fileName: file.name, versionNumber: version.versionNumber,
      ref: { fileId: file.fileId, versionId: version.versionId, purpose: 'conversation-message' } }
  }

  /** Import one picker-selected file path into managed library storage. */
  importFile(sourcePath: string, destination?:string): Promise<void> {
    return roots.importFile(this.access, sourcePath, destination)
  }

  async managedChildren(relativePath:string,cursor?:string) {
    const result=await this.remote.libraryManagedBrowse({relativePath,limit:50,...cursor?{cursor}:{}})
    if(!result.ok)throw new Error(result.error.code)
    return result.value
  }

  /** Import explicitly dropped files and attach their current versions to the conversation draft. */
  stageDroppedFiles(paths: readonly string[]): Promise<void> {
    return roots.stageDroppedFiles(this.access, paths)
  }

  /** Register one file selected from the currently attached external root. */
  registerFile(relativePath: string): Promise<void> {
    return roots.registerFile(this.access, relativePath)
  }

  /** Register only the external files confirmed in a picker and return their version references. */
  registerPickedSources(sources: readonly LibraryFolderSource[]): Promise<LibraryDraftResource[] | null> {
    return roots.registerPickedSources(this.access, sources)
  }

  /** Detach a source root while retaining cached file versions. */
  detachRoot(rootId: string): Promise<void> {
    return roots.detachRoot(this.access, rootId)
  }

  /**
   * Move the working directory to a picker-selected empty folder, then show the roots at their new location.
   * @param targetPath - absolute path of the folder to move into; the Host refuses one that is not empty.
   */
  relocateManagedRoot(targetPath: string): Promise<void> {
    return roots.relocateManagedRoot(this.access, targetPath)
  }

  /**
   * Clear the message of a settled move so it does not outlive the visit or the attempt it reports. A move in flight and the
   * warning about an old folder that is still there stay until the next move starts.
   */
  dismissRelocation(): void {
    return roots.dismissRelocation(this.access)
  }

  /** Returns false if the selected file or exact version is unavailable. */
  openFile(fileId: string, versionId?: string, sourceExtractionId?: string, beforeOpen?: () => boolean): Promise<boolean | undefined> {
    return reader.openFile(this.access, fileId, versionId, sourceExtractionId, beforeOpen)
  }

  /** Re-read an open version when its exact pending extraction becomes durable. */
  onExtractionReady(fileId: string, versionId: string, extractionId: string, extractionState: AthenaLibraryVersionValue['extractionState'] = 'ready'): Promise<void> {
    return reader.onExtractionReady(this.access, fileId, versionId, extractionId, extractionState)
  }

  /** Load historical versions for a picker row only when the user requests them. */
  loadFileVersions(fileId: string): Promise<readonly AthenaLibraryVersionValue[] | null> {
    return reader.loadFileVersions(this.access, fileId)
  }

  /** Update the unsent composer selection only; no reference is written yet. */
  stageFiles(files: readonly AthenaLibraryFileValue[], version?: AthenaLibraryVersionValue): void {
    const draft = new Map(this.state.draftResources.map(value=>[value.ref.fileId,value]))
    for (const file of files) draft.set(file.fileId, {
      fileName:file.name,versionNumber:version?.versionNumber ?? file.currentVersionNumber,
      ref:{fileId:file.fileId,versionId:version?.versionId ?? file.currentVersionId,purpose:'conversation-message'},
    })
    this.patch({draftResources:[...draft.values()],draftQuoteRevision:this.state.draftQuoteRevision+1})
  }

  setDraftResources(draftResources: readonly LibraryDraftResource[]): void {
    return draft.setDraftResources(this.access, draftResources)
  }

  /** A local topic can change without changing the underlying DSH session. */
  get draftSignal(): AbortSignal { return this.draftLifetime.signal }

  /** Invalidate old draft writers before restoring a different conversation. */
  switchDraft(files: readonly LibraryDraftResource[]): void {
    this.draftLifetime.abort()
    this.draftLifetime = new AbortController()
    this.setDraftResources(files)
  }

  /** Stage one exact artifact version as the source for an explicitly started new work message. */
  stageVersionForNewWork(fileId: string, versionId: string, current?: () => boolean): Promise<{ fileName: string; versionNumber: number } | null> {
    return draft.stageVersionForNewWork(this.access, fileId, versionId, current)
  }

  /** Keep one cited file version and excerpt in the unsent composer draft. */
  quoteIntoDraft(fileId: string, versionId: string, excerpt: string, stage?: draft.StageCitation): Promise<boolean> {
    return draft.quoteIntoDraft(this.access, fileId, versionId, excerpt, stage)
  }

  /** Quote one Office/PDF excerpt while pinning it to its immutable extraction blocks. */
  quoteDocumentIntoDraft(
    fileId: string,
    versionId: string,
    extractionId: string,
    excerpt: string,
    blockIds: readonly string[],
    location?: AthenaDocumentLocation,
    stage?: draft.StageCitation,
  ): Promise<boolean> {
    return draft.quoteDocumentIntoDraft(this.access, fileId, versionId, extractionId, excerpt, blockIds, location, stage)
  }

  /** Read the next exact-version page. */
  readMore(): Promise<void> {
    return reader.readMore(this.access)
  }

  /** Read an immutable, short preview without moving the active reader or its selection. */
  previewVersion(fileId: string, versionId: string, office: boolean): Promise<string> {
    return reader.previewVersion(this.access, fileId, versionId, office)
  }

  /** Read the next immutable derived document page for the selected binary version. */
  readDocumentMore(): Promise<void> {
    return reader.readDocumentMore(this.access)
  }

  /** Perform a Host validated open/reveal action for one exact immutable version. */
  versionAction(fileId: string, versionId: string, action: AthenaLibraryVersionActionRequest['action']): Promise<boolean> {
    return reader.versionAction(this.access, fileId, versionId, action)
  }

  /** Fetch a cancellable visual preview and reject any mismatched version. */
  async readPreview(fileId: string, versionId: string, signal: AbortSignal) {
    const result = await this.access.remote.libraryPreviewRead?.({ fileId, versionId }, signal)
    signal.throwIfAborted()
    if (!result?.ok || result.value.fileId !== fileId || result.value.versionId !== versionId
      || !(result.value.data instanceof Uint8Array) || !result.value.data.byteLength) throw new Error('preview-unavailable')
    return result.value
  }

  downloadVersion(fileId: string, versionId: string, fileName: string): Promise<boolean> {
    return reader.downloadVersion(this.access, fileId, versionId, fileName)
  }

  /** Close the reader without changing persistent references. */
  closeReader(): void {
    return reader.closeReader(this.access)
  }

  /** Read and page one task's next-execution selection. */
  loadTaskInputs(taskId: string): Promise<void> {
    return inputs.loadTaskInputs(this.access, taskId)
  }

  /** Replace one task's selected inputs; the Host increments selection revision. */
  setTaskInputs(taskId: string, refs: readonly AthenaResourceRef[]): Promise<number | null> {
    return inputs.setTaskInputs(this.access, taskId, refs)
  }

  /** Read the frozen inputs of one execution, including a known empty manifest. */
  loadExecutionInputs(executionId: string, cursor?: string): Promise<void> {
    return inputs.loadExecutionInputs(this.access, executionId, cursor)
  }

  /** Read message references from their persisted message target. */
  messageResources(request: AthenaMessageResourcesGetRequest): Promise<readonly AthenaResourceLinkValue[] | null> {
    return inputs.messageResources(this.access, request)
  }

  /** Read refs for a loaded transcript window in one bounded service request. */
  messageResourcesBatch(
    request: AthenaMessageResourcesBatchGetRequest,
  ): Promise<Readonly<Record<string, readonly AthenaResourceLinkValue[]>> | null> {
    return inputs.messageResourcesBatch(this.access, request)
  }

  /** Add an explicit goal/task reference; picker confirmation alone never calls this. */
  addLink(request: AthenaLibraryLinkAddRequest): Promise<AthenaResourceLinkValue | null> {
    return inputs.addLink(this.access, request)
  }

  /** Remove one relation without changing its file entity. */
  removeLink(request: AthenaLibraryLinkRemoveRequest): Promise<boolean> {
    return inputs.removeLink(this.access, request)
  }

  /** Read relation pages supplied by the Host. */
  links(request: AthenaLibraryLinksListRequest): Promise<AthenaLibraryPage<AthenaResourceLinkValue> | null> {
    return inputs.links(this.access, request)
  }

  private loadRoots(selectRootId?: string): Promise<void> {
    return browse.loadRoots(this.access, selectRootId)
  }

  private loadFiles(append = false, view: AthenaLibraryListRequest['view'] = this.state.listView): Promise<void> {
    return browse.loadFiles(this.access, append, view)
  }

  private reloadCurrent(): Promise<void> {
    return browse.reloadCurrent(this.access)
  }

  /** Drop only cached histories that cannot contain a newly listed current version. */
  private invalidateStaleVersionCaches(files: readonly AthenaLibraryFileValue[]): void {
    return browse.invalidateStaleVersionCaches(this.access, files)
  }

  private fail(kind: NonNullable<LibraryState['error']>, error: unknown): void {
    console.warn(`[athena-client] library ${kind} failed`, error)
    this.patch({ error: kind, loading: false, reading: false })
  }

  private patch(patch: Partial<LibraryState>): void {
    this.state = { ...this.state, ...patch }
    for (const listener of this.listeners) listener()
  }
}
