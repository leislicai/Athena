import { usePendingQuestion } from './question-panel.tsx'
import { useEffect } from 'react'
import { ComparisonNote, useLab } from './consultation.tsx'
import { SummaryPreview } from './summary-preview.tsx'
import { PlanEditor } from './plan-editor.tsx'
import { ConversationProgress } from './work-receipt.tsx'
import { StreamingReply } from './streaming-reply.tsx'
import { ThinkingScope } from './thinking-panel.tsx'
import css from './conversation.module.css'
import { type ConversationPageProps } from './page-types.tsx'
import { useTranscriptScroll } from './use-transcript-scroll.tsx'
import { useChatState } from './use-chat-state.tsx'
import { useTranscript } from './use-transcript.tsx'
import { useTurnCards } from './use-turn-cards.tsx'
import { useChatResources } from './use-chat-resources.tsx'
import { comparisonRows } from './turn-presentation.ts'
import { renderTurnRow } from './turn-row.tsx'
import { renderChatComposer } from './chat-composer.tsx'
import { renderChatPicker } from './chat-picker.tsx'

export { type ConversationPageProps } from './page-types.tsx'

/** Main conversation surface. */
export function ConversationPage({
  t, state, conversation, companion, work, goals, library, memory, focusTick, topicId, topicWorkId,
  positions, receiptButtons, onRequest, blocked, onRetry, onStartNewWorkFromArtifact,
  onContinueArtifactWork, assistantChoice, assistants, onAssistantChoice
}: ConversationPageProps) {
  const { scroll, stick, above, setAbove } = useTranscriptScroll({ state, positions, topicId })
  const {
    workState, records,
    libraryState, setPickerOpen, cards, pickerScope, goalState,
    pickerLinks, setPickerScope, setPickerRelationId, setPickerLinks, setPickerLinksCursor,
    setPickerSelection, draftFiles, setDraftFiles, pickerRelationId, pickerLinksCursor, setDraft,
    messageResources, openFile, preview, reactionMenu, reactions,
    setReactionMenu, setReactions, actions, setEditing, memoryState, pickerOpen, pickerSelection,
    editing
  } = useChatState({ state, work, companion, goals, library, conversation, memory })
  const {
    attachmentOwners, finalReplies, requestIds, indexedTurns, finalTurns, shownOutputs, hasTranscript,
    quote, startedAt, showWorking, activeTurn, currentWork
  } = useTranscript({
    state, workState, records, scroll, stick
  })
  const turnCards = useTurnCards({ cards, work, files: workState.messageArtifacts, state })
  const failed = state.phase === 'failed'
  const failureText = state.sessionId === null ? t('error.conversation') : t('error.observe')
  const notice = state.error === 'prompt' ? t('error.prompt') : null
  const {
    openPicker, pickerRelations, pickerFiles, setPickerMode, selectPickerRelation, togglePickerFile,
    changePickerVersion, confirmPicker, loadPickerMore
  } = useChatResources({
    pickerScope, workState, goalState, libraryState, pickerLinks, setPickerScope, setPickerRelationId,
    setPickerLinks, setPickerLinksCursor, setPickerSelection, draftFiles, library, setPickerOpen,
    work, goals, setDraftFiles, pickerRelationId, pickerLinksCursor
  })
  const question = usePendingQuestion(state.sessionId)
  const canShowActivity = !question && !state.approvalIssue
  const hasLiveReply = state.streaming.length > 0 || (canShowActivity && !!state.deepSeekThinking)
  const showProgress = showWorking && canShowActivity && (activeTurn === undefined || !finalTurns.has(activeTurn))
  const progress = activeTurn === undefined ? undefined : state.turnWork?.get(activeTurn)
  const comparison=workState.sideChats?.find(chat=>chat.sessionId===state.sessionId)
  const lab = useLab()
  const side = state.sideChatId
  const required = lab?.store.requiredMode(side)
  useEffect(()=>{
    if (side && topicId==='side:'+side && required!==undefined && !state.sending &&
      (state.phase==='draft' || state.phase==='subscribed') && state.draft==='' && !draftFiles.length)
      lab?.store.releaseDraft(side)
  },[side,topicId,required,state.phase,state.sending,state.draft,draftFiles.length,lab?.store])
  return (
    <section data-chat-page="" className={css.page} data-empty={!hasTranscript && !failed}>
      <div className={css.scroll} ref={scroll} onScroll={event => {
        const node = event.currentTarget
        stick.current = node.scrollHeight - node.clientHeight - node.scrollTop < 48
        setAbove(!stick.current)
      }}>
        {failed && !hasTranscript ? (
          <div className={css.failure}>
            <p>{failureText}</p>
            <button type="button" className={css.retry} onClick={onRetry}>{t('action.retry')}</button>
          </div>
        ) : !hasTranscript ? (<>
          <div className={css.welcome}>
            <h1>{t('conversation.welcomeTitle')}</h1>
            <p className={css.welcomeHint}>{t(topicId === null ? 'conversation.welcomeHint' : 'topics.sideHint')}</p>
          </div>
          {(state.sideChatId || topicId?.startsWith('side:')) && <ComparisonNote t={t} chat={comparison} empty prepared={required!==undefined} />}
        </>) : (
          <ThinkingScope key={state.sessionId} scroll={scroll} stick={stick} setAbove={setAbove}>
            <div className={css.messages}>
              {startedAt ? <time className={css.date} dateTime={new Date(startedAt).toISOString()}>
                {new Date(startedAt).toLocaleString(t('topics.search') === '搜索' ? 'zh-CN' : 'en-US',
                  { month: 'long', day: 'numeric', hour: '2-digit', minute: '2-digit' })}
              </time> : null}
              {comparison?.labGroup && <ComparisonNote t={t} chat={comparison} empty={false} />}
              {renderTurnRow({
                metricsFor: comparisonRows(state, finalReplies, comparison),
                state, t, blocked, setDraft, draftFiles, setDraftFiles, memory, messageResources, workState, attachmentOwners, cards,
                ...turnCards, finalReplies, requestIds, indexedTurns, companion, openFile, preview,
                onContinueArtifactWork, work, onStartNewWorkFromArtifact, receiptButtons, reactionMenu, reactions,
                library, conversation, scroll, setReactionMenu, setReactions, topicId, topicWorkId,
                actions, finalTurns, shownOutputs, setEditing
              })}
              {!comparison?.labGroup && state.sideChatId && state.sessionId && conversation.reviewSummary && <SummaryPreview key={state.sessionId}
                t={t} sideChatId={state.sideChatId} sessionId={state.sessionId} request={conversation.reviewSummary}
                busy={blocked || state.running || state.sending} latest={state.messages.at(-1)?.id ?? ''} />}
              {hasLiveReply
                ? <StreamingReply t={t} state={state} conversation={conversation} scroll={scroll} stick={stick}
                  className={css.assistantMessage} labelClass={css.role} />
                : showProgress && <ConversationProgress key={state.activeTurnSeq} t={t} thinking={!!state.thinking}
                  pending={progress?.pending} pendingFile={progress?.pendingFile}
                  title={currentWork === undefined ? undefined : cards.tasks.get(currentWork.taskId)?.title} />}
            </div>
          </ThinkingScope>
        )}
      </div>
      {renderChatComposer({
        above, stick, setAbove, scroll, t, failed, hasTranscript, failureText, onRetry, state,
        comparisonBlocked:required===false,
        notice: required && state.error==='prompt' ? t('pair.recheck') : notice,
        assistantTaskId: topicId === null && !companion
          ? workState.focus?.selectedTaskId ?? (workState.index?.discussionTaskIds?.length === 1 ? workState.index.discussionTaskIds[0] ?? null : null)
          : topicWorkId ?? null,
        library, memoryState, libraryState, messageResources, quote, setDraft, companion, conversation, topicWorkId, topicId,
        onRequest, focusTick, blocked:blocked || required===false, draftFiles, openPicker, setDraftFiles, assistantChoice, assistants,
        onAssistantChoice
      })}
      {renderChatPicker({
        pickerOpen, t, pickerScope, libraryState, pickerRelations, pickerRelationId, pickerFiles,
        pickerSelection, pickerLinksCursor, setPickerMode, library, selectPickerRelation,
        togglePickerFile, changePickerVersion, openFile, setPickerOpen, confirmPicker, loadPickerMore
      })}
      {editing === null ? null : (
        <PlanEditor
          t={t}
          plan={editing}
          busy={workState.busy}
          onCancel={() => setEditing(null)}
          onSubmit={(steps, summary) => {
            const plan = editing
            setEditing(null)
            void work.revisePlan(plan, steps, summary)
          }}
        />
      )}
    </section>
  )
}
