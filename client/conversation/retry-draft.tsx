import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { AthenaKey } from '../locales.ts'
import type { LibraryDraftResource, LibraryStore } from '../state/library.ts'
import type { ConversationMessage } from '../state/shared-conversation.ts'
import { completeSubmission, confirmSubmission, useMessageResources } from './use-message-resources.ts'
import css from './retry-draft.module.css'

type Inputs = {
  t: (key: AthenaKey) => string
  sessionId: string | null
  messages: readonly ConversationMessage[]
  disabled: boolean
  hasFiles: boolean
  className: string | undefined
  library: Pick<LibraryStore,'messageResourcesBatch'> | undefined
  page?: ReturnType<typeof useMessageResources>
  restore: (text: string, files?: readonly LibraryDraftResource[]) => void
}

/** A failure never replays actions. Offer only the last human prompt, with a
 * separate opt-in for verified references. Answers stay in conversation history. */
export function RetryDraft(props: Inputs) {
  const last = props.messages.at(-1)
  if (last?.role !== 'reply-failed' || last.turnSeq === undefined) return null
  const prompts = props.messages.filter(m=>m.role==='user' && m.turnSeq===last.turnSeq)
  const prompt = prompts.at(-1)
  if (!prompt?.text.trim()) return null
  return <Restore key={JSON.stringify([props.sessionId,prompt.id,prompt.requestId,last.id])}
    {...props} prompt={prompt} single={prompts.length===1}/>
}

function Restore({ t, prompt, library, sessionId, single, disabled, hasFiles, restore, className, page }:
  Inputs & { prompt: ConversationMessage; single: boolean }) {
  const rows = useMemo(()=>[prompt],[prompt])
  const local = useMessageResources(page || !single || !prompt.requestId ? undefined : library, {sessionId,messages:rows})
  const links = (page ?? local)[prompt.id]
  const files = useMemo(()=>single && library && links && completeSubmission(sessionId,prompt,links),
    [single,library,sessionId,prompt,links])
  const [status, setStatus] = useState<'ready'|'checking'|'changed'|'cancelled'>('ready')
  const owner = useRef(0)
  const busy = status === 'checking'
  const unavailable = disabled || hasFiles || !files
  const fingerprint = useMemo(()=>files && JSON.stringify(files),[files])
  useLayoutEffect(()=>{
    setStatus(last=>last==='checking' && unavailable ? 'cancelled' : 'ready')
    return ()=>{ owner.current++ }
  },[unavailable,library,fingerprint,prompt.text])

  async function restoreFiles() {
    if (busy || unavailable || !library || !sessionId || !files) return
    const current = ++owner.current
    setStatus('checking')
    const confirmed = await confirmSubmission(library,sessionId,prompt,files)
    if (owner.current !== current) return
    if (!confirmed) {
      setStatus('changed')
      return
    }
    setStatus('ready')
    restore(prompt.text,confirmed)
  }

  return <div className={css.options}>
    <button type="button" className={className} disabled={disabled || busy}
      onClick={()=>restore(prompt.text)}>{t(files?'messages.recoverText':'messages.editRetry')}</button>
    {files && <>
      <button type="button" className={className} disabled={busy || unavailable}
        onClick={()=>void restoreFiles()}>
        {busy ? t('messages.checkingFiles') : files.length===1 ? t('messages.recoverOne')
          : t('messages.recoverFiles').replace('{n}',String(files.length))}
      </button>
      {(status==='cancelled' || !disabled) && <small role="status">{t(status==='cancelled'?'messages.recoverCancelled':
        status==='changed'?'messages.recoverChanged':hasFiles?'messages.recoverBusy':'messages.recoverHint')}</small>}
    </>}
  </div>
}
