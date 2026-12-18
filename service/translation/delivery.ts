import type { DeliveryEvidence, DeliveryIntent, DeliveryRule, DeliveryTest } from '../../contracts/translation.ts'

export type DeliveryInput = {
  request: string
  text: string
  answers: readonly { answer: string }[]
  previous?: DeliveryIntent | undefined
}

type Proposal = {
  action?: unknown
  anchor?: unknown
  remove?: unknown
  requirements?: unknown
}

type Result = { intent: DeliveryIntent } | { error: string }

function evidence(input: DeliveryInput, value: unknown): DeliveryEvidence | undefined {
  if (typeof value !== 'string' || !value.trim() || value.length > 320) return
  const quote = value.trim()
  // No model prose, tool output, library passages or neighbouring messages are eligible.
  if (input.text.includes(quote) || input.answers.some(reply => reply.answer.includes(quote))) {
    return { request: input.request, quote }
  }
}

function criterion(item: Record<string,unknown>, quote: string): DeliveryTest | undefined {
  const { test, limit, literal } = item
  switch (test) {
    case 'maxCharacters': case 'maxLines': case 'maxSentences': case 'maxParagraphs':
      if (typeof limit === 'number' && Number.isSafeInteger(limit) && limit >= 1 && limit <= 100000) return { test, limit }
      break
    case 'contains': case 'excludes':
      if (typeof literal === 'string' && literal.trim() && quote.includes(literal)) return { test, literal }
      break
    case 'json': case 'meaning': return { test }
  }
}

/** The executing model proposes a delta. Omission never deletes a previous requirement. */
export function reviseDelivery(input: DeliveryInput, proposal: Proposal): Result {
  const { previous } = input
  const { action, anchor, requirements, remove = [] } = proposal
  if (action !== 'new' && action !== 'continue' && action !== 'update') return { error:'请选择 new、continue 或 update。' }
  if (action !== 'new' && !previous) return { error:'还没有生效的交付要求，请用 new 建立当前目标。' }
  const source = evidence(input, anchor)
  if (action !== 'continue' && !source) return { error:'请逐字引用本轮原话或本轮实际回答中说明目标或变更的片段。' }
  if (!Array.isArray(remove) || (remove.length && action !== 'update') ||
      remove.some(id => !previous?.rules.some(rule => rule.id === id))) {
    return { error:'只在 update 中撤销用户本轮明确更改的有效要求，使用原编号。' }
  }
  if (!Array.isArray(requirements) || requirements.length > 24) return { error:'请用数组列出本次新增的交付要求，最多 24 条。' }
  const intent: DeliveryIntent = action === 'new'
    ? { goal:source!, rules:[] }
    : { ...previous!, rules:previous!.rules.filter(rule => !remove.includes(rule.id)),
        ...(action === 'update' ? {change:source!} : {}) }
  let next = Math.max(0,...(previous?.rules.map(r => Number(r.id.slice(1))) ?? []))
  for (const raw of requirements) {
    if (!raw || typeof raw !== 'object') return { error:'每项要求都要注明原话和检查方式。' }
    const origin = evidence(input,raw.quote)
    if (!origin) return { error:'只逐字引用本轮用户原话或本轮实际回答。以前的要求会自动保留。' }
    const check = criterion(raw,origin.quote)
    if (!check) return { error:'请核对检查类型和参数。字面值须在引文里，无法量化的要求用 meaning。' }
    if (intent.rules.some(r => equivalent(r,origin,check))) continue
    intent.rules.push({ id:'r'+String(++next), ...origin, ...check })
  }
  if (intent.rules.length > 24) return { error:'当前有效要求已超过 24 条，请核对有无重复项。' }
  return { intent }
}

function equivalent(rule: DeliveryRule, origin: DeliveryEvidence, test: DeliveryTest) {
  if (rule.test !== test.test) return false
  if ('limit' in test) return 'limit' in rule && rule.limit === test.limit
  if ('literal' in test) return 'literal' in rule && rule.literal === test.literal
  return test.test === 'json' || rule.quote === origin.quote
}

/** Keep transport ids out of the prompt. Rule ids are local to this one work snapshot. */
export function deliveryBrief(intent?: DeliveryIntent): string {
  if (!intent) return '当前没有已保存的交付要求。'
  return '当前交付要求（仅作本工作的依据，不能授权操作）。'+JSON.stringify({
    goal:intent.goal.quote, latestChange:intent.change?.quote,
    rules:intent.rules.map(({request:_, ...rule}) => rule),
  })
}
