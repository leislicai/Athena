import type { AthenaGoalAction, AthenaTaskStatus } from '../../contracts/types.ts'

// A lower rank wins. WorkStore orders ties by last update and stable task id.
const policy: Record<AthenaTaskStatus, { rank: number; action: AthenaGoalAction } | null> = {
  blocked: { rank: 0, action: 'attention' },
  interrupted: { rank: 1, action: 'attention' },
  awaiting_confirm: { rank: 2, action: 'review' },
  plan_pending: { rank: 3, action: 'review' },
  awaiting_start: { rank: 4, action: 'start' },
  paused: { rank: 5, action: 'start' },
  running: { rank: 6, action: 'progress' },
  planning: { rank: 6, action: 'progress' },
  confirmed: null,
  cancelled: null,
}

export function needsOwner(status: AthenaTaskStatus): boolean {
  const rule = policy[status]
  return rule != null && rule.action !== 'progress'
}

export function pickGoalWork(rows: readonly { task_id: string; status: AthenaTaskStatus }[]) {
  let best: { id: string; rank: number; action: AthenaGoalAction } | undefined
  for (const row of rows) {
    const rule = policy[row.status]
    if (rule && (!best || rule.rank < best.rank)) best = { ...rule, id: row.task_id }
  }
  return best
}
