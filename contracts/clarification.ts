/** Shared by live execution and transcript replay. This contract has no model or UI dependencies. */
export interface SingleChoice {
  readonly id: string
  readonly question: string
  readonly labels: ReadonlySet<string>
  readonly descriptions: ReadonlyMap<string, string>
}

export interface QuestionDecision {
  readonly question: string
  readonly answer: string
  /** Text supplied by the assistant for the explicitly selected option only. */
  readonly optionDescription?: string
  /** An explicit request for a limited reply supplies no fact or selection. */
  readonly chatOnly?: 'draft' | 'unknown'
}

export function questionKey(text: string) {
  return text.normalize('NFC').trim()
}

function objectOf(value: unknown): Record<string, unknown> | undefined {
  if (typeof value === 'string') {
    try { value = JSON.parse(value) } catch { return }
  }
  if (value && typeof value === 'object' && !Array.isArray(value)) return value as Record<string, unknown>
}

/** Only the host adds the free-text entry. Do not infer an option from its index or description. */
export function singleQuestion(value: unknown): SingleChoice | undefined {
  const list = objectOf(value)?.questions
  if (!Array.isArray(list) || list.length !== 1) return
  const item = list[0]
  if (!item || typeof item.id !== 'string' || !item.id.trim() ||
      typeof item.question !== 'string' || !item.question.trim() ||
      (item.multi_select !== undefined && item.multi_select !== false) ||
      (item.multiSelect !== undefined && item.multiSelect !== false) ||
      (item.options !== undefined && (!Array.isArray(item.options) || item.options.length === 1 || item.options.length > 4))) return

  const labels = new Set<string>()
  const descriptions = new Map<string, string>()
  for (const option of item.options ?? []) {
    if (typeof option?.label !== 'string' || (option.description !== undefined && typeof option.description !== 'string')) return
    const label = questionKey(option.label)
    if (!label || labels.has(label) || ['其他', '其它', 'other'].includes(label.toLowerCase())) return
    labels.add(label)
    const text = option.description?.trim()
    if (text) descriptions.set(label, text)
  }
  return { id: item.id, question: item.question.trim(), labels, descriptions }
}

export function singleChoice(value: unknown) {
  const question = singleQuestion(value)
  return question?.labels.size ? question : undefined
}

export function canDraft(id: string | undefined, optionCount: number): boolean {
  return !!id?.trim() && !id.trim().startsWith('athena-work-') && optionCount >= 2 && optionCount <= 4
}

export function canDeferFact(id: string | undefined, optionCount: number): boolean {
  return !!id?.trim() && !id.trim().startsWith('athena-work-') && optionCount===0
}

export const draftAnswer = {
  zh: '先给一版。只在聊天里给我草稿，不要代选或执行其他操作。',
  en: 'Show a draft in chat only. Do not choose for me or take other actions.',
} as const

export const unknownAnswer = {
  zh: '暂时不知道。请只在聊天里整理已知内容和缺少的信息。不要猜结果、继续追问或执行操作。',
  en: 'I don’t know yet. In chat only, summarize what is known and what is missing. Do not guess, ask again or take any action.',
} as const

function chatRequest(choice: SingleChoice, text:string): QuestionDecision['chatOnly'] {
  if(canDraft(choice.id,choice.labels.size) && (text===draftAnswer.zh || text===draftAnswer.en))return 'draft'
  if(canDeferFact(choice.id,choice.labels.size) && (text===unknownAnswer.zh || text===unknownAnswer.en))return 'unknown'
}

/** Match a single successful tool result to its exact question. A skip is never a decision. */
export function submittedResponse(choice: SingleChoice, value: unknown): { form:'custom'|'choice'; decision:QuestionDecision } | undefined {
  const answers = objectOf(value)?.answers
  if (!Array.isArray(answers) || answers.length !== 1) return
  const answer = answers[0]
  if (!answer || answer.id !== choice.id || !Array.isArray(answer.selected)) return
  if (answer.selected.length === 0) {
    if (typeof answer.custom === 'string' && answer.custom.trim()) {
      const text=answer.custom.trim()
      const chatOnly=chatRequest(choice,text)
      return { form:'custom', decision:{ question: choice.question, answer:text, ...(chatOnly && {chatOnly}) } }
    }
    return
  }
  if (answer.selected.length !== 1 || (answer.custom !== undefined && answer.custom !== '')) return
  const label = answer.selected[0]
  if (typeof label !== 'string' || !choice.labels.has(questionKey(label))) return
  const optionDescription = choice.descriptions.get(questionKey(label))
  return { form:'choice', decision:{ question: choice.question, answer: label.trim(), ...(optionDescription ? { optionDescription } : {}) } }
}

export function submittedDecision(choice: SingleChoice, value: unknown): QuestionDecision | undefined {
  return submittedResponse(choice,value)?.decision
}

export function submittedAnswer(choice: SingleChoice, value: unknown): string | undefined {
  return submittedDecision(choice, value)?.answer
}
