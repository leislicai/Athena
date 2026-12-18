import type { AthenaActivityItem as Item, AthenaGoalValue, AthenaTaskSummary } from '@athena/contracts'
import type { AthenaKey } from '../locales.ts'
import { activityTypeLabelKey } from '../state/activity-types.ts'
import { dayKey } from './days.ts'

export type Category = 'all' | 'progress' | 'results' | 'goals'
export type Period = 'any' | 'today' | 'week' | 'month'
export type Translate = (key: AthenaKey) => string
export type Goal = Pick<AthenaGoalValue, 'goalId' | 'title'>
export interface ActivityGroup {
  key: string
  title: string
  goal: boolean
  destination: string | undefined
  events: Item[]
}

export function category(type: Item['type']): Exclude<Category,'all'> {
  if (type.startsWith('goal.')) return 'goals'
  if (type === 'task.awaiting_confirm' || type === 'task.confirmed' || type === 'task.changes_requested') return 'results'
  return 'progress'
}

export function tone(type: Item['type']) {
  switch (type) {
    case 'execution.reported': case 'execution.interrupted': case 'task.changes_requested':
    case 'goal.suggestion_generation.failed': return 'warning'
    case 'task.confirmed': case 'goal.achieved': case 'requirement.met': return 'success'
    case 'task.awaiting_confirm': case 'plan.proposed': case 'goal.suggestion_generation.ready': return 'review'
    default: return 'normal'
  }
}

export function firstDay(period: Period, now: Date): string {
  if (period === 'any') return ''
  const from = new Date(now)
  from.setDate(from.getDate() - (period === 'month' ? 29 : period === 'week' ? 6 : 0))
  return dayKey(from.toISOString())
}

/** Group after filtering so a matched older step stays visible even if the latest update is unrelated. */
export function timeline(items: readonly Item[], tasks: readonly AthenaTaskSummary[], goals: readonly Goal[],
  filter: Category, since: string, query: string, t: Translate) {
  const taskNames = new Map(tasks.map(task => [task.taskId,task.title]))
  const goalNames = new Map(goals.map(goal => [goal.goalId,goal.title]))
  const days = new Map<string,Map<string,ActivityGroup>>()
  const needle = query.trim().toLowerCase()
  const seen = new Set<number>()
  for (const item of [...items].sort((a,b) => b.seq-a.seq)) {
    const kind = category(item.type)
    if (seen.has(item.seq) || (filter !== 'all' && filter !== kind)) continue
    seen.add(item.seq)
    const day = dayKey(item.at)
    if (day < since) continue
    const goal = kind === 'goals'
    const goalTitle = item.goalId && goalNames.get(item.goalId)
    const workTitle = (item.taskId && taskNames.get(item.taskId)) || item.taskTitle
    const title = goal ? goalTitle || t('activity.pastGoal') : workTitle || t(item.taskId ? 'activity.work' : 'activity.personal')
    if (needle && ![title, workTitle, goalTitle, item.summary, t(activityTypeLabelKey(item.type)), ...(item.files?.map(f=>f.name) ?? [])]
      .some(value => value?.toLowerCase().includes(needle))) continue
    const key = goal ? 'goal-' + (item.goalId ?? item.seq) : 'work-' + (item.taskId ?? '')
    const destination = goal ? (goalTitle ? item.goalId : undefined) : item.taskId
    let groups = days.get(day)
    if (!groups) { groups = new Map(); days.set(day,groups) }
    const group = groups.get(key)
    if (group) group.events.push(item)
    else groups.set(key,{key,title,goal,destination,events:[item]})
  }
  return [...days.entries()].sort(([a],[b]) => b.localeCompare(a))
}
