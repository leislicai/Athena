import { ComparisonBlocked } from './consultation.tsx'
import { Composer } from './composer.tsx'
import { previousAttachments } from './use-message-resources.ts'
import { withoutSubmitted } from '../state/library/draft.ts'
import { citationFields } from '../../contracts/resource-reference.ts'
import css from './conversation.module.css'
import { type ConversationPageProps } from './page-types.tsx'
import type { useTranscriptScroll } from './use-transcript-scroll.tsx'
import type { useChatState } from './use-chat-state.tsx'
import type { useTranscript } from './use-transcript.tsx'
import type { useTurnCards } from './use-turn-cards.tsx'
import type { useChatResources } from './use-chat-resources.tsx'

type Inputs = { comparisonBlocked:boolean; assistantTaskId: string | null; companion: ConversationPageProps['companion'] }
  & Pick<ConversationPageProps, 't' | 'library' | 'onRetry' | 'state' | 'conversation' | 'topicWorkId' | 'topicId' | 'onRequest' | 'focusTick' | 'blocked' | 'assistantChoice' | 'assistants' | 'onAssistantChoice'>
  & Pick<ReturnType<typeof useTranscriptScroll>, 'above' | 'stick' | 'setAbove' | 'scroll'>
  & Pick<ReturnType<typeof useChatState>, 'memoryState' | 'libraryState' | 'setDraft' | 'draftFiles' | 'setDraftFiles' | 'messageResources'>
  & Pick<ReturnType<typeof useTranscript>, 'hasTranscript' | 'quote'>
  & Pick<ReturnType<typeof useTurnCards>, 'failed' | 'failureText' | 'notice'>
  & Pick<ReturnType<typeof useChatResources>, 'openPicker'>

/** chat composer. */
export function renderChatComposer({
  above, stick, setAbove, scroll, t, failed, hasTranscript, failureText, onRetry, state, notice, comparisonBlocked,
  assistantTaskId, library, memoryState, libraryState, messageResources, quote, setDraft, companion, conversation, topicWorkId, topicId,
  onRequest, focusTick, blocked, draftFiles, openPicker, setDraftFiles, assistantChoice, assistants,
  onAssistantChoice
}: Inputs) {
  // A new side chat acquires its first session ID while the prompt is in flight.
  // A different pane or a replacement session must never receive its callbacks.
  function ownsDraft() {
    const current = conversation.getSnapshot()
    return current.sideChatId === state.sideChatId && (!state.sessionId || current.sessionId === state.sessionId)
  }
  const liveFiles = () => companion ? companion.getFiles() : library.getSnapshot().draftResources
  return (
    <div className={css.footArea}>
      {above ? <button type="button" className={css.jump} onClick={() => {
        stick.current = true
        setAbove(false)
        if (scroll.current !== null) scroll.current.scrollTop = scroll.current.scrollHeight
      }}>{t('messages.latest')}</button> : null}
      {failed && hasTranscript ? (
        <div className={css.connectionNotice} role="status">
          <span>{failureText}</span>
          <button type="button" className={css.retry} onClick={onRetry}>{t('action.retry')}</button>
        </div>
      ) : state.phase === 'connecting' ? (
        <p className={css.connectionNotice} role="status">{t('conversation.connecting')}</p>
      ) : null}
      {comparisonBlocked ? <ComparisonBlocked t={t}/> : notice === null ? null : <p className={css.error} role="alert">{notice}</p>}
      {memoryState.notice === 'automatic' ? <p className={css.activity} role="status">{t('memory.notice.automatic')}</p> : null}
      {libraryState.error === 'load' ? <p className={css.error}>{t('library.error')}</p> : null}
      {!quote ? null : <button type="button" className={css.cancelQuote} onClick={() => setDraft(state.draft.slice(quote.length))}>{t('topics.dismissQuote')} ×</button>}
      <Composer
        t={t}
        draftOwner={JSON.stringify([topicId, topicWorkId])}
        conversation={{
          send: (text, refs, assistant) => companion ? conversation.send(text, refs, assistant, undefined, undefined, topicWorkId)
            : topicId === null ? conversation.send(text, refs, assistant)
            : conversation.send(text, refs, assistant, undefined, requestId => onRequest(topicId, requestId), topicWorkId),
          stop: expected => conversation.stop(expected), setDraft: text => setDraft(text),
        }}
        state={state}
        questionOwner={topicId === null || topicId.startsWith('side:') || state.running}
        onDraftChange={(text, submitted) => {
          if (submitted === undefined || (ownsDraft() && conversation.getSnapshot().draft === submitted)) setDraft(text)
        }}
        focusTick={focusTick}
        sendBlocked={blocked}
        previousResources={previousAttachments(state,messageResources)}
        resources={draftFiles.map(item => item.ref)}
        selectedResources={draftFiles.map(item => ({
          fileId: item.ref.fileId, versionId: item.ref.versionId,
          fileName: item.fileName, versionNumber: item.versionNumber,
          ...citationFields(item.ref),
        }))}
        assistantTaskId={assistantTaskId}
        library={library}
        onAttach={item => {
          if (ownsDraft()) setDraftFiles([...liveFiles().filter(file => file.ref.fileId !== item.ref.fileId), item])
        }}
        onAddResources={openPicker}
        onRemoveResource={fileId => setDraftFiles(draftFiles.filter(item => item.ref.fileId !== fileId))}
        onClearResources={() => {
          if (!draftFiles.length || !ownsDraft()) return
          const current = liveFiles()
          const remaining = withoutSubmitted(current, draftFiles)
          if (remaining.length !== current.length) setDraftFiles(remaining)
        }}
        runningResourceNote={t('library.nextRun')}
        assistantChoice={assistantChoice}
        assistants={assistants}
        onAssistantChoice={onAssistantChoice}
      />
    </div>
  )
}
