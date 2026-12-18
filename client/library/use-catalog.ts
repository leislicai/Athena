import { useEffect, useRef, useState } from 'react'
import type { AthenaLibraryFileValue as File, AthenaLibraryListRequest as Query } from '@athena/contracts'
import type { LibraryPageProps } from './types.ts'

/** Independent page cursor. A picker opened in another pane must not replace this list. */
export function useCatalog({mode,store,revision,opened}: LibraryPageProps) {
  const [query, search] = useState('')
  const [filters, filter] = useState<Pick<Query,'sort'|'origin'|'format'>>({})
  const [items, setItems] = useState<readonly File[]>([])
  const [recent, setRecent] = useState<readonly File[]>([])
  const [loading, busy] = useState(false)
  const [error, fail] = useState(false)
  const [cursor, page] = useState<string>()
  const [epoch, setEpoch] = useState(0)
  const request = useRef(0)
  const view = mode === 'work' || mode === 'goal' || mode === 'manage' || mode === 'folders' ? undefined : mode
  async function load(append = false) {
    if (!view || !store) return
    const id = ++request.current
    busy(true)
    fail(false)
    try {
      const [rows, cards] = await Promise.all([
        store.catalog({view,query,...filters,...append && cursor ? {cursor} : {},limit:50}),
        view === 'all' && !append && !query && !filters.format && !filters.origin ? store.catalog({view:'recent',limit:4}) : undefined,
      ])
      if (id !== request.current) return
      setItems(previous => append ? [...new Map([...previous,...rows.items].map(f=>[f.fileId,f])).values()] : rows.items)
      page(rows.nextCursor)
      if (!append) setRecent(cards?.items ?? [])
    } catch {
      if (id === request.current) fail(true)
    } finally {
      if (id === request.current) busy(false)
    }
  }
  useEffect(() => {
    if (!view) { fail(false); busy(false); return }
    setItems([]); setRecent([]); page(undefined); busy(true)
    const timer = setTimeout(() => { void load() },query ? 180 : 0)
    return () => { clearTimeout(timer); request.current++ }
  },[view,store,query,filters,epoch,revision])
  useEffect(()=>{
    if(!opened||!store||view!=='all'||query||filters.format||filters.origin)return
    let active=true
    void store.catalog({view:'recent',limit:4}).then(rows=>{if(active)setRecent(rows.items)}).catch(()=>{})
    return ()=>{active=false}
  },[opened,view,store,query,filters])
  return { query,search,filters,filter,items,recent,loading,error,cursor,load,
    refresh: () => setEpoch(i=>i+1) }
}
