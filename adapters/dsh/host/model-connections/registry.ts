/** In-memory provider states shared by checks and real conversation results. */

import type { TurnEndReason } from '@deepseek-ai/dsh-session/types'
import type { AthenaModelConnectionStatus } from '../../../../contracts/types.ts'
import { connectionReason, type ConnectionCheckResult } from './check.ts'

/** Owns one Host run's model connection states and notifications. */
export class ModelConnectionRegistry {
  revision = 0
  private readonly states = new Map<string, AthenaModelConnectionStatus>()
  private readonly generations = new Map<string, number>()
  private readonly pending = new Map<string, Promise<void>>()
  private readonly requests = new Map<string, { provider: string; generation: number }>()
  private readonly listeners = new Set<() => void>()

  /** @param provider - route. @returns last reported status. */
  get(provider: string): AthenaModelConnectionStatus { return this.states.get(provider) ?? { state: 'unchecked' } }

  /** @param listener - revision observer. @returns disposer. */
  subscribe(listener: () => void): () => void { this.listeners.add(listener); return () => this.listeners.delete(listener) }

  private publish(provider: string, state: AthenaModelConnectionStatus): void {
    this.states.set(provider, state)
    this.revision++
    for (const listener of this.listeners) listener()
  }

  /** @param providers - changed routes or all routes. */
  invalidate(providers: readonly string[] | 'all'): void {
    const affected = providers === 'all' ? [...new Set([...this.states.keys(), ...this.generations.keys()])] : providers
    for (const provider of affected) {
      this.generations.set(provider, (this.generations.get(provider) ?? 0) + 1)
      this.pending.delete(provider)
      this.publish(provider, { state: 'unchecked' })
    }
    if (affected.length === 0) { this.revision++; for (const listener of this.listeners) listener() }
  }

  /** @param provider - route. @param run - probe. @returns shared in-flight completion. */
  check(provider: string, run: () => Promise<ConnectionCheckResult>): Promise<void> {
    const pending = this.pending.get(provider)
    if (pending !== undefined) return pending
    const generation = this.generations.get(provider) ?? 0
    this.generations.set(provider, generation)
    const task = Promise.resolve().then(run).then((result) => {
      if (generation !== this.generations.get(provider) || this.pending.get(provider) !== task) return
      this.publish(provider, {
        state: result.ok ? 'available' : 'failed', ...result.ok ? {} : { reason: result.reason },
        checkedAt: new Date().toISOString(), via: 'check',
      })
    }).finally(() => { if (this.pending.get(provider) === task) this.pending.delete(provider) })
    this.pending.set(provider, task)
    this.publish(provider, { state: 'checking' })
    return task
  }

  /** @param sessionId - active session. @param route - request provider. */
  observeRequest(sessionId: string, route: { provider: string }): void {
    this.requests.set(sessionId, { provider: route.provider, generation: this.generations.get(route.provider) ?? 0 })
  }

  /** @param sessionId - ending session. @param reason - structured turn outcome. */
  observeTurnEnd(sessionId: string, reason: TurnEndReason): void {
    const route = this.requests.get(sessionId)
    this.requests.delete(sessionId)
    if (route === undefined || route.generation !== (this.generations.get(route.provider) ?? 0)) return
    const failure = reason.kind === 'error' ? connectionReason(reason.error.code) : undefined
    if (reason.kind !== 'completed' && !(reason.kind === 'error'
      && ((failure !== undefined && ['missing-key', 'invalid-key', 'quota', 'unreachable', 'not-found'].includes(failure))
        || reason.error.code === 'NO_ADAPTER'))) return
    // A probe started before this turn completed must not overwrite its outcome.
    this.pending.delete(route.provider)
    this.publish(route.provider, {
      state: reason.kind === 'completed' ? 'available' : 'failed',
      ...failure === undefined ? {} : { reason: failure }, checkedAt: new Date().toISOString(), via: 'request',
    })
  }
}
