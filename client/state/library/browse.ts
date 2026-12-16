import type { AthenaLibraryFileValue, AthenaLibraryListRequest } from '@athena/contracts'
import type { LibraryStoreAccess } from '../library.ts'
import { PAGE_SIZE } from './contracts.ts'

type Access = Pick<LibraryStoreAccess, 'fail' | 'invalidateStaleVersionCaches' | 'loadFiles' | 'loadLocation' | 'patch' | 'queryTimer' | 'reloadCurrent' | 'remote' | 'requestId' | 'state'>

/** Load attached roots then the default managed library view. */
export async function start(ctx: Access): Promise<void> {
  ctx.patch({ loading: true, error: null })
  try {
    const result = await ctx.remote.libraryRootList()
    if (!result.ok) return ctx.fail('load', result.error.code)
    const roots = result.value.roots
    const root = roots.find(item => item.kind === 'managed') ?? roots[0]
    ctx.patch({ roots, selectedRootId: root?.rootId ?? null })
    if (root !== undefined) await ctx.loadLocation(root.rootId, '')
    else await ctx.loadFiles()
  } catch (error: unknown) {
    ctx.fail('load', error)
  } finally {
    ctx.patch({ loading: false })
  }
}

/** Select one visible root and reset to its top-level directory. */
export async function selectRoot(ctx: Access, rootId: string): Promise<void> {
  ctx.patch({ selectedRootId: rootId, relativePath: '' })
  await ctx.loadLocation(rootId, '')
}

/** Browse one exact root-relative directory. */
export async function loadLocation(ctx: Access, rootId: string, relativePath: string, append = false): Promise<void> {
  const root = ctx.state.roots.find(item => item.rootId === rootId)
  if (root === undefined) return
  if (append && ctx.state.entryCursor === undefined && ctx.state.fileCursor === undefined) return
  const requestId = ++ctx.requestId
  const entryCursor = append ? ctx.state.entryCursor : undefined
  const fileCursor = append ? ctx.state.fileCursor : undefined
  if (append && entryCursor === undefined && fileCursor === undefined) return
  ctx.patch({ loading: true, error: null, listView: 'all', selectedRootId: rootId, relativePath, ...(append ? {} : { entries: [], entryCursor: undefined, files: [], fileCursor: undefined }) })
  try {
    const [browse, list] = await Promise.all([
      root.kind === 'managed'
        ? ctx.remote.libraryManagedBrowse({
          relativePath, ...(entryCursor === undefined ? {} : { cursor: entryCursor }), limit: PAGE_SIZE,
        })
        : ctx.remote.libraryRootBrowse({
          rootId, relativePath, ...(entryCursor === undefined ? {} : { cursor: entryCursor }), limit: PAGE_SIZE,
        }),
      ctx.remote.libraryList({ rootId, relativePath, ...(ctx.state.query === '' ? {} : { query: ctx.state.query }), ...(fileCursor === undefined ? {} : { cursor: fileCursor }), limit: PAGE_SIZE }),
    ])
    if (requestId !== ctx.requestId) return
    if (!browse.ok || !list.ok) {
      ctx.fail('load', !browse.ok ? browse.error.code : !list.ok ? list.error.code : 'unknown')
      return
    }
    const oldEntries = append ? ctx.state.entries : []
    const oldFiles = append ? ctx.state.files : []
    ctx.invalidateStaleVersionCaches(list.value.items)
    ctx.patch({
      entries: append ? [...oldEntries, ...browse.value.items] : browse.value.items,
      entryCursor: browse.value.nextCursor,
      files: [...oldFiles, ...list.value.items.filter(item => !oldFiles.some(existing => existing.fileId === item.fileId))],
      fileCursor: list.value.nextCursor,
      error: null,
    })
  } catch (error: unknown) {
    if (requestId === ctx.requestId) ctx.fail('load', error)
  } finally {
    if (requestId === ctx.requestId) ctx.patch({ loading: false })
  }
}

/** Load the next server page without filtering or reordering locally. */
export async function loadMore(ctx: Access): Promise<void> {
  if (ctx.state.listView === 'recent') {
    if (ctx.state.fileCursor !== undefined) await ctx.loadFiles(true, 'recent')
    return
  }
  const rootId = ctx.state.selectedRootId
  if (rootId === null || (ctx.state.fileCursor === undefined && ctx.state.entryCursor === undefined)) return
  const root = ctx.state.roots.find(item => item.rootId === rootId)
  if (root === undefined) return
  const entryCursor = ctx.state.entryCursor
  const fileCursor = ctx.state.fileCursor
  const requestId = ++ctx.requestId
  ctx.patch({ loading: true, error: null })
  try {
    const [browse, list] = await Promise.all([
      root.kind === 'managed'
        ? ctx.remote.libraryManagedBrowse({
          relativePath: ctx.state.relativePath, ...(entryCursor === undefined ? {} : { cursor: entryCursor }), limit: PAGE_SIZE,
        })
        : ctx.remote.libraryRootBrowse({
          rootId, relativePath: ctx.state.relativePath, ...(entryCursor === undefined ? {} : { cursor: entryCursor }), limit: PAGE_SIZE,
        }),
      ctx.remote.libraryList({ rootId, relativePath: ctx.state.relativePath, ...(ctx.state.query === '' ? {} : { query: ctx.state.query }), ...(fileCursor === undefined ? {} : { cursor: fileCursor }), limit: PAGE_SIZE }),
    ])
    if (requestId !== ctx.requestId) return
    if (!browse.ok || !list.ok) {
      ctx.fail('load', !browse.ok ? browse.error.code : !list.ok ? list.error.code : 'unknown')
      return
    }
    const existingEntries = ctx.state.entries
    const existingFiles = ctx.state.files
    ctx.invalidateStaleVersionCaches(list.value.items)
    ctx.patch({
      entries: [
        ...existingEntries,
        ...browse.value.items.filter(item => !existingEntries.some(old => old.relativePath === item.relativePath)),
      ],
      files: [...existingFiles, ...list.value.items.filter(item => !existingFiles.some(old => old.fileId === item.fileId))],
      entryCursor: browse.value.nextCursor,
      fileCursor: list.value.nextCursor,
    })
  } catch (error: unknown) {
    if (requestId === ctx.requestId) ctx.fail('load', error)
  } finally {
    if (requestId === ctx.requestId) ctx.patch({ loading: false })
  }
}

/** Load the Host-ranked recent view without local sorting or root filtering. */
export async function loadRecent(ctx: Access): Promise<void> {
  ctx.patch({ listView: 'recent', relativePath: '', entries: [], entryCursor: undefined })
  await ctx.loadFiles(false, 'recent')
}

/** Query server-side names only, with a short input debounce. */
export function setQuery(ctx: Access, query: string): void {
  ctx.patch({ query })
  if (ctx.queryTimer !== undefined) clearTimeout(ctx.queryTimer)
  ctx.queryTimer = setTimeout(() => { void ctx.reloadCurrent() }, 220)
}

/** Refresh only the current root-relative directory. */
export async function refresh(ctx: Access): Promise<void> {
  const rootId = ctx.state.selectedRootId
  if (rootId !== null) {
    const root = ctx.state.roots.find(item => item.rootId === rootId)
    if (ctx.state.listView === 'all' && root?.kind === 'external') {
      const result = await ctx.remote.libraryRefresh({ rootId, ...(ctx.state.relativePath === '' ? {} : { relativePath: ctx.state.relativePath }) })
      if (!result.ok) return ctx.fail('action', result.error.code)
    }
  }
  await ctx.reloadCurrent()
}

/** loadRoots */
export async function loadRoots(ctx: Access, selectRootId?: string): Promise<void> {
  const result = await ctx.remote.libraryRootList()
  if (!result.ok) return ctx.fail('load', result.error.code)
  const root = result.value.roots.find(item => item.rootId === selectRootId)
    ?? result.value.roots.find(item => item.kind === 'managed')
    ?? result.value.roots[0]
  ctx.patch({ roots: result.value.roots, selectedRootId: root?.rootId ?? null })
  if (root !== undefined) await ctx.loadLocation(root.rootId, '')
}

/** loadFiles */
export async function loadFiles(ctx: Access, append = false, view: AthenaLibraryListRequest['view'] = ctx.state.listView): Promise<void> {
  const requestId = ++ctx.requestId
  const fileCursor = append ? ctx.state.fileCursor : undefined
  if (append && fileCursor === undefined) return
  const request: AthenaLibraryListRequest = { ...(view === 'recent' ? { view } : {}),
    ...(ctx.state.query === '' ? {} : { query: ctx.state.query }), limit: PAGE_SIZE,
    ...(fileCursor === undefined ? {} : { cursor: fileCursor }) }
  ctx.patch({ loading: true, error: null })
  try {
    const result = await ctx.remote.libraryList(request)
    if (requestId !== ctx.requestId) return
    if (!result.ok) return ctx.fail('load', result.error.code)
    const current = append ? ctx.state.files : []
    ctx.invalidateStaleVersionCaches(result.value.items)
    ctx.patch({ files: [...current, ...result.value.items.filter(file => !current.some(old => old.fileId === file.fileId))],
      fileCursor: result.value.nextCursor, error: null })
  } catch (error: unknown) {
    if (requestId === ctx.requestId) ctx.fail('load', error)
  } finally {
    if (requestId === ctx.requestId) ctx.patch({ loading: false })
  }
}

/** reloadCurrent */
export async function reloadCurrent(ctx: Access): Promise<void> {
  if (ctx.state.listView === 'recent') return ctx.loadFiles(false, 'recent')
  const rootId = ctx.state.selectedRootId
  if (rootId === null) return ctx.loadFiles()
  await ctx.loadLocation(rootId, ctx.state.relativePath)
}

/** Drop only cached histories that cannot contain a newly listed current version. */
export function invalidateStaleVersionCaches(ctx: Access, files: readonly AthenaLibraryFileValue[]): void {
  const cached = ctx.state.versionsByFileId
  const stale = new Set<string>()
  for (const file of files) {
    const versions = cached[file.fileId]
    if (versions !== undefined && !versions.some(version => version.versionId === file.currentVersionId)) stale.add(file.fileId)
  }
  if (stale.size === 0) return
  ctx.patch({ versionsByFileId: Object.fromEntries(Object.entries(cached).filter(([fileId]) => !stale.has(fileId))) })
}
