import type { AthenaArtifactValue, AthenaArtifactVersionValue, AthenaMessageArtifactsBatchGetRequest } from '@athena/contracts'
import type { WorkStoreAccess } from '../work.ts'
import { readRemote } from '../read-remote.ts'

type Access = Pick<WorkStoreAccess, 'artifactRequestId' | 'disposed' | 'messageArtifactRequestId' | 'patch' | 'relationArtifactRequestId' | 'remote' | 'state'>

/** Read the Host artifact page for the open task. */
export async function loadTaskArtifacts(ctx: Access, taskId = ctx.state.drawerTaskId, cursor?: string): Promise<void> {
  if (taskId === null || ctx.state.drawerTaskId !== taskId || ctx.disposed) return
  if (cursor !== undefined && (ctx.state.artifactCursor !== cursor || ctx.state.artifactsLoading)) return
  const requestId = ++ctx.artifactRequestId
  ctx.patch({ artifactsLoading: true })
  const result = await readRemote(() => ctx.remote.taskArtifactsList({ taskId, ...(cursor === undefined ? {} : { cursor }), limit: 50 }))
  if (requestId !== ctx.artifactRequestId || ctx.state.drawerTaskId !== taskId || ctx.disposed) return
  if (!result.ok || result.value.items.some(file => file.taskId !== taskId)
    || (cursor !== undefined && result.value.nextCursor === cursor)) {
    console.warn('[athena-client] taskArtifactsList rejected', result.ok ? 'page-mismatch' : result.error.code)
    ctx.patch({ artifactsLoading: false, error: 'load' })
    return
  }
  const existing = cursor === undefined ? [] : ctx.state.artifacts
  const merged = uniqueVersions([...existing, ...result.value.items])
  ctx.patch({ artifacts: merged, artifactCursor: result.value.nextCursor, artifactsLoading: false })
}

function uniqueVersions(items: AthenaArtifactValue[]) {
  const seen = new Set<string>()
  return items.filter(item => {
    const key = JSON.stringify([item.artifactId, item.versionId])
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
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
    ctx.patch({ relationArtifacts: uniqueVersions(groups.flat()), relationArtifactsLoading: false })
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

/** The Host accepts at most 200 sequences. Commit the window only if it still belongs to this view. */
export async function loadMessageArtifacts(ctx: Access, request: AthenaMessageArtifactsBatchGetRequest): Promise<void> {
  const requestId = ++ctx.messageArtifactRequestId
  const { sessionId } = request
  if (ctx.state.messageArtifactsSessionId !== sessionId) ctx.patch({ messageArtifactsSessionId: sessionId, messageArtifacts: {} })
  const current = () => requestId === ctx.messageArtifactRequestId && !ctx.disposed && ctx.state.messageArtifactsSessionId === sessionId
  const seqs = [...new Set(request.messageSeqs)].filter(seq => Number.isSafeInteger(seq) && seq >= 0)
  const entries: Record<string, readonly AthenaArtifactValue[]> = {}
  try {
    for (let end = seqs.length; end > 0; end -= 200) {
      if (!current()) return
      const messageSeqs = seqs.slice(Math.max(0, end - 200), end)
      const result = await ctx.remote.messageArtifactsBatchGet({ sessionId, messageSeqs })
      if (!current()) return
      if (!result.ok) {
        console.warn('[athena-client] messageArtifactsBatchGet rejected', result.error.code)
        return
      }
      const rows = new Map(result.value.items.map(item => [item.messageSeq, item.artifacts]))
      for (const seq of messageSeqs) {
        entries[seq] = (rows.get(seq) ?? []).filter(file => file.messageSeq === undefined || file.messageSeq === seq)
      }
    }
    if (current()) ctx.patch({ messageArtifacts: { ...ctx.state.messageArtifacts, ...entries } })
  } catch {
    if (current()) console.warn('[athena-client] messageArtifactsBatchGet unavailable')
  }
}
