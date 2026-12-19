import { Composer } from '../conversation/composer.tsx'
import { withoutSubmitted } from '../state/library/draft.ts'
import css from './quick.module.css'
import { Icon, nextAction, primaryLabel, type QuickPanelProps } from './quick-panel-types.tsx'
import type { useQuickRoute } from './use-quick-route.tsx'
import type { useQuickActions } from './use-quick-actions.tsx'

type Inputs = Pick<QuickPanelProps, 't' | 'feed' | 'onOpenInWorkspace' | 'work' | 'onResume' | 'state' | 'conversation' | 'onDraftChange' | 'assistants' | 'onAddResources' | 'library'>
  & Pick<ReturnType<typeof useQuickRoute>, 'route' | 'entering' | 'task' | 'supplementing' | 'closed' | 'isConversation' | 'above' | 'stickToLatest' | 'setAbove' | 'scroll' | 'busyElsewhere' | 'isNew' | 'selected' | 'taskId' | 'workingHere' | 'newSubmitting' | 'newRequests'>
  & Pick<ReturnType<typeof useQuickActions>, 'openNewWork' | 'primaryAction' | 'enterWork' | 'draftId' | 'sendNewWork' | 'draft'>
  & { answering: boolean }

/** quick footer. */
export function renderQuickFooter({
  answering,
  route, entering, openNewWork, t, feed, onOpenInWorkspace, task, work, supplementing,
  primaryAction, onResume, closed, state, enterWork, isConversation, draftId, above, stickToLatest,
  setAbove, scroll, busyElsewhere, isNew, conversation, selected, sendNewWork, taskId, workingHere,
  newSubmitting, draft, onDraftChange, newRequests, assistants, onAddResources, library
}: Inputs) {
  return (
    <>
    {route.kind === 'list' ? <footer className={css.listFoot}>
      <button type="button" className={css.primary} disabled={entering !== null} onClick={openNewWork}>
        <Icon name="add" />{t('quick.newWork')}
      </button>
      <button type="button" className={css.secondaryButton} onClick={feed.onAllWork}>{t('quick.allWork')}</button>
    </footer> : route.kind === 'detail' ? <footer className={css.detailFoot}>
      <button type="button" className={css.secondaryButton} disabled={entering !== null} onClick={() => onOpenInWorkspace(route.task.taskId, false)}>{t('quick.expand')}</button>
      {!closed && task !== undefined && (nextAction(task) === 'materials' || nextAction(task) === 'resume') ?
        <button type="button" className={css.primary} disabled={work.busy || supplementing} onClick={() => primaryAction(task)}>{t(primaryLabel(task))}</button> : null}
      {!closed && task?.group === 'needs_materials' ? <button type="button" className={css.secondaryButton} disabled={work.busy || supplementing}
        onClick={() => onResume(task.taskId)}>{t('work.action.resume')}</button> : null}
      {!closed && <button type="button" className={css.primary} disabled={entering !== null || state.sending || supplementing} onClick={() => { void enterWork(route.task) }}>
        {t(entering !== null ? 'quick.entering' : 'quick.enter')}<Icon name="next" />
      </button>}
    </footer> : isConversation && !closed && draftId !== undefined ? <div className={css.composerArea}>
      {above ? <button type="button" className={css.secondaryButton} onClick={() => {
        stickToLatest.current = true
        setAbove(false)
        if (scroll.current !== null) scroll.current.scrollTop = scroll.current.scrollHeight
      }}>{t('messages.latest')}</button> : null}
      {!answering && (busyElsewhere || (!isNew && state.running)) ? <p className={css.notice}>{t(isNew ? 'quick.otherWorkRunning' : 'conversation.work.messageQueued')}</p> : null}
      {state.phase === 'connecting' ? <p className={css.notice} role="status">{t('conversation.connecting')}</p> : null}
      {state.phase === 'failed' ? <button type="button" className={css.secondaryButton} onClick={() => { void conversation.open() }}>{t('action.retry')}</button> : null}
      {state.error === 'prompt' ? <p className={css.notice} role="alert">{t('messages.replyFailed')}</p> : null}
      {route.kind === 'chat' && !selected ? <button type="button" className={css.secondaryButton} disabled={closed || entering !== null || state.sending} onClick={() => { void enterWork(route.task) }}>{t('quick.enter')}</button> : null}
      <Composer compact assistantTaskId={taskId ?? null} key={draftId} t={t}
        conversation={{
          send: isNew ? sendNewWork : (text, refs, assistant) => conversation.send(text, refs, assistant, undefined, undefined, taskId),
          stop: expected => conversation.stop(expected), setDraft: text => conversation.setDraft(text),
        }}
        state={{ ...state, running: workingHere, sending: state.sending || newSubmitting }} focusTick={1}
        questionOwner={workingHere}
        draft={draft.text} onDraftChange={(text, submitted) => onDraftChange(draftId, submitted === undefined
          ? { text } : current => current.text === submitted ? { text } : {})}
        sendBlocked={isNew ? busyElsewhere || (state.running && newRequests.length > 0) : !selected} assistantChoice={draft.assistant} assistants={assistants}
        onAssistantChoice={(assistant, submitted) => onDraftChange(draftId, !submitted
          ? { assistant } : current => current.assistant === submitted ? { assistant } : {})}
        resources={draft.resources.map(item => item.ref)}
        selectedResources={draft.resources.map(item => ({ ...item.ref, fileName: item.fileName, versionNumber: item.versionNumber }))}
        {...library ? { library } : {}}
        onAttach={item => onDraftChange(draftId, current => ({
          resources: [...current.resources.filter(file => file.ref.fileId !== item.ref.fileId), item],
        }))}
        onAddResources={() => onAddResources(draftId)}
        onRemoveResource={fileId => onDraftChange(draftId, current => ({
          resources: current.resources.filter(item => item.ref.fileId !== fileId),
        }))}
        onClearResources={() => onDraftChange(draftId, current => ({ resources: withoutSubmitted(current.resources, draft.resources) }))}
        runningResourceNote={t('library.nextRun')} />
    </div> : null}
    </>
  )
}
