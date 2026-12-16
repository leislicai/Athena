/** One request awaiting the user. */
export interface PendingApproval {
  readonly id: number
  /** Tool asking for the decision (presentation maps it to business wording). */
  readonly toolName: string
  /** Localized or plain reason, already resolved for display. */
  readonly reason: string | null
  /** Answer once for this call. */
  readonly allowOnce: () => void
  /** Reject this call. */
  readonly reject: () => void
}

/** Store snapshot. */
export interface ApprovalState {
  readonly pending: readonly PendingApproval[]
}

/** Read-only subscription exposed to React. */
export interface ApprovalQueue {
  readonly getSnapshot: () => ApprovalState
  readonly subscribe: (listener: () => void) => () => void
}
