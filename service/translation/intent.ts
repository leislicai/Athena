import type { Scope } from '../../contracts/translation.ts'

/** Exact, complete user commands are the only text shortcuts for delivery.
 * Other phrasing can still create a preview, which needs a real confirmation. */
export function recognizeSummary(text:string):Scope|undefined {
  const command=text.trim().replace(/[。！!]$/u,'').trim()
  if (['汇总到主聊，只发文字','只发文字汇总到主聊','汇总到主聊，只发文字就好','汇总到主聊，不带附件','/summary text'].includes(command))return 'text-only'
  if (['汇总到主聊','发到主聊','请汇总到主聊','把这段对话汇总到主聊','/summary'].includes(command))return 'summary'
}
