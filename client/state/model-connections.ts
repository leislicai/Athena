/** Shared model directory and provider health for every Athena surface. */

import type { Context } from '@athena/platform/cordis'
import type {
  ModelCatalog, ModelCatalogModel, ModelSelection,
} from '@athena/platform/api-session-controller/types'
import type {
  AthenaModelConnectionReason, AthenaModelKeyPreview, AthenaModelConnectionsValue,
} from '@athena/contracts'
import type {
  ModelsSettingsStore, ProviderRow, ModelsOperations, SettingsSchemaOperations,
} from '@athena/platform/client-ui-settings-models/client'
import type { AthenaKey } from '../locales.ts'
import type { SharedConversation } from './shared-conversation.ts'

/** Display state shared by settings and both headers. */
export type ProviderDisplayState = 'available' | 'configured' | 'checking' | 'unconfigured' | 'failed'

/** Provider settings joined to its directory and health. */
export interface ProviderConnectionView {
  readonly provider: string
  readonly row: ProviderRow
  readonly state: ProviderDisplayState
  readonly reason?: AthenaModelConnectionReason
  readonly checkedAt?: string
  readonly key?: AthenaModelKeyPreview
  readonly models: readonly ModelCatalogModel[]
}

/** Snapshot read by settings and status indicators. */
export interface ModelConnectionsState {
  readonly status: 'idle' | 'loading' | 'ready' | 'error'
  readonly providers: readonly ProviderConnectionView[]
  readonly catalog: ModelCatalog | null
  readonly current: ModelSelection | null
  readonly currentState: ProviderDisplayState | null
  readonly currentReason?: AthenaModelConnectionReason | undefined
}

/** @param row - DSH settings row. @param connection - Athena preview. @returns joined display state. */
export function providerDisplayState(
  row: ProviderRow, connection?: AthenaModelConnectionsValue['providers'][number],
): ProviderDisplayState {
  const configured = connection?.key !== undefined || row.credential?.configured || row.derivedCredential?.configured
    || Object.values(row.credentialChecks ?? {}).some(info => info.configured) || row.accountAvailable
  if (!configured) return 'unconfigured'
  const state = connection?.status.state ?? 'unchecked'
  return state === 'unchecked' ? 'configured' : state
}

/** @param input - current provider health and caller presentation facts. @returns model connection status. */
export function connectionIndicator(input: {
  readonly loading?: boolean
  readonly currentState: ProviderDisplayState | null
}): { readonly key: AthenaKey; readonly tone: 'neutral' | 'ok' | 'busy' | 'danger'; readonly modelProblem: boolean } {
  if (input.currentState === null && input.loading) return { key: 'status.modelChecking', tone: 'busy', modelProblem: false }
  if (input.currentState === null || input.currentState === 'unconfigured' || input.currentState === 'failed') {
    return { key: 'status.modelUnavailable', tone: 'danger', modelProblem: true }
  }
  if (input.currentState === 'configured') return { key: 'connections.configured', tone: 'neutral', modelProblem: true }
  if (input.currentState === 'checking') return { key: 'status.modelChecking', tone: 'busy', modelProblem: false }
  return { key: 'status.modelAvailable', tone: 'ok', modelProblem: false }
}

/** Owns provider settings, model catalogs, automatic checks and invalidation subscriptions. */
export class ModelConnectionsStore {
  readonly settings: ModelsSettingsStore
  readonly operations: ModelsOperations
  readonly schema: SettingsSchemaOperations
  readonly apiKeyFailure: (draft: string) => string | undefined
  readonly deriveKeyRef: (provider: string) => string
  readonly protocolChoices: () => readonly string[]
  private state: ModelConnectionsState = {
    status: 'idle', providers: [], catalog: null, current: null, currentState: null,
  }
  private health: AthenaModelConnectionsValue = { revision: 0, providers: [] }
  private readonly listeners = new Set<() => void>()
  private readonly disposers: (() => void)[] = []
  private abort: AbortController | undefined
  private generation = 0
  private healthGeneration = 0
  private disposed = false
  private readonly checked = new Map<string, number>()

  /** @param ctx - injected plugin scope. @param conversation - current conversation selection. */
  constructor(private readonly ctx: Context, private readonly conversation: SharedConversation) {
    const access = ctx.modelsSettings
    this.schema = access.schema
    this.settings = access.controller
    this.operations = access.operations
    this.apiKeyFailure = access.apiKeyFailure
    this.deriveKeyRef = access.deriveKeyRef
    this.protocolChoices = access.protocolChoices
  }

  /** @param listener - snapshot listener. @returns disposer. */
  subscribe = (listener: () => void): (() => void) => { this.listeners.add(listener); return () => this.listeners.delete(listener) }
  /** @returns current immutable display snapshot. */
  getSnapshot = (): ModelConnectionsState => this.state

  /** Attach plugin-owned subscriptions and read the initial state. @returns initial refresh completion. */
  async start(): Promise<void> {
    // The stream and draft share the session store. Only a model change can
    // affect this directory and its workspace-wide subscribers.
    let selection = this.conversation.getSnapshot().modelSelection
    this.disposers.push(this.settings.store.subscribe(() => this.merge()), this.conversation.subscribe(() => {
      const next = this.conversation.getSnapshot().modelSelection
      if (next === selection) return
      selection = next
      this.merge()
    }))
    const refresh = (): void => { void this.refresh() }
    this.disposers.push(
      this.ctx.remote.$on('llm/adapters-updated', refresh), this.ctx.remote.$on('llm/models-updated', refresh),
      this.ctx.remote.$on('credentials/reference-updated', refresh), this.ctx.remote.$on('credentials/record-updated', refresh),
      this.ctx.remote.$on('settings/document-updated', refresh), this.ctx.on('connection/reset', () => {
        this.abort?.abort(); this.observe(); refresh()
      }),
    )
    this.observe()
    await this.refresh()
  }

  /** @returns updated directory, settings and health. */
  async refresh(): Promise<void> {
    const generation = ++this.generation
    this.publish({ ...this.state, status: 'loading' })
    try {
      const [catalog] = await Promise.all([this.ctx.remote.session.modelCatalog(), this.settings.load(), this.refreshHealth()])
      if (this.disposed || generation !== this.generation) return
      if (!catalog.ok) { this.publish({ ...this.state, status: 'error' }); return }
      this.state = { ...this.state, catalog: catalog.value, status: 'ready' }
      this.merge()
    } catch (_error) {
      // Read failures are rendered by the settings page; provider diagnostics stay on the Host.
      if (!this.disposed && generation === this.generation) this.publish({ ...this.state, status: 'error' })
    }
  }

  private async refreshHealth(): Promise<void> {
    const generation = ++this.healthGeneration
    const result = await this.ctx.remote.athena.modelConnectionsGet()
    if (this.disposed || generation !== this.healthGeneration) return
    if (!result.ok) { this.publish({ ...this.state, status: 'error' }); return }
    this.health = result.value
    this.merge()
  }

  private observe(): void {
    const abort = new AbortController()
    this.abort = abort
    void (async () => {
      try {
        for await (const _frame of this.ctx.remote.athena.modelConnectionsObserve(abort.signal)) {
          if (abort.signal.aborted) break
          await this.refreshHealth()
        }
      } catch (_error) {
        // Reconnection installs a new stream; surface the current read failure until it does.
        if (!abort.signal.aborted && !this.disposed) this.publish({ ...this.state, status: 'error' })
      }
    })()
  }

  private merge(): void {
    if (this.disposed) return
    const providers = this.settings.store.getSnapshot().rows.map((row): ProviderConnectionView => {
      const connection = this.health.providers.find(item => item.provider === row.entry.provider)
      return {
        provider: row.entry.provider, row, state: providerDisplayState(row, connection),
        ...connection?.key === undefined ? {} : { key: connection.key },
        ...connection?.status.reason === undefined ? {} : { reason: connection.status.reason },
        ...connection?.status.checkedAt === undefined ? {} : { checkedAt: connection.status.checkedAt },
        models: this.state.catalog?.groups.find(group => group.id === row.entry.provider)?.models ?? [],
      }
    })
    const selection = this.conversation.getSnapshot().modelSelection
    const current = selection?.next ?? selection?.lastUsed ?? this.state.catalog?.default ?? null
    const route = providers.find(provider => provider.provider === current?.provider)
    this.publish({ ...this.state, providers, current, currentState: route?.state ?? null,
      currentReason: route?.reason ?? (route?.state === 'unconfigured' ? 'missing-key' : undefined) })
    if (current !== null && route?.state === 'configured' && this.checked.get(current.provider) !== this.health.revision) {
      this.checked.set(current.provider, this.health.revision)
      void this.check(current.provider, current.model)
    }
  }

  /** @param provider - route. @param model - optional exact model. @returns settled health refresh. */
  async check(provider: string, model?: string): Promise<void> {
    try {
      const result = await this.ctx.remote.athena.modelConnectionCheck({ provider, ...model === undefined ? {} : { model } })
      if (this.disposed) return
      if (!result.ok) { this.publish({ ...this.state, status: 'error' }); return }
      await this.refreshHealth()
    } catch (_error) {
      // Check failures use the same settings error surface as failed reads.
      if (!this.disposed) this.publish({ ...this.state, status: 'error' })
    }
  }

  private publish(state: ModelConnectionsState): void {
    if (this.disposed) return
    this.state = state
    for (const listener of this.listeners) listener()
  }

  /** Detach observers and stop publishing. */
  dispose(): void {
    this.disposed = true
    this.generation++; this.healthGeneration++
    this.abort?.abort()
    for (const dispose of this.disposers) dispose()
    this.listeners.clear()
  }
}
