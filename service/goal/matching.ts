import { createHash } from 'node:crypto'
import type { AthenaGoalDecision } from '../../contracts/types.ts'
import type { TaskRow, WorkStore } from '../work/store.ts'
import type { SuggestionRow } from './store.ts'

/** Preserve numbers, operators and punctuation inside names and amounts. */
export const normalizeWork = (text: string): string =>
  text.normalize('NFKC').trim().toLowerCase().replace(/\s+/gu, ' ').replace(/[。.!！]+$/u, '')

export function eligibleWork(task: TaskRow, goalId: string): boolean {
  return (task.goal_id === null || task.goal_id === goalId) && task.status !== 'confirmed' && task.status !== 'cancelled'
}

/** Match across the personal chat tree independently of the paged manual picker. */
export function goalCandidates(work: WorkStore, sessionId: string, goalId: string): TaskRow[] {
  return work.personalTasks(sessionId).filter(task => eligibleWork(task, goalId))
}

type Match = { task: TaskRow; scope: 'same' | 'semantic' | 'extra' | 'uncertain' }

function match(row: SuggestionRow, task: TaskRow, title: string, objective: string): Match | undefined {
  const current = normalizeWork(task.objective)
  const sameTitle = title !== '' && title === normalizeWork(task.title)
  const sameOutcome = objective !== '' && objective === current
  const hint = task.goal_id === row.goal_id && task.task_id === row.match_task_id ? row.match_kind : null
  if (sameOutcome && (sameTitle || objective.length >= 12)) return { task, scope: 'same' }
  if (hint === 'same') return { task, scope: 'semantic' }
  // Only treat an explicit extension of the original deliverable as additive.
  const extension = sameTitle && current.length >= 6 && objective.startsWith(current)
    && /^(?:[，,、。；;]\s*)?(?:并补充|另附|并附|补充|同时增加|以及|and add\b)/iu.test(objective.slice(current.length).trim())
  if (hint === 'supplement' || extension) {
    const safe = ['awaiting_start', 'blocked', 'paused', 'interrupted'].includes(task.status)
      && (task.complexity === 'complex' || row.complexity === 'simple')
    return { task, scope: safe ? 'extra' : 'uncertain' }
  }
  if (sameTitle || (sameOutcome && objective.length >= 6)) return { task, scope: 'uncertain' }
  return undefined
}

/** Preview and commit share the same decision. The token guards changes while the drawer is open. */
export function decideSuggestion(row: SuggestionRow, pool: readonly TaskRow[]): AthenaGoalDecision {
  const title = normalizeWork(row.title), objective = normalizeWork(row.objective)
  const matches: Match[] = []
  for (const task of pool) {
    const found = match(row, task, title, objective)
    if (found) matches.push(found)
  }
  const first = matches[0]
  const candidates = matches.map(({task}) => ({
    taskId: task.task_id, title: task.title, objective: task.objective, status: task.status, updatedAt: task.updated_at,
  }))
  const result = (kind: AthenaGoalDecision['kind'], reason: AthenaGoalDecision['reason']): AthenaGoalDecision => ({
    kind, reason, candidates,
    token: createHash('sha256').update(JSON.stringify([row.suggestion_id, kind, reason, candidates])).digest('hex'),
  })
  if (!first) return result('create', 'noMatch')
  if (matches.length > 1) return result('choose', 'ambiguous')
  if (first.scope === 'uncertain') return result('choose', 'checkScope')
  if (first.scope === 'extra') return result('supplement', 'extraScope')
  return result(first.task.goal_id ? 'reuse' : 'link', first.scope === 'same' ? 'sameOutcome' : 'sameScope')
}
