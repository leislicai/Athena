import type { AthenaTaskFilters, AthenaTaskStatus, AthenaTaskSummary } from '@athena/contracts'
import type { AthenaKey } from '../locales.ts'
import type { WorkGroups } from '../state/work.ts'
import { openWorkSections } from '../state/work/open-sections.ts'

export type Relation = NonNullable<AthenaTaskFilters['relation']> | 'any'
export const historyStatuses = ['confirmed', 'cancelled'] as const
export const allStatuses = ['awaiting_confirm', 'plan_pending', 'awaiting_start', 'blocked', 'paused',
  'interrupted', 'planning', 'running', ...historyStatuses] as const satisfies readonly AthenaTaskStatus[]

export const todayKinds = {
  any: 'work.list.anyState',
  result: 'work.status.awaitingConfirm',
  plan: 'work.status.planPending',
  start: 'work.status.awaitingStart',
  materials: 'work.group.needsMaterials',
  resume: 'work.group.needsResume',
  decision: 'work.today.decision',
  active: 'work.today.active',
} as const satisfies Record<string, AthenaKey>
export type TodayKind = keyof typeof todayKinds
type Bucket = Exclude<TodayKind, 'any'>

export function labelMatches(label: string, needle: string) {
  return label.normalize('NFC').toLowerCase().includes(needle)
}

export function workMatches(row: AthenaTaskSummary, needle: string, goalTitle?: string) {
  return !needle || labelMatches(row.title, needle) || !!(goalTitle && labelMatches(goalTitle, needle))
    || !!row.deliveryFiles?.some(file => labelMatches(file.name, needle))
}

function bucket(row: AthenaTaskSummary): Bucket {
  switch (row.status) {
    case 'awaiting_confirm': return 'result'
    case 'plan_pending': return 'plan'
    case 'awaiting_start': return 'start'
    case 'paused': case 'interrupted': return 'resume'
    case 'running': case 'planning': return 'active'
    default: return row.group === 'needs_materials' ? 'materials' : 'decision'
  }
}

/** Counts describe the same search, association and pins as the visible list, before its action filter. */
export function todayRows(groups: WorkGroups, titles: ReadonlyMap<string, string>,
  filters: { pinned: boolean; relation: Relation; hasFiles: boolean; search: string; kind: TodayKind }) {
  const open = openWorkSections(groups)
  const counts: Record<TodayKind, number> = { any: 0, result: 0, plan: 0, start: 0, materials: 0, resume: 0, decision: 0, active: 0 }
  const needle = filters.search.trim().normalize('NFC').toLowerCase()
  const select = (rows: readonly AthenaTaskSummary[]) => rows.filter(row => {
    if (filters.pinned && !row.pinned) return false
    if (filters.relation !== 'any' && !!row.goalId !== (filters.relation === 'linked')) return false
    if (filters.hasFiles && !row.deliveryFiles?.length) return false
    const goal = row.goalId ? titles.get(row.goalId) ?? row.goalTitle : undefined
    if (!workMatches(row, needle, goal)) return false
    const kind = bucket(row)
    counts.any++
    counts[kind]++
    return filters.kind === 'any' || filters.kind === kind
  }).sort((a, b) => Number(b.pinned) - Number(a.pinned))
  return { pending: select(open.pending), active: select(open.active), counts }
}
