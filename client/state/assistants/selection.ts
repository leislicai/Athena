import { brandString } from '@athena/platform/brand'
import type { SessionId } from '@athena/platform/session/types'
import type { AssistantStoreAccess } from '../assistants.ts'
import { type AssistantChoice } from './contracts.ts'

type Access = Pick<AssistantStoreAccess, 'disposed' | 'loadExecution' | 'loadTaskSelection' | 'mutate' | 'patch' | 'pendingExecutions' | 'remote' | 'state' | 'taskSelectionRequests'>

/** Read task's next-execution selection and its current execution pin. */
export async function loadTaskSelection(ctx: Access, taskId: string, options: { readonly forceExecutionRefresh?: boolean } = {}): Promise<void> {
  const requestId = (ctx.taskSelectionRequests.get(taskId) ?? 0) + 1
  ctx.taskSelectionRequests.set(taskId, requestId)
  try {
    const result = await ctx.remote.taskAssistantSelectionGet({ taskId })
    if (ctx.taskSelectionRequests.get(taskId) !== requestId || ctx.disposed) return
    if (!result.ok) { ctx.patch({ error: 'load' }); return }
    ctx.patch({ taskSelections: { ...ctx.state.taskSelections, [taskId]: result.value }, error: null })
    const executionId = result.value.currentExecution?.executionId
    if (executionId !== undefined) await ctx.loadExecution(executionId, options.forceExecutionRefresh === true)
  } catch (error: unknown) {
    console.warn('[athena-client] task assistant selection failed', error)
    if (ctx.taskSelectionRequests.get(taskId) === requestId) ctx.patch({ error: 'load' })
  }
}

/** Set a task's next-execution choice with revision protection. */
export async function setTaskSelection(ctx: Access, taskId: string, choice: AssistantChoice | null): Promise<boolean> {
  const current = await ctx.remote.taskAssistantSelectionGet({ taskId })
  if (!current.ok) { ctx.patch({ error: 'load' }); return false }
  const result = await ctx.mutate(() => ctx.remote.taskAssistantSelectionSet({
    taskId,
    expectedSelectionRevision: current.value.selectionRevision,
    assistantId: choice?.assistantId ?? null,
    versionId: choice?.versionId ?? null,
  }), 'changed')
  if (result === null) {
    await ctx.loadTaskSelection(taskId)
    ctx.patch({ error: 'action' })
    return false
  }
  ctx.taskSelectionRequests.set(taskId, (ctx.taskSelectionRequests.get(taskId) ?? 0) + 1)
  ctx.patch({ taskSelections: { ...ctx.state.taskSelections, [taskId]: result } })
  return true
}

/** Read an execution's exact assistant adoption and route provenance. */
export async function loadExecution(ctx: Access, executionId: string, forceRefresh = false): Promise<void> {
  if (ctx.disposed) return
  const pending = ctx.pendingExecutions.get(executionId)
  if (pending !== undefined) {
    if (forceRefresh) pending.refreshAfter = true
    await pending.promise
    return
  }
  const cached = ctx.state.executions[executionId]
  if (cached !== undefined && (!forceRefresh || cached.adoptionStatus === 'adopted' && cached.adoption?.appliedModel !== undefined)) return
  const request = { refreshAfter: false, promise: Promise.resolve() }
  ctx.pendingExecutions.set(executionId, request)
  request.promise = (async () => {
    do {
      request.refreshAfter = false
      try {
        const result = await ctx.remote.executionAssistantGet({ executionId })
        if (ctx.disposed) return
        if (!result.ok) { ctx.patch({ error: 'load' }); return }
        ctx.patch({ executions: { ...ctx.state.executions, [executionId]: result.value }, error: null })
      } catch (error: unknown) {
        console.warn('[athena-client] execution assistant read failed', error)
        ctx.patch({ error: 'load' })
        return
      }
    } while (request.refreshAfter && !ctx.disposed)
  })().finally(() => {
    if (ctx.pendingExecutions.get(executionId) === request) ctx.pendingExecutions.delete(executionId)
  })
  await request.promise
}

/** Select a helper for the next unsent prompt; no host fact changes yet. */
export function setRequestChoice(ctx: Access, choice: AssistantChoice | null): void {
  ctx.patch({ requestChoice: choice })
}

/** Arm a version for the exact Session prompt request. */
export async function setRequestSelection(ctx: Access, sessionId: string, requestId: string, choice: AssistantChoice): Promise<boolean> {
  const result = await ctx.remote.assistantRequestSelectionSet({
    sessionId: brandString<SessionId>(sessionId), requestId, assistantId: choice.assistantId, versionId: choice.versionId,
  })
  if (!result.ok) { ctx.patch({ error: 'action' }); return false }
  ctx.patch({ error: null })
  return true
}

/** Clear an armed selection after a prompt could not be admitted. */
export async function clearRequestSelection(ctx: Access, sessionId: string, requestId: string): Promise<void> {
  try {
    await ctx.remote.assistantRequestSelectionClear({ sessionId: brandString<SessionId>(sessionId), requestId })
  } catch (error: unknown) {
    console.warn('[athena-client] assistant request selection cleanup failed', error)
  }
}
