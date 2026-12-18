import { QuickGroups } from './quick-groups.tsx'
import { PlanEditor } from '../conversation/plan-editor.tsx'
import css from './quick.module.css'
import { Icon, WorkBadge, type QuickPanelProps } from './quick-panel-types.tsx'
import { useQuickRoute } from './use-quick-route.tsx'
import { useQuickDetail } from './use-quick-detail.tsx'
import { useQuickActions } from './use-quick-actions.tsx'
import { renderQuickList } from './quick-list.tsx'
import { renderQuickTranscript } from './quick-transcript.tsx'
import { renderQuickDetail } from './quick-detail.tsx'
import { renderQuickFooter } from './quick-footer.tsx'

export { type QuickWorkDraft, EMPTY_QUICK_DRAFT, type QuickPanelProps } from './quick-panel-types.tsx'

/** The workspace sidebar and the compact window share work navigation. */
export function QuickPanel({
  t, feed, state, conversation, work, pending, library, assistants, drafts, onDraftChange, onAddResources,
  onSupplement, onResume, onReadPlan, onApprove, onRevise, onConfirmResult, onReadReceipt,
  onReadDetail, onEnterWork, onNewWork, onNewRequest, onRefresh, onOpenInWorkspace, onOpenFile
}: QuickPanelProps) {
  const {
    taskId, setLoadError, setDetail, detailRevision, retry, route, task, currentDetail, setPlanError,
    setPlan, earliestSeq, isNew, newTaskId, newSubmitting, setRoute, scroll, listPosition,
    isConversation, stickToLatest, setAbove, heading, workingHere, messages, setEnterError, entering,
    setEntering, setNewRequests, newSendLock, busyElsewhere, newRequests, setNewSubmitting,
    setSupplementing, editing, setEditing, rows, supplementing, requestIds, bindings,
    visibleReplies, plan, planError, setRetry, loadError, closed, above, selected,
    enterError
  } = useQuickRoute({ work, state })
  const { rememberListPosition, showDetail, tail, pendingPlanVersion } = useQuickDetail({
    taskId, setLoadError, onReadDetail, setDetail, detailRevision, work, retry, route, task,
    currentDetail, setPlanError, onReadPlan, setPlan, earliestSeq, state, conversation, isNew,
    newTaskId, newSubmitting, setRoute, scroll, listPosition, isConversation, stickToLatest, setAbove,
    heading, workingHere, messages, pending, setEnterError
  })
  const { primaryAction, draftId, draft, nextStep, openNewWork, enterWork, sendNewWork, goBack } = useQuickActions({
    entering, state, rememberListPosition, setEnterError, setEntering, onEnterWork, setRoute,
    setNewRequests, newSendLock, busyElsewhere, newRequests, setNewSubmitting, onNewWork,
    conversation, onNewRequest, setSupplementing, onSupplement, onOpenInWorkspace, route, showDetail,
    onResume, editing, setEditing, setPlan, currentDetail, isNew, taskId, drafts
  })
  const unread = Boolean(work.unreadResultSeq)
  return (
    <QuickGroups><section data-route={route.kind} className={css.quick} aria-label={t('quick.open')} onKeyDown={event => {
      if (event.key !== 'Escape' || event.defaultPrevented || event.nativeEvent.isComposing || event.repeat || route.kind === 'list') return
      event.preventDefault()
      if (entering === null && !newSubmitting && !supplementing) goBack()
    }}>
      {route.kind !== 'list' && <header className={css.pageHead}>
        <button type="button" className={css.back} onClick={goBack} disabled={entering !== null || newSubmitting || supplementing}>
          <Icon name="back" />{t(route.kind === 'chat' ? 'quick.backDetails' : 'quick.backList')}
        </button>
        {isNew ? <h1>{t('quick.newWork')}</h1> : task === undefined ? null : <div className={css.detailHeading}>
          <h1 ref={heading} tabIndex={-1}>{task.title}</h1>
          <WorkBadge t={t} task={task} />
        </div>}
      </header>}

      {enterError || work.error === 'action' ? <p className={css.notice} role="alert">{t('work.error.action')}</p> : null}
      <div className={css.scroll} key={route.kind} ref={scroll} onScroll={event => {
        const node = event.currentTarget
        if (isConversation) {
          stickToLatest.current = node.scrollHeight - node.scrollTop - node.clientHeight < 48
          setAbove(!stickToLatest.current)
        }
      }}>
        {route.kind === 'list' ? <>
          {renderQuickList({
            heading, t, rows, work, onRefresh, showDetail, entering, state, supplementing,
            primaryAction, feed: { ...feed, onOpenFile, unread }
          })}
        </> : route.kind === 'detail' && task !== undefined ? (
          renderQuickDetail({
            t, task, nextStep, pendingPlanVersion, plan, work, onApprove, setEditing, planError, setRetry,
            currentDetail, onConfirmResult, loadError, onOpenFile
          })
        ) : (
          renderQuickTranscript({
            task, currentDetail, messages, workingHere, t, isNew, draftId, draft, busyElsewhere, state,
            onDraftChange, requestIds, bindings, onReadReceipt, onOpenFile, work, onOpenInWorkspace, tail,
            newSubmitting, visibleReplies
          })
        )}
      </div>

      {renderQuickFooter({
        route, entering, openNewWork, t, feed, onOpenInWorkspace, task, work, supplementing,
        primaryAction, onResume, closed, state, enterWork, isConversation, draftId, above, stickToLatest,
        setAbove, scroll, busyElsewhere, isNew, conversation, selected, sendNewWork, taskId, workingHere,
        newSubmitting, draft, onDraftChange, newRequests, assistants, onAddResources, ...library ? { library } : {}
      })}
      {editing === null ? null : <PlanEditor key={editing.planId} t={t} plan={editing} busy={work.busy} onCancel={() => setEditing(null)}
        onSubmit={(steps, summary) => { void onRevise(editing, steps, summary).then(() => setEditing(null)) }} />}
    </section></QuickGroups>
  )
}
