import type { AthenaTaskSummary, AthenaTaskStatus } from '@athena/contracts'
/** Business status labels shared by work cards, drawer and quick mode. */

import type { AthenaKey } from '../locales.ts'

/** Host task status → dictionary key. */
const STATUS_KEYS: Readonly<Record<AthenaTaskStatus, AthenaKey>> = {
  awaiting_start: 'work.status.awaitingStart',
  planning: 'work.status.planning',
  plan_pending: 'work.status.planPending',
  running: 'work.status.running',
  paused: 'work.status.paused',
  blocked: 'work.status.blocked',
  interrupted: 'work.status.interrupted',
  awaiting_confirm: 'work.status.awaitingConfirm',
  confirmed: 'work.status.confirmed',
  cancelled: 'work.status.cancelled',
}

/**
 * @param status - Host task status.
 * @returns the business label key.
 */
export function statusLabelKey(status: string): AthenaKey {
  return Object.hasOwn(STATUS_KEYS, status) ? STATUS_KEYS[status as AthenaTaskStatus] : 'work.status.blocked'
}

/** Host summary synchronization state → readable dictionary key. */
export function summaryStatusLabelKey(status: string): AthenaKey {
  switch (status) {
    case 'current': return 'work.summary.current'
    case 'updating': return 'work.summary.updating'
    case 'stale': return 'work.summary.stale'
    case 'unavailable': return 'work.summary.unavailable'
    default: return 'work.summary.unavailable'
  }
}

const primary: Record<AthenaTaskStatus, AthenaKey> = {
  awaiting_start: 'work.primary.start', planning: 'work.primary.progress', running: 'work.primary.progress',
  plan_pending: 'work.primary.plan', blocked: 'work.primary.blocked', paused: 'work.action.resume',
  interrupted: 'work.action.resume', awaiting_confirm: 'work.primary.result', confirmed: 'work.primary.output',
  cancelled: 'work.primary.record',
}

/** @param task - Latest work record. @returns Primary action and revision-safe description. */
export function workPresentation(task: AthenaTaskSummary) {
  const review = task.status === 'awaiting_confirm'
  const current = task.summaryStatus === 'current' && task.detailRevision === task.summarySourceRevision
  const summary = current && !review && task.status !== 'confirmed' && task.status !== 'cancelled'
    ? task.summaryText.trim() : ''
  const action = task.status === 'blocked' && task.group === 'needs_materials' ? 'quick.supplement' : primary[task.status]
  return { status: STATUS_KEYS[task.status], action, summary: summary === task.nextText ? '' : summary }
}
