import type { RemoteResult } from '@athena/platform/typert-protocol'
import type {
  AthenaLibraryBrowseEntry, AthenaLibraryFileGetRequest, AthenaLibraryFilePickImportRequest,
  AthenaLibraryFileReadRequest, AthenaLibraryFileValue, AthenaLibraryLinkAddRequest,
  AthenaLibraryLinkRemoveRequest, AthenaLibraryLinksListRequest, AthenaLibraryListRequest,
  AthenaLibraryManagedBrowseRequest, AthenaLibraryPage, AthenaLibraryRefreshRequest,
  AthenaLibraryRootAttachRequest, AthenaLibraryRootBrowseRequest, AthenaLibraryRootDetachRequest, AthenaLibraryManagedEditRequest, AthenaLibraryRootUpdateRequest,
  AthenaLibraryRootRegisterFileRequest, AthenaLibraryRootsValue, AthenaLibraryVersionValue,
  AthenaMessageResourcesGetRequest, AthenaMessageResourcesBatchGetRequest, AthenaResourceLinkValue,
  AthenaResourceRef, AthenaTaskInputsGetRequest, AthenaTaskInputsSetRequest,
  AthenaExecutionFileInputsGetRequest, AthenaExecutionFileInputsValue,
  AthenaExecutionFileInputValue, AthenaDocumentBlockValue, AthenaLibraryDocumentReadRequest,
  AthenaLibraryDocumentReadValue, AthenaLibraryVersionActionRequest,
  AthenaLibraryVersionBytesReadRequest, AthenaWorkingDirectoryRelocateRequest,
  AthenaWorkingDirectoryRelocateValue
} from '@athena/contracts'

/** Generated library Remote surface consumed by this store. */
export interface LibraryRemoteFace {
  libraryRootList(): Promise<RemoteResult<AthenaLibraryRootsValue>>
  libraryRootAttach(request: AthenaLibraryRootAttachRequest): Promise<RemoteResult<AthenaLibraryRootsValue['roots'][number]>>
  libraryRootUpdate(request: AthenaLibraryRootUpdateRequest): Promise<RemoteResult<AthenaLibraryRootsValue['roots'][number]>>
  libraryManagedEdit(request: AthenaLibraryManagedEditRequest): Promise<RemoteResult<AthenaLibraryRootsValue>>
  libraryRootDetach(request: AthenaLibraryRootDetachRequest): Promise<RemoteResult<{ detached: true }>>
  libraryManagedRootRelocate(request: AthenaWorkingDirectoryRelocateRequest): Promise<RemoteResult<AthenaWorkingDirectoryRelocateValue>>
  libraryRootBrowse(
    request: AthenaLibraryRootBrowseRequest,
    signal?: AbortSignal,
  ): Promise<RemoteResult<AthenaLibraryPage<AthenaLibraryBrowseEntry>>>
  libraryManagedBrowse(
    request: AthenaLibraryManagedBrowseRequest,
    signal?: AbortSignal,
  ): Promise<RemoteResult<AthenaLibraryPage<AthenaLibraryBrowseEntry>>>
  libraryRootRegisterFile(request: AthenaLibraryRootRegisterFileRequest): Promise<RemoteResult<{
    file: AthenaLibraryFileValue
    version: AthenaLibraryVersionValue
    created: boolean
  }>>
  libraryRefresh(request: AthenaLibraryRefreshRequest): Promise<RemoteResult<{ changed: readonly AthenaLibraryFileValue[] }>>
  libraryFilePickImport(request: AthenaLibraryFilePickImportRequest): Promise<RemoteResult<{
    file: AthenaLibraryFileValue
    version: AthenaLibraryVersionValue
    created: boolean
  }>>
  libraryOrganize?(request: import('@athena/contracts').AthenaLibraryOrganizeRequest): Promise<RemoteResult<{ updated: number }>>
  libraryList(request: AthenaLibraryListRequest): Promise<RemoteResult<AthenaLibraryPage<AthenaLibraryFileValue>>>
  libraryFileGet(request: AthenaLibraryFileGetRequest): Promise<RemoteResult<{
    file: AthenaLibraryFileValue
    versions: readonly AthenaLibraryVersionValue[]
  }>>
  libraryFileRead(request: AthenaLibraryFileReadRequest): Promise<RemoteResult<{
    fileId: string
    versionId: string
    sha256: string
    offset: number
    text: string
    lines: number
    eof: boolean
  }>>
  libraryDocumentRead(request: AthenaLibraryDocumentReadRequest): Promise<RemoteResult<AthenaLibraryDocumentReadValue>>
  libraryPreviewRead?(request: { fileId: string; versionId: string }, signal: AbortSignal): Promise<RemoteResult<import('@athena/contracts').AthenaLibraryPreviewValue>>
  libraryVersionBytesRead(request: AthenaLibraryVersionBytesReadRequest): Promise<RemoteResult<{
    fileId: string
    versionId: string
    sha256: string
    mimeType: string
    offset: number
    nextOffset?: number
    eof: boolean
    bytesBase64: string
  }>>
  libraryVersionAction(request: AthenaLibraryVersionActionRequest): Promise<RemoteResult<{
    fileId: string
    versionId: string
    status: 'opened' | 'revealed' | 'unavailable'
    reason?: string
  }>>
  libraryLinkAdd(request: AthenaLibraryLinkAddRequest): Promise<RemoteResult<AthenaResourceLinkValue>>
  libraryLinkRemove(request: AthenaLibraryLinkRemoveRequest): Promise<RemoteResult<{ removed: boolean }>>
  libraryLinksList(request: AthenaLibraryLinksListRequest): Promise<RemoteResult<AthenaLibraryPage<AthenaResourceLinkValue>>>
  messageResourcesGet(request: AthenaMessageResourcesGetRequest): Promise<RemoteResult<AthenaLibraryPage<AthenaResourceLinkValue>>>
  messageResourcesBatchGet(request: AthenaMessageResourcesBatchGetRequest): Promise<RemoteResult<{
    byMessageSeq: Readonly<Record<string, readonly AthenaResourceLinkValue[]>>
  }>>
  taskInputsSet(request: AthenaTaskInputsSetRequest): Promise<RemoteResult<{
    taskId: string
    selectionRevision: number
    refs: readonly AthenaResourceLinkValue[]
  }>>
  taskInputsGet(request: AthenaTaskInputsGetRequest): Promise<RemoteResult<{
    taskId: string
    selectionRevision: number
    pendingRefs: readonly AthenaResourceLinkValue[]
    runningExecutionId?: string
  }>>
  executionFileInputsGet(request: AthenaExecutionFileInputsGetRequest): Promise<RemoteResult<AthenaExecutionFileInputsValue>>
}

/** Parser support allows Office/PDF selection before the immutable extraction is ready. */
export function isLibraryVersionSelectable(file: AthenaLibraryFileValue, version: AthenaLibraryVersionValue): boolean {
  return version.readable || version.supported === true || file.supported === true
}

/** Progress and outcome of the latest working directory move. */
export interface RelocationState {
  readonly phase: 'idle' | 'moving' | 'moved' | 'failed'
  /** Failure cause when `phase` is `failed`: the refusal reason for an unsuitable folder, otherwise the Host error code. */
  readonly code?: string
  /** When `phase` is `moved`: false if the old folder could not be deleted and still holds a copy. */
  readonly oldRootRemoved?: boolean
  /** When `oldRootRemoved` is false: where the working directory was before the move, if it was known. */
  readonly previousPath?: string
}

/** State is a read-through projection; every persisted fact comes from the Host. */
export interface LibraryState {
  readonly catalogRevision: number
  readonly roots: AthenaLibraryRootsValue['roots']
  readonly selectedRootId: string | null
  readonly relativePath: string
  readonly entries: readonly AthenaLibraryBrowseEntry[]
  readonly entryCursor: string | undefined
  readonly files: readonly AthenaLibraryFileValue[]
  readonly fileCursor: string | undefined
  readonly listView: 'all' | 'recent'
  readonly query: string
  readonly selectedFile: AthenaLibraryFileValue | null
  readonly readerOrigin?: 'workspace' | 'quick'
  readonly versions: readonly AthenaLibraryVersionValue[]
  readonly versionsByFileId: Readonly<Record<string, readonly AthenaLibraryVersionValue[]>>
  readonly draftResources: readonly LibraryDraftResource[]
  /** Incremented when a reader explicitly adds a quote to the composer draft. */
  readonly draftQuoteRevision: number
  readonly readVersionId: string | null
  readonly readText: string
  readonly readLines: number
  readonly readOffset: number
  readonly readEof: boolean
  readonly readBlocks: readonly AthenaDocumentBlockValue[]
  readonly readExtractionId: string | null
  readonly readExtractionState: AthenaLibraryDocumentReadValue['extractionState'] | null
  readonly readBlockCursor: string | undefined
  readonly readErrorMessage: string | null
  readonly selectionRevision: number | null
  readonly inputTaskId: string | null
  readonly pendingInputs: readonly AthenaResourceLinkValue[]
  readonly runningExecutionId: string | null
  readonly executionInputs: readonly AthenaExecutionFileInputValue[]
  readonly executionManifest: { readonly executionId: string; readonly frozen: boolean; readonly selectionRevision?: number } | null
  readonly loading: boolean
  readonly reading: boolean
  readonly error: 'load' | 'action' | 'read' | null
  readonly relocation: RelocationState
}

/** Temporary composer choice; it is never persisted by selection alone. */
export interface LibraryDraftResource {
  readonly ref: AthenaResourceRef
  readonly fileName: string
  readonly versionNumber: number
}

/** A browsed external file that can be registered when the user confirms. */
export interface LibraryFolderSource {
  readonly rootId: string
  readonly name: string
  readonly relativePath: string
}

/** List selectable files from the directory that are not represented by registered rows. */
export function folderSourcesOf(state: LibraryState): LibraryFolderSource[] {
  const root = state.roots.find(item => item.rootId === state.selectedRootId)
  if (root?.kind !== 'external' || state.listView !== 'all') return []
  const registeredPaths = new Set(state.files.filter(file => file.rootId === root.rootId).map(file => file.relativePath))
  const query = state.query.trim().toLocaleLowerCase()
  return state.entries.flatMap(entry => entry.kind === 'file' && !registeredPaths.has(entry.relativePath)
    && entry.name.toLocaleLowerCase().includes(query) ? [{ rootId: root.rootId, name: entry.name, relativePath: entry.relativePath }] : [])
}

/** Read/paging limit for bounded file content and library lists. */
export const PAGE_SIZE = 50
export const TEXT_LINES = 200
