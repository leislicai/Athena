/** Final replies and originating requests within the shared conversation. */
import type { ConversationMessage } from '../state/shared-conversation.ts'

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
