import { ReplyFailure } from '../conversation/reply-failure.tsx'
import { RetryDraft } from '../conversation/retry-draft.tsx'
import { QuestionRecap } from '../conversation/question-panel.tsx'
import { Fragment } from 'react'
import { WorkActionCard } from '../conversation/work-action-card.tsx'
import { ConversationProgress, WorkReceipt } from '../conversation/work-receipt.tsx'
import { ReplyContent } from '../conversation/reply-content.tsx'
import { StreamingReply } from '../conversation/streaming-reply.tsx'
import { ThinkingPanel } from '../conversation/thinking-panel.tsx'
import css from './quick.module.css'
import { Icon, type QuickPanelProps } from './quick-panel-types.tsx'
import type { useQuickRoute } from './use-quick-route.tsx'
import type { useQuickActions } from './use-quick-actions.tsx'

type Inputs = Pick<QuickPanelProps, 't' | 'state' | 'conversation' | 'onDraftChange' | 'onReadReceipt' | 'onOpenFile' | 'work' | 'onOpenInWorkspace'>
  & Pick<ReturnType<typeof useQuickRoute>, 'task' | 'currentDetail' | 'messages' | 'workingHere' | 'isNew' | 'busyElsewhere'
    | 'requestIds' | 'bindings' | 'newSubmitting' | 'visibleReplies' | 'scroll' | 'stickToLatest'>
  & Pick<ReturnType<typeof useQuickActions>, 'draftId' | 'draft'>
  & { answering: boolean; closed: boolean; library: QuickPanelProps['library'] }

/** quick transcript. */
export function renderQuickTranscript({
  answering, closed, library,
  task, currentDetail, messages, workingHere, t, isNew, draftId, draft, busyElsewhere, state,
  onDraftChange, requestIds, bindings, onReadReceipt, onOpenFile, work, onOpenInWorkspace, conversation, scroll, stickToLatest,
  newSubmitting, visibleReplies
}: Inputs) {
  const hasLiveReply = workingHere && (state.streaming.length > 0 || (!!state.deepSeekThinking && !state.approvalIssue))
  const showProgress = (workingHere || (isNew && newSubmitting)) && !state.approvalIssue && !hasLiveReply
    && !messages.some(message => message.turnSeq === state.activeTurnSeq && visibleReplies.has(message.id))
  const progress = state.activeTurnSeq === undefined ? undefined : state.turnWork?.get(state.activeTurnSeq)
  return (
    <>
      {task === undefined ? null : <section className={css.chatContext}>
        {currentDetail === undefined ? null : <p>{currentDetail.task.objective}</p>}
        <p className={css.secondary}>{task.nextText}</p>
      </section>}
      {messages.length === 0 && !workingHere ? <p className={css.empty}>{t(isNew ? 'quick.newWorkPrompt' : 'quick.noMessages')}</p> : null}
      {messages.map(message => message.role === 'tool'
        ? message.decision && <QuestionRecap key={message.id} decision={message.decision} t={t} compact/>
        : message.role === 'reply-failed'
        ? <article key={message.id} className={css.reply}>
          {message.text === '' ? null : <ReplyContent t={t} text={message.text} />}
          <p className={css.notice}><ReplyFailure t={t} latest={message === messages.at(-1)} stopped={message.stopped} /></p>
          {!closed && draftId !== undefined && message === messages.at(-1) &&
            <RetryDraft key={draftId} t={t} library={library} sessionId={state.sessionId} messages={messages}
              disabled={draft.text!=='' || busyElsewhere || state.sending || state.running || answering || newSubmitting}
              hasFiles={draft.resources.length>0} className={css.secondaryButton}
              restore={(text,resources)=>onDraftChange(draftId,current=>
                current.text!=='' || (resources && current.resources.length>0) ? {} :
                  resources ? {text,resources} : {text})} />}
        </article>
        : <Fragment key={message.id}><article className={message.role === 'user' ? `${css.reply} ${css.replyUser}` : css.reply}>
          <span className={css.label}>{t(message.role === 'user' ? 'role.user' : message.supplemental ? 'messages.followUp' : 'role.assistant')}</span>
          {message.role === 'assistant' ? <>
            {message.deepSeekThinking && <ThinkingPanel t={t} output={message.deepSeekThinking} turnSeq={message.turnSeq} />}
            <ReplyContent t={t} text={message.text} paragraphCount={message.paragraphCount} />
            {(() => {
              if (message.turnSeq === undefined || message.supplemental) return null
              const requestId = requestIds.get(message.turnSeq) ?? bindings.find(binding => binding.turnSeq === message.turnSeq)?.requestId
              return requestId === undefined ? null : <WorkReceipt t={t} requestId={requestId} trace={state.turnWork?.get(message.turnSeq)}
                onRead={onReadReceipt} onOpenFile={onOpenFile} />
            })()}
          </> : <p className={css.text}>{message.text}</p>}
          {message.role !== 'assistant' ? null : (() => {
            // Details contain the latest versions for the whole task, including other chats.
            const outputs = work.messageArtifacts?.[message.id]?.filter(file => file.taskId === task?.taskId) ?? []
            return outputs.length === 0 ? null : <section className={css.detailCard}>
              <h3>{t('reply.outputs')}</h3>
              <ul className={css.files}>{outputs.map(file => <li key={`${file.artifactId}:${file.versionId}`}>
                <button type="button" onClick={() => onOpenFile(file.fileId, file.versionId)}>{file.name} · v{file.versionNumber}<Icon name="next" /></button>
              </li>)}</ul>
            </section>
          })()}
        </article>
        {message.requestId === undefined ? null : work.index?.actions?.filter(card => card.sourceRequestId === message.requestId).map(card => (
          <WorkActionCard key={card.actionId} t={t} card={card} onOpen={() => onOpenInWorkspace(card.taskId, false)} onOpenFile={onOpenFile} />
        ))}
        </Fragment>)}
      {answering ? null : hasLiveReply
        ? <StreamingReply t={t} state={state} conversation={conversation} scroll={scroll} stick={stickToLatest}
          className={css.reply} labelClass={css.label} />
        : showProgress && <ConversationProgress key={state.activeTurnSeq} t={t} thinking={!!state.thinking}
          pending={progress?.pending} pendingFile={progress?.pendingFile} />}
    </>
  )
}
