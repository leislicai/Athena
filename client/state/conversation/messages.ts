import { singleQuestion, submittedDecision, type SingleChoice } from '../../../contracts/clarification.ts'
import { DeliveryCheck, DraftPresentation, SummaryPresentation } from './delivery.ts'
import { DelegationRows } from './delegation.ts'
import type { ContentBlock } from '@athena/platform/llm'
import type { SessionEventLikeEntry } from '@athena/platform/api-session-controller/client'
import type { ConversationMessage, ConversationState, StreamingText } from './contracts.ts'
import { liveDeepSeek, settledThinking } from './deepseek-thinking.ts'
import { requestedParagraphs } from './paragraphs.ts'

// Old transcripts and remote sessions may not carry the optional work snapshot.
function questionHint(source: unknown) {
  if (!source || typeof source !== 'object' || !('kind' in source) || source.kind !== 'plugin:athena-work'
    || !('requestId' in source) || typeof source.requestId !== 'string' || !('clarification' in source)) return
  const hint = source.clarification
  if (!hint || typeof hint !== 'object' || !('question' in hint) || typeof hint.question !== 'string' || !hint.question
    || !('options' in hint) || !Array.isArray(hint.options) || hint.options.length > 4
    || !hint.options.every(option => typeof option === 'string' && option.length > 0 && option.length <= 48)) return
  return { requestId: source.requestId, question: hint.question, options: hint.options as readonly string[] }
}

/** Extract visible text from message content blocks. */
function textOf(content: readonly ContentBlock[]): string {
  const parts: string[] = []
  for (const block of content) {
    if (block.type === 'text' && block.text !== '') parts.push(block.text)
  }
  return parts.join('\n')
}

/** Host-generated work questions are shown inside the work tool. Never infer an answer from its model-facing text. */
function workDecision(meta: unknown): ConversationMessage['decision'] {
  if (!meta || typeof meta !== 'object' || !('athenaWorkChoice' in meta)) return
  const choice = meta.athenaWorkChoice
  if (!choice || typeof choice !== 'object' ||
    !('id' in choice) || typeof choice.id !== 'string' || !choice.id.startsWith('athena-work-') ||
    !('question' in choice) || typeof choice.question !== 'string' || !choice.question.trim() ||
    !('answer' in choice) || typeof choice.answer !== 'string' || !choice.answer.trim()) return
  return { question: choice.question, answer: choice.answer }
}

/**
 * Project the official event window onto transcript rows. Only a
 * `source.kind === 'user'` input is a human message; injected context stays in
 * the DSH log (same classification as ui-chat's message node).
 */
export function messagesOf(entries: readonly SessionEventLikeEntry[]): ConversationMessage[] {
  const messages: ConversationMessage[] = []
  const delegation = new DelegationRows(messages)
  const scheduleCalls = new Set<string>()
  const workCalls = new Set<string>()
  const questions=new Map<string,SingleChoice>()
  const plans=new Map<string,NonNullable<ConversationMessage['labPlan']>>()
  const readers=new Map<string,NonNullable<ConversationMessage['labReader']>>()
  function rememberQuestion(callId:string,raw:string) {
    const choice=singleQuestion(raw)
    if(choice)questions.set(callId,choice)
    else questions.delete(callId)
  }
  let cards: NonNullable<ConversationMessage['scheduleCards']> = []
  let hint: { requestId: string; question: string; options: readonly string[] } | undefined
  let requestId: string | undefined
  let receipt = new SummaryPresentation()
  let draft = new DraftPresentation()
  let audit = new DeliveryCheck()
  let shownCheck: string | undefined
  let hasUserMessage = false
  let paragraphCount: number | undefined
  let turnSeq: number | undefined
  let answered = false
  let partial = ''
  for (const entry of entries) {
    if (entry.type !== 'event') continue
    const event = entry.event
    if (event.type === 'turn/start') {
      delegation.start(event.data.turn)
      receipt = new SummaryPresentation()
      draft = new DraftPresentation()
      audit = new DeliveryCheck()
      shownCheck = undefined
      hint = undefined
      requestId = undefined
      scheduleCalls.clear()
      workCalls.clear()
      readers.clear()
      plans.clear()
      questions.clear()
      cards = []
      hasUserMessage = false
      turnSeq = event.seq
      partial = ''
      answered = false
    }
    const turn = turnSeq === undefined ? {} : { turnSeq }
    if (event.type === 'turn/end') {
      questions.clear()
      workCalls.clear()
      const reason = event.data.reason.kind
      delegation.finish(reason === 'aborted')
      const status = receipt.final() ?? (audit.text !== shownCheck ? audit.text : undefined)
      if (status) {
        messages.push({ id: String(event.seq), role: 'assistant', text: status, settled: true, ...turn })
      } else if (hasUserMessage && ((draft.active && !draft.shown) || reason === 'blocked' || reason === 'aborted' || reason === 'error' || reason === 'interrupted' || reason === 'max-tokens')) {
        messages.push({ id: String(event.seq), role: 'reply-failed', text: draft.active ? '' : partial, ...turn, ...(reason === 'aborted' ? { stopped: true } : {}) })
      }
      hasUserMessage = false
      turnSeq = undefined
      draft = new DraftPresentation()
      receipt = new SummaryPresentation()
    }
    if (event.type === 'tool/call') {
      if (hasUserMessage && turnSeq !== undefined) delegation.call(event.seq, turnSeq, event.data)
      workCalls.delete(event.data.callId)
      if (event.data.name === 'athena_conversation_work') {
        try {
          if (JSON.parse(event.data.arguments)?.action === 'continue') workCalls.add(event.data.callId)
        } catch { /* Never display an answer for a malformed call. */ }
      }
      if(event.data.name==='ask_user_question')rememberQuestion(event.data.callId,event.data.arguments)
      else questions.delete(event.data.callId)
      receipt.call(event.data.callId, event.data.name)
      audit.call(event.data.callId, event.data.name)
    }
    if (event.type === 'tool/result') {
      const result = event.data.message
      audit.result(result.toolCallId, result.isError === false && !event.data.error, event.data.meta)
      receipt.result(result.toolCallId, result.isError === false && !event.data.error)
      if (delegation.result(event.data)) continue
      if (scheduleCalls.delete(result.toolCallId) && !result.isError && !event.data.error) {
        try {
          const value = JSON.parse(textOf(result.content))
          if (value.action === 'create' && Array.isArray(value.items)) {
            for (const x of value.items) if (typeof x.id === 'string' && typeof x.title === 'string' && Number.isFinite(Date.parse(x.scheduledAt))) {
              cards = [...cards,{id:x.id,title:x.title,scheduledAt:x.scheduledAt,timing:x.timing,destination:x.destination}]
            }
          }
        } catch { /* Incomplete tool output cannot confirm a schedule. */ }
      }
      const question=questions.get(result.toolCallId)
      questions.delete(result.toolCallId)
      let decision:ConversationMessage['decision']
      if (workCalls.delete(result.toolCallId) && result.isError === false && !event.data.error) {
        decision = workDecision(event.data.meta)
      } else if(question && result.isError===false && !event.data.error){
        decision=submittedDecision(question,textOf(result.content))
      }
      messages.push({ id: String(event.seq), role: 'tool', text: '', ...turn, toolCallId:result.toolCallId,...(decision?{decision}:{}) })
      continue
    }
    // Render only the durable delivery. Later admission to model history carries the same message.
    if (event.type === 'agent/inbox/spliced') {
      for (const item of event.data.inserted) {
        if (item.source.kind !== 'plugin:athena-side-summary' && item.source.kind !== 'plugin:athena-schedule-notice') continue
        messages.push({ id: String(event.seq), role: 'assistant', text: textOf(item.content),
          settled: true, ...(item.source.kind === 'plugin:athena-side-summary'
            ? { summaryFiles: item.source.files } : { scheduleNotice: true, summaryFiles: [], ...(item.source.file ? {scheduleFile:item.source.file}:{}) }) })
      }
      continue
    }
    if (event.type === 'user/message') {
      const source = event.data.source
      if (source.kind !== 'user') {
        receipt.context(source)
        const meta:unknown=source
        if (meta && typeof meta==='object' && 'kind' in meta && meta.kind==='plugin:athena-work' &&
            'requestId' in meta && typeof meta.requestId==='string' && 'labReader' in meta &&
            (meta.labReader==='applied'||meta.labReader==='skipped'||meta.labReader==='timeout'||
             meta.labReader==='failed'||meta.labReader==='invalid'||meta.labReader==='oversized'))
          readers.set(meta.requestId,meta.labReader)
        if(meta && typeof meta==='object' && 'kind' in meta && meta.kind==='plugin:athena-work' &&
            'requestId' in meta && typeof meta.requestId==='string' && 'labPlan' in meta){
          const p=meta.labPlan
          if(p && typeof p==='object' && 'action' in p &&
              (p.action==='direct'||p.action==='assume'||p.action==='ask'))
            plans.set(meta.requestId,{action:p.action,...('detail' in p && typeof p.detail==='string'?{detail:p.detail}:{})})
        }
        const checked = draft.context(source)
        if (checked && !receipt.active) {
          const review='labReview' in source ? source.labReview : undefined
          const labReview=review && typeof review==='object' && 'outcome' in review && typeof review.outcome==='string'
            ? {outcome:review.outcome,...('detail' in review && typeof review.detail==='string'?{detail:review.detail}:{})} : undefined
          messages.push({ id: String(checked.seq), role:'assistant', text:checked.text, settled:true, ...turn,...(labReview?{labReview}:{}) })
        }
        hint = questionHint(source) ?? hint
        continue
      }
      answered = false
      partial = ''
      hasUserMessage = true
      const prompt = textOf(event.data.content)
      paragraphCount = requestedParagraphs(prompt)
      requestId = 'rpcId' in event.data.source ? String(event.data.source.rpcId) : undefined
      receipt.human(requestId)
      draft.human(requestId)
      audit = new DeliveryCheck()
      shownCheck = undefined
      const labPlan=requestId && plans.get(requestId)
      const labReader=requestId && readers.get(requestId)
      messages.push({ id: String(event.seq), role: 'user', text: prompt, ...turn,...(labPlan?{labPlan}:{}),...(labReader?{labReader}:{}), ...(requestId === undefined ? {} : { requestId }) })
      continue
    }
    if (event.type === 'assistant/attempt' && hasUserMessage) {
      partial = event.data.stream.flatMap(record => record.type === 'text-chunks' ? record.texts
        : record.type === 'chunk' && record.chunk.type === 'text-delta' ? [record.chunk.text] : []).join('')
    }
    if (event.type === 'assistant/message') {
      partial = ''
      for (const block of event.data.message.content) {
        if (block.type !== 'tool-call') continue
        workCalls.delete(block.id)
        if(block.name==='ask_user_question')rememberQuestion(block.id,block.arguments)
        else questions.delete(block.id)
        receipt.call(block.id, block.name)
        audit.call(block.id, block.name)
        if (block.name === 'athena_schedule') scheduleCalls.add(block.id)
      }
      // In a directed summary, only the correlated host receipt speaks for the delivery.
      if (receipt.active) continue
      const intermediate = event.data.message.content.some(block => block.type === 'tool-call')
      if (draft.active) {
        if (intermediate) draft.submission(event.seq, event.data.message.content)
        else draft.candidate(event.seq, textOf(event.data.message.content))
        continue
      }
      const text = audit.text ? (intermediate || shownCheck === audit.text ? '' : audit.text) : textOf(event.data.message.content)
      if (!intermediate && audit.text) shownCheck = audit.text
      // Keep the durable assistant seq even for a tool-call-only message so
      // message artifact associations can be queried and rendered by the UI.
      // textOf intentionally excludes tool-call blocks, so no raw tool input
      // becomes transcript text.
      const choices = hint && hint.requestId === requestId && text.includes(hint.question) ? hint.options : undefined
      const directReply = hasUserMessage && !answered && !intermediate && !audit.text && text.trim() !== ''
      const thinking = directReply ? settledThinking(event.data) : undefined
      messages.push({ id: String(event.seq), role: 'assistant', text, ...turn,
        ...(thinking ? { deepSeekThinking: thinking } : {}),
        ...(directReply && paragraphCount ? { paragraphCount } : {}),
        ...(!intermediate && audit.fileNote ? {labReview:{outcome:'file',detail:audit.fileNote}} : {}),
        ...(event.data.message.content.some(block => block.type === 'tool-call') ? { intermediate: true } :
          { settled: true, ...(choices ? { clarificationOptions: choices } : {}), ...(cards.length ? {scheduleCards: cards}:{}), ...(answered ? { supplemental: true } : {}) }) })
      if (text.trim() !== '' && !event.data.message.content.some(block => block.type === 'tool-call')) { answered = true; cards=[] }
    }
  }
  return messages
}

/**
 * Incremental projection of the current human turn. Keep the provider's
 * optional thinking output separate from the answer and drop retired attempts.
 */
export class LiveReply {
  /** Durable identity of the open turn, also used by filtered chat views. */
  readonly turnSeq: number | undefined
  private turn: number | undefined
  private accepting = false
  private attempt: string | undefined
  private readonly blocks = new Map<number, string>()
  private deepSeek = false
  private thought = ''
  private thoughtBlock: number | undefined
  private startedAt: number | undefined
  private endedAt: number | undefined
  thinking = false

  /** Only an eligible human turn with live activity can precede the control channel. */
  get attemptId(): string | undefined { return this.attempt }

  private clear(): void {
    this.attempt = undefined
    this.blocks.clear()
    this.thought = ''
    this.thoughtBlock = this.startedAt = this.endedAt = undefined
    this.thinking = false
  }

  /** Restore a fresh binding, a repaired history window or an attempt settlement. */
  constructor(entries: readonly SessionEventLikeEntry[], lastUsedProvider?: string) {
    const start = entries.findLastIndex(row => row.type === 'event'
      && (row.event.type === 'turn/start' || row.event.type === 'turn/end'))
    const head = entries[start]
    if (head?.type !== 'event' || head.event.type !== 'turn/start') return
    this.turnSeq = head.event.seq
    this.turn = head.event.data.turn
    this.deepSeek = liveDeepSeek(entries, lastUsedProvider)
    const receipt = new SummaryPresentation()
    const draft = new DraftPresentation()
    let audit = new DeliveryCheck()
    for (let i = start + 1; i < entries.length; i++) {
      const row = entries[i]!
      if (row.type === 'transient') {
        this.append(row)
        continue
      }
      const event = row.event
      if (event.type === 'user/message') {
        const source = event.data.source
        if (source.kind !== 'user') {
          receipt.context(source)
          draft.context(source)
          continue
        }
        receipt.human('rpcId' in source ? source.rpcId : undefined)
        draft.human('rpcId' in source ? source.rpcId : undefined)
        this.clear()
        audit = new DeliveryCheck()
        this.accepting = !receipt.active && !draft.active
      } else if (event.type === 'tool/call') {
        audit.call(event.data.callId, event.data.name)
      } else if (event.type === 'tool/result') {
        const result = event.data.message
        audit.result(result.toolCallId, result.isError === false && !event.data.error, event.data.meta)
        if (audit.text) { this.clear(); this.accepting = false }
      } else if (event.type === 'assistant/message' || event.type === 'assistant/attempt') {
        this.clear()
        if (event.type === 'assistant/message') {
          for (const block of event.data.message.content) if (block.type === 'tool-call') audit.call(block.id, block.name)
        }
        if (event.type === 'assistant/message' && !event.data.message.content.some(block => block.type === 'tool-call')) {
          this.accepting = false
        }
      }
    }
  }

  /** Return true only for a visible change. */
  append(row: Extract<SessionEventLikeEntry, { type: 'transient' }>): boolean {
    const { turn, attemptId, chunk } = row.event.data
    if (!this.accepting || turn !== this.turn) return false
    if (chunk.type !== 'reasoning-delta' && chunk.type !== 'text-delta') return false
    if (!chunk.text) return false
    if (this.attempt !== String(attemptId)) {
      this.clear()
      this.attempt = String(attemptId)
    }
    if (chunk.type === 'reasoning-delta') {
      if (this.blocks.size > 0 || (this.thinking && !this.deepSeek)) return false
      this.thinking = true
      if (this.deepSeek) {
        this.startedAt ??= row.event.time
        if (this.thought && this.thoughtBlock !== chunk.index) this.thought += '\n'
        this.thoughtBlock = chunk.index
        this.thought += chunk.text
      }
      return true
    }
    if (this.thinking) this.endedAt = row.event.time
    this.thinking = false
    this.blocks.set(chunk.index, (this.blocks.get(chunk.index) ?? '') + chunk.text)
    return true
  }

  /** Capture an immutable prefix, never a reference to the mutable attempt. */
  thinkingSnapshot(): ConversationState['deepSeekThinking'] {
    if (!this.thought || this.attempt === undefined) return
    const text = this.thought
    return { attemptId: this.attempt, read: () => text, startedAt: this.startedAt, endedAt: this.endedAt }
  }

  /** Only answer text is rendered, in provider block order. */
  snapshot(): StreamingText[] {
    if (this.attempt === undefined || !this.blocks.size) return []
    const text = [...this.blocks.entries()].sort(([a], [b]) => a - b).map(([, value]) => value).join('\n')
    return [{ attemptId: this.attempt, text }]
  }
}

export function streamingOf(entries: readonly SessionEventLikeEntry[]): StreamingText[] {
  return new LiveReply(entries).snapshot()
}
