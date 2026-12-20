import { useEffect, useState } from 'react'
import type { AthenaResourceLinkValue } from '@athena/contracts'
import { brandString } from '@athena/platform/brand'
import type { SessionId } from '@athena/platform/session/types'
import { resourceRef } from '../../contracts/resource-reference.ts'
import type { LibraryDraftResource, LibraryStore } from '../state/library.ts'
import type { ConversationMessage, ConversationState } from '../state/shared-conversation.ts'
import { submittedLink } from '../state/conversation/submitted-source.ts'

type TranscriptWindow = Pick<ConversationState,'sessionId'|'messages'>
type ByMessage = Readonly<Record<string,readonly AthenaResourceLinkValue[]>>
const empty: ByMessage = {}

function sequence(id:string) {
  const seq = Number(id)
  return Number.isSafeInteger(seq) && seq>0 && String(seq)===id ? seq : undefined
}

/** Transcript rows use local sequence numbers, which can repeat across two chats. */
export function useMessageResources(library: Pick<LibraryStore,'messageResourcesBatch'> | undefined, {sessionId,messages}: TranscriptWindow) {
  const [page, setPage] = useState<{sessionId:string;links:ByMessage}>()
  useEffect(() => {
    const users = messages.filter(message => message.role==='user')
    const messageSeqs = users.flatMap(message => sequence(message.id) ?? [])
    if (!library || !sessionId || !messageSeqs.length) {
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

function draftOf(link:AthenaResourceLinkValue): LibraryDraftResource {
  return {ref:resourceRef(link),fileName:link.fileName,versionNumber:link.versionNumber}
}

/** Bulk recovery needs every original item exactly once, in submission order. */
export function completeSubmission(session:string | null, row:ConversationMessage, links:readonly AthenaResourceLinkValue[]) {
  if (!session || sequence(row.id) === undefined) return
  const group = links.filter(link=>submittedLink(session,row,link))
  if (!group.length || group.some(link=>link.submission?.count!==group.length)) return
  // The composer treats a file as one removable item. Don't silently merge two versions.
  if (new Set(group.map(link=>link.fileId)).size !== group.length) return
  group.sort((a,b)=>a.submission!.index - b.submission!.index)
  if (group.some((link,index)=>link.submission!.index!==index)) return
  return group.map(draftOf)
}

/** An empty page is evidence of no links. A missing page is not. */
export async function submissionLinks(library:Partial<Pick<LibraryStore,'messageResourcesBatch'>>, session:string,
  row:Pick<ConversationMessage,'id'|'requestId'>) {
  const seq = sequence(row.id)
  if (!seq || !row.requestId || !session || !library.messageResourcesBatch) return
  try {
    const page = await library.messageResourcesBatch({
      sessionId:brandString<SessionId>(session),messageSeqs:[seq],lastRequestId:row.requestId,
    })
    return page?.[row.id]
  } catch { /* Keep the draft unchanged if the Host is unavailable. */ }
}

export async function fetchSubmission(library:Pick<LibraryStore,'messageResourcesBatch'>, session:string,
  row:ConversationMessage) {
  const links=await submissionLinks(library,session,row)
  return links && completeSubmission(session,row,links)
}

/** Refresh after an explicit click. Never write a stale set from an earlier render. */
export async function confirmSubmission(library:Pick<LibraryStore,'messageResourcesBatch'>, session:string,
  row:ConversationMessage, displayed:readonly LibraryDraftResource[]) {
  if (!displayed.length) return
  const current = await fetchSubmission(library,session,row)
  if (current && JSON.stringify(current) === JSON.stringify(displayed)) return current
}

/** Respect the last visible human message. A plain next turn ends the suggestion. */
export function previousAttachments({sessionId,messages}: TranscriptWindow, links: ByMessage): LibraryDraftResource[] {
  const previous = messages.findLast(message => message.role==='user')
  if (!sessionId || !previous?.requestId || sequence(previous.id)===undefined) return []
  const items = links[previous.id] ?? []
  return completeSubmission(sessionId,previous,items) ?? items.flatMap(link => {
    if (!submittedLink(sessionId,previous,link)) return []
    return [draftOf(link)]
  })
}
