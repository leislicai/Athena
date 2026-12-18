import { createHash, randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import type { Draft, Scope } from '../../contracts/translation.ts'

export type Review = Draft & Readonly<{
  side: string
  requestId: string
  body: string
  scope: Scope
  status: 'draft' | 'cancelled' | 'pending' | 'unknown' | 'delivered'
  stopRequested: boolean
  expires: number
  token: string
}>
export type Stamp = Pick<Review, 'id' | 'revision' | 'token'>
export const digestBody = (body: string) => createHash('sha256').update(body, 'utf8').digest('hex')
export function wantsReview(text: string): Scope | undefined {
  if (text.length > 500 || /[?？“”「」\x60\n]|举例|翻译|解释|如何|怎么|提示词/u.test(text)) return
  if (!/主聊|主会话/u.test(text) || !/汇总|发|同步|投递/u.test(text)
    || !/等我确认|确认后再|先.{0,5}(?:给我看|预览|过目|看一下|审阅|审一|看一版)|先出草稿/u.test(text)) return
  // An attachment selector is opt-in. Any negative or uncertain scope forces text only.
  return /(?:带上|附上|附带|加上)(?:附件|文件|成果)/u.test(text)
    && !/不|别|仅|只|文字|正文|纯文|禁止|无须|无需/u.test(text) ? 'summary' : 'text-only'
}
export function reviewEdit(text: string): boolean {
  return text.length <= 500 && !/[?？“”「」\x60\n]/u.test(text)
    && /^(?:请|帮我|先|把|将|再|这版|这份|这段|稿子|汇总|内容|最后|第一|第二|开头|结尾|末尾|摘要|改|删|补|去掉|精简|缩短|压缩|只发文字|不要附件)/u.test(text)
    && /改|删|补|去掉|精简|缩短|压缩|只发文字|不要附件/u.test(text)
}
export function approvedRevision(text: string): number | undefined {
  const value = /^确认[，,]\s*发(?:送)?第([一二三四五六七八九十]|\d{1,4})版到主聊[。！!]?$/u.exec(text.trim())?.[1]
  return value ? Number(value) || '零一二三四五六七八九十'.indexOf(value) : undefined
}
export const wantsStop = (text: string) => /^(?:先别发了?|取消(?:投递|发送)|撤销(?:投递|发送)|不要发了|停止发送)[。！!]?$/u.test(text.trim())

/** One current preview per side. A new revision invalidates every previously issued stamp. */
export class ReviewBook {
  private readonly db: DatabaseSync
  constructor(db: DatabaseSync) { this.db = db }

  current(side: string): Review | undefined {
    const row = this.db.prepare('SELECT value FROM athena_summary_previews WHERE session_id=?').get(side)
    return row && JSON.parse(String(row.value)) as Review
  }

  private put(row: Review, previous?: Review): Review {
    const result = previous
      ? this.db.prepare('UPDATE athena_summary_previews SET value=? WHERE session_id=? AND value=?')
        .run(JSON.stringify(row), row.side, JSON.stringify(previous))
      : this.db.prepare('INSERT OR IGNORE INTO athena_summary_previews(session_id,value) VALUES(?,?)')
        .run(row.side, JSON.stringify(row))
    if (result.changes !== 1) throw new Error('草稿已变化，请重新打开核对。')
    return row
  }

  private match(side: string, main: string, stamp: Stamp): Review {
    const old = this.current(side)
    if (!old || old.side !== side || old.destinationId !== main || side === main
      || old.id !== stamp.id || old.revision !== stamp.revision || old.token !== stamp.token
      || old.bodySha256 !== digestBody(old.body)) throw new Error('草稿或目标已变化，请重新核对。')
    return old
  }

  preview(side: string, main: string, requestId: string, body: string, scope: Scope, now = Date.now()): Review {
    const old = this.current(side)
    if (!body.trim() || body.length > 12000 || side === main || (old && old.destinationId !== main)
      || old?.status === 'pending' || old?.status === 'unknown') throw new Error('无法创建新草稿。')
    if (old?.requestId === requestId) return old
    const updating = old?.status === 'draft'
    const textOnly = scope === 'text-only' || (updating && old.scope === 'text-only')
    return this.put({
      id: updating ? old.id : 'review-' + randomUUID(), side, destinationId: main, requestId,
      revision: (old?.revision ?? 0) + 1, body, bodySha256: digestBody(body),
      scope: textOnly ? 'text-only' : 'summary', versionIds: [], token: randomUUID(),
      status: 'draft', stopRequested: false, expires: now + 15 * 60_000,
    }, old)
  }

  edit(side: string, main: string, stamp: Stamp, body: string, files: readonly string[], readable: ReadonlySet<string>): Review {
    const old = this.match(side, main, stamp)
    if (old.status !== 'draft' || !body.trim() || body.length > 12000 || files.length > 128 ||
      new Set(files).size !== files.length || files.some(v => !readable.has(v)) ||
      (old.scope === 'text-only' && files.length)) throw new Error('不能保存该正文或附件版本。')
    return this.put({ ...old, revision: old.revision + 1, body, bodySha256: digestBody(body), versionIds: [...files],
      token: randomUUID(), expires: Date.now() + 15 * 60_000 }, old)
  }

  claim(side: string, main: string, stamp: Stamp, readable: ReadonlySet<string>, now = Date.now()): Review {
    const old = this.match(side, main, stamp)
    if (old.status !== 'draft' || old.expires <= now || old.stopRequested
      || (old.scope === 'text-only' && old.versionIds.length) || old.versionIds.some(v => !readable.has(v))) {
      throw new Error('确认已失效，请核对最新版本与附件。')
    }
    return this.put({ ...old, status: 'pending' }, old)
  }

  invalidate(old: Review): void {
    if (old.status === 'draft') this.put({ ...old, expires: 0, token: randomUUID() }, old)
  }

  stop(side: string, main: string, stamp: Stamp): Review {
    const old = this.match(side, main, stamp)
    return this.put({ ...old, stopRequested: true, status: old.status === 'draft' ? 'cancelled' : old.status }, old)
  }

  reconcile(side: string, main: string, stamp: Stamp, delivered: boolean): Review {
    const old = this.match(side, main, stamp)
    if (old.status !== 'pending' && old.status !== 'unknown') return old
    return this.put({ ...old, status: delivered ? 'delivered' : 'unknown' }, old)
  }
}
