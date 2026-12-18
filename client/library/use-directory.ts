import { useEffect, useMemo, useSyncExternalStore } from 'react'
import type { LibraryPageProps } from './types.ts'

const noop = () => () => {}
const empty = () => undefined

/** Keep the directory cursor and search separate from a picker in the adjacent chat. */
export function useDirectory(p: LibraryPageProps): LibraryPageProps {
  const browser = useMemo(() => p.store?.directoryBrowser?.(), [p.store])
  const state = useSyncExternalStore(browser?.subscribe ?? noop, browser?.getSnapshot ?? empty)
  useEffect(() => () => browser?.dispose(), [browser])
  const rootId = state?.selectedRootId
  const activeRoot = p.roots.find(root => root.rootId === rootId)
  const folder = p.mode === 'folders'
  useEffect(() => {
    if (!browser || !folder || !p.store) return
    const selected = rootId ?? p.selectedRootId ?? p.roots[0]?.rootId
    if (!selected || !p.roots.length) return
    if (rootId && activeRoot) {
      const previous = state?.roots.find(root => root.rootId === rootId)
      if (previous?.displayPath !== activeRoot.displayPath) {
        void browser.selectDirectory(rootId, p.store.getSnapshot().roots)
      } else if (previous.status !== activeRoot.status) {
        void browser.syncDirectory(p.store.getSnapshot().roots)
      }
      return
    }
    void browser.selectDirectory(p.roots.some(r => r.rootId === selected) ? selected : p.roots[0]!.rootId, p.store.getSnapshot().roots)
  }, [browser, folder, rootId, p.selectedRootId, p.roots.length, activeRoot?.status, activeRoot?.displayPath, p.store])
  if (!browser || !state || !p.store) return p
  const store = p.store
  const choose = (id: string) => {
    p.onModeChange('folders')
    void browser.selectDirectory(id, store.getSnapshot().roots)
  }
  return {
    ...p, query: state.query, onQueryChange: query => browser.setQuery(query),
    onPickFile: destination => p.onPickFile(destination,()=>{
      if(destination!==undefined && browser.getSnapshot().selectedRootId===rootId && browser.getSnapshot().relativePath===destination) {
        void browser.syncDirectory(store.getSnapshot().roots)
      }
    }),
    onSelectRoot: choose, onPickRoot: () => p.onPickRoot(choose),
    ...(folder ? {
      ...(rootId ? { selectedRootId: rootId } : {}),
      entries: state.entries, files: state.files, relativePath: state.relativePath,
      loading: state.loading, error: state.error !== null || p.error,
      hasMore: !!(state.entryCursor || state.fileCursor),
      onLoadMore: () => { void browser.loadMore() },
      onOpenDirectory: path => { if (rootId) void browser.loadLocation(rootId, path) },
      onRefresh: () => { void browser.refreshDirectory(store) },
    } : {}),
  }
}
