import type { RemoteResult } from '@athena/platform/typert-protocol'
import type { AthenaLibraryFileValue, AthenaWorkingDirectoryRelocateValue } from '@athena/contracts'
import type { LibraryStoreAccess } from '../library.ts'
import { isLibraryVersionSelectable, type LibraryDraftResource, type LibraryFolderSource } from './contracts.ts'

type Access = Pick<LibraryStoreAccess, 'draftSignal' | 'fail' | 'invalidateStaleVersionCaches' | 'loadLocation' | 'loadRoots' | 'patch' | 'queryTimer' | 'reloadCurrent' | 'remote' | 'setDraftResources' | 'state'>

/** Attach one directory returned by the existing native directory picker. */
export async function attachRoot(ctx: Access, sourcePath: string, reconnectId?:string): Promise<boolean> {
  const result = await ctx.remote.libraryRootAttach({ sourcePath, ...reconnectId?{reconnectId}:{} })
  if (!result.ok) {
    ctx.fail('action', result.error.code)
    return false
  }
  const root = result.value
  const roots = ctx.state.roots
  if (ctx.queryTimer !== undefined) clearTimeout(ctx.queryTimer)
  ctx.queryTimer = undefined
  ctx.patch({ catalogRevision: ctx.state.catalogRevision + 1, roots: roots.some(item => item.rootId === root.rootId) ? roots.map(item => item.rootId === root.rootId ? root : item) : [...roots, root], query: '' })
  await ctx.loadLocation(root.rootId, '')
  return true
}

/** Import one picker-selected file path into managed library storage. */
export async function importFile(ctx: Access, sourcePath: string, destination?:string): Promise<void> {
  const result = await ctx.remote.libraryFilePickImport({ sourcePath, ...(destination===undefined?{}:{destination}) })
  if (!result.ok) return ctx.fail('action', result.error.code)
  if (destination===undefined) await ctx.loadRoots(result.value.file.rootId)
  else ctx.patch({error:null})
  ctx.patch({catalogRevision:ctx.state.catalogRevision+1})
}

/** Import explicitly dropped files and attach their current versions to the conversation draft. */
export async function stageDroppedFiles(ctx: Access, paths: readonly string[]): Promise<void> {
  const scope = ctx.draftSignal
  const before = new Map(ctx.state.draftResources.map(item => [item.ref.fileId, item]))
  const staged: LibraryDraftResource[] = []
  for (const sourcePath of paths) {
    try {
      const result = await ctx.remote.libraryFilePickImport({ sourcePath, origin: 'chat' })
      if (!result.ok) { if (!scope.aborted) ctx.fail('action', result.error.code); continue }
      const { file, version } = result.value
      if (!isLibraryVersionSelectable(file, version)) { if (!scope.aborted) ctx.fail('action', 'unsupported-file'); continue }
      staged.push({ fileName: file.name, versionNumber: version.versionNumber,
        ref: { fileId: file.fileId, versionId: version.versionId, purpose: 'conversation-message' } })
    } catch (error: unknown) {
      if (!scope.aborted) ctx.fail('action', error)
    }
  }
  if (staged.length === 0) return
  // Imports already in the library remain available even when the draft is gone.
  ctx.patch({ catalogRevision: ctx.state.catalogRevision + 1 })
  if (scope.aborted) return
  const current = new Map(ctx.state.draftResources.map(item => [item.ref.fileId, item]))
  const keep = staged.filter(item => current.get(item.ref.fileId) === before.get(item.ref.fileId))
  if (!keep.length) return
  for (const item of keep) current.set(item.ref.fileId, item)
  ctx.setDraftResources([...current.values()])
}

/** Register one file selected from the currently attached external root. */
export async function registerFile(ctx: Access, relativePath: string): Promise<void> {
  const rootId = ctx.state.selectedRootId
  if (rootId === null) return
  const result = await ctx.remote.libraryRootRegisterFile({ rootId, relativePath })
  if (!result.ok) return ctx.fail('action', result.error.code)
  await ctx.reloadCurrent()
}

/** Register only the external files confirmed in a picker and return their version references. */
export async function registerPickedSources(ctx: Access, sources: readonly LibraryFolderSource[]): Promise<LibraryDraftResource[] | null> {
  const selected: LibraryDraftResource[] = []
  const registered: AthenaLibraryFileValue[] = []
  try {
    for (const { rootId, relativePath } of sources) {
      const result = await ctx.remote.libraryRootRegisterFile({ rootId, relativePath })
      if (!result.ok) { ctx.fail('action', result.error.code); return null }
      const { file, version } = result.value
      if (!isLibraryVersionSelectable(file, version)) return null
      registered.push(file)
      selected.push({ fileName: file.name, versionNumber: version.versionNumber,
        ref: { fileId: file.fileId, versionId: version.versionId, purpose: 'picker-selection',
          ...(version.extractionId === undefined ? {} : { sourceExtractionId: version.extractionId }) } })
    }
    ctx.invalidateStaleVersionCaches(registered)
    if (registered.length) ctx.patch({ catalogRevision: ctx.state.catalogRevision + 1 })
    return selected
  } catch (error: unknown) {
    ctx.fail('action', error)
    return null
  }
}

/** Detach a source root while retaining cached file versions. */
export async function detachRoot(ctx: Access, rootId: string): Promise<void> {
  const result = await ctx.remote.libraryRootDetach({ rootId })
  if (!result.ok) return ctx.fail('action', result.error.code)
  const remaining = ctx.state.roots.filter(root => root.rootId !== rootId)
  const active = ctx.state.selectedRootId === rootId
  ctx.patch({ roots: remaining, catalogRevision: ctx.state.catalogRevision + 1,
    ...(active ? { selectedRootId: null, relativePath: '', entries: [], entryCursor: undefined, files: [], fileCursor: undefined } : {}) })
  if (active) await ctx.loadRoots()
}

/**
 * Move the working directory to a picker-selected empty folder, then show the roots at their new location.
 * @param targetPath - absolute path of the folder to move into; the Host refuses one that is not empty.
 */
export async function relocateManagedRoot(ctx: Access, targetPath: string): Promise<void> {
  const previousPath = ctx.state.roots.find(root => root.kind === 'managed')?.displayPath
  ctx.patch({ relocation: { phase: 'moving' } })
  let result: RemoteResult<AthenaWorkingDirectoryRelocateValue>
  try {
    result = await ctx.remote.libraryManagedRootRelocate({ targetPath })
  } catch (error: unknown) {
    // Host and carrier failures arrive in the result; only an assembly fault rejects, and "moving" must not outlive the call.
    console.warn('[athena-client] working directory move rejected', error)
    ctx.patch({ relocation: { phase: 'failed', code: 'rejected' } })
    return
  }
  if (!result.ok) {
    const { error } = result
    const code = error.code === 'athena-working-directory/invalid-target' ? error.details.reason : error.code
    ctx.patch({ relocation: { phase: 'failed', code } })
    return
  }
  const { oldRootRemoved } = result.value
  ctx.patch({ relocation: { phase: 'moved', oldRootRemoved,
    ...(oldRootRemoved || previousPath === undefined ? {} : { previousPath }) } })
  await ctx.loadRoots()
}

/**
 * Clear the message of a settled move so it does not outlive the visit or the attempt it reports. A move in flight and the
 * warning about an old folder that is still there stay until the next move starts.
 */
export function dismissRelocation(ctx: Access): void {
  const { relocation } = ctx.state
  if (relocation.phase === 'idle' || relocation.phase === 'moving') return
  if (relocation.phase === 'moved' && relocation.oldRootRemoved === false) return
  ctx.patch({ relocation: { phase: 'idle' } })
}
