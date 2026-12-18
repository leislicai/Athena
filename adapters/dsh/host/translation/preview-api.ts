import type { AthenaSummaryReviewRequest, AthenaSummaryReviewValue } from '../../../../contracts/types.ts'
import { postPreview, previewFiles, type SummaryHost } from '../work/main-summary.ts'

/** The Remote boundary uses the current desktop identity and a side-chat key, never a caller-supplied destination. */
export async function summaryReview(host: SummaryHost, request: AthenaSummaryReviewRequest): Promise<AthenaSummaryReviewValue> {
  const { store, currentMain } = host
  const main = currentMain()
  const side = main && store.sideSession(main, request.sideChatId)
  if (!side || !main || side !== request.sessionId || side === main || store.isDeletedChat(side)) return {}
  const book = store.translation.reviews
  let row = book.current(side)
  if (!row || row.destinationId !== main) return {}
  const enabled = process.env.ATHENA_TRANSLATION_REVIEW === '1'
  if (request.action !== 'read') {
    if (!request.token || !request.id || !request.revision) throw new Error('需要重新核对版本。')
    const stamp = { token: request.token, id: request.id, revision: request.revision }
    if (request.action === 'cancel') row = book.stop(side, main, stamp)
    else if (request.action === 'save' && enabled && typeof request.body === 'string' && request.versionIds) {
      row = book.edit(side, main, stamp, request.body, request.versionIds, new Set(previewFiles(store, row).keys()))
    } else if (request.action === 'check' || (enabled && request.action === 'send')) {
      if (request.body !== undefined || request.versionIds !== undefined) throw new Error('请先保存修改。')
      row = await postPreview(host, side, stamp, request.action === 'check', AbortSignal.timeout(15000),
        () => currentMain() === main && store.sideSession(main, request.sideChatId) === side)
    } else throw new Error('当前不能执行该操作。')
  }
  if (store.isDeletedChat(side) || main !== currentMain()) return {}
  const files = row.status === 'draft' && enabled ? [...previewFiles(store, row).values()].map(file => ({
    id: file.version_id, name: file.name, version: file.version_number,
  })) : []
  return { preview: { id: row.id, token: row.token, revision: row.revision, status: row.status, expires: row.expires,
    stopRequested: row.stopRequested, textOnly: row.scope === 'text-only', body: row.body, versionIds: [...row.versionIds], files } }
}
