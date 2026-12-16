/** Session source and projection for temporary assistant context messages. */

import { deepFreeze } from '@deepseek-ai/dsh-util-values'
import type { Message } from '@deepseek-ai/dsh-llm'
import type { SessionMessageProjection } from '@deepseek-ai/dsh-session/surface'
import type { SessionSeq } from '@deepseek-ai/dsh-session/types'
import type { SessionEvent } from '@deepseek-ai/dsh-session'

declare module '@deepseek-ai/dsh-llm' {
  interface MessageSourceMap {
    'plugin:athena-assistant': {
      readonly kind: 'plugin:athena-assistant'
      readonly assistantId: string
      readonly assistantVersionId: string
      readonly requestId: string
      readonly methodSnapshotId: string
      readonly skillHashes: readonly { readonly name: string; readonly contentSha256: string }[]
    }
  }
}

declare module '@deepseek-ai/dsh-session/types' {
  interface SessionEventMap {
    /** Remove previous temporary request-context content from model history while preserving every event identity. @messageProjection */
    'athena-assistant/context-replaced': { readonly seqs: readonly SessionSeq[] }
  }
}

/**
 * Replace earlier temporary Athena request-context text in the model-visible surface.
 * @param event - durable replacement decision.
 * @param context - current surface and earlier event window.
 * @returns empty-content projections for the targeted temporary context messages.
 * @throws when a target is not an earlier temporary Athena context user message.
 */
export const assistantContextProjection: SessionMessageProjection<'athena-assistant/context-replaced'> = {
  type: 'athena-assistant/context-replaced',
  project(event, context) {
    const nodes = new Set(context.nodes)
    const projected = new Map<SessionSeq, Message>()
    for (const seq of event.data.seqs) {
      if (!nodes.has(seq) || projected.has(seq)) throw new Error('athena-assistant: invalid context replacement sequence')
      const source = context.events[seq - context.baseSeq]
      if (source === undefined || !isTemporaryContextEvent(source)) {
        throw new Error('athena-assistant: replacement target is not temporary request context')
      }
      const message = context.messages.get(seq) ?? source.data
      projected.set(seq, deepFreeze({ ...message, content: [] }))
    }
    return projected
  },
}

/** Read the temporary assistant source from a Session event. */
export function isAssistantContextEvent(event: SessionEvent): event is Extract<SessionEvent, { type: 'user/message' }> {
  return event.type === 'user/message' && event.data.source?.kind === 'plugin:athena-assistant'
}

/** Whether a persisted row contains context managed for one Athena request. */
export function isTemporaryContextEvent(event: SessionEvent): event is Extract<SessionEvent, { type: 'user/message' }> {
  if (event.type !== 'user/message') return false
  const source = event.data.source
  return source?.kind === 'plugin:athena-assistant' || source?.kind === 'plugin:athena-context'
    || source?.kind === 'plugin:athena-library' || (source?.kind === 'plugin:athena-work' && source.form === 'snapshot')
}
