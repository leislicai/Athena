import { useEffect, useState } from 'react'
import type { AthenaResourceLinkValue } from '@athena/contracts'
import { brandString } from '@athena/platform/brand'
import type { SessionId } from '@athena/platform/session/types'
import { resourceRef } from '../../contracts/resource-reference.ts'
import type { LibraryDraftResource, LibraryStore } from '../state/library.ts'
import type { ConversationState } from '../state/shared-conversation.ts'

type TranscriptWindow = Pick<ConversationState,'sessionId'|'messages'>
type ByMessage = Readonly<Record<string,readonly AthenaResourceLinkValue[]>>
const empty: ByMessage = {}

function sequence(id:string) {
  const seq = Number(id)
  return Number.isSafeInteger(seq) && seq>0 && String(seq)===id ? seq : undefined
}

/** Transcript rows use local sequence numbers, which can repeat across two chats. */
export function useMessageResources(library: Pick<LibraryStore,'messageResourcesBatch'>, {sessionId,messages}: TranscriptWindow) {
  const [page, setPage] = useState<{sessionId:string;links:ByMessage}>()
  useEffect(() => {
    const users = messages.filter(message => message.role==='user')
    const messageSeqs = users.flatMap(message => sequence(message.id) ?? [])
    if (!sessionId || !messageSeqs.length) {
      setPage(undefined)
      return
    }
    const lastRequestId = users.at(-1)?.requestId
    let cancelled = false
    void library.messageResourcesBatch({sessionId:brandString<SessionId>(sessionId),messageSeqs,
      ...(lastRequestId ? {lastRequestId} : {})}).then(links => {
      if (!cancelled) setPage(links ? {sessionId,links} : undefined)
    }).catch(() => { if (!cancelled) setPage(undefined) })
    return () => { cancelled=true }
  }, [library,sessionId,messages])
  return page?.sessionId===sessionId ? page.links : empty
}

/** Respect the last visible human message. A plain next turn ends the suggestion. */
export function previousAttachments({sessionId,messages}: TranscriptWindow, links: ByMessage): LibraryDraftResource[] {
  const previous = messages.findLast(message => message.role==='user')
  if (!sessionId || !previous?.requestId || sequence(previous.id)===undefined) return []
  return (links[previous.id] ?? []).flatMap(link => {
    if (link.targetKind!=='message' || link.targetId!==sessionId+':'+previous.id ||
        link.submittedRequestId!==previous.requestId || link.purpose!=='conversation-message') return []
    return [{ref:resourceRef(link),fileName:link.fileName,versionNumber:link.versionNumber}]
  })
}
