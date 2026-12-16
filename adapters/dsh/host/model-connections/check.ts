/** Short model requests and provider-neutral connection failure classification. */

import { LlmError, type LlmRuntime } from '@deepseek-ai/dsh-llm'
import type { AthenaModelConnectionReason } from '../../../../contracts/types.ts'

/** A connection probe's public result. */
export type ConnectionCheckResult = { ok: true } | { ok: false; reason: AthenaModelConnectionReason }

/** @param code - structured LLM failure code. @returns the displayable reason. */
export function connectionReason(code: string): AthenaModelConnectionReason {
  switch (code) {
    case 'MISSING_CREDENTIAL': return 'missing-key'
    case 'INVALID_CREDENTIAL': case 'AUTH': case 'ACCOUNT_TOKEN_INVALID': case 'ACCOUNT_SIGN_IN_REQUIRED': return 'invalid-key'
    case 'QUOTA': case 'ACCOUNT_QUOTA': return 'quota'
    case 'RATE_LIMIT': return 'rate-limited'
    case 'TRANSPORT': case 'TIMEOUT': return 'unreachable'
    case 'NO_ADAPTER': case 'INVALID_REQUEST': return 'unavailable'
    default: return 'service-error'
  }
}

/** @param llm - model runtime. @param request - route and time limit. @returns first-output connection result. */
export async function checkModelConnection(llm: Pick<LlmRuntime, 'stream'>, request: {
  provider: string
  model: string
  timeoutMs: number
  signal?: AbortSignal
}): Promise<ConnectionCheckResult> {
  const controller = new AbortController()
  const abort = (): void => controller.abort()
  request.signal?.addEventListener('abort', abort, { once: true })
  if (request.signal?.aborted) abort()
  let timer: ReturnType<typeof setTimeout> | undefined
  const run = async (): Promise<ConnectionCheckResult> => {
    try {
      for await (const chunk of llm.stream({
        provider: request.provider, model: request.model, purpose: 'athena-connection-check',
        messages: [{ role: 'user', content: [{ type: 'text', text: 'ping' }] }], maxTokens: 8, signal: controller.signal,
      })) {
        if (['block-start', 'text-delta', 'reasoning-delta', 'finish'].includes(chunk.type)) return { ok: true }
      }
      return { ok: false, reason: 'service-error' }
    } catch (error) {
      return { ok: false, reason: error instanceof LlmError ? connectionReason(error.code) : 'unreachable' }
    }
  }
  try {
    return await Promise.race([run(), new Promise<ConnectionCheckResult>((resolve) => {
      timer = setTimeout(() => { controller.abort(); resolve({ ok: false, reason: 'unreachable' }) }, request.timeoutMs)
    })])
  } finally {
    clearTimeout(timer)
    controller.abort()
    request.signal?.removeEventListener('abort', abort)
  }
}
