/**
 * Approval answerer for the Athena page.
 *
 * The Host forwards `approval/request` as a scoped waterfall. This store owns
 * the pending queue at plugin scope, so a request survives view switches and is
 * answerable from whichever layout is visible. It only answers requests that
 * belong to the current continuous conversation; everything else delegates back
 * to the Host with `next()`.
 * @module @deepseek-ai/dsh-athena-client/client/state/approvals
 */

import type { Context } from '@deepseek-ai/cordis'
import type { ISessions } from '@deepseek-ai/dsh-api-session-controller/client'
import type { TypertClientEventListener } from '@deepseek-ai/dsh-typert-protocol'

/** Official forwarded-event listener; the request and outcome stay generated types. */
type ApprovalListener = TypertClientEventListener<'approval/request'>
/** Request payload projected for the Client. */
export type ApprovalRequest = Parameters<ApprovalListener>[0]
/** Official outcome vocabulary accepted by the Host. */
export type ApprovalOutcome = Awaited<ReturnType<ApprovalListener>>
/** Localized reason supplied by the asker. */
type DisplayReason = NonNullable<ApprovalRequest['displayReason']>

/** Inputs the store reads. */
export interface ApprovalServices {
  /** Official session service, used to resolve the request's owner scope. */
  readonly sessions: ISessions
  /** Current continuous conversation identity, or null before it resolves. */
  readonly currentSessionId: () => string | null
  readonly ownsCompanion?: (id: string) => boolean
  /** Resolve the asker's localized reason for display. */
  readonly resolveText: (text: DisplayReason) => string
}

import type { ApprovalState } from '../../../../client/state/approval-queue.ts'
export type { ApprovalState, PendingApproval } from '../../../../client/state/approval-queue.ts'

/** Pending approval queue shared by the frame. */
export class Approvals {
  private state: ApprovalState = { pending: [] }
  private sequence = 0
  private readonly listeners = new Set<() => void>()

  /** @param services - session scopes, current conversation, and reason localization. */
  constructor(private readonly services: ApprovalServices) {}

  /** @returns the pending queue. */
  getSnapshot = (): ApprovalState => this.state

  /** @param listener - invalidation callback. @returns unsubscribe. */
  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  /**
   * Handle one waterfall request: answer for the current conversation, delegate
   * everything else, and clear the card when the request lifetime ends.
   * @param request - forwarded approval request.
   * @param next - Host delegation for an unclaimed request.
   * @param owner - request-scope Context carried as the listener `this`.
   * @returns the claimed outcome, or whatever `next()` resolves to.
   */
  async handle(
    request: ApprovalRequest,
    next: () => Promise<ApprovalOutcome>,
    owner: Context,
  ): Promise<ApprovalOutcome> {
    const ownerSession = this.services.sessions.scopeOf(owner)
    const current = this.services.currentSessionId()
    if (ownerSession === undefined || (String(ownerSession) !== current && !this.services.ownsCompanion?.(String(ownerSession)))) return next()

    const signal = request.signal
    if (signal?.aborted === true) return next()

    return await new Promise<ApprovalOutcome>((resolve, reject) => {
      const id = ++this.sequence
      const remove = (): void => {
        this.state = { pending: this.state.pending.filter(item => item.id !== id) }
        this.notify()
      }
      const cleanup = (): void => { signal?.removeEventListener('abort', onAbort) }
      const settle = (outcome: ApprovalOutcome): void => {
        cleanup()
        remove()
        resolve(outcome)
      }
      const onAbort = (): void => {
        cleanup()
        remove()
        void next().then(resolve, reject)
      }
      signal?.addEventListener('abort', onAbort, { once: true })

      this.state = {
        pending: [...this.state.pending, {
          id,
          toolName: request.toolName,
          reason: this.reasonOf(request),
          allowOnce: () => settle('allowed-once'),
          reject: () => settle('rejected'),
        }],
      }
      this.notify()
    })
  }

  /** @param request - forwarded request. @returns display reason or null. */
  private reasonOf(request: ApprovalRequest): string | null {
    if (request.displayReason !== undefined) return this.services.resolveText(request.displayReason)
    return request.reason ?? null
  }

  /** Notify every subscriber. */
  private notify(): void {
    for (const listener of this.listeners) listener()
  }
}
