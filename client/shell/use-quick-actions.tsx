import type { AthenaTaskSummary } from '@athena/contracts'
import type { SharedConversation } from '../state/shared-conversation.ts'
import { nextAction, NEW_DRAFT, EMPTY_QUICK_DRAFT, type QuickPanelProps } from './quick-panel-types.tsx'
import type { useQuickRoute } from './use-quick-route.tsx'
import type { useQuickDetail } from './use-quick-detail.tsx'

type Inputs = { onNewRequest: QuickPanelProps['onNewRequest'] }
  & Pick<QuickPanelProps, 'state' | 'onEnterWork' | 'onNewWork' | 'conversation' | 'onSupplement' | 'onOpenInWorkspace' | 'onResume' | 'drafts'>
  & Pick<ReturnType<typeof useQuickRoute>, 'entering' | 'setEnterError' | 'setEntering' | 'setRoute' | 'setNewRequests' | 'newSendLock' | 'busyElsewhere' | 'newRequests' | 'setNewSubmitting' | 'setSupplementing' | 'route' | 'editing' | 'setEditing' | 'setPlan' | 'currentDetail' | 'isNew' | 'taskId'>
  & Pick<ReturnType<typeof useQuickDetail>, 'rememberListPosition' | 'showDetail'>

/** use quick actions. */
export function useQuickActions({
  entering, state, rememberListPosition, setEnterError, setEntering, onEnterWork, setRoute,
  setNewRequests, newSendLock, busyElsewhere, newRequests, setNewSubmitting, onNewWork,
  conversation, onNewRequest, setSupplementing, onSupplement, onOpenInWorkspace, route, showDetail,
  onResume, editing, setEditing, setPlan, currentDetail, isNew, taskId, drafts
}: Inputs) {
  async function enterWork(next: AthenaTaskSummary): Promise<void> {
    if (entering !== null || state.sending) return
    rememberListPosition()
    setEnterError(false)
    setEntering(next.taskId)
    try {
      const entered = await onEnterWork(next.taskId)
      if (typeof entered === 'object') showDetail(entered)
      else if (entered) setRoute({ kind: 'chat', task: next })
      else setEnterError(true)
    } catch {
      setEnterError(true)
    } finally {
      setEntering(null)
    }
  }

  function openNewWork(): void {
    rememberListPosition()
    setEnterError(false)
    setNewRequests([])
    setRoute({ kind: 'new' })
  }

  const sendNewWork: SharedConversation['send'] = async (text, resources, assistant) => {
    if (newSendLock.current || busyElsewhere || (state.running && newRequests.length > 0) || state.sending) return false
    newSendLock.current = true
    setNewSubmitting(true)
    setEnterError(false)
    try {
      if (newRequests.length === 0 && !await onNewWork()) {
        setEnterError(true)
        return false
      }
      return await conversation.send(text, resources, assistant, undefined, requestId => {
        onNewRequest?.(newRequests[0] ?? requestId, requestId)
        setNewRequests(previous => [...previous, requestId])
      }, null)
    } finally {
      newSendLock.current = false
      setNewSubmitting(false)
    }
  }

  async function addMissingMaterials(taskId: string): Promise<void> {
    setEnterError(false)
    setSupplementing(true)
    try { if (!await onSupplement(taskId)) setEnterError(true) }
    catch { setEnterError(true) }
    finally { setSupplementing(false) }
  }

  function primaryAction(next: AthenaTaskSummary): void {
    const action = nextAction(next)
    if (action === 'none' && next.status !== 'blocked' && next.status !== 'awaiting_start') { void enterWork(next); return }
    if (next.status === 'awaiting_start') { onOpenInWorkspace(next.taskId); return }
    if (route.kind === 'list') showDetail(next)
    if (action === 'materials') void addMissingMaterials(next.taskId)
    if (action === 'resume') onResume(next.taskId)
  }

  function goBack(): void {
    if (editing !== null) { setEditing(null); return }
    setPlan(undefined)
    setEnterError(false)
    setRoute(route.kind === 'chat' ? { kind: 'detail', task: route.task } : { kind: 'list' })
  }

  const steps = currentDetail?.task.plan?.steps ?? []
  const nextStep = steps.find(step => step.status === 'in_progress') ?? steps.find(step => step.status === 'pending')
  const draftId = isNew ? NEW_DRAFT : taskId
  const draft = draftId === undefined ? EMPTY_QUICK_DRAFT : drafts[draftId] ?? EMPTY_QUICK_DRAFT
  return { primaryAction, draftId, draft, nextStep, openNewWork, enterWork, sendNewWork, goBack }
}
