/** Goal-wide decisions, independent of the active chat, pane or client cursor. */
import { pickGoalWork } from './action.ts'
import { createHash } from 'node:crypto'
import { resourceRef } from '../../contracts/resource-reference.ts'
import type { AthenaGoalOverview, AthenaGoalSetMaterialsRequest, AthenaResourceLinkValue } from '../../contracts/types.ts'
import type { LibraryStore } from '../library/store.ts'
import type { WorkStore } from '../work/store.ts'
import type { GoalStore } from './store.ts'
import type { GoalPlanning } from './planning.ts'

type FileRef = { readonly fileId: string; readonly versionId: string }
const identity = ({ fileId, versionId }: FileRef) => JSON.stringify([fileId, versionId])

function selectionOf(links: readonly AthenaResourceLinkValue[]): string {
  const keys = links.map(link => JSON.stringify([link.linkId, resourceRef(link)])).sort()
  return createHash('sha256').update(JSON.stringify(keys)).digest('hex')
}

/**
 * Read the next work item and approved versions for the full goal.
 * @param work - personal work repository.
 * @param main - trusted main chat id.
 * @param goalId - goal being displayed.
 * @param materials - exact links returned to the viewer.
 * @param achieved - set only after explicit user confirmation.
 * @returns goal-level actions and selection identity.
 */
export function goalOverview(work: WorkStore, main: string, goalId: string, materials: readonly AthenaResourceLinkValue[], achieved = false): AthenaGoalOverview {
  const { tasks, acceptedFiles } = work.goalOutcomes(main, goalId)
  const selection = selectionOf(materials)
  if (achieved) return { action: 'achieved', acceptedFiles, selection }
  const next = pickGoalWork(tasks)
  const blocked = tasks.filter(item => item.status === 'blocked' || item.status === 'interrupted')
    .slice(0, 3).map(item => item.task_id)
  const summaries = work.summariesById(next ? [next.id, ...blocked] : blocked)
  return {
    action: next?.action ?? (tasks.length ? 'review' : 'empty'),
    ...(next ? { nextTask: summaries.get(next.id)! } : {}),
    blockedTasks: blocked.map(id => summaries.get(id)!), acceptedFiles, selection,
  }
}

/**
 * Compare and replace selected versions under a single SQLite write lock.
 * @param work - transaction and event owner.
 * @param goals - goal repository on the same connection.
 * @param library - version and link repository on the same connection.
 * @param planning - goal material reader.
 * @param request - desired links and the selection at picker open.
 * @returns a token for the committed set.
 */
export function replaceGoalMaterials(work: WorkStore, goals: GoalStore, library: LibraryStore, planning: GoalPlanning,
  request: AthenaGoalSetMaterialsRequest): { selection: string } {
  const wanted = new Map(request.files.map(file => [identity(file), file]))
  const { goalId } = request
  return work.atomic(() => {
    const goal = goals.get(goalId)
    if (!goal || goal.status !== 'active') throw new Error('athena-goal: absent or read-only goal')
    const before = planning.materials(goalId)
    const current = new Set(before.map(identity))
    const selection = selectionOf(before)
    if (current.size === wanted.size && [...wanted.keys()].every(key => current.has(key))) return { selection }
    if (request.expectedSelection !== selection) throw new Error('athena-goal: material selection changed')
    for (const [key, file] of wanted) {
      if (!current.has(key)) library.link({ fileId: file.fileId, versionId: file.versionId,
        purpose: '目标分析资料', targetKind: 'goal', targetId: goalId })
    }
    for (const item of before) {
      if (!wanted.has(identity(item))) library.unlink(item.linkId)
    }
    work.append('goal.updated', { goalId, payload: { title: goal.title, status: goal.status, summary: '已更新目标资料' } })
    return { selection: selectionOf(planning.materials(goalId)) }
  })
}
