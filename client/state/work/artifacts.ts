import type { RemoteResult } from '@athena/platform/typert-protocol'
import type { AthenaArtifactValue, AthenaArtifactVersionValue, AthenaMessageArtifactsBatchGetRequest } from '@athena/contracts'
import type { WorkStoreAccess } from '../work.ts'
import { readRemote } from '../read-remote.ts'

type Access = Pick<WorkStoreAccess, 'artifactRequestId' | 'disposed' | 'messageArtifactRequestId' | 'patch' | 'relationArtifactRequestId' | 'remote' | 'state'>

type Page<T> = { items: readonly T[]; nextCursor?: string }
type Position = { cursor?: string; limit: number }
const versionKey = (item: Pick<AthenaArtifactValue, 'artifactId' | 'versionId'>) =>
  JSON.stringify([item.artifactId, item.versionId])

/** Stop on a superseded view or a broken page. Never publish a partial version history. */
async function readPages<T extends AthenaArtifactVersionValue>(
  read: (position: Position) => Promise<RemoteResult<Page<T>>>,
  current: () => boolean,
  belongs: (item: T) => boolean,
  options: { cursor?: string; previous?: readonly T[]; enough?: (items: ReadonlyMap<string, T>) => boolean } = {},
) {
  const rows = new Map(options.previous?.map(item => [versionKey(item), item]))
  const seen = new Set<string>()
  let cursor = options.cursor
  do {
    if (!current()) return null
    if (cursor !== undefined) seen.add(cursor)
    const request = { limit: 50, ...(cursor === undefined ? {} : { cursor }) }
    const result = await readRemote(() => read(request))
    if (!current() || !result.ok) return null
    const { items, nextCursor } = result.value
    if (items.some(item => !belongs(item))) return null
    if (nextCursor !== undefined && (!items.length || !nextCursor || seen.has(nextCursor))) return null
    for (const item of items) rows.set(versionKey(item), item)
    cursor = nextCursor
  } while (cursor !== undefined && !options.enough?.(rows))
  return { rows: [...rows.values()], cursor }
}

/** Keep expanded pages on refresh and fetch an off-page submitted file before declaring it missing. */
export async function loadTaskArtifacts(ctx: Access, taskId = ctx.state.drawerTaskId, cursor?: string): Promise<void> {
  if (taskId === null || ctx.state.drawerTaskId !== taskId || ctx.disposed) return
  if (cursor !== undefined && (ctx.state.artifactCursor !== cursor || ctx.state.artifactsLoading)) return
  const requestId = ++ctx.artifactRequestId
  const current = () => requestId === ctx.artifactRequestId && ctx.state.drawerTaskId === taskId && !ctx.disposed
  const { detail, artifacts } = ctx.state
  const review = detail?.status === 'awaiting_confirm' ? detail.results.at(-1) : undefined
  const pins = review?.report.artifactVersions?.map(versionKey) ?? []
  ctx.patch({ artifactsLoading: true })
  const page = await readPages(
    position => ctx.remote.taskArtifactsList({ taskId, ...position }),
    current, item => item.taskId === taskId,
    cursor !== undefined ? { cursor, previous: artifacts, enough: () => true }
      : { enough: rows => rows.size >= artifacts.length && pins.every(key => rows.get(key)?.executionId === review?.executionId) },
  )
  if (!current()) return
  if (!page) { ctx.patch({ artifactsLoading: false, error: 'load' }); return }
  ctx.patch({ artifacts: page.rows, artifactCursor: page.cursor, artifactsLoading: false })
}

/** Limit in-flight queries for goals with many tasks. Stop subsequent reads on navigation. */
export async function loadRelationArtifacts(ctx: Access, taskIds: readonly string[]): Promise<void> {
  const requestId = ++ctx.relationArtifactRequestId
  const current = () => requestId === ctx.relationArtifactRequestId && !ctx.disposed
  const ids = [...new Set(taskIds)]
  if (!ids.length && !ctx.state.relationArtifactsLoading && !ctx.state.relationArtifacts.length) return
  ctx.patch({ relationArtifacts: [], relationArtifactsLoading: ids.length > 0 })
  if (ids.length === 0) return
  const merged = new Map<string, AthenaArtifactValue>()
  const batchSize = 4
  for (let i = 0; i < ids.length; i += batchSize) {
    const pages = await Promise.all(ids.slice(i, i + batchSize).map(taskId => readPages(
      position => ctx.remote.taskArtifactsList({ taskId, ...position }), current, item => item.taskId === taskId,
    )))
    if (!current()) return
    for (const page of pages) {
      if (!page) { ctx.patch({ relationArtifactsLoading: false, error: 'load' }); return }
      for (const item of page.rows) merged.set(versionKey(item), item)
    }
  }
  ctx.patch({ relationArtifacts: [...merged.values()], relationArtifactsLoading: false })
}

/** Read all historical artifact versions from the generated paged Remote. */
export async function loadArtifactVersions(ctx: Access, artifactId: string): Promise<readonly AthenaArtifactVersionValue[]> {
  const cached = ctx.state.artifactVersionsById[artifactId]
  if (cached !== undefined) return cached
  const revision = ctx.state.artifactRevision
  const current = () => !ctx.disposed && ctx.state.artifactRevision === revision
  const page = await readPages(position => ctx.remote.artifactVersionsGet({ artifactId, ...position }),
    current, item => item.artifactId === artifactId)
  if (!current() || !page) return []
  ctx.patch({ artifactVersionsById: { ...ctx.state.artifactVersionsById, [artifactId]: page.rows } })
  return page.rows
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
