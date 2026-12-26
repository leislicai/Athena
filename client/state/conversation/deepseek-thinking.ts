import type { SessionEvent } from '@athena/platform/session/types'
import type { SessionEventLikeEntry } from '@athena/platform/api-session-controller/client'
import type { DeepSeekThinking } from './contracts.ts'

/** These two DSH adapters map the provider's explicit thinking_delta field. */
function nativeDeepSeek(provider: string | undefined): boolean {
  return provider === 'deepseek-official' || provider === 'deepseek-account'
}

/** DSH only repeats an unchanged header on resume or at a new request series.
 * A paged window may begin later. Its lastUsed projection is folded from
 * actual request headers, unlike a pending model choice or the catalog default. */
export function liveDeepSeek(entries: readonly SessionEventLikeEntry[], lastUsed?: string): boolean {
  for (let i = entries.length - 1; i >= 0; i--) {
    const event = entries[i]!.event
    if (event.type === 'request/header') return nativeDeepSeek(event.data.header?.config?.provider)
    if (event.type === 'request/context') return nativeDeepSeek(event.data.provider)
  }
  return nativeDeepSeek(lastUsed)
}

/** Use the settled content once. Compact stream records supply timing only. */
export function settledThinking(data: SessionEvent<'assistant/message'>['data']): DeepSeekThinking | undefined {
  const { message, stream } = data
  if (message.source?.kind !== 'model' || !nativeDeepSeek(message.source.provider)) return
  const parts = message.content.flatMap(block => block.type === 'reasoning' && block.text ? [block.text] : [])
  if (!parts.length) return
  let startedAt: number | undefined
  let endedAt: number | undefined
  for (const record of stream ?? []) {
    if (record.type === 'reasoning-chunks') startedAt ??= record.time0
    if (record.type === 'text-chunks') { endedAt = record.time0; break }
    if (record.type === 'chunk') {
      if (record.chunk.type === 'reasoning-delta') startedAt ??= record.time
      if (record.chunk.type === 'text-delta') { endedAt = record.time; break }
    }
  }
  return { read: () => parts.join('\n'), startedAt, endedAt }
}
