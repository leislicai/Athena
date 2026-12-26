import { Tooltip } from '@athena/platform/client-ui-primitives'
import { usePendingQuestion } from '../conversation/question-panel.tsx'
import { ThinkingScope } from '../conversation/thinking-panel.tsx'
import { useMessageArtifacts } from '../conversation/use-message-artifacts.ts'
import { recordsForConversation } from '../state/work-cards.ts'
import { IconActivity, IconWorkList, IconLibrary } from './nav-icons.tsx'
import { QuickGroups } from './quick-groups.tsx'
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

const filters = [
  ['quick.all', IconActivity], ['work.today.pending', IconWorkList],
  ['quick.outputsFilter', IconLibrary],
] as const

/** In-app navigation for the floating work panel. */
export function QuickPanel({
  onReturnToQuestion,
  t, feed, state, conversation, work: snapshot, records, pending, library, assistants, drafts, onDraftChange, onAddResources,
  onSupplement, onResume, onReadPlan, onApprove, onRevise, onConfirmResult, onReadReceipt,
  onReadDetail, onEnterWork, onNewWork, onNewRequest, onRefresh, onOpenInWorkspace, onOpenFile
}: QuickPanelProps) {
  const work = { ...snapshot, ...recordsForConversation(snapshot, state.sessionId) }
  const {
    taskId, setLoadError, setDetail, detailRevision, leftOpenList, retry, route, task, currentDetail, setPlanError,
    setPlan, earliestSeq, isNew, newTaskId, newSubmitting, setRoute, scroll, listPosition,
    isConversation, stickToLatest, setAbove, heading, workingHere, messages, setEnterError, entering,
    setEntering, setNewRequests, newSendLock, busyElsewhere, newRequests, setNewSubmitting,
    setSupplementing, editing, setEditing, filter, rows, supplementing, requestIds, bindings,
    visibleReplies, plan, planError, setRetry, loadError, closed, above, selected, setFilter,
    enterError
  } = useQuickRoute({ work, state })
  useMessageArtifacts(records, state.sessionId, messages, work.artifactRevision)
  const answering = !!usePendingQuestion(workingHere ? state.sessionId : null)
  const { rememberListPosition, showDetail, pendingPlanVersion } = useQuickDetail({
    taskId, setLoadError, onReadDetail, setDetail, detailRevision, leftOpenList, work, retry, route, task,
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
  const count = work.todayError ? 0 : rows?.pending.length ?? 0
  const unread = Boolean(work.unreadResultSeq)
  return (
    <QuickGroups><section data-route={route.kind} className={css.quick} aria-label={t('quick.open')} onKeyDown={event => {
      if (event.key !== 'Escape' || event.defaultPrevented || event.nativeEvent.isComposing || event.repeat || route.kind === 'list') return
      event.preventDefault()
      if (entering === null && !newSubmitting && !supplementing) goBack()
    }}>
      <header className={css.pageHead}>
        {route.kind === 'list' ? <div role="group" aria-label={t('activity.title')} className={`${ui.tabs} ${css.filters}`}>
          {filters.map(([key, Glyph]) => <Tooltip key={key} portal label={t(key)} side="top">
            <button type="button" aria-label={t(key)} aria-pressed={filter === key} onClick={() => {
              setFilter(key)
              listPosition.current = 0
              if (scroll.current) scroll.current.scrollTop = 0
            }}>
              <Glyph size={17} />
              {key === 'work.today.pending' && count > 0 && <b className={css.tabBadge}>{count > 99 ? '99+' : count}</b>}
              {key === 'quick.outputsFilter' && unread && <b className={css.tabDot} title={t('quick.unread')} />}
            </button>
          </Tooltip>)}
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
            onReturnToQuestion,
            filter, heading, t, rows, work, onRefresh, showDetail, entering, state, supplementing,
            primaryAction, feed: { ...feed, onOpenFile, unread }
          })}
        </> : route.kind === 'detail' && task !== undefined ? (
          renderQuickDetail({
            t, task, nextStep, pendingPlanVersion, plan, work, onApprove, setEditing, planError, setRetry,
            currentDetail, onConfirmResult, loadError, onOpenFile
          })
        ) : (
          <ThinkingScope key={state.sessionId} scroll={scroll} stick={stickToLatest} setAbove={setAbove}>
            {renderQuickTranscript({
              answering,
              task, currentDetail, messages, workingHere, t, isNew, draftId, draft, busyElsewhere, state, library, closed,
              onDraftChange, requestIds, bindings, onReadReceipt, onOpenFile, work, onOpenInWorkspace, conversation, scroll, stickToLatest,
              newSubmitting, visibleReplies
            })}
          </ThinkingScope>
        )}
      </div>

      {renderQuickFooter({
        answering,
        route, entering, openNewWork, t, feed, onOpenInWorkspace, task, work, supplementing,
        primaryAction, onResume, closed, state, enterWork, isConversation, draftId, above, stickToLatest,
        setAbove, scroll, busyElsewhere, isNew, conversation, selected, sendNewWork, taskId, workingHere,
        newSubmitting, draft, onDraftChange, newRequests, assistants, onAddResources, ...library ? { library } : {}
      })}
      {editing === null || closed ? null : <PlanEditor key={editing.planId} t={t} plan={editing} busy={work.busy} onCancel={() => setEditing(null)}
        onSubmit={(steps, summary) => { void onRevise(editing, steps, summary).then(() => setEditing(null)) }} />}
    </section></QuickGroups>
  )
}
