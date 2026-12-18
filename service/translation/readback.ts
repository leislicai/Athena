import type { Condition } from '../../contracts/translation.ts'
import type { Check } from './assessment.ts'

/** No model text, draft contents or filenames are persisted in these observations. */
export type Finding = Readonly<{
  requirementId: string
  outcome: 'matched' | 'violated' | 'manual'
  location?: number
}>
export type Readback = Readonly<{
  artifactId: string
  versionId: string
  unit: 'line' | 'slide'
  findings: readonly Finding[]
}>

export function checkReadback(
  source: Omit<Readback, 'findings'>, units: readonly string[], items: readonly Condition[],
): Check {
  const findings: Finding[] = []
  const issues: string[] = []
  const verified: string[] = []
  const where = (index: number) => '第 ' + String(index + 1) + (source.unit === 'line' ? ' 行' : ' 页')
  if (!units.some(text => text.trim())) issues.push('没有可核对的正文')
  for (const item of items) {
    if (item.test === 'review') {
      findings.push({requirementId:item.id, outcome:'manual'})
      continue
    }
    let index = units.findIndex(text => text.includes(item.term))
    // Check soft wraps inside a single paragraph, never combine separate slides or blank-line blocks.
    if (item.test==='absent' && index<0) {
      if (source.unit==='slide') index=units.findIndex(s=>s.split(/\n\s*\n/u).some(p=>p.replace(/\r?\n/gu,'').includes(item.term)))
      else {
        let carry=''
        for (const [line,t] of units.entries()) {
          if (!t.trim() || /^(?:#|[-*]\s)/u.test(t)) carry=''
          if ((carry+t).includes(item.term)) { index=line;break }
          carry=t.trim() ? (carry+t).slice(-item.term.length) : ''
        }
      }
    }
    const ok = item.test === 'contains' ? index >= 0 : index < 0
    findings.push({ requirementId:item.id, outcome:ok ? 'matched' : 'violated', ...(index >= 0 ? {location:index + 1} : {}) })
    if (item.test === 'contains') {
      if (ok) verified.push('「' + item.term + '」在' + where(index))
      else issues.push('缺少「' + item.term + '」')
    } else if (!ok) issues.push(where(index) + '出现了要求避开的字样')
  }
  const evidence = { ...source, findings }
  const remaining = (list: string[]) => list.slice(0,3).map(line=>line.length > 140 ? line.slice(0,137)+'…' : line).join('，')
    + (list.length > 3 ? '，另有 ' + String(list.length-3) + ' 项' : '')
  if (issues.length) return { ok:false, evidence, summary:remaining(issues) + '。已保留草稿。' }
  const manual = findings.filter(f=>f.outcome === 'manual').length
  const excluded = items.filter(c=>c.test === 'absent').length
  return { ok:true, evidence, summary:[
    source.unit === 'line' ? '已核对文件原文。' : '已核对幻灯片文字。',
    verified.length ? remaining(verified) + '。' : '',
    excluded ? '未找到要求避开的 ' + String(excluded) + ' 处字样。' : '',
    manual ? '另有 ' + String(manual) + ' 项要求需要人工判断。' : '',
    '内容是否准确仍需你确认。',
  ].join('') }
}

/** Applied to the actual draft, before presenting it. No tool call or permission follows a repair. */
export function reviewDraft(text: string, items: readonly Condition[]): string | undefined {
  if (items.some(c=>c.test === 'absent' && text.split(/\n\s*\n/u).some(p=>p.replace(/\r?\n/gu,'').includes(c.term)))) return '这版还有你要求避开的字样，暂不采用。'
  if (items.some(c=>c.test === 'contains' && !text.includes(c.term))) return '这版漏掉了你要求原样保留的内容，暂不采用。'
  if (!text.trim()) return '没有拿到可以核对的草稿。'
}
