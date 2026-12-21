import { chatSearchText, DeliveryCheck, DraftPresentation, SummaryPresentation } from '../../contracts/visibility.ts'
import type { AthenaConversationSearchRequest, AthenaConversationSearchValue } from '../../contracts/types.ts'
import type { SessionEvent } from '@athena/platform/session'

const normalize = (value: string) => value.trim().replace(/\s+/gu, ' ').toLocaleLowerCase()

/** Rebuild only released messages. A draft without a final decision stays private on replay. */
export function* publicMessages(events: readonly SessionEvent[], includeNotices=true) {
  let receipt = new SummaryPresentation()
  let draft = new DraftPresentation()
  let check = new DeliveryCheck()
  for (const event of events) {
    const seq = event.seq
    if (event.type==='turn/start' || event.type==='turn/end') {
      if (event.type==='turn/end') {
        const body = receipt.final() ?? check.text
        if (body) yield {seq,role:'assistant',body}
      }
      receipt = new SummaryPresentation()
      draft = new DraftPresentation()
      check = new DeliveryCheck()
    } else if (event.type==='user/message') {
      const source=event.data.source
      if (source.kind!=='user') {
        receipt.context(source)
        const selected=draft.context(source)
        if (selected && !receipt.active) yield {seq:selected.seq,role:'assistant',body:selected.text}
        continue
      }
      const request='rpcId' in source ? source.rpcId : undefined
      receipt.human(request)
      draft.human(request)
      check=new DeliveryCheck()
      const body = event.data.content.flatMap(b=>b.type==='text'?[b.text]:[]).join('').trim()
      if (body) yield {seq,role:'user',body}
    } else if (event.type==='tool/call') {
      receipt.call(event.data.callId,event.data.name)
      check.call(event.data.callId,event.data.name)
    } else if (event.type==='tool/result') {
      const result=event.data.message
      const ok=result.isError===false && !event.data.error
      receipt.result(result.toolCallId,ok)
      check.result(result.toolCallId,ok,event.data.meta)
    } else if (event.type==='assistant/message') {
      const blocks=event.data.message.content
      for (const b of blocks) if (b.type==='tool-call') {
        receipt.call(b.id,b.name)
        check.call(b.id,b.name)
      }
      if (receipt.active) continue
      if (blocks.some(b=>b.type==='tool-call')) {
        if (draft.active) draft.submission(seq,blocks)
        continue
      }
      const body=blocks.flatMap(b=>b.type==='text'?[b.text]:[]).join('').trim()
      if (draft.active) draft.candidate(seq,body)
      else if (body && !check.text) yield {seq,role:'assistant',body}
    } else if (includeNotices && event.type==='agent/inbox/spliced') {
      for (const item of event.data.inserted) {
        if (item.source.kind!=='plugin:athena-side-summary' && item.source.kind!=='plugin:athena-schedule-notice') continue
        const body=item.content.flatMap(b=>b.type==='text'?[b.text]:[]).join('').trim()
        if (body) yield {seq,role:'assistant',body}
      }
    }
  }
}

/**
 * Match the public messages rendered by the conversation, including Chinese substrings.
 * @param events - chronological history for one personal chat.
 * @param text - literal search term.
 * @returns whether a visible message contains the term.
 */
export function containsChatText(events: readonly SessionEvent[], text: string): boolean {
  const needle = chatSearchText(text).toLowerCase()
  if (!needle) return false
  for (const line of publicMessages(events)) if (chatSearchText(line.body).toLowerCase().includes(needle)) return true
  return false
}

/** Isolate damaged logs. Recheck the authorized list after the last await to drop chats deleted during a search. */
export async function searchChatHistory(
  request: AthenaConversationSearchRequest,
  signal: AbortSignal,
  visible: () => readonly string[],
  read: (id: string) => Promise<readonly SessionEvent[] | undefined>,
): Promise<AthenaConversationSearchValue> {
  const query = request.query.trim()
  const matches: string[] = []
  let partial = false
  let truncated = false
  signal.throwIfAborted()
  if (query && query.length <= 256) {
    for (const id of visible()) {
      if (matches.length === 60) { truncated = true; break }
      try {
        const events = await read(id)
        signal.throwIfAborted()
        if (events === undefined) partial = true
        else if (containsChatText(events, query)) matches.push(id)
      } catch {
        signal.throwIfAborted()
        partial = true
      }
    }
  }
  const allowed = new Set(matches.length ? visible() : [])
  const ids = matches.filter(id => allowed.has(id))
  return request.withCoverage ? { ids, partial, truncated } : ids
}

/**
 * Include adjacent public lines for verification, retaining the matching passage in long messages.
 * @param events - chronological history for one personal chat.
 * @param query - literal search term.
 * @returns matching excerpts and neighboring public messages in display order.
 */
export function chatExcerpts(events: readonly SessionEvent[], query: string): { seq: number; role: string; body: string; truncated: boolean }[] {
  const needle = normalize(query)
  if (!needle || needle.length > 256) return []
  const lines = [...publicMessages(events)].map(line=>({...line,body:line.body.replace(/\s+/gu,' ')}))
  const hits = new Set<number>()
  for (let i = lines.length - 1; i >= 0 && hits.size < 5; i--) {
    if (normalize(lines[i]!.body).includes(needle)) {
      for (const j of [i, i - 1, i + 1]) if (lines[j] && hits.size < 5) hits.add(j)
    }
  }
  return [...hits].sort((a, b) => a - b).map(i => {
    const line = lines[i]!
    const start = Math.max(0, normalize(line.body).indexOf(needle) - 160)
    return { ...line, body: line.body.slice(start, start + 600), truncated: start > 0 || line.body.length > start + 600 }
  })
}
