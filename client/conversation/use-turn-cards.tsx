import { useEffect, useMemo, useState } from 'react'
import type { AthenaPlanValue as PlanValue, AthenaTaskDetail as TaskDetail } from '@athena/contracts'
import type { ResultCardRef, WorkCards } from '../state/work-cards.ts'
import type { WorkStore } from '../state/work.ts'
import type { ConversationState } from '../state/shared-conversation.ts'
import { planKeyOf } from './page-types.tsx'

type Reader = Pick<WorkStore, 'readPlan' | 'readDetail'>
type Source = { work: Reader; sessionId: string | null }
type Inputs = {
  work: Reader
  state: Pick<ConversationState, 'messages' | 'sessionId'>
  cards: WorkCards
  files: Readonly<Record<string, readonly { taskId: string }[]>>
}
type PlanRequest = [taskId: string, planId: string, version: number]

/** Message numbers belong to the retained window. Old file entries may still be cached outside it. */
function cardRequests(cards: WorkCards, messages: Inputs['state']['messages'], files: Inputs['files']) {
  const plans = new Map<string, PlanRequest>()
  const tasks = new Map<string, string>()
  for (const message of messages) {
    if (message.role === 'reply-failed' || message.role === 'tool') continue
    for (const ref of cards.plans.get(message.id) ?? []) {
      plans.set(planKeyOf(ref.planId, ref.version), [ref.taskId, ref.planId, ref.version])
    }
    for (const ref of cards.results.get(message.id) ?? []) tasks.set(ref.taskId, ref.taskId)
    if (message.role === 'assistant' && message.summaryFiles === undefined) {
      for (const file of files[message.id] ?? []) tasks.set(file.taskId, file.taskId)
    }
  }
  return { plans, tasks }
}

async function readPlan(work: Reader, [taskId, planId, version]: PlanRequest) {
  const plan = await work.readPlan(taskId, version)
  if (plan?.taskId === taskId && plan.planId === planId && plan.version === version) return plan
}

async function readDetail(work: Reader, taskId: string) {
  const detail = await work.readDetail(taskId)
  if (detail?.taskId === taskId) return detail
}

const empty: ReadonlyMap<string, never> = new Map<string, never>()

/** A new Host index invalidates approvals and step progress. Within it, reuse only overlapping reads. */
function useCardPage<K, V>(source: Source, cards: WorkCards, requests: ReadonlyMap<string, K>,
  read: (work: Reader, key: K) => Promise<V | undefined>) {
  const reads = useMemo(() => new Map<string, Promise<V | undefined>>(), [source, cards])
  const [page, setPage] = useState<{
    source: Source; cards: WorkCards; keys: ReadonlyMap<string, K>; values: ReadonlyMap<string, V>
  }>()
  useEffect(() => {
    for (const id of reads.keys()) if (!requests.has(id)) reads.delete(id)
    if (!source.sessionId || !requests.size) {
      setPage(undefined)
      return
    }
    // Changes to text and unrelated attachments need no new reads or state updates.
    if (page?.source === source && page.cards === cards && page.keys.size === requests.size &&
      [...requests.keys()].every(id => page.keys.has(id))) return
    const queue = requests.entries()
    const values = new Map<string, V>()
    let cancelled = false
    async function load() {
      while (!cancelled) {
        const next = queue.next()
        if (next.done) return
        const [id, key] = next.value
        let pending = reads.get(id)
        if (!pending) {
          pending = read(source.work, key).catch(() => undefined)
          reads.set(id, pending)
        }
        const value = await pending
        if (value !== undefined) values.set(id, value)
      }
    }
    void Promise.all(Array.from({ length: Math.min(4, requests.size) }, load)).then(() => {
      if (!cancelled) setPage({ source, cards, keys: requests, values })
    })
    return () => { cancelled = true }
  }, [source, cards, reads, requests, read, page])
  // A refresh must not unmount an in-progress change note. Block actions until the new status arrives.
  const current = page?.source === source && requests.size ? page : undefined
  return { values: current?.values ?? empty, refreshing: current !== undefined && current.cards !== cards }
}

/** Resolve only the card data needed by the transcript. */
export function useTurnCards({ cards, work, files, state }: Inputs) {
  const source = useMemo(() => ({ work, sessionId: state.sessionId }), [work, state.sessionId])
  const requests = useMemo(() => cardRequests(cards, state.messages, files), [cards, state.messages, files])
  const { values: plans, refreshing: plansPending } = useCardPage<PlanRequest, PlanValue>(source, cards, requests.plans, readPlan)
  const { values: details, refreshing: resultsPending } = useCardPage<string, TaskDetail>(source, cards, requests.tasks, readDetail)

  const resultsFor = (refs: readonly ResultCardRef[]): ReadonlyArray<{ taskId: string; ref: ResultCardRef; detail: TaskDetail }> => {
    const rows: Array<{ taskId: string; ref: ResultCardRef; detail: TaskDetail }> = []
    for (const ref of refs) {
      const detail = details.get(ref.taskId)
      if (detail !== undefined) rows.push({ taskId: ref.taskId, ref, detail })
    }
    return rows
  }
  return { plans, details, resultsFor, refreshingCards: plansPending || resultsPending }
}
