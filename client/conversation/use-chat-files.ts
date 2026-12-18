import { useEffect, useRef, useState } from 'react'
import type { LibraryDraftResource } from '../state/library.ts'
import type { ComposerProps } from './composer.tsx'

export function useChatFiles({ library, onAttach }: ComposerProps) {
  const [open, show] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, fail] = useState<'library.notAvailable'|'composer.importFailed'|null>(null)
  const [recent, setRecent] = useState<LibraryDraftResource[]>([])
  const mounted = useRef(false)
  const attach = useRef(onAttach)
  attach.current = onAttach
  useEffect(()=>{ mounted.current=true; return ()=>{ mounted.current=false } },[])
  useEffect(()=>{
    if (!open || !library?.catalog) return
    let live=true
    setRecent([])
    void library.catalog({view:'recent',limit:8}).then(page=>{
      if(live) setRecent(page.items.filter(file=>file.kind==='text'||file.supported===true).slice(0,3).map(file=>({
        fileName:file.name,versionNumber:file.currentVersionNumber,
        ref:{fileId:file.fileId,versionId:file.currentVersionId,purpose:'conversation-message'},
      })))
    }).catch(()=>{ if(live) setRecent([]) })
    return ()=>{live=false}
  },[library,open])
  async function pick() {
    show(false)
    if (!window.__DSH_FILE_PICKER__ || !library) {fail('library.notAvailable'); return}
    setBusy(true)
    fail(null)
    try {
      const path = await window.__DSH_FILE_PICKER__.pick()
      if (!mounted.current || !path) return
      const resource = await library.importChatFile(path)
      if (mounted.current) attach.current?.(resource)
    } catch { if(mounted.current) fail('composer.importFailed') }
    finally { if(mounted.current) setBusy(false) }
  }
  return {open,show,busy,error,recent,pick,clearError:()=>fail(null)}
}
