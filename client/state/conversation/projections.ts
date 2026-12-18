import type { SessionEventLikeEntry } from '@athena/platform/api-session-controller/client'
import type { ModelSelectionProjection } from '@athena/platform/agent/types'
import { type ConversationActivity, type ConversationState } from './contracts.ts'

/** @param entries - Session window. @returns Unresolved or unavailable approval in the open turn. */
export function approvalIssueOf(entries: readonly SessionEventLikeEntry[]): ConversationState['approvalIssue'] {
  const requests = new Map<string, { tool: string; reason: string; unavailable: boolean }>()
  for (const entry of entries) {
    if (entry.type !== 'event') continue
    const event = entry.event
    if (event.type === 'turn/start' || event.type === 'turn/end') requests.clear()
    if (event.type === 'approval/asked') requests.set(event.data.id, { tool: event.data.toolName, reason: event.data.reason ?? '', unavailable: false })
    if (event.type === 'approval/decided') {
      const issue = requests.get(event.data.id)
      if (event.data.outcome === 'unavailable' && issue !== undefined) issue.unavailable = true
      else requests.delete(event.data.id)
    }
  }
  const issues = [...requests.values()]
  return issues.find(row => !row.unavailable) ?? issues.at(-1)
}

/** Narrow the model selection returned by the projection. */
export function modelProjectionOf(value: unknown): ModelSelectionProjection | undefined {
  return value === undefined ? undefined : value as ModelSelectionProjection
}

export function activityOf(entries: readonly SessionEventLikeEntry[]): ConversationActivity | null {
  for (let index = entries.length - 1; index >= 0; index--) {
    const entry = entries[index]
    if (entry?.type !== 'event') continue
    const { type, time } = entry.event
    if (entry.event.type === 'agent/inbox/spliced' && entry.event.data.inserted.some(item => item.source.kind === 'plugin:athena-side-summary' || item.source.kind === 'plugin:athena-schedule-notice')) {
      return { at: new Date(time).toISOString(), kind: 'assistant-message' }
    }
    if (entry.event.type === 'user/message' && entry.event.data.source.kind !== 'user') continue
    if (type === 'user/message' || type === 'assistant/message' || type === 'turn/start' || type === 'turn/end') {
      return { at: new Date(time).toISOString(), kind: type.replace('/', '-') }
    }
  }
  return null
}
