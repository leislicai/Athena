import type { Readback } from './readback.ts'

/** Result checks run on host-observed evidence. There is no automatic user acceptance. */
export type SlideManifest = Readonly<{ pages: number; hidden: number[]; first: string; second: string; images?: readonly number[]; slides?: readonly string[] }>
export type Check = { ok: boolean; summary: string; evidence?: Readback; hold?: boolean }

export function deckCheck(actual: SlideManifest, requested: {
  pages?: number; lockFirst: boolean; original?: SlideManifest
}): Check {
  const issues: string[] = []
  if (requested.pages !== undefined && actual.pages !== requested.pages) issues.push('要求 ' + requested.pages + ' 页，实际 ' + actual.pages + ' 页')
  if (requested.lockFirst && (!requested.original || actual.first !== requested.original.first)) {
    issues.push(requested.original ? '第一页的对象或引用内容已改变' : '缺少唯一可核对的原稿，无法判断第一页是否保留')
  }
  if (issues.length) return { ok: false, summary: issues.join('。') + '。已保留草稿。' }
  // Visibility is an observation, not a prohibition on hidden slides.
  const visibility = actual.hidden.length > 8 ? '其中 ' + actual.hidden.length + ' 页被隐藏。'
    : actual.hidden.length ? '第 ' + actual.hidden.join('、') + ' 页被隐藏。' : '均未隐藏。'
  return { ok: true, summary: '已回读 ' + actual.pages + ' 页，' + visibility
    + (requested.lockFirst ? '第一页的对象与直接引用一致，视觉效果待核对。' : '') }
}
