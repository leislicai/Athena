import type { TaskRow, WorkStore } from './store.ts'

/** A model-supplied task ID can locate a row. It cannot resolve two rows with the same title. */
const normalize = (value: string) => value.normalize('NFKC').trim().replace(/\s+/gu, ' ').toLowerCase()

export type WorkScope = { title: string; partial: boolean }
export type WorkMatch = { scope: WorkScope; candidates: TaskRow[]; target?: TaskRow }

export function candidatesIn(tasks: readonly TaskRow[], scope: WorkScope): TaskRow[] {
  return tasks.filter(task => scope.partial
    ? normalize(task.title).includes(scope.title) : normalize(task.title) === scope.title)
}

export function matchContinuation(tasks: readonly TaskRow[], ref: string, previous?: string): WorkMatch {
  const requested = tasks.find(task => task.task_id === (previous ?? ref))
  const title = normalize(requested?.title ?? ref)
  const scope = { title, partial: false }
  let candidates = candidatesIn(tasks, scope)
  if (candidates.length === 0 && !previous && title) {
    scope.partial = true
    candidates = candidatesIn(tasks, scope)
  }
  const target = requested ?? (candidates.length === 1 ? candidates[0] : undefined)
  return { scope, candidates, ...(target ? { target } : {}) }
}

/** Stable across sorting and pinning. New objects, revised work or a changed origin invalidate the choice. */
export function workBasis(store: WorkStore, candidates: readonly TaskRow[]) {
  return JSON.stringify([...candidates].sort((a, b) => a.task_id.localeCompare(b.task_id)).map(task => [
    task.task_id, task.title, task.objective, task.session_id, store.chatName(task.session_id),
    task.status, task.goal_id, task.detail_revision, task.plan_id, task.plan_version,
  ]))
}

function brief(value: string) {
  const line = value.trim().replace(/\s+/gu, ' ')
  return line.length > 72 ? line.slice(0, 71) + '…' : line
}

/** Offer only a complete, distinguishable set. A truncated index or an ordinal is never a choice. */
export function workOptions(store: WorkStore, candidates: readonly TaskRow[]) {
  if (candidates.length < 2 || candidates.length > 4) return
  const items = candidates.map(task => ({
    id: task.task_id, title: brief(task.title), objective: brief(task.objective), source: brief(store.chatName(task.session_id)),
  }))
  for (const labels of [
    items.map(row => row.objective),
    items.map(row => row.title + ' · ' + row.source),
    items.map(row => row.title + ' · ' + row.objective + ' · ' + row.source),
  ]) {
    if (labels.some(label => !label || ['其他', '其它', 'other'].includes(normalize(label)))
      || new Set(labels.map(normalize)).size !== candidates.length) continue
    return items.map(({ id, title, objective, source }, index) => ({
      id, label: labels[index]!, description: labels[index] === objective ? title + ' · ' + source : objective,
    }))
  }
}

/** Only the live answerer can supply a selected option. Custom text is useful for a draft, never an object ID. */
export function workAnswer(id: string, options: readonly { id: string; label: string }[], reply: unknown) {
  const answers = (reply as { answers?: unknown } | null)?.answers
  if (!Array.isArray(answers) || answers.length !== 1) return
  const answer = answers[0]
  if (answer?.id !== id || !Array.isArray(answer.selected)) return
  if (answer.selected.length === 0 && typeof answer.custom === 'string' && answer.custom.trim()) {
    return { custom: String(answer.custom).trim().slice(0, 2000) }
  }
  if (answer.selected.length !== 1 || (answer.custom !== undefined && answer.custom !== '')) return
  const selected = options.find(option => option.label === answer.selected[0])
  if (selected) return { selected }
}
