import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import { mkdtempSync, realpathSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import AthenaAppApi from '../../adapters/dsh/host/index.ts'

interface PointerRecord { sessionId: string; updatedAt: string }

describe('Athena model connection remote methods', () => {
  const resolvedRefs: string[] = []
  let base: string
  let created: { cwd?: string }[]
  let pointer: Map<string, PointerRecord>
  let contexts: Context[]
  let live: Map<string, object>
  let repointed: { agent: object; path: string }[]
  let repointFails: boolean

  /** Mounts the plugin on a Context whose injected services are recording stubs; session creation is observable. */
  async function start(config: { workingDirectory?: string }): Promise<AthenaAppApi> {
    const ctx = new Context()
    await ctx.plugin(SystemPrompt)
    contexts.push(ctx)
    const noop = (): (() => void) => () => undefined
    ctx.provide('typert' as never, {} as never)
    ctx.provide('sessions' as never, { registerMessageProjection: noop } as never)
    ctx.provide('storageDomain' as never, {
      open: async () => ({
        close: async () => undefined,
        table: () => ({
          get: (key: string) => pointer.get(key),
          put: async (key: string, value: PointerRecord) => { pointer.set(key, value) },
        }),
      }),
    } as never)
    ctx.provide('sessionController' as never, {
      create: async (request: { cwd?: string }) => { created.push(request); return { sessionId: `session-${String(created.length)}` } },
    } as never)
    ctx.provide('sessionPersistence' as never, { stat: async () => undefined } as never)
    ctx.provide('tools' as never, { register: noop, guard: noop } as never)
    ctx.provide('athenaMemory' as never, {
      setEventSink: () => undefined, setToolProvenanceResolver: () => undefined, attachUserRequestSequence: () => undefined,
    } as never)
    ctx.provide('llm' as never, {
      listConfigurableProviders: () => [{ provider: 'test', displayName: 'Test', settingsNs: 'test', settingsPath: [] }],
      listModels: async () => [{ id: 'test-model' }],
      stream: async function* () { yield { type: 'text-delta', text: 'ok' } },
    } as never)
    ctx.provide('credentials' as never, {
      resolve: async (ref: string) => { resolvedRefs.push(ref); return { value: 'sk-test-super-secret-value', source: 'file' } },
      describe: async () => ({ configured: true, writable: true, source: 'file' }),
    } as never)
    ctx.provide('settings' as never, { describe: () => [] } as never)
    ctx.provide('workingDirectory' as never, {
      set: async (agent: object, path: string) => {
        if (repointFails) throw new Error('agent was disposed')
        repointed.push({ agent, path })
      },
    } as never)
    ctx.provide('skills' as never, { register: noop } as never)
    ctx.provide('mcpManager' as never, { list: () => [], config: { servers: { get: () => ({}) } } } as never)
    ctx.provide('pluginManager' as never, { listBundles: async () => [] } as never)
    ctx.provide('agentPresets' as never, {} as never)
    ctx.provide('agents' as never, { get: (sessionId: string) => live.get(sessionId) } as never)
    await ctx.plugin(AthenaAppApi, config)
    return ctx.get('athenaAppApi') as AthenaAppApi
  }

  beforeEach(() => {
    base = realpathSync(mkdtempSync(join(tmpdir(), 'athena-boot-')))
    vi.stubEnv('DSH_HOME', join(base, 'dsh-home'))
    created = []
    pointer = new Map()
    contexts = []
    live = new Map()
    repointed = []
    repointFails = false
  })

  afterEach(async () => {
    for (const ctx of contexts) await ctx.fiber.dispose()
    vi.unstubAllEnvs()
    vi.restoreAllMocks()
    await rm(base, { recursive: true, force: true })
  })

  it('returns masked provider keys, observes changes and invalidates after credential updates', async () => {
    const api = await start({ workingDirectory: join(base, 'work') })
    const value = await api.modelConnectionsGet()
    expect(JSON.stringify(value)).not.toContain('sk-test-super-secret-value')
    expect(value.providers[0]?.key?.masked).toBe('sk-te••••••••alue')
    expect(resolvedRefs.every(ref => ref === 'TEST_API_KEY')).toBe(true)
    const abort = new AbortController()
    const stream = api.modelConnectionsObserve(abort.signal)[Symbol.asyncIterator]()
    expect((await stream.next()).value).toMatchObject({ revision: 0 })
    await api.modelConnectionCheck({ provider: 'test' })
    expect((await stream.next()).value.revision).toBeGreaterThan(0)
    expect((await api.modelConnectionsGet()).providers[0]?.status.state).toBe('available')
    contexts[0]!.emit('credentials/reference-updated', 'TEST_API_KEY' as never)
    expect((await api.modelConnectionsGet()).providers[0]?.status.state).toBe('unchecked')
    abort.abort()
    await stream.return?.()
  })

  it('uses request/header and turn/end events to report real model outcomes', async () => {
    const api = await start({ workingDirectory: join(base, 'work') })
    const ctx = contexts[0]!
    ctx.emit('session/event', { id: 's' } as never, {
      type: 'request/header', data: { header: { config: { provider: 'test', model: 'test-model' } } },
    } as never)
    ctx.emit('session/event', { id: 's' } as never, { type: 'turn/end', data: { reason: { kind: 'completed' } } } as never)
    expect((await api.modelConnectionsGet()).providers[0]?.status).toMatchObject({ state: 'available', via: 'request' })
  })
})
