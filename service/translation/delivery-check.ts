import type { DeliveryIntent, DeliveryRule } from '../../contracts/translation.ts'
import { reviseDelivery, type DeliveryInput } from './delivery.ts'

export type DeliveryCandidate = {
  body: string
  proposal?: Parameters<typeof reviseDelivery>[1]
}

function segmentedLength(text: string, granularity: 'grapheme'|'sentence', limit: number) {
  let count = 0
  for (const part of new Intl.Segmenter(undefined,{granularity}).segment(text)) {
    if ((granularity === 'grapheme' || part.segment.trim()) && ++count > limit) break
  }
  return count
}

/** No inference from natural language. All checks operate on the actual body without rewriting it. */
function violation(body: string, rule: DeliveryRule): string | undefined {
  switch (rule.test) {
    case 'maxLines':
      if (body.split(/\r\n|[\r\n\u2028\u2029]/u).length > rule.limit) return '超过 '+rule.limit+' 行'
      break
    case 'maxParagraphs':
      if (body.trim().split(/\n(?:[ \t\r]*\n)+/u).length > rule.limit) return '超过 '+rule.limit+' 段'
      break
    case 'maxCharacters':
      if (segmentedLength(body,'grapheme',rule.limit) > rule.limit) return '超过 '+rule.limit+' 个字符'
      break
    case 'maxSentences':
      if (segmentedLength(body,'sentence',rule.limit) > rule.limit) return '超过 '+rule.limit+' 句'
      break
    case 'json':
      try { JSON.parse(body) } catch { return '正文无法按 JSON 解析' }
      break
    case 'contains':
      if (!body.includes(rule.literal)) return '缺少指定原文'
      break
    case 'excludes':
      if (body.includes(rule.literal)) return '含有明确排除的原文'
      break
    case 'meaning':
      // The model owns this judgement. Do not claim an independent semantic or factual check.
      break
  }
}

export function checkBody(body: string, intent: DeliveryIntent): string | undefined {
  if (!body.trim()) return '正文为空'
  for (const rule of intent.rules) {
    const error = violation(body, rule)
    if (error) return rule.id+' · '+error
  }
}

/** The first grounded set of requirements stays fixed during the single correction. */
export class DeliveryCheck {
  intent: DeliveryIntent | undefined
  retried = false

  assess(input: DeliveryInput, candidate: DeliveryCandidate): { retry?: string; issue?: string } {
    let issue: string | undefined
    if (!candidate.proposal) issue = '未通过交付工具提交正文'
    else if (!this.intent) {
      const result = reviseDelivery(input,candidate.proposal)
      if ('error' in result) issue = result.error
      else this.intent = result.intent
    }
    if (!issue && this.intent) issue = checkBody(candidate.body,this.intent)
    if (!issue) return {}
    if (this.retried) return {issue}
    this.retried = true
    return {retry:issue}
  }
}
