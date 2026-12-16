/** Provider-only credential previews, connection probes and lifecycle wiring. */

import type { Context } from '@deepseek-ai/cordis'
import { credentialRef } from '@deepseek-ai/dsh-credentials'
import type {} from '@deepseek-ai/dsh-settings'
import { LlmError } from '@deepseek-ai/dsh-llm'
import { RemoteError } from '@deepseek-ai/dsh-typert-protocol'
import type {
  AthenaModelConnectionCheckRequest, AthenaModelConnectionsValue, AthenaModelConnectionValue,
} from '../../../../contracts/types.ts'
import { maskSecret } from './mask.ts'
import { modelKeyRefs } from './key-refs.ts'
import { checkModelConnection, connectionReason } from './check.ts'
import { ModelConnectionRegistry } from './registry.ts'

/** Coordinates provider previews and status for one Athena service. */
export class ModelConnections {
  readonly registry = new ModelConnectionRegistry()
  private readonly controller = new AbortController()

  /** @param ctx - owning plugin scope. @param timeoutMs - probe timeout. */
  constructor(private readonly ctx: Context, private readonly timeoutMs: number) {
    ctx.on('session/event', (session, event) => {
      if (event.type === 'request/header') this.registry.observeRequest(session.id, event.data.header.config)
      if (event.type === 'turn/end') this.registry.observeTurnEnd(session.id, event.data.reason)
    })
    ctx.on('credentials/reference-updated', (ref) => {
      const refs = modelKeyRefs(ctx.llm.listConfigurableProviders(), ctx.settings.describe())
      this.registry.invalidate([...refs].filter(([, names]) => names.includes(ref)).map(([provider]) => provider))
    })
    ctx.on('settings/document-updated', (ns) => {
      this.registry.invalidate(ctx.llm.listConfigurableProviders().filter(p => p.settingsNs === ns).map(p => p.provider))
    })
    ctx.on('llm/adapters-updated', () => this.registry.invalidate('all'))
    ctx.effect(() => () => this.controller.abort(), 'athena: cancel connection probes')
  }

  /** @returns provider-only masked credentials and statuses. */
  async get(): Promise<AthenaModelConnectionsValue> {
    const refs = modelKeyRefs(this.ctx.llm.listConfigurableProviders(), this.ctx.settings.describe())
    const providers = await Promise.all([...refs].map(async ([provider, names]): Promise<AthenaModelConnectionValue> => {
      for (const name of names) {
        const ref = credentialRef(name)
        const resolved = await this.ctx.credentials.resolve(ref)
        if (resolved === undefined) continue
        const info = await this.ctx.credentials.describe(ref)
        return { provider, key: { ref, masked: maskSecret(resolved.value), source: resolved.source,
          writable: info.writable && !['env', 'project-env', 'user-env'].includes(resolved.source) }, status: this.registry.get(provider) }
      }
      return { provider, status: this.registry.get(provider) }
    }))
    return { revision: this.registry.revision, providers }
  }

  /** @param request - configurable provider and optional model. @returns settled provider view. */
  async check(request: AthenaModelConnectionCheckRequest): Promise<AthenaModelConnectionValue> {
    if (!this.ctx.llm.listConfigurableProviders().some(p => p.provider === request.provider)) {
      throw new RemoteError('athena/model-provider', 'Unknown model provider', { provider: request.provider })
    }
    await this.registry.check(request.provider, async () => {
      let model = request.model
      if (model === undefined) {
        try { model = (await this.ctx.llm.listModels(request.provider))[0]?.id } catch (error) {
          return { ok: false, reason: error instanceof LlmError ? connectionReason(error.code) : 'service-error' }
        }
      }
      if (model === undefined) {
        const view = (await this.get()).providers.find(p => p.provider === request.provider)
        return { ok: false, reason: view?.key === undefined ? 'missing-key' : 'unavailable' }
      }
      return checkModelConnection(this.ctx.llm, {
        provider: request.provider, model, timeoutMs: this.timeoutMs, signal: this.controller.signal,
      })
    })
    const provider = (await this.get()).providers.find(p => p.provider === request.provider)
    if (provider === undefined) {
      throw new RemoteError('athena/model-provider', 'Unknown model provider', { provider: request.provider })
    }
    return provider
  }
}
