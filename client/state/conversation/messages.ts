import type { ContentBlock } from '@athena/platform/llm'
import type { SessionEventLikeEntry } from '@athena/platform/api-session-controller/client'
import { type ConversationMessage, type StreamingText } from './contracts.ts'

/** Extract visible text from message content blocks. */
function textOf(content: readonly ContentBlock[]): string {
  const parts: string[] = []
  for (const block of content) {
    if (block.type === 'text' && block.text !== '') parts.push(block.text)
  }
  return parts.join('\n')
}

/**
 * Project the official event window onto transcript rows. Only a
 * `source.kind === 'user'` input is a human message; injected context stays in
 * the DSH log (same classification as ui-chat's message node).
 */
export function messagesOf(entries: readonly SessionEventLikeEntry[]): ConversationMessage[] {
  const messages: ConversationMessage[] = []
  let hasUserMessage = false
  let turnSeq: number | undefined
  let answered = false
  let partial = ''
  for (const entry of entries) {
    if (entry.type !== 'event') continue
    const event = entry.event
    if (event.type === 'turn/start') {
      hasUserMessage = false
      turnSeq = event.seq
      partial = ''
      answered = false
    }
    const turn = turnSeq === undefined ? {} : { turnSeq }
    if (event.type === 'turn/end') {
      const reason = event.data.reason.kind
      if (hasUserMessage && (reason === 'blocked' || reason === 'aborted' || reason === 'error' || reason === 'interrupted' || reason === 'max-tokens')) {
        messages.push({ id: String(event.seq), role: 'reply-failed', text: partial, ...turn, ...(reason === 'aborted' ? { stopped: true } : {}) })
      }
      hasUserMessage = false
      turnSeq = undefined
    }
    if (event.type === 'tool/result') {
      messages.push({ id: String(event.seq), role: 'tool', text: '', ...turn, toolCallId: event.data.message.toolCallId })
      continue
    }
    // Render only the durable delivery. Later admission to model history carries the same message.
    if (event.type === 'agent/inbox/spliced') {
      for (const item of event.data.inserted) {
        if (item.source.kind !== 'plugin:athena-side-summary') continue
        messages.push({ id: String(event.seq), role: 'assistant', text: textOf(item.content),
          settled: true, summaryFiles: item.source.files })
      }
      continue
    }
    if (event.type === 'user/message') {
      if (event.data.source.kind !== 'user') continue
      answered = false
      partial = ''
      hasUserMessage = true
      const requestId = 'rpcId' in event.data.source ? String(event.data.source.rpcId) : undefined
      messages.push({ id: String(event.seq), role: 'user', text: textOf(event.data.content), ...turn, ...(requestId === undefined ? {} : { requestId }) })
      continue
    }
    if (event.type === 'assistant/attempt' && hasUserMessage) {
      partial = event.data.stream.flatMap(record => record.type === 'text-chunks' ? record.texts
        : record.type === 'chunk' && record.chunk.type === 'text-delta' ? [record.chunk.text] : []).join('')
    }
    if (event.type === 'assistant/message') {
      partial = ''
      const text = textOf(event.data.message.content)
      // Keep the durable assistant seq even for a tool-call-only message so
      // message artifact associations can be queried and rendered by the UI.
      // textOf intentionally excludes tool-call blocks, so no raw tool input
      // becomes transcript text.
      messages.push({ id: String(event.seq), role: 'assistant', text, ...turn,
        ...(event.data.message.content.some(block => block.type === 'tool-call') ? { intermediate: true } :
          { settled: true, ...(answered ? { supplemental: true } : {}) }) })
      if (text.trim() !== '' && !event.data.message.content.some(block => block.type === 'tool-call')) answered = true
    }
  }
  return messages
}

/**
 * Group the window's live text chunks by attempt and block index. The official
 * window removes these rows when the attempt settles, so the tail disappears
 * without local bookkeeping.
 * @param entries - Live window.
 * @returns Visible text of the active question.
 */
export function streamingOf(entries: readonly SessionEventLikeEntry[]): StreamingText[] {
  // Ignore retired attempts and synthetic follow-ups without a new human question.
  const start = entries.findLastIndex(entry => entry.type === 'event' && (entry.event.type === 'turn/start' || entry.event.type === 'turn/end'))
  const head = entries[start]
  if (head?.type !== 'event' || head.event.type !== 'turn/start') return []
  const turn = head.event.data.turn
  const window = entries.slice(start + 1)
  const human = window.findLastIndex(entry => entry.type === 'event' && entry.event.type === 'user/message' && entry.event.data.source.kind === 'user')
  if (human < 0) return []
  const settled = window.findLastIndex(entry => entry.type === 'event' && (entry.event.type === 'assistant/message' || entry.event.type === 'assistant/attempt'))
  const prior = window[settled]
  if (settled > human && prior?.type === 'event' && prior.event.type === 'assistant/message'
    && !prior.event.data.message.content.some(block => block.type === 'tool-call')) return []
  const order: string[] = []
  const blocks = new Map<string, Map<number, string[]>>()
  for (const entry of window.slice(Math.max(human, settled) + 1)) {
    if (entry.type !== 'transient' || entry.event.data.turn !== turn) continue
    const { attemptId, chunk } = entry.event.data
    if (chunk.type !== 'text-delta') continue
    const key = String(attemptId)
    let perBlock = blocks.get(key)
    if (perBlock === undefined) {
      perBlock = new Map()
      blocks.set(key, perBlock)
      order.push(key)
    }
    const parts = perBlock.get(chunk.index)
    if (parts === undefined) perBlock.set(chunk.index, [chunk.text])
    else parts.push(chunk.text)
  }
  const rows: StreamingText[] = []
  for (const key of order) {
    const perBlock = blocks.get(key)
    if (perBlock === undefined) continue
    const text = [...perBlock.entries()]
      .sort(([left], [right]) => left - right)
      .map(([, parts]) => parts.join(''))
      .join('\n')
    if (text !== '') rows.push({ attemptId: key, text })
  }
  return rows.slice(-1)
}
