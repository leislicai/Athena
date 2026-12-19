import type {
  AthenaLibraryLinkAddRequest, AthenaLibraryLinkRemoveRequest, AthenaLibraryLinksListRequest,
  AthenaLibraryPage, AthenaMessageResourcesGetRequest, AthenaMessageResourcesBatchGetRequest,
  AthenaResourceLinkValue, AthenaResourceRef
} from '@athena/contracts'
import type { LibraryStoreAccess } from '../library.ts'
import { PAGE_SIZE } from './contracts.ts'

type Access = Pick<LibraryStoreAccess, 'executionRequestId' | 'fail' | 'patch' | 'remote' | 'state' | 'taskInputRequestId'>

/** Read and page one task's next-execution selection. */
export async function loadTaskInputs(ctx: Access, taskId: string): Promise<void> {
  const requestId = ++ctx.taskInputRequestId
  ctx.patch({ inputTaskId: taskId, selectionRevision: null, pendingInputs: [], runningExecutionId: null })
  const result = await ctx.remote.taskInputsGet({ taskId })
  if (requestId !== ctx.taskInputRequestId) return
  if (!result.ok) return ctx.fail('load', result.error.code)
  ctx.patch({ inputTaskId: taskId, selectionRevision: result.value.selectionRevision, pendingInputs: result.value.pendingRefs,
    runningExecutionId: result.value.runningExecutionId ?? null })
}

/** Replace one task's selected inputs; the Host increments selection revision. */
export async function setTaskInputs(ctx: Access, taskId: string, refs: readonly AthenaResourceRef[]): Promise<number | null> {
  if (ctx.state.inputTaskId !== taskId || ctx.state.selectionRevision === null) return null
  const result = await ctx.remote.taskInputsSet({ taskId, expectedRevision: ctx.state.selectionRevision ?? 0, refs })
  if (!result.ok) {
    ctx.fail('action', result.error.code)
    return null
  }
  ctx.patch({ selectionRevision: result.value.selectionRevision, pendingInputs: result.value.refs })
  return result.value.selectionRevision
}

/** Read the frozen inputs of one execution, including a known empty manifest. */
export async function loadExecutionInputs(ctx: Access, executionId: string, cursor?: string): Promise<void> {
  const requestId = cursor === undefined ? ++ctx.executionRequestId : ctx.executionRequestId
  if (cursor === undefined) ctx.patch({ executionInputs: [], executionManifest: null })
  const result = await ctx.remote.executionFileInputsGet({ executionId, ...(cursor === undefined ? {} : { cursor }), limit: PAGE_SIZE })
  if (requestId !== ctx.executionRequestId) return
  if (!result.ok) return ctx.fail('load', result.error.code)
  const old = cursor === undefined ? [] : ctx.state.executionInputs
  ctx.patch({ executionManifest: { executionId, frozen: result.value.frozen,
    ...(result.value.selectionRevision === undefined ? {} : { selectionRevision: result.value.selectionRevision }) },
  executionInputs: [
    ...old,
    ...result.value.items.filter(item => !old.some(
      existing => existing.fileId === item.fileId && existing.versionId === item.versionId,
    )),
  ] })
}

/** Read message references from their persisted message target. */
export async function messageResources(ctx: Access, request: AthenaMessageResourcesGetRequest): Promise<readonly AthenaResourceLinkValue[] | null> {
  const result = await ctx.remote.messageResourcesGet(request)
  if (!result.ok) {
    ctx.fail('load', result.error.code)
    return null
  }
  return result.value.items
}

/** Keep each lookup within the Host's 500-message bound and scope results to this view. */
export async function messageResourcesBatch(ctx: Access,
  request: AthenaMessageResourcesBatchGetRequest,
): Promise<Readonly<Record<string, readonly AthenaResourceLinkValue[]>> | null> {
  const seqs = [...new Set(request.messageSeqs)].filter(seq => Number.isSafeInteger(seq) && seq>0)
  const byMessage: Record<string,readonly AthenaResourceLinkValue[]> = {}
  for (let end = seqs.length; end>0; end-=500) {
    const messageSeqs = seqs.slice(Math.max(0,end-500),end)
    const result = await ctx.remote.messageResourcesBatchGet({...request,messageSeqs})
    if (!result.ok) {
      ctx.fail('load', result.error.code)
      return null
    }
    for (const seq of messageSeqs) {
      const links = result.value.byMessageSeq[String(seq)] ?? []
      byMessage[seq] = links.filter(link => link.targetKind==='message' && link.targetId===request.sessionId+':'+String(seq))
    }
  }
  return byMessage
}

/** Add an explicit goal/task reference; picker confirmation alone never calls this. */
export async function addLink(ctx: Access, request: AthenaLibraryLinkAddRequest): Promise<AthenaResourceLinkValue | null> {
  const result = await ctx.remote.libraryLinkAdd(request)
  if (!result.ok) {
    ctx.fail('action', result.error.code)
    return null
  }
  return result.value
}

/** Remove one relation without changing its file entity. */
export async function removeLink(ctx: Access, request: AthenaLibraryLinkRemoveRequest): Promise<boolean> {
  const result = await ctx.remote.libraryLinkRemove(request)
  if (!result.ok) {
    ctx.fail('action', result.error.code)
    return false
  }
  return result.value.removed
}

/** Read relation pages supplied by the Host. */
export async function links(ctx: Access, request: AthenaLibraryLinksListRequest): Promise<AthenaLibraryPage<AthenaResourceLinkValue> | null> {
  const result = await ctx.remote.libraryLinksList(request)
  if (!result.ok) {
    ctx.fail('load', result.error.code)
    return null
  }
  return result.value
}
