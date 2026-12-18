/** Connection previews, probes and request-driven state changes. */
import { describe, expect, it, vi } from 'vitest'
import { LlmError } from '@deepseek-ai/dsh-llm'
import { maskSecret } from '../../adapters/dsh/host/model-connections/mask.ts'
import { modelKeyRefs } from '../../adapters/dsh/host/model-connections/key-refs.ts'
import { checkModelConnection, connectionReason, probeFinish } from '../../adapters/dsh/host/model-connections/check.ts'
import { ModelConnectionRegistry } from '../../adapters/dsh/host/model-connections/registry.ts'

describe('model connections', () => {
  it.each([
    ['1234567', '••••••••'], ['12345678', '••••••••78'], ['123456789012345', '••••••••45'],
    ['1234567890123456', '12345••••••••3456'], ['中文密钥!@#', '••••••••'],
  ])('masks %s', (value, masked) => { expect(maskSecret(value)).toBe(masked) })

  it.each([
    ['MISSING_CREDENTIAL', 'missing-key'], ['AUTH', 'invalid-key'], ['ACCOUNT_QUOTA', 'quota'],
    ['RATE_LIMIT', 'rate-limited'], ['TIMEOUT', 'unreachable'], ['NO_ADAPTER', 'unavailable'], ['UNKNOWN', 'service-error'],
  ])('classifies %s', (code, reason) => { expect(connectionReason(code)).toBe(reason) })

  it('distinguishes DSH terminal failures from a completed short probe', () => {
    const failure = { code: 'HTTP_404', status: 404, message: 'Not Found' }
    expect(probeFinish({ kind: 'error', failure })).toEqual({ ok: false, reason: 'not-found' })
    expect(probeFinish({ kind: 'error', failure: { code: 'AUTH', message: 'Rejected' } }))
      .toEqual({ ok: false, reason: 'invalid-key' })
    expect(probeFinish({ kind: 'aborted', failure: { code: 'ABORTED', message: 'Cancelled' } }))
      .toEqual({ ok: false, reason: 'unreachable' })
    expect(probeFinish({ kind: 'max-tokens' })).toEqual({ ok: true })
    expect(probeFinish({ kind: 'stop' })).toEqual({ ok: true })
  })

  it('keeps a turn 404 ahead of an older probe and recovers on successful delivery', async () => {
    const registry = new ModelConnectionRegistry()
    const pending = Promise.withResolvers<{ ok: true }>()
    const checking = registry.check('p', () => pending.promise)
    registry.observeRequest('s', { provider: 'p' })
    registry.observeTurnEnd('s', { kind: 'error', error: { code: 'HTTP_404', message: 'Not Found' } })
    pending.resolve({ ok: true })
    await checking
    expect(registry.get('p')).toMatchObject({ state: 'failed', via: 'request', reason: 'not-found' })
    registry.observeRequest('s', { provider: 'p' })
    registry.observeTurnEnd('s', { kind: 'completed' })
    expect(registry.get('p')).toMatchObject({ state: 'available', via: 'request' })
    expect(registry.get('p').reason).toBeUndefined()
  })

  it('derives provider-only references', () => {
    const refs = modelKeyRefs([
      { provider: 'custom-route', displayName: 'Custom', settingsNs: 'custom', settingsPath: [] },
      { provider: 'native', displayName: 'Native', settingsNs: 'native', settingsPath: [],
        nativeAuth: { env: ['NATIVE_TOKEN'] } } as never,
      { provider: 'named', displayName: 'Named', settingsNs: 'named', settingsPath: ['profile'] },
    ], [{ ns: 'named', value: { profile: { apiKeyEnv: 'NAMED_SECRET' } } } as never])
    expect([...refs]).toEqual([
      ['custom-route', ['CUSTOM_ROUTE_API_KEY']], ['native', ['NATIVE_API_KEY', 'NATIVE_TOKEN']], ['named', ['NAMED_SECRET']],
    ])
  })

  it('stops after first output', async () => {
    let signal: AbortSignal | undefined
    const stream = vi.fn(async function* (options) { signal = options.signal; yield { type: 'text-delta', text: 'ok' } })
    expect(await checkModelConnection({ stream } as never, { provider: 'p', model: 'm', timeoutMs: 100 })).toEqual({ ok: true })
    expect(signal?.aborted).toBe(true)
    expect(stream.mock.calls[0]![0]).toMatchObject({ purpose: 'athena-connection-check', maxTokens: 8 })
  })

  it('times out a stalled provider', async () => {
    const stream = async function* () { await new Promise(() => undefined); yield { type: 'finish' } }
    expect(await checkModelConnection({ stream } as never, { provider: 'p', model: 'm', timeoutMs: 5 }))
      .toEqual({ ok: false, reason: 'unreachable' })
  })

  it('returns structured failures', async () => {
    const stream = async function* () { throw new LlmError('Rejected', 'AUTH'); yield { type: 'finish' } }
    expect(await checkModelConnection({ stream } as never, { provider: 'p', model: 'm', timeoutMs: 100 }))
      .toEqual({ ok: false, reason: 'invalid-key' })
  })

  it('joins concurrent checks and discards invalidated results', async () => {
    const registry = new ModelConnectionRegistry()
    const result = Promise.withResolvers<{ ok: true }>()
    const run = vi.fn(() => result.promise)
    const first = registry.check('p', run)
    expect(registry.check('p', run)).toBe(first)
    registry.invalidate(['p'])
    result.resolve({ ok: true })
    await first
    expect(run).toHaveBeenCalledTimes(1)
    expect(registry.get('p').state).toBe('unchecked')
  })

  it('updates real requests while retaining temporary error states', () => {
    const registry = new ModelConnectionRegistry()
    registry.observeRequest('s', { provider: 'p' })
    registry.observeTurnEnd('s', { kind: 'completed' })
    expect(registry.get('p')).toMatchObject({ state: 'available', via: 'request' })
    registry.observeRequest('s', { provider: 'p' })
    registry.observeTurnEnd('s', { kind: 'error', error: { code: 'RATE_LIMIT', message: 'Busy' } })
    expect(registry.get('p').state).toBe('available')
    registry.observeRequest('s', { provider: 'p' })
    registry.observeTurnEnd('s', { kind: 'error', error: { code: 'AUTH', message: 'Rejected' } })
    expect(registry.get('p')).toMatchObject({ state: 'failed', reason: 'invalid-key' })
  })
})
