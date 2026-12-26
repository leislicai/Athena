/**
 * Conversation index helpers: turn the Host's card references into lookups keyed
 * by the message identity M1 already uses (`String(event.seq)`).
 * @module @deepseek-ai/dsh-athena-client/client/state/work-cards
 */

import type {
  AthenaTaskSummary as TaskSummary,
  AthenaWorkConversationValue as WorkConversationValue,
} from '@athena/contracts'
import type { WorkState } from './work.ts'

type Records = Pick<WorkState, 'index'> & Partial<Pick<WorkState, 'messageArtifacts' | 'messageArtifactsSessionId'>>
const NO_ARTIFACTS: WorkState['messageArtifacts'] = {}

/** The conversation and its file projection can update in separate renders. */
export function recordsForConversation(records: Records, sessionId: string | null) {
  const index = records.index?.sessionId === sessionId ? records.index : null
  const matches = sessionId !== null && records.messageArtifactsSessionId === sessionId
  return {
    index,
    messageArtifactsSessionId: matches ? sessionId : null,
    messageArtifacts: matches && records.messageArtifacts ? records.messageArtifacts : NO_ARTIFACTS,
  }
}

/** One plan card reference from the conversation index. */
export type PlanCardRef = WorkConversationValue['plans'][number]
/** One result card reference from the conversation index. */
export type ResultCardRef = WorkConversationValue['results'][number]
/** One human/plugin binding from the conversation index. */
export type BindingRef = WorkConversationValue['bindings'][number]

/** Lookups the conversation page renders from. */
export interface WorkCards {
  readonly plans: ReadonlyMap<string, readonly PlanCardRef[]>
  readonly results: ReadonlyMap<string, readonly ResultCardRef[]>
  readonly bindings: ReadonlyMap<string, BindingRef>
  readonly byRequest: ReadonlyMap<string, BindingRef>
  readonly tasks: ReadonlyMap<string, TaskSummary>
}

const EMPTY: WorkCards = { plans: new Map(), results: new Map(), bindings: new Map(), byRequest: new Map(), tasks: new Map() }

/** @param messageId - optional index message identity. @param seq - durable sequence. @returns the M1 message key. */
export function messageKeyOf(messageId: string | undefined, seq: number | undefined): string | undefined {
  // M1 message identity is String(event.seq); prefer the durable sequence so a
  // history card never depends on a model message id.
  if (seq !== undefined) return String(seq)
  return messageId
}

/** @param index - Host conversation index. @returns grouped card lookups. */
export function cardsOf(index: WorkConversationValue | null): WorkCards {
  if (index === null) return EMPTY
  const plans = new Map<string, PlanCardRef[]>()
  for (const plan of index.plans) {
    const key = messageKeyOf(plan.sourceMessageId, plan.sourceUserSeq)
    if (key === undefined) continue
    const list = plans.get(key)
    if (list === undefined) plans.set(key, [plan])
    else list.push(plan)
  }
  for (const list of plans.values()) list.sort((left, right) => left.version - right.version)

  const results = new Map<string, ResultCardRef[]>()
  for (const result of index.results) {
    const key = messageKeyOf(result.messageId, result.messageSeq)
    if (key === undefined) continue
    const list = results.get(key)
    if (list === undefined) results.set(key, [result])
    else list.push(result)
  }

  const bindings = new Map<string, BindingRef>()
  const byRequest = new Map<string, BindingRef>()
  for (const binding of index.bindings) {
    byRequest.set(binding.requestId, binding)
    const key = messageKeyOf(binding.userMessageId, binding.userSeq)
    if (key !== undefined) bindings.set(key, binding)
  }

  return {
    plans,
    results,
    bindings, byRequest,
    tasks: new Map(index.tasks.map(task => [task.taskId, task])),
  }
}
