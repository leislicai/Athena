import { useEffect } from 'react'
import type { AthenaPlanValue as PlanValue, AthenaTaskDetail as TaskDetail } from '@athena/contracts'
import { type ResultCardRef } from '../state/work-cards.ts'
import { planKeyOf, type ConversationPageProps } from './page-types.tsx'
import type { useChatState } from './use-chat-state.tsx'

type Inputs = Pick<ConversationPageProps, 'work' | 'state' | 't'>
  & Pick<ReturnType<typeof useChatState>, 'handledDraftQuoteRevision' | 'libraryState' | 'setPickerOpen' | 'cards' | 'setPlans' | 'workState' | 'setDetails' | 'details'>

/** use turn cards. */
export function useTurnCards({
  handledDraftQuoteRevision, libraryState, setPickerOpen, cards, work, setPlans, workState,
  setDetails, state, t, details
}: Inputs) {
  useEffect(() => {
    if (handledDraftQuoteRevision.current === libraryState.draftQuoteRevision) return
    handledDraftQuoteRevision.current = libraryState.draftQuoteRevision
    // A reader quote is already written into the composer draft. Close the
    // staging picker so its older local selection cannot overwrite that draft.
    setPickerOpen(false)
  }, [libraryState.draftQuoteRevision])

  // Card references only name a version; reload on every index change so a
  // proposed→approved transition and step progress are not stale.
  useEffect(() => {
    const refs = [...cards.plans.values()].flat()
    if (refs.length === 0) return
    let cancelled = false
    void Promise.all(refs.map(async (ref) => {
      const plan = await work.readPlan(ref.taskId, ref.version)
      return plan === undefined ? null : [planKeyOf(ref.planId, ref.version), plan] as const
    })).then((entries) => {
      if (cancelled) return
      const next = new Map<string, PlanValue>()
      for (const entry of entries) {
        if (entry !== null) next.set(entry[0], entry[1])
      }
      setPlans(next)
    })
    return () => { cancelled = true }
  }, [cards, work])

  // Result cards need the execution report and acceptance state from the detail.
  useEffect(() => {
    const artifactTaskIds = Object.values(workState.messageArtifacts).flatMap(items => items.map(artifact => artifact.taskId))
    const taskIds = [...new Set([...cards.results.values()].flat().map(ref => ref.taskId).concat(artifactTaskIds))]
    if (taskIds.length === 0) return
    let cancelled = false
    void Promise.all(taskIds.map(async taskId => [taskId, await work.readDetail(taskId)] as const))
      .then((entries) => {
        if (cancelled) return
        const next = new Map<string, TaskDetail>()
        for (const [taskId, detail] of entries) {
          if (detail !== undefined) next.set(taskId, detail)
        }
        setDetails(next)
      })
    return () => { cancelled = true }
  }, [cards, work, workState.messageArtifacts])

  const failed = state.phase === 'failed'
  const failureText = state.sessionId === null ? t('error.conversation') : t('error.observe')
  const notice = state.error === 'prompt' ? t('error.prompt') : null

  const resultsFor = (refs: readonly ResultCardRef[]): ReadonlyArray<{ taskId: string; ref: ResultCardRef; detail: TaskDetail }> => {
    const rows: Array<{ taskId: string; ref: ResultCardRef; detail: TaskDetail }> = []
    for (const ref of refs) {
      const detail = details.get(ref.taskId)
      if (detail !== undefined) rows.push({ taskId: ref.taskId, ref, detail })
    }
    return rows
  }
  return { resultsFor, failed, failureText, notice }
}
