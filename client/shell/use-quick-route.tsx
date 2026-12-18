import { useRef, useState } from 'react'
import type { AthenaPlanValue, AthenaTaskSummary } from '@athena/contracts'
import type { QuickWorkDetail } from '../state/work.ts'
import { quickWorkMessages, quickWorkRows } from './quick-work.ts'
import { finalReplyIds, requestByTurn } from '../conversation/turn-presentation.ts'
import { type Route, NO_BINDINGS, NEW_DRAFT, type QuickPanelProps } from './quick-panel-types.tsx'

type Inputs = Pick<QuickPanelProps, 'work' | 'state'>

/** use quick route. */
export function useQuickRoute({ work, state }: Inputs) {
  const [filter, setFilter] = useState<'quick.all' | 'work.today.pending' | 'quick.outputsFilter'>('quick.all')
  const [route, setRoute] = useState<Route>({ kind: 'list' })
  const [newRequests, setNewRequests] = useState<readonly string[]>([])
  const [newSubmitting, setNewSubmitting] = useState(false)
  const newSendLock = useRef(false)
  const [plan, setPlan] = useState<AthenaPlanValue>()
  const [planError, setPlanError] = useState(false)
  const [editing, setEditing] = useState<AthenaPlanValue | null>(null)
  const [supplementing, setSupplementing] = useState(false)
  const [detail, setDetail] = useState<QuickWorkDetail>()
  const [loadError, setLoadError] = useState(false)
  const [enterError, setEnterError] = useState(false)
  const [retry, setRetry] = useState(0)
  const [entering, setEntering] = useState<string | null>(null)
  const heading = useRef<HTMLHeadingElement>(null)
  const scroll = useRef<HTMLDivElement>(null)
  const listPosition = useRef(0)
  const stickToLatest = useRef(true)
  const [above, setAbove] = useState(false)
  const rows = work.today === null ? null : quickWorkRows(work.today)
  const isNew = route.kind === 'new'
  const isConversation = isNew || route.kind === 'chat'
  const taskFromRoute = 'task' in route ? route.task : undefined
  const taskId = taskFromRoute?.taskId
  const matching = taskId !== undefined && detail?.task.taskId === taskId ? detail : undefined
  const open = rows?.pending.find(row => row.taskId === taskId) ?? rows?.active.find(row => row.taskId === taskId)
  const task = [open, work.recent?.find(row => row.taskId === taskId), work.index?.tasks.find(row => row.taskId === taskId), matching?.task, taskFromRoute]
    .filter((row): row is AthenaTaskSummary => row !== undefined)
    .sort((a, b) => b.detailRevision - a.detailRevision)[0]
  const detailRevision = task?.detailRevision
  // A cancelled task disappears from today's list and may never have been in the current chat index.
  const leftOpenList = Boolean(taskFromRoute?.group && rows && !open && !work.todayError)
  const closed = leftOpenList || task?.status === 'confirmed' || task?.status === 'cancelled'
  const currentDetail = matching?.task.detailRevision === task?.detailRevision &&
    (!leftOpenList || task?.status === 'confirmed' || task?.status === 'cancelled') ? matching : undefined
  const selected = work.index?.sessionId === state.sessionId
  const indexedBindings = work.index?.bindings.filter(binding => binding.taskId === taskId) ?? NO_BINDINGS
  const bindings = indexedBindings.length > 0 || taskId === undefined || task?.sourceDeleted ? indexedBindings
    : currentDetail?.task.bindings.map(binding => ({ ...binding, taskId })) ?? NO_BINDINGS
  const newBindings = isNew ? newRequests.map(requestId => ({ requestId, taskId: NEW_DRAFT, origin: 'human' as const })) : NO_BINDINGS
  const relatedMessages = isConversation ? quickWorkMessages(state.messages, isNew ? newBindings : bindings, task?.originUserSeq, work.index?.results) : []
  const newTaskId = isNew ? work.index?.bindings.find(binding => newRequests.includes(binding.requestId))?.taskId : undefined
  const workingHere = state.running && (isNew
    ? state.activeTurnSeq !== undefined && relatedMessages.some(message => message.turnSeq === state.activeTurnSeq)
    : state.activeTurnSeq === undefined
      ? work.focus?.runningTaskId === taskId && taskId !== undefined
      : bindings.some(binding => binding.turnSeq === state.activeTurnSeq))
  const visibleReplies = finalReplyIds(relatedMessages, workingHere ? state.activeTurnSeq : undefined)
  const requestIds = requestByTurn(relatedMessages)
  const messages = relatedMessages.filter(message => message.role !== 'assistant' || visibleReplies.has(message.id))
  const busyElsewhere = isNew && newRequests.length === 0 ? false
    : work.focus?.runningTaskId !== undefined
      ? work.focus.runningTaskId !== (isNew ? newTaskId : taskId) : state.running && !workingHere
  const earliestSeq = bindings.reduce<number | undefined>((earliest, binding) => {
    const seq = binding.userSeq === undefined ? binding.turnSeq : Math.min(binding.turnSeq ?? binding.userSeq, binding.userSeq)
    return seq === undefined ? earliest : Math.min(earliest ?? seq, seq)
  }, task?.originUserSeq)
  return {
    taskId, setLoadError, setDetail, detailRevision, leftOpenList, retry, route, task, currentDetail, setPlanError,
    setPlan, earliestSeq, isNew, newTaskId, newSubmitting, setRoute, scroll, listPosition,
    isConversation, stickToLatest, setAbove, heading, workingHere, messages, setEnterError, entering,
    setEntering, setNewRequests, newSendLock, busyElsewhere, newRequests, setNewSubmitting,
    setSupplementing, editing, setEditing, filter, rows, supplementing, requestIds, bindings,
    visibleReplies, plan, planError, setRetry, loadError, closed, above, selected, setFilter,
    enterError
  }
}
