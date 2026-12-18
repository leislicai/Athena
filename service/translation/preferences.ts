/** Only the first pilot's presentation preferences have a scope we can verify. */
type Memory = { state: string; saveOrigin: string; content: string; category: string }
const clean = (text: string) => text.trim().replace(/[。！!]$/u, '').replace(/^(?:请)?记住[，,：:\s]+/u, '')
const weekly = /^(?:以后|今后|每次)?(?:给(领导|评委|团队)的?)?(项目)?周报(?:中|里|时)?[，,\s]*(?:开头)?(?:先讲|先说|先列|先写|先给|优先说明)(?:本周)?(结论|方法|阻碍|风险|进展|问题|成果|计划|重点|困难)$/u
const once = /这次|本次|仅此|只在这|临时|这回|破例|不要沿用|别用上次|忽略偏好/u

export function savedPreference(text: string): string | undefined {
  if (text.length > 160 || !/^(?:请)?记住[，,：:\s]/u.test(text.trim())) return
  const content = clean(text)
  if (weekly.test(content)) return content
}

export function preferenceAllowed(text: string, args: unknown): boolean {
  if (!args || typeof args !== 'object' || !('content' in args) || typeof args.content !== 'string') return false
  const expected = savedPreference(text)
  return !!expected && clean(args.content) === expected
}

export function relevantPreferences<T extends Memory>(rows: readonly T[], current: string, task = ''): T[] {
  if (once.test(current) || /先讲|先说|先列|先写|先给|先做|改为|改成|开头|不按|不再|别按|取消|不用/u.test(current)) return []
  // Do not borrow the audience from an old task when the new turn changes it.
  if (/摄影|照片|界面|视觉设计|交互设计|写代码|另一个话题|不写周报|不是周报|不要写周报/u.test(current)) return []
  const isFollowup = /^(?:请|好[的]?，?)?(?:继续|继续写|按上次的|按惯例|照旧|照常|先来一版|开始吧|往下写)[。！!]?$/u.test(current.trim())
  if (current && !current.includes('周报') && !isFollowup) return []
  const topic = current.includes('周报') ? current : task
  if (!topic.includes('周报')) return []
  const audiences = [...new Set((current.includes('周报') ? current : task).match(/领导|评委|团队/gu) ?? [])]
  if (audiences.length > 1 || /别给|不给|不要给|不发给|不是给/u.test(current)) return []
  const matches = rows.flatMap(row => {
    if (row.state !== 'active' || !['explicit','confirmed'].includes(row.saveOrigin)
        || !['habit','preference'].includes(row.category)) return []
    const scope = weekly.exec(clean(row.content))
    if (!scope || (scope[1] && scope[1] !== audiences[0]) || (scope[2] && !topic.includes('项目周报'))) return []
    return [{ row, specificity:Number(!!scope[1]) + Number(!!scope[2]) }]
  })
  const specificity = matches.reduce((max, row) => Math.max(row.specificity, max), -1)
  const best = matches.filter(m => m.specificity === specificity)
  // Two equally specific rules can conflict. Leave the ordering to the current request.
  return best.length === 1 ? [best[0]!.row] : []
}
