import { PlanEditor } from '../conversation/plan-editor.tsx'
import ui from '../theme/page.module.css'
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

/** In-app navigation for the floating work panel. */
export function QuickPanel({
  t, feed, state, conversation, work, pending, assistants, drafts, onDraftChange, onAddResources,
  onSupplement, onResume, onReadPlan, onApprove, onRevise, onConfirmResult, onReadReceipt,
  onReadDetail, onEnterWork, onNewWork, onNewRequest, onRefresh, onOpenInWorkspace, onOpenFile
}: QuickPanelProps) {
  const {
    taskId, setLoadError, setDetail, detailRevision, retry, route, task, currentDetail, setPlanError,
    setPlan, earliestSeq, isNew, newTaskId, newSubmitting, setRoute, scroll, listPosition,
    isConversation, stickToLatest, setAbove, heading, workingHere, messages, setEnterError, entering,
    setEntering, setNewRequests, newSendLock, busyElsewhere, newRequests, setNewSubmitting,
    setSupplementing, editing, setEditing, filter, visibleRows, supplementing, requestIds, bindings,
    visibleReplies, plan, planError, setRetry, loadError, closed, above, selected, setFilter,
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
  return (
    <section className={css.quick} aria-label={t('quick.open')} onKeyDown={event => {
      if (event.key !== 'Escape' || event.defaultPrevented || event.nativeEvent.isComposing || event.repeat || route.kind === 'list') return
      event.preventDefault()
      if (entering === null && !newSubmitting && !supplementing) goBack()
    }}>
      <header className={css.pageHead}>
        {route.kind === 'list' ? <div role="group" aria-label={t('activity.title')} className={`${ui.tabs} ${css.filters}`}>
          {(['quick.all', 'quick.active', 'quick.outputsFilter'] as const).map(key =>
            <button type="button" key={key} aria-pressed={filter === key} onClick={() => {
              setFilter(key)
              listPosition.current = 0
              if (scroll.current) scroll.current.scrollTop = 0
            }}>{t(key)}</button>)}
        </div> : <>
          <button type="button" className={css.back} onClick={goBack} disabled={entering !== null || newSubmitting || supplementing}>
            <Icon name="back" />{t(route.kind === 'chat' ? 'quick.backDetails' : 'quick.backList')}
          </button>
          {isNew ? <h1>{t('quick.newWork')}</h1> : task === undefined ? null : <div className={css.detailHeading}>
            <h1 ref={heading} tabIndex={-1}>{task.title}</h1>
            <WorkBadge t={t} task={task} />
          </div>}
        </>}
      </header>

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
            filter, heading, t, visibleRows, work, onRefresh, showDetail, entering, state, supplementing,
            primaryAction, feed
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
        newSubmitting, draft, onDraftChange, newRequests, assistants, onAddResources
      })}
      {editing === null ? null : <PlanEditor key={editing.planId} t={t} plan={editing} busy={work.busy} onCancel={() => setEditing(null)}
        onSubmit={(steps, summary) => { void onRevise(editing, steps, summary).then(() => setEditing(null)) }} />}
    </section>
  )
}
