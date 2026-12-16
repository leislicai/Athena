import type { WorkStoreAccess } from '../work.ts'
import { type WorkListScope } from './contracts.ts'

type Access = Pick<WorkStoreAccess, 'disposed' | 'patch' | 'remote' | 'state' | 'taskListRequestId'>

/** Read or refresh one all/pinned work list from the Host. */
export async function loadTaskList(ctx: Access, scope: WorkListScope, append = false): Promise<void> {
  const cursor = append ? ctx.state.taskListCursor : undefined
  if (append && cursor === undefined) return
  const requestId = ++ctx.taskListRequestId
  ctx.patch({ taskListScope: scope, taskListLoading: true })
  try {
    const result = await ctx.remote.taskQuery({ scope, ...(cursor === undefined ? {} : { cursor }) })
    if (requestId !== ctx.taskListRequestId || ctx.disposed) return
    if (!result.ok) {
      console.warn('[athena-client] taskQuery rejected', result.error.code)
      ctx.patch({ error: 'load' })
      return
    }
    const current = append && ctx.state.taskListScope === scope ? ctx.state.taskList ?? [] : []
    ctx.patch({
      taskList: [...current, ...result.value.items.filter(item => !current.some(existing => existing.taskId === item.taskId))],
      taskListScope: scope,
      taskListCursor: result.value.nextCursor,
      error: null,
    })
  } catch (error: unknown) {
    if (requestId !== ctx.taskListRequestId || ctx.disposed) return
    console.warn('[athena-client] taskQuery failed', error)
    ctx.patch({ error: 'load' })
  } finally {
    if (requestId === ctx.taskListRequestId) ctx.patch({ taskListLoading: false })
  }
}
