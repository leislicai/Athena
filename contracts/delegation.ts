/** Small versioned record stored as tool/result metadata, separate from the final reply. */
export const delegationTool = 'athena_delegate'
export const roles = ['facts', 'risks', 'actions', 'options', 'draft', 'review'] as const
export const outcomes = ['ok', 'timeout', 'capacity', 'failed', 'cancelled', 'limit', 'unavailable', 'cleanup'] as const
export const batchStates = ['returned', 'invalid', 'unavailable', 'denied'] as const
export const maxAgents = 3
export const maxAnswerLength = 4000

export type AgentRole = typeof roles[number]
export type AgentOutcome = typeof outcomes[number]
export type AgentFinding = {
  role: AgentRole
  outcome: AgentOutcome
  elapsedMs: number
  tokens?: number
  text?: string
}
export type AgentBatch = {
  state: typeof batchStates[number]
  elapsedMs: number
  items: AgentFinding[]
}

function count(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
}
function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

/** Only display a complete, correlated host report. Do not infer success from a model's text. */
export function readAgentBatch(meta: unknown): AgentBatch | undefined {
  if (!record(meta) || !record(meta.athenaDelegation)) return
  const report = meta.athenaDelegation
  const state = batchStates.find(item => item === report.state)
  if (report.version !== 1 || !state || !count(report.elapsedMs) || !Array.isArray(report.items)) return
  if (state === 'returned' ? report.items.length < 2 || report.items.length > maxAgents : report.items.length !== 0) return
  const items: AgentFinding[] = []
  for (const value of report.items) {
    if (!record(value) || !count(value.elapsedMs) || (value.tokens !== undefined && !count(value.tokens))) return
    const role = roles.find(item => item === value.role)
    const outcome = outcomes.find(item => item === value.outcome)
    if (!role || !outcome) return
    const text = value.text
    if (outcome === 'ok' ? typeof text !== 'string' || !text.trim() || text.length > maxAnswerLength : text !== undefined) return
    items.push({role, outcome, elapsedMs: value.elapsedMs,
      ...(typeof text === 'string' ? {text} : {}), ...(value.tokens === undefined ? {} : {tokens:value.tokens})})
  }
  return {state, elapsedMs: report.elapsedMs, items}
}
