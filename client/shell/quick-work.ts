/** Open work and its conversation rows for the shortcut panel. */

import type { AthenaTaskSummary, AthenaWorkConversationValue } from '@athena/contracts'
import type { ConversationMessage } from '../state/shared-conversation.ts'
import { openWorkSections } from '../state/work/open-sections.ts'
import type { WorkGroups } from '../state/work.ts'

/** Keep the same membership as Today, with the latest changes first in each section. */
export function quickWorkRows(groups: WorkGroups) {
  const { pending, active } = openWorkSections(groups)
  const latest = (a: AthenaTaskSummary, b: AthenaTaskSummary) =>
    b.lastActivityAt.localeCompare(a.lastActivityAt) || a.taskId.localeCompare(b.taskId)
  return { pending: pending.sort(latest), active: [...active].sort(latest) }
}

/**
 * @param messages - Shared conversation transcript.
 * @param bindings - Bindings for the selected work only.
 * @param originUserSeq - First user message for older work whose first request may lack a binding.
 * @param results - Explicit result associations for follow-up receipts in a shared turn.
 * @returns Visible rows belonging to the selected work.
 */
export function quickWorkMessages(
  messages: readonly ConversationMessage[],
  bindings: AthenaWorkConversationValue['bindings'],
  originUserSeq?: number,
  results: AthenaWorkConversationValue['results'] = [],
): ConversationMessage[] {
  const turnSeqs = new Set(bindings.flatMap(binding => binding.turnSeq === undefined ? [] : [binding.turnSeq]))
  const requests = new Set(bindings.map(binding => binding.requestId))
  const userSeqs = new Set(bindings.map(binding => binding.userSeq))
  if (originUserSeq !== undefined) userSeqs.add(originUserSeq)

  const isBoundUser = (row: ConversationMessage): boolean => row.role === 'user' &&
    (userSeqs.has(Number(row.id)) || (row.requestId !== undefined && requests.has(row.requestId)))

  for (const row of messages) {
    if (row.turnSeq !== undefined && isBoundUser(row)) turnSeqs.add(row.turnSeq)
  }
  return messages.filter(row => {
    if (row.role === 'tool') return !!row.decision && row.turnSeq !== undefined && turnSeqs.has(row.turnSeq)
    if (row.role === 'assistant' && row.text === '') return false
    if (row.supplemental) return results.some(result =>
      result.messageSeq === Number(row.id) && bindings.some(binding => binding.taskId === result.taskId))
    return row.role === 'user' ? isBoundUser(row) : row.turnSeq !== undefined && turnSeqs.has(row.turnSeq)
  })
}
