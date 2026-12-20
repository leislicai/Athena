import type { SessionEvent } from '@athena/platform/session/types'
import type { SessionEventLikeEntry } from '@athena/platform/api-session-controller/client'
import { deriveTurnTokenUsage, type TurnTokenUsage } from '@athena/platform/token-meter/client'
import { assistantStreamHasVisibleText, lastAssistantStreamChunk } from '@athena/platform/llm/assistant-stream'
import { FirstRequest } from './first-request.ts'
import { questionKey, singleQuestion, submittedResponse, type SingleChoice } from '../../../contracts/clarification.ts'

interface Exchange {
  question:string
  options:string
  descriptions:string
  form:'choice'|'custom'|'draft'|'unknown'
  answer:string
}

export interface ComparisonMetrics {
  readonly timing?: { readonly responseMs: number; readonly questionMs: number }
  readonly usage?: TurnTokenUsage
  readonly usageWarning?: 'zero' | 'incomplete'
  /** Local comparison only. Never serialize questions or answers as metric fields. */
  readonly answerRecords?: () => readonly Exchange[]
  readonly initial?: FirstRequest
  readonly headerChanged?: true
  readonly activity?: {
    readonly steps: number
    readonly retries: number
    readonly questions: number
    readonly answers: number
    /** Subset of submitted responses that explicitly leave the issue open. */
    readonly deferred?: number
    readonly completed?: boolean
  }
}

// A missing provider receipt may already have been normalized to all zeroes.
// Never let a second, metered step make that partial sum look complete.
function zeroReceipt(event: SessionEvent) {
  if (event.type !== 'assistant/message' && event.type !== 'assistant/attempt') return false
  const usage = (event.type === 'assistant/message' ? event.data.usage : undefined)
    ?? lastAssistantStreamChunk(event.data.stream ?? [], 'usage')?.usage
  if (!usage) return false
  if (usage.totalTokens === 0) return true
  if (usage.outputTokens !== 0) return false
  if (event.type === 'assistant/message' && event.data.message.content?.some(block =>
    block.type === 'tool-call' || (block.type === 'text' && block.text.length > 0))) return true
  return assistantStreamHasVisibleText(event.data.stream ?? [])
}

// Retry events are a Host extension of the durable log. The browser does not
// load the retry plugin, and only needs its event name, not the payload.
const retryStarted = (event: { readonly type: string }) => event.type === 'llm/retry-started'

function activityOf(events: readonly SessionEvent[]) {
  let steps = 0, retries = 0, questions = 0
  const records: Exchange[] = []
  const pending = new Map<string, { choice: SingleChoice; step: number }>()
  for (const event of events) {
    if (event.type === 'step/start') {
      steps++
      pending.clear()
    }
    if (retryStarted(event)) retries++
    if (event.type === 'tool/call') {
      const { callId, name, step } = event.data
      pending.delete(callId)
      if (name !== 'ask_user_question') continue
      questions++
      const choice = singleQuestion(event.data.arguments)
      if (choice) pending.set(callId, { choice, step })
    }
    if (event.type === 'tool/result') {
      const { message, step, error } = event.data
      const ask = pending.get(message.toolCallId)
      pending.delete(message.toolCallId)
      if (!ask || ask.step !== step || error || message.isError !== false || !Array.isArray(message.content)) continue
      const text = message.content.flatMap(block => block.type === 'text' ? [block.text] : []).join('')
      const response = submittedResponse(ask.choice, text)
      if (response) {
        const { choice } = ask
        const labels=[...choice.labels]
        records.push({
          question:questionKey(choice.question),options:JSON.stringify(labels),
          descriptions:JSON.stringify(labels.map(label=>questionKey(choice.descriptions.get(label)??''))),
          form:response.decision.chatOnly??response.form,answer:questionKey(response.decision.answer),
        })
      }
    }
  }
  const end = events.at(-1)
  const reason = end?.type === 'turn/end' && end.data.reason?.kind
  const deferred=records.filter(r=>r.form==='draft'||r.form==='unknown').length
  const activity = { steps, retries, questions, answers: records.length, ...(deferred && {deferred}),
    ...(reason && { completed: reason === 'completed' }) }
  return { activity, ...(records.length && { answerRecords: () => records }) }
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
      if (open.has(event.data.callId)) return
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
      const details = activityOf(current)
      let usage: TurnTokenUsage | undefined
      let zero = false
      try {
        zero = current.some(zeroReceipt)
        if (!zero) usage = deriveTurnTokenUsage(current)
      } catch {
        // Older sessions may lack provider metadata. Keep timing and the transcript available.
      }
      const initial=FirstRequest.from(current)
      rows.set(first.seq, {
        ...details,
        ...(initial && {initial}),
        ...(current.some(e => e.type === 'request/header' && e.data?.reason === 'change') && { headerChanged: true as const }),
        ...(timing && { timing }),
        ...(usage && usage.totalTokens > 0 ? { usage } :
          details.activity.steps > 0 ? { usageWarning: zero ? 'zero' : 'incomplete' } : {}),
      })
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
