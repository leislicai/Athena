/** In-memory Host callbacks for model settings and connection presentation tests. */
import { ModelsSettingsStore, deriveKeyRef, protocolChoices } from '@deepseek-ai/dsh-client-ui-settings-models/src/client/store.ts'
import { createModelsOperations } from '@deepseek-ai/dsh-client-ui-settings-models/src/client/operations.ts'
import { createSettingsSchemaOperations } from '@deepseek-ai/dsh-client-ui-settings-models/src/client/schema-operations.ts'
import { apiKeyFailure } from '@deepseek-ai/dsh-client-ui-settings-models/src/client/apiKey.ts'
import { vi } from 'vitest'
import { ModelConnectionsStore } from '../../client/state/model-connections.ts'
import type { AthenaModelConnectionsValue } from '@athena/contracts'

/** @param initial - initial provider health. @returns store and recording Host callbacks. */
export function modelConnectionsFixture(initial: 'available' | 'unchecked' | 'failed' = 'available') {
  const events = new Map<string, () => void>()
  let health: AthenaModelConnectionsValue = {
    revision: 0, providers: [{ provider: 'test', key: {
      ref: 'TEST_API_KEY', masked: 'sk-te••••••••1234', source: 'file', writable: true,
    }, status: { state: initial, ...initial === 'failed' ? { reason: 'invalid-key' as const } : {} } }],
  }
  const catalog = {
    default: { provider: 'test', model: 'm1' }, routableProviders: ['test'], failures: [],
    groups: [{ id: 'test', name: 'Test', models: [{ id: 'm1', name: 'Model one' }, { id: 'm2', name: 'Model two' }] }],
  }
  const providers = [{ provider: 'test', displayName: 'Test', settingsNs: 'llm-pi-ai', settingsPath: ['providers', 'test'] },
    { provider: 'new', displayName: 'New', settingsNs: 'llm-pi-ai', settingsPath: ['providers', 'new'] }]
  const namespace = {
    ns: 'llm-pi-ai', schema: {}, revision: 1,
    value: { providers: { test: { apiKeyEnv: 'TEST_API_KEY', baseURL: 'https://test.example/v1' } } },
    user: { providers: { test: { apiKeyEnv: 'TEST_API_KEY' } } }, base: { providers: {} },
  }
  const getPath = (root: unknown, path: readonly string[]): unknown => path.reduce<unknown>((value, part) =>
    typeof value === 'object' && value !== null ? Reflect.get(value, part) : undefined, root)
  const on = (name: string, callback: () => void): (() => void) => {
    events.set(name, callback)
    return () => { events.delete(name) }
  }
  const get = vi.fn(async () => ({ ok: true as const, value: health }))
  const check = vi.fn(async () => {
    health = { ...health, revision: health.revision + 1,
      providers: health.providers.map(provider => ({ ...provider, status: { state: 'available' } })) }
    return { ok: true as const, value: health.providers[0] }
  })
  const mutate = vi.fn(async () => ({ ok: true as const, value: namespace }))
  const setKey = vi.fn(async () => ({ ok: true as const, value: {} }))
  const discover = vi.fn(async () => ({ ok: true as const, value: [{ id: 'new-model' }] }))
  const modelCatalog = vi.fn(async () => ({ ok: true as const, value: catalog }))
  const conversationListeners = new Set<() => void>()
  const conversation = {
    subscribe: (callback: () => void) => {
      conversationListeners.add(callback)
      return () => { conversationListeners.delete(callback) }
    },
    notify: () => { for (const listener of conversationListeners) listener() },
    getSnapshot: () => conversationState,
    selectModel: vi.fn(async () => undefined),
  }
  const conversationState = { sessionId: 's', modelSelection: null, modelError: false }
  const ctx = {
    remote: {
      $on: on, athena: { modelConnectionsGet: get, modelConnectionCheck: check,
        modelConnectionsObserve: async function* (signal: AbortSignal) {
          yield { revision: 0 }
          await new Promise<void>(resolve => signal.addEventListener('abort', () => resolve(), { once: true }))
        } },
      llm: { listProviders: async () => ({ ok: true, value: [{ id: 'test', name: 'Test' }] }),
        listConfigurableProviders: async () => ({ ok: true, value: providers }), discoverModels: discover },
      session: { modelCatalog },
      credentials: { describe: async () => ({ ok: true, value: { TEST_API_KEY: { configured: true, writable: true } } }),
        set: setKey, unset: vi.fn(async () => ({ ok: true, value: undefined })) },
      settings: { mutate },
    },
    on,
    settingsSchema: { rehydrate: (value: unknown) => value, getPath,
      hasPath: (root: unknown, path: readonly string[]) => getPath(root, path) !== undefined,
      nodeAtPath: () => ({ type: 'union', list: [{ value: 'openai-completions' }, { value: 'anthropic-messages' }] }),
      validate: () => undefined, setPath: vi.fn(), deletePath: vi.fn() },
    configForms: { describe: () => ({ ensure: async () => undefined,
      getSnapshot: () => ({ error: null, view: { writable: true, namespaces: [namespace] } }) }) },
  }
  const schema = createSettingsSchemaOperations(ctx.settingsSchema as never)
  const controller = new ModelsSettingsStore(ctx as never, schema, ctx.configForms.describe())
  const modelsSettings = { controller, operations: createModelsOperations(ctx as never), schema, apiKeyFailure, deriveKeyRef,
    protocolChoices: () => protocolChoices(controller.store.getSnapshot().namespaces.get('llm-pi-ai'), schema) }
  const store = new ModelConnectionsStore({ ...ctx, modelsSettings } as never, conversation as never)
  return { store, events, get, check, mutate, setKey, discover, modelCatalog, catalog, conversation,
    setHealth: (value: AthenaModelConnectionsValue) => { health = value } }
}
