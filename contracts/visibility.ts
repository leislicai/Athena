/** Collapse line breaks and normalize equivalent Unicode forms before comparing released chat text. */
export function chatSearchText(value: string): string {
  return value.trim().normalize('NFC').replace(/\s+/gu, ' ')
}

/** A work hint binds one presentation to one actual user request, never to generated prose. */
function receiptHint(source: unknown) {
  if (!source || typeof source !== 'object' || !('kind' in source) || source.kind !== 'plugin:athena-work'
    || !('requestId' in source) || typeof source.requestId !== 'string' || !source.requestId
    || !('summaryReceipt' in source)) return
  const labels = source.summaryReceipt
  if (!labels || typeof labels !== 'object'
    || !('confirmed' in labels) || typeof labels.confirmed !== 'string'
    || !('unknown' in labels) || typeof labels.unknown !== 'string'
    || !('omitted' in labels) || typeof labels.omitted !== 'string') return
  return { requestId: source.requestId, confirmed: labels.confirmed, unknown: labels.unknown, omitted: labels.omitted }
}

/** A tool call alone cannot confirm delivery. A successful host result follows its durability check. */
export class SummaryPresentation {
  private hint: ReturnType<typeof receiptHint>
  private calls = new Set<string>()
  private attempted = false
  private confirmed = false
  active = false

  context(source: unknown): void {
    this.hint = receiptHint(source) ?? this.hint
  }

  human(id: unknown): void {
    this.active = this.hint !== undefined && id === this.hint.requestId
    this.calls.clear()
    this.confirmed = false
    this.attempted = false
  }

  call(id: string, name: string): void {
    if (!this.active || name !== 'athena_send_to_main') return
    this.calls.add(id)
    this.attempted = true
  }

  result(id: string, success: boolean): void {
    if (this.active && this.calls.delete(id) && success) this.confirmed = true
  }

  final(): string | undefined {
    if (!this.active || !this.hint) return
    return this.confirmed ? this.hint.confirmed : this.attempted ? this.hint.unknown : this.hint.omitted
  }
}

/** Only the host's correlated report metadata can replace a model's completion claim. */
export class DeliveryCheck {
  private calls = new Set<string>()
  text: string | undefined
  fileNote: string | undefined
  call(id: string, name: string): void {
    if (name === 'athena_work_report') this.calls.add(id)
  }
  result(id: string, success: boolean, meta: unknown): void {
    if (!this.calls.delete(id) || !success || !meta || typeof meta !== 'object') return
    if ('athenaFileCheck' in meta) {
      const note = meta.athenaFileCheck
      if (typeof note === 'string' && note.trim() && note.length <= 2000) {
        this.fileNote = note
        this.text = undefined
      }
      return
    }
    if (!('athenaDeliveryCheck' in meta)) return
    this.fileNote = undefined
    const value = meta.athenaDeliveryCheck
    if (typeof value === 'string' && value.trim() && value.length <= 2000) this.text = value
  }
}

export const submitName = 'athena_submit_reply'

/** Suppress provisional drafts. Only the host may select the final checked message of this request. */
export class DraftPresentation {
  private requested?: string
  private activeId: string | undefined
  private pending: { seq:number; text:string; callId?:string } | undefined
  shown = false

  get active() { return !!this.activeId }

  human(id: unknown): void {
    this.activeId = id === this.requested ? this.requested : undefined
    this.pending = undefined
    this.shown = false
  }

  candidate(seq: number,text: string): void {
    this.pending = { seq, text }
  }

  // Do not read the model's raw arguments. Only a matching host receipt can supply text.
  submission(seq: number, blocks: readonly {type:string; name?:string; id?:string}[]): void {
    const calls = blocks.filter(block => block.type === 'tool-call')
    const tool = calls.length === 1 ? calls[0] : undefined
    this.pending = tool?.name === submitName && tool.id ? {seq, text:'', callId:tool.id} : undefined
  }

  context(source: unknown): { seq:number; text:string } | undefined {
    if (!source || typeof source !== 'object' || !('kind' in source) || source.kind !== 'plugin:athena-work'
      || !('requestId' in source) || typeof source.requestId !== 'string' || !source.requestId) return
    if ('reviewDraft' in source && source.reviewDraft === true) this.requested = source.requestId
    if (!this.pending || this.shown || this.activeId !== source.requestId || !('draftResult' in source)) return
    const result = source.draftResult
    if (!result || typeof result !== 'object' || !('messageSeq' in result) || result.messageSeq !== this.pending.seq) return
    const issue = 'issue' in result ? result.issue : undefined
    if (issue !== undefined && (typeof issue !== 'string' || !issue.trim() || issue.length > 400)) return
    let text = this.pending.text
    const submission = 'submission' in result ? result.submission : undefined
    if (this.pending.callId) {
      if (!submission || typeof submission !== 'object' ||
          !('callId' in submission) || submission.callId !== this.pending.callId ||
          !('text' in submission) || typeof submission.text !== 'string' || (!issue && !submission.text.trim())) return
      text = submission.text
    } else if (submission !== undefined) return
    this.shown = true
    return {seq:this.pending.seq,text:issue ?? text}
  }
}
