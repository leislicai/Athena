import type { AthenaContextRequestSnapshotValue, AthenaMemorySelectionSetRequest } from '@athena/contracts'
import type { WorkStoreAccess } from '../work.ts'

type Access = Pick<WorkStoreAccess, 'contextRequestId' | 'disposed' | 'loadContext' | 'patch' | 'reloadDetail' | 'remote' | 'requestContextRequestId' | 'state'>

/** Read next-use context, memory selection, and immutable execution snapshots. */
export async function loadContext(ctx: Access, taskId = ctx.state.drawerTaskId, executionId = ctx.state.detail?.execution?.executionId): Promise<void> {
  if (taskId === null || taskId === undefined) return
  const requestId = ++ctx.contextRequestId
  ctx.patch({ contextLoading: true, contextError: false })
  try {
    const [preview, selection, execution] = await Promise.all([
      ctx.remote.contextPreview({ taskId }),
      ctx.remote.contextMemorySelectionGet({ taskId }),
      executionId === undefined ? Promise.resolve(undefined) : ctx.remote.contextExecutionSnapshotGet({ executionId }),
    ])
    if (requestId !== ctx.contextRequestId || ctx.disposed) return
    if (!preview.ok || !selection.ok || (execution !== undefined && !execution.ok)) {
      ctx.patch({ contextError: true })
      return
    }
    const executionValue = execution?.ok ? execution.value : null
    const selectedSnapshotId = executionValue?.requests.some(item => item.snapshotId === ctx.state.selectedContextSnapshotId)
      ? ctx.state.selectedContextSnapshotId
      : null
    ctx.patch({ contextPreview: preview.value, memorySelection: selection.value,
      executionContext: executionValue, selectedContextSnapshotId: selectedSnapshotId })
  } catch (error: unknown) {
    if (requestId === ctx.contextRequestId && !ctx.disposed) {
      console.warn('[athena-client] context read failed', error)
      ctx.patch({ contextError: true })
    }
  } finally {
    if (requestId === ctx.contextRequestId && !ctx.disposed) ctx.patch({ contextLoading: false })
  }
}

/** Persist future memory selection with Host revision protection and read back. */
export async function setMemorySelection(ctx: Access, mode: AthenaMemorySelectionSetRequest['mode'], memoryIds: readonly string[], excludedMemoryIds: readonly string[]): Promise<void> {
  const selection = ctx.state.memorySelection
  if (selection === null || ctx.state.contextBusy) return
  ctx.patch({ contextBusy: true, contextError: false })
  try {
    const result = await ctx.remote.contextMemorySelectionSet({ taskId: selection.taskId,
      expectedDetailRevision: selection.detailRevision, expectedSelectionRevision: selection.selectionRevision,
      mode, memoryIds, excludedMemoryIds })
    if (!result.ok) { ctx.patch({ contextError: true }); await ctx.loadContext(selection.taskId); return }
    ctx.patch({ memorySelection: result.value })
    await ctx.loadContext(selection.taskId)
    await ctx.reloadDetail()
  } catch (error: unknown) {
    console.warn('[athena-client] context selection update failed', error)
    ctx.patch({ contextError: true })
    await ctx.loadContext(selection.taskId)
  } finally {
    ctx.patch({ contextBusy: false })
  }
}

/** Select one immutable request snapshot to inspect. */
export function selectContextSnapshot(ctx: Access, snapshotId: string | null): void {
  ctx.patch({ selectedContextSnapshotId: snapshotId })
}

/** @param requestId - submitted conversation request. @returns the saved model inputs. */
export async function readRequestContext(ctx: Access, requestId: string): Promise<AthenaContextRequestSnapshotValue | null> {
  const result = await ctx.remote.contextRequestSnapshotGet({ requestId })
  return result.ok ? result.value : null
}

/** Read actual model-step snapshots for one real user RPC identity. */
export async function loadRequestContext(ctx: Access, requestId: string): Promise<void> {
  const generation = ++ctx.requestContextRequestId
  const sameRequest = ctx.state.requestContextId === requestId
  ctx.patch({ requestContextId: requestId, requestContextLoading: true, requestContextError: false,
    ...sameRequest ? {} : { requestContext: null, selectedRequestSnapshotId: null } })
  try {
    const result = await ctx.remote.contextRequestSnapshotGet({ requestId })
    if (generation !== ctx.requestContextRequestId || ctx.disposed) return
    if (!result.ok) { ctx.patch({ requestContextError: true }); return }
    const selected = result.value.snapshots.some(item => item.snapshotId === ctx.state.selectedRequestSnapshotId)
      ? ctx.state.selectedRequestSnapshotId
      : null
    ctx.patch({ requestContext: result.value, selectedRequestSnapshotId: selected })
  } catch (error: unknown) {
    if (generation === ctx.requestContextRequestId && !ctx.disposed) {
      console.warn('[athena-client] request context read failed', error)
      ctx.patch({ requestContextError: true })
    }
  } finally {
    if (generation === ctx.requestContextRequestId && !ctx.disposed) ctx.patch({ requestContextLoading: false })
  }
}

/** Select one immutable snapshot in this request's processing history. */
export function selectRequestSnapshot(ctx: Access, snapshotId: string | null): void {
  ctx.patch({ selectedRequestSnapshotId: snapshotId })
}

/** Close the read-only context view without changing the selected task. */
export function closeRequestContext(ctx: Access): void {
  ctx.requestContextRequestId += 1
  ctx.patch({ requestContext: null, requestContextId: null, selectedRequestSnapshotId: null,
    requestContextLoading: false, requestContextError: false })
}
