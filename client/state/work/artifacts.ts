import type { AthenaArtifactValue, AthenaArtifactVersionValue, AthenaMessageArtifactsBatchGetRequest } from '@athena/contracts'
import type { WorkStoreAccess } from '../work.ts'

type Access = Pick<WorkStoreAccess, 'artifactRequestId' | 'disposed' | 'messageArtifactRequestId' | 'messageArtifactsSessionId' | 'patch' | 'relationArtifactRequestId' | 'remote' | 'state'>

/** Read the Host artifact page for the open task. */
export async function loadTaskArtifacts(ctx: Access, taskId = ctx.state.drawerTaskId, cursor?: string): Promise<void> {
  if (taskId === null || (cursor !== undefined && ctx.state.artifactCursor === undefined)) return
  const requestId = cursor === undefined ? ++ctx.artifactRequestId : ctx.artifactRequestId
  ctx.patch({ artifactsLoading: true, ...(cursor === undefined ? { artifacts: [], artifactCursor: undefined } : {}) })
  const result = await ctx.remote.taskArtifactsList({ taskId, ...(cursor === undefined ? {} : { cursor }), limit: 50 })
  if (requestId !== ctx.artifactRequestId || ctx.state.drawerTaskId !== taskId || ctx.disposed) return
  if (!result.ok) {
    console.warn('[athena-client] taskArtifactsList rejected', result.error.code)
    ctx.patch({ artifactsLoading: false, error: 'load' })
    return
  }
  const existing = cursor === undefined ? [] : ctx.state.artifacts
  const merged = [...existing]
  for (const item of result.value.items) {
    if (!merged.some(row => row.artifactId === item.artifactId && row.versionId === item.versionId)) merged.push(item)
  }
  ctx.patch({ artifacts: merged, artifactCursor: result.value.nextCursor, artifactsLoading: false })
}

/** Read artifact projections for the tasks linked to a Library work/goal target. */
export async function loadRelationArtifacts(ctx: Access, taskIds: readonly string[]): Promise<void> {
  const requestId = ++ctx.relationArtifactRequestId
  const ids = [...new Set(taskIds)]
  ctx.patch({ relationArtifacts: [], relationArtifactsLoading: ids.length > 0 })
  if (ids.length === 0) return
  try {
    const groups = await Promise.all(ids.map(async (taskId) => {
      const items: AthenaArtifactValue[] = []
      let cursor: string | undefined
      do {
        const result = await ctx.remote.taskArtifactsList({ taskId, ...(cursor === undefined ? {} : { cursor }), limit: 50 })
        if (!result.ok) throw new Error(result.error.code)
        items.push(...result.value.items)
        cursor = result.value.nextCursor
      } while (cursor !== undefined)
      return items
    }))
    if (requestId !== ctx.relationArtifactRequestId || ctx.disposed) return
    const merged = groups.flat()
    const deduplicated = merged.filter((item, index) => merged.findIndex(candidate =>
      candidate.artifactId === item.artifactId && candidate.versionId === item.versionId) === index)
    ctx.patch({ relationArtifacts: deduplicated, relationArtifactsLoading: false })
  } catch (error: unknown) {
    if (requestId !== ctx.relationArtifactRequestId || ctx.disposed) return
    console.warn('[athena-client] related artifacts query failed', error)
    ctx.patch({ relationArtifacts: [], relationArtifactsLoading: false, error: 'load' })
  }
}

/** Read all historical artifact versions from the generated paged Remote. */
export async function loadArtifactVersions(ctx: Access, artifactId: string): Promise<readonly AthenaArtifactVersionValue[]> {
  const cached = ctx.state.artifactVersionsById[artifactId]
  if (cached !== undefined) return cached
  const versions: AthenaArtifactVersionValue[] = []
  let cursor: string | undefined
  do {
    const result = await ctx.remote.artifactVersionsGet({ artifactId, ...(cursor === undefined ? {} : { cursor }), limit: 50 })
    if (!result.ok) {
      console.warn('[athena-client] artifactVersionsGet rejected', result.error.code)
      return []
    }
    versions.push(...result.value.items)
    cursor = result.value.nextCursor
  } while (cursor !== undefined)
  ctx.patch({ artifactVersionsById: { ...ctx.state.artifactVersionsById, [artifactId]: versions } })
  return versions
}

/** Batch-read artifact associations for durable assistant message sequences. */
export async function loadMessageArtifacts(ctx: Access, request: AthenaMessageArtifactsBatchGetRequest): Promise<void> {
  const requestId = ++ctx.messageArtifactRequestId
  if (ctx.messageArtifactsSessionId !== request.sessionId) {
    ctx.messageArtifactsSessionId = request.sessionId
    ctx.patch({ messageArtifacts: {} })
  }
  const result = await ctx.remote.messageArtifactsBatchGet(request)
  if (requestId !== ctx.messageArtifactRequestId || ctx.disposed) return
  if (!result.ok) {
    console.warn('[athena-client] messageArtifactsBatchGet rejected', result.error.code)
    return
  }
  const entries: Record<string, readonly AthenaArtifactValue[]> = {}
  for (const item of result.value.items) entries[String(item.messageSeq)] = item.artifacts
  ctx.patch({ messageArtifacts: { ...ctx.state.messageArtifacts, ...entries } })
}
