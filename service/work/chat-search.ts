import type { SessionEvent } from '@athena/platform/session'

const normalize = (value: string) => value.trim().replace(/\s+/gu, ' ').toLocaleLowerCase()

/** Only public human prompts, final replies and delivered summaries are searchable. */
function visibleMessage(event: SessionEvent) {
  const summary = event.type === 'agent/inbox/spliced'
    ? event.data.inserted.find(item => item.source.kind === 'plugin:athena-side-summary' || item.source.kind === 'plugin:athena-schedule-notice') : undefined
  const content = event.type === 'user/message' && event.data.source.kind === 'user' ? event.data.content
    : event.type === 'assistant/message' ? event.data.message.content : summary?.content
  if (!content || content.some(block => block.type === 'tool-call')) return
  const body = content.flatMap(block => block.type === 'text' ? [block.text] : []).join('').trim().replace(/\s+/gu, ' ')
  if (body) return { seq: event.seq, role: event.type === 'user/message' && event.data.source.kind === 'user' ? 'user' : 'assistant', body }
}

/**
 * Match the public messages rendered by the conversation, including Chinese substrings.
 * @param events - chronological history for one personal chat.
 * @param text - literal search term.
 * @returns whether a visible message contains the term.
 */
export function containsChatText(events: readonly SessionEvent[], text: string): boolean {
  const needle = normalize(text)
  return !!needle && events.some(event => normalize(visibleMessage(event)?.body ?? '').includes(needle))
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
  const lines = events.map(visibleMessage).filter(line => line !== undefined)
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
