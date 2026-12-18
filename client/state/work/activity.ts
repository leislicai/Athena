import type { AthenaActivityItem, AthenaActivityListRequest } from '@athena/contracts'
import type { WorkStoreAccess } from '../work.ts'

type Access = Pick<WorkStoreAccess, 'activityRequestId' | 'disposed' | 'patch' | 'remote' | 'state' | 'uniqueActivities'>

/** Read the latest activity page or an older page. */
export async function loadActivity(ctx: Access, older = false): Promise<void> {
  const beforeSeq = older ? ctx.state.activityBeforeSeq : undefined
  if (older && beforeSeq === undefined) return
  const requestId = ++ctx.activityRequestId
  ctx.patch({ activityLoading: true, activityError: null })
  try {
    let request: AthenaActivityListRequest = {}
    if (older) {
      const cursor = ctx.state.activityBeforeSeq
      if (cursor === undefined) return
      request = { beforeSeq: cursor }
    }
    const result = await ctx.remote.activityList(request)
    if (requestId !== ctx.activityRequestId || ctx.disposed) return
    if (!result.ok) {
      console.warn('[athena-client] activityList rejected', result.error.code)
      ctx.patch({ activityError: older ? 'older' : 'latest' })
      return
    }
    const existing = ctx.state.activities ?? []
    const merged = ctx.uniqueActivities([...existing, ...result.value.items])
    const nextBeforeSeq = result.value.nextBeforeSeq
    const currentBeforeSeq = ctx.state.activityBeforeSeq
    const currentActivities = ctx.state.activities
    const nextAfterSeq = result.value.nextAfterSeq
    ctx.patch({
      activities: merged,
      activityBeforeSeq: older
        ? nextBeforeSeq
        : currentActivities !== null && currentBeforeSeq === undefined
          ? undefined
          : nextBeforeSeq === undefined
            ? currentBeforeSeq
            : currentBeforeSeq === undefined ? nextBeforeSeq : Math.min(currentBeforeSeq, nextBeforeSeq),
      ...nextAfterSeq === undefined ? {} : { activityAfterSeq: Math.max(ctx.state.activityAfterSeq ?? nextAfterSeq, nextAfterSeq) },
      activityError: null,
    })
  } catch (error: unknown) {
    if (requestId !== ctx.activityRequestId || ctx.disposed) return
    console.warn('[athena-client] activityList failed', error)
    ctx.patch({ activityError: older ? 'older' : 'latest' })
  } finally {
    if (!ctx.disposed && requestId === ctx.activityRequestId) ctx.patch({ activityLoading: false })
  }
}

/** Fetch new activity after the stored high-water mark without moving the history cursor. */
export async function loadNewActivity(ctx: Access): Promise<void> {
  const afterSeq = ctx.state.activityAfterSeq
  if (afterSeq === undefined) return
  try {
    const result = await ctx.remote.activityList({ afterSeq })
    if (ctx.disposed) return
    if (!result.ok) {
      console.warn('[athena-client] activityList increment rejected', result.error.code)
      return
    }
    const items = ctx.uniqueActivities([...(ctx.state.activities ?? []), ...result.value.items])
    const nextAfterSeq = result.value.nextAfterSeq
    ctx.patch({
      activities: items,
      ...nextAfterSeq === undefined ? {} : { activityAfterSeq: Math.max(ctx.state.activityAfterSeq ?? afterSeq, nextAfterSeq) },
    })
  } catch (error: unknown) {
    if (ctx.disposed) return
    console.warn('[athena-client] activityList increment failed', error)
  }
}

/** @param items - activity rows to merge. @returns sequence-deduplicated ascending rows. */
export function uniqueActivities(_ctx: Access, items: readonly AthenaActivityItem[]): AthenaActivityItem[] {
  return [...new Map(items.map(item => [item.seq, item])).values()].sort((left, right) => left.seq - right.seq)
}
