/** Final replies and originating requests within the shared conversation. */
import type { ConversationMessage, ConversationState } from '../state/shared-conversation.ts'

/** @param messages - durable transcript. @param activeTurnSeq - turn still in progress. @returns IDs of user-facing replies. */
export function finalReplyIds(messages: readonly ConversationMessage[], activeTurnSeq?: number): ReadonlySet<string> {
  const visible = new Set<string>()
  // A later injected step may append a receipt to a turn that already answered the user.
  for (const row of messages) {
    if (row.role !== 'assistant' || row.intermediate || row.text.trim() === '') continue
    if (activeTurnSeq === undefined || row.turnSeq !== activeTurnSeq || row.settled) visible.add(row.id)
  }
  return visible
}

/** @param messages - loaded history. @returns each human turn's submitted request ID. */
export function requestByTurn(messages: readonly ConversationMessage[]): ReadonlyMap<number, string> {
  return new Map(messages.flatMap(message => message.role === 'user' && message.turnSeq !== undefined && message.requestId !== undefined
    ? [[message.turnSeq, message.requestId] as const] : []))
}

/** Only one disclosure per completed isolated turn, even after a late receipt or failure. */
export function comparisonRows(
  state: Pick<ConversationState, 'messages' | 'comparisonMetrics'>,
  finalReplies: ReadonlySet<string>,
  chat?: { readonly labGroup?: string; readonly labLegacy?: boolean },
) {
  if (!chat?.labGroup || chat.labLegacy || !state.comparisonMetrics) return
  const owners = new Map<number, string>()
  for (const message of state.messages) {
    if (message.turnSeq === undefined || message.supplemental) continue
    if (message.role === 'reply-failed' || finalReplies.has(message.id)) owners.set(message.turnSeq, message.id)
  }
  const read = state.comparisonMetrics
  return (message: ConversationMessage) => message.turnSeq !== undefined && owners.get(message.turnSeq) === message.id
    ? read(message.turnSeq) : undefined
}
