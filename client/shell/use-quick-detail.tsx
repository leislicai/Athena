import { useEffect } from 'react'
import type { AthenaTaskSummary } from '@athena/contracts'
import { type QuickPanelProps } from './quick-panel-types.tsx'
import type { useQuickRoute } from './use-quick-route.tsx'

type Inputs = Pick<QuickPanelProps, 'onReadDetail' | 'work' | 'onReadPlan' | 'state' | 'conversation' | 'pending'>
  & Pick<ReturnType<typeof useQuickRoute>, 'taskId' | 'setLoadError' | 'setDetail' | 'detailRevision' | 'leftOpenList' | 'retry' | 'route' | 'task' | 'currentDetail' | 'setPlanError' | 'setPlan' | 'earliestSeq' | 'isNew' | 'newTaskId' | 'newSubmitting' | 'setRoute' | 'scroll' | 'listPosition' | 'isConversation' | 'stickToLatest' | 'setAbove' | 'heading' | 'workingHere' | 'messages' | 'setEnterError'>

/** use quick detail. */
export function useQuickDetail({
  taskId, setLoadError, onReadDetail, setDetail, detailRevision, leftOpenList, work, retry, route, task,
  currentDetail, setPlanError, onReadPlan, setPlan, earliestSeq, state, conversation, isNew,
  newTaskId, newSubmitting, setRoute, scroll, listPosition, isConversation, stickToLatest, setAbove,
  heading, workingHere, messages, pending, setEnterError
}: Inputs) {
  useEffect(() => {
    if (route.kind === 'chat' && task?.sourceDeleted && task.status === 'cancelled') {
      setRoute({ kind: 'detail', task })
    }
  }, [route.kind, task, setRoute])

  useEffect(() => {
    if (taskId === undefined) return
    let current = true
    setLoadError(false)
    void onReadDetail(taskId).then(value => {
      if (!current) return
      setDetail(value)
      setLoadError(value === undefined)
    }, () => { if (current) setLoadError(true) })
    return () => { current = false }
  }, [taskId, detailRevision, leftOpenList, work.artifactRevision, retry, onReadDetail])

  const pendingPlanVersion = !leftOpenList && route.kind === 'detail' && task?.status === 'plan_pending'
    ? task.pendingPlanVersion ?? currentDetail?.task.plan?.version : undefined

  useEffect(() => {
    if (taskId === undefined || pendingPlanVersion === undefined) return
    let current = true
    setPlanError(false)
    void onReadPlan(taskId, pendingPlanVersion).then(value => {
      if (!current) return
      setPlan(value)
      setPlanError(value === undefined)
    }, () => { if (current) setPlanError(true) })
    return () => { current = false }
  }, [detailRevision, onReadPlan, pendingPlanVersion, retry, taskId])

  useEffect(() => {
    if (route.kind === 'chat' && earliestSeq !== undefined && state.phase === 'subscribed') void conversation.loadThrough(earliestSeq)
  }, [conversation, earliestSeq, route.kind, state.phase])

  useEffect(() => {
    if (!isNew || newTaskId === undefined || state.running || state.sending || newSubmitting) return
    const created = work.index?.tasks.find(row => row.taskId === newTaskId)
    if (created !== undefined) setRoute({ kind: 'chat', task: created })
  }, [isNew, newSubmitting, newTaskId, state.running, state.sending, work.index])

  useEffect(() => {
    if (scroll.current !== null) scroll.current.scrollTop = route.kind === 'list' ? listPosition.current
      : isConversation ? scroll.current.scrollHeight : 0
    stickToLatest.current = true
    setAbove(false)
    if (!isConversation) heading.current?.focus({ preventScroll: true })
  }, [isConversation, route.kind, taskId])

  const tail = workingHere ? state.streaming.at(-1)?.text : undefined
  const lastMessage = messages.at(-1)?.id
  useEffect(() => {
    if (isConversation && scroll.current !== null && stickToLatest.current) scroll.current.scrollTop = scroll.current.scrollHeight
  }, [isConversation, lastMessage, tail, pending, workingHere])

  function rememberListPosition(): void {
    if (route.kind === 'list') listPosition.current = scroll.current?.scrollTop ?? 0
  }

  function showDetail(next: AthenaTaskSummary): void {
    rememberListPosition()
    setEnterError(false)
    setRoute({ kind: 'detail', task: next })
  }
  return { rememberListPosition, showDetail, tail, pendingPlanVersion }
}
