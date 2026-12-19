import type { SessionEvent } from '@athena/platform/session/types'
import type { SessionEventLikeEntry } from '@athena/platform/api-session-controller/client'
import { deriveTurnTokenUsage, type TurnTokenUsage } from '@athena/platform/token-meter/client'

export interface ComparisonMetrics {
  readonly timing?: { readonly responseMs: number; readonly questionMs: number }
  readonly usage?: TurnTokenUsage
}

// Count the union of question-tool intervals. A partial log cannot prove the duration.
function timingOf(events: readonly SessionEvent[]): ComparisonMetrics['timing'] {
  const start = events[0]!.time
  let last = start
  let waitingSince = start
  let questionMs = 0
  const open = new Set<string>()
  for (const event of events) {
    if (!Number.isSafeInteger(event.time) || event.time < 0 || event.time < last) return
    last = event.time
    if (event.type === 'tool/call' && event.data.name === 'ask_user_question') {
      if (!open.size) waitingSince = last
      open.add(event.data.callId)
    }
    if (event.type === 'tool/result' && open.delete(event.data.message.toolCallId) && !open.size) {
      questionMs += last - waitingSince
    }
  }
  if (open.size) return
  return { responseMs: last - start - questionMs, questionMs }
}

/** One row per closed turn, keyed by the same start sequence as the visible reply. */
export function comparisonMetricsOf(entries: readonly SessionEventLikeEntry[]): ReadonlyMap<number, ComparisonMetrics> {
  const rows = new Map<number, ComparisonMetrics>()
  let current: SessionEvent[] = []
  for (const entry of entries) {
    if (entry.type !== 'event') continue
    const event = entry.event
    if (event.type === 'turn/start') current = [event]
    else if (current.length) current.push(event)
    if (event.type !== 'turn/end') continue
    const first = current[0]
    if (first?.type === 'turn/start' && first.data.turn === event.data.turn) {
      const timing = timingOf(current)
      let usage: TurnTokenUsage | undefined
      try {
        usage = deriveTurnTokenUsage(current)
      } catch {
        // Older sessions may lack provider metadata. Keep timing and the transcript available.
      }
      rows.set(first.seq, { ...(timing && { timing }), ...(usage && usage.totalTokens > 0 && { usage }) })
    }
    current = []
  }
  return rows
}

/** Only comparison views request this projection. Live chunks reuse the same durable window. */
export function lazyComparisonMetrics(entries: readonly SessionEventLikeEntry[]) {
  let rows: ReturnType<typeof comparisonMetricsOf> | undefined
  return (seq: number) => (rows ??= comparisonMetricsOf(entries)).get(seq)
}
