import { ReplyFailure } from '../conversation/reply-failure.tsx'
import { RetryDraft } from './retry-draft.tsx'
import type { comparisonRows } from './turn-presentation.ts'
import { ComparisonStats } from './comparison-metrics.tsx'
import { DelegationCard } from './delegation-card.tsx'
import { QuestionFeedback } from './consultation.tsx'
import questionCss from './question-panel.module.css'
import { QuestionRecap } from './question-panel.tsx'
import { ClarificationOptions } from './clarification-options.tsx'
import { ScheduleCard } from '../schedules/context.tsx'
import { Fragment } from 'react'
import type { AthenaPlanValue as PlanValue } from '@athena/contracts'
import { PlanCard } from './plan-card.tsx'
import { ResultCard } from './result-card.tsx'
import { ResourceReference } from './resource-reference.tsx'
import { ArtifactCard } from '../library/artifact-card.tsx'
import { hasVisibleAssistantContent } from './message-visibility.ts'
import { WorkReceipt } from './work-receipt.tsx'
import { WorkActionCard } from './work-action-card.tsx'
import { ReplyContent } from './reply-content.tsx'
import { ThinkingPanel } from './thinking-panel.tsx'
import { ReplyCopy } from './reply-copy.tsx'
import css from './conversation.module.css'
import { planKeyOf, MemoryProposalActions, reactionsForChat, type ConversationPageProps } from './page-types.tsx'
import type { useTranscriptScroll } from './use-transcript-scroll.tsx'
import type { useChatState } from './use-chat-state.tsx'
import type { useTranscript } from './use-transcript.tsx'
import type { useTurnCards } from './use-turn-cards.tsx'

type Inputs = { metricsFor: ReturnType<typeof comparisonRows>; companion: ConversationPageProps['companion'] }
  & Pick<ReturnType<typeof useChatState>, 'draftFiles' | 'setDraftFiles'>
  & { receiptButtons: ConversationPageProps['receiptButtons'] }
  & Pick<ConversationPageProps, 'state' | 't' | 'blocked' | 'memory' | 'onContinueArtifactWork' | 'work' | 'onStartNewWorkFromArtifact' | 'conversation' | 'topicId' | 'topicWorkId' | 'library'>
  & Pick<ReturnType<typeof useTranscriptScroll>, 'scroll'>
  & Pick<ReturnType<typeof useChatState>, 'setDraft' | 'messageResources' | 'workState' | 'cards' | 'openFile' | 'preview' | 'reactionMenu' | 'reactions' | 'setReactionMenu' | 'setReactions' | 'actions' | 'setEditing'>
  & Pick<ReturnType<typeof useTranscript>, 'attachmentOwners' | 'finalReplies' | 'requestIds' | 'indexedTurns' | 'finalTurns' | 'shownOutputs'>
  & ReturnType<typeof useTurnCards>

/** Keep the popup in view even when a long reply is only partly visible. */
function revealReactions(node: HTMLDivElement | null) {
  node?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' })
}

/** turn row. */
export function renderTurnRow({
  state, t, blocked, setDraft, draftFiles, setDraftFiles, memory, messageResources, workState, attachmentOwners, cards, plans,
  resultsFor, refreshingCards, finalReplies, requestIds, indexedTurns, details, companion, openFile, preview,
  onContinueArtifactWork, work, onStartNewWorkFromArtifact, receiptButtons, reactionMenu, reactions,
  library, conversation, scroll, setReactionMenu, setReactions, topicId, topicWorkId,
  actions, finalTurns, shownOutputs, setEditing, metricsFor
}: Inputs) {
  const allowFeedback = !state.sideChatId || workState.sideChats?.some(chat => chat.sessionId === state.sessionId && !chat.labGroup)
  const cardBusy = workState.busy || refreshingCards
  return (
    <>
    {state.messages.map((message) => {
      const metrics = metricsFor?.(message)
      if (message.role === 'reply-failed') {
        return <article key={message.id} className={css.assistantMessage}>
        {message.text === '' ? null : <ReplyContent t={t} text={message.text} />}
        <p className={css.error}><ReplyFailure t={t} latest={message === state.messages.at(-1)} stopped={message.stopped} /></p>
        {message === state.messages.at(-1) && <RetryDraft key={JSON.stringify([state.sessionId,topicId])}
          t={t} library={library} page={messageResources} messages={state.messages} sessionId={state.sessionId}
          disabled={state.draft!=='' || blocked || state.sending || state.running} hasFiles={draftFiles.length>0}
          className={css.retry} restore={(text,files)=>{
            const latest = conversation.getSnapshot()
            if (latest.sessionId!==state.sessionId || latest.sideChatId!==state.sideChatId ||
              latest.sending || latest.running || latest.draft!=='') return
            if (files && (companion ? companion.getFiles() : library.getSnapshot().draftResources).length) return
            setDraft(text)
            if (files) setDraftFiles(files)
            scroll.current?.parentElement?.querySelector('textarea')?.focus()
          }} />}
        {metrics && <ComparisonStats t={t} metrics={metrics} />}
      </article>
      }
      if (message.role === 'tool' && message.delegation) {
        return <DelegationCard key={message.id} t={t} report={message.delegation} />
      }
      if(message.role==='tool' && message.decision)return <QuestionRecap key={message.id} decision={message.decision} t={t}/>
      const proposal = message.role === 'tool' && message.toolCallId !== undefined
        ? memory.proposalForToolCall(message.toolCallId)
        : undefined
      if (message.role === 'tool' && proposal === undefined) return null
      const userRequestId = message.role === 'user' ? message.requestId : undefined
      const messageSeq = Number(message.id)
      const noticeTime = message.scheduleNotice ? state.messageTimes?.get(message.id) : undefined
      const sourceRefs = message.role === 'user' ? messageResources[String(messageSeq)] ?? [] : []
      const messageArtifacts = message.role === 'assistant' && Number.isSafeInteger(messageSeq)
        ? message.summaryFiles ?? (workState.messageArtifacts[String(messageSeq)] ?? []).filter(file =>
          attachmentOwners.get([file.taskId, file.fileId, file.versionId].join(':')) === message.id) : []
      const cardRefs = cards.plans.get(message.id) ?? []
      const planList = cardRefs
        .map(ref => plans.get(planKeyOf(ref.planId, ref.version)))
        .filter((plan): plan is PlanValue => plan !== undefined)
      const resultRefs = cards.results.get(message.id) ?? []
      const resultRows = resultsFor(resultRefs)
      const showReply = finalReplies.has(message.id)
      const responseRequestId = !showReply || message.supplemental || message.turnSeq === undefined ? undefined
        : requestIds.get(message.turnSeq) ?? indexedTurns.get(message.turnSeq)?.requestId
      if (message.role === 'assistant'
        && !hasVisibleAssistantContent(showReply ? message.text : '',  messageArtifacts.length, planList.length + resultRows.length)) return null
      const binding = cards.bindings.get(message.id)
      const taskTitle = binding === undefined ? undefined : cards.tasks.get(binding.taskId)?.title
      const receiptTask = resultRefs[0]?.taskId ?? messageArtifacts[0]?.taskId
      const receiptTitle = receiptTask === undefined ? undefined : cards.tasks.get(receiptTask)?.title
      const delivered = messageArtifacts.find(file => file.kind === 'deliverable')
      const receiptExecutionId = resultRows[0]?.ref.executionId ?? delivered?.executionId
      const receiptDetail = resultRows[0]?.detail ?? (delivered && details.get(delivered.taskId))
      const showBody = message.role !== 'assistant' || showReply
      return (
        <Fragment key={message.id}>
          <article
            id={`${companion ? "alongside-" : ""}message-${message.id}`}
            className={message.role === 'user' ? css.userMessage : css.assistantMessage}
            data-comparison-stats={metrics ? true : undefined}
          >
            {!showBody || message.supplemental ? null : <span className={css.role}>{message.role === 'user' ? t('role.user') : message.role === 'tool' ? t('memory.proposalTitle') : t('role.assistant')}</span>}
            {showReply && message.deepSeekThinking && <ThinkingPanel t={t} output={message.deepSeekThinking} turnSeq={message.turnSeq} />}
            {!showBody ? null : message.role === 'tool' && proposal !== undefined
              ? <MemoryProposalActions t={t} row={proposal} store={memory} />
              : message.text === '' ? null : message.supplemental ? (
                <details className={css.followUp}>
                  <summary>{t('messages.followUp')}{receiptTitle === undefined ? '' : ' · ' + receiptTitle}</summary>
                  <ReplyContent t={t} text={message.text} />
                </details>
              ) : message.role === 'assistant' ? <ReplyContent t={t} text={message.text} paragraphCount={message.paragraphCount} />
                : <p className={css.text}>{message.text}</p>}
            {message.labPlan ? <small className={questionCss.note}>
              {t(message.labPlan.action==='direct'?'lab.direct':message.labPlan.action==='ask'?'lab.ask':'lab.assume')}
              {message.labPlan.detail && <> · {message.labPlan.detail}</>}
            </small> : message.labReader && <small className={questionCss.note}>
              {t(`lab.${message.labReader}`)}
            </small>}
            {message.labReview && showBody && <small className={questionCss.note}>
              {message.labReview.detail || t(message.labReview.outcome==='match'?'lab.matched':'lab.unchecked')}
            </small>}
            {message.clarificationOptions && showReply && message === state.messages.at(-1) && (
              <ClarificationOptions options={message.clarificationOptions} draft={state.draft} setDraft={setDraft}
                busy={state.running || state.sending || blocked} />
            )}
            {message.scheduleCards?.map(card => <ScheduleCard key={card.id} card={card}/>)}
            {message.scheduleFile && <button type="button" className={css.retry}
              onClick={()=>void openFile(message.scheduleFile!.fileId,message.scheduleFile!.versionId)}>{message.scheduleFile.name}</button>}
            {noticeTime ? <time className={css.noticeTime} dateTime={new Date(noticeTime).toISOString()}>
              {new Date(noticeTime).toLocaleString(t('topics.search') === '搜索' ? 'zh-CN' : 'en-US',
                { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })}
            </time> : null}
            {sourceRefs.map(reference => (
              <ResourceReference
                key={reference.linkId}
                fileName={reference.fileName}
                versionNumber={reference.versionNumber}
                {...reference.excerpt === undefined ? {} : { excerpt: reference.excerpt }}
                versionLabel={t('library.version')}
                openLabel={t('library.referenceOpen')}
                onOpen={() => { void openFile(reference.fileId, reference.versionId, reference.sourceExtractionId) }}
              />
            ))}
            {messageArtifacts.map((artifact) => {
              const detail = details.get(artifact.taskId)
              const pinned = detail?.results.find(row => row.executionId === artifact.executionId)
              const review = message.summaryFiles === undefined && artifact.kind === 'deliverable' && pinned !== undefined &&
                messageArtifacts.find(row => row.executionId === artifact.executionId && row.kind === 'deliverable') === artifact
              const plan = detail?.plans.find(item => item.version === artifact.planVersion) ?? detail?.plan
              const sourceStep = artifact.stepId === undefined ? undefined : plan?.steps.find(step => step.stepId === artifact.stepId)
              const sourceValue = sourceStep?.title ?? (artifact.messageSeq === undefined ? undefined : t('work.artifacts.analysis'))
              return <ArtifactCard
                key={`${artifact.artifactId}:${artifact.versionId}`}
                artifact={artifact}
                chat
                moreLabel={t('topics.more')}
                {...preview === undefined ? {} : { preview }}
                {...pinned === undefined || artifact.kind !== 'deliverable' ? {} : {
                  stateLabel: t(pinned.accepted === true ? 'work.result.accepted' : pinned.accepted === false ? 'work.result.changesRequested'
                    : detail?.status === 'cancelled' ? 'work.status.cancelled' : 'work.result.pending'),
                }}
                versions={workState.artifactVersionsById[artifact.artifactId] ?? []}
                processLabel={t('work.artifacts.process')}
                deliverableLabel={t('work.artifacts.deliverable')}
                versionLabel={t('library.version')}
                openLabel={t('work.drawer.view')}
                versionsLabel={t('work.artifacts.versions')}
                relatedWorkLabel={t('work.artifacts.viewProcess')}
                sourceLabel={t('work.artifacts.source')}
                formatLabel={t('work.artifacts.format')}
                otherFormatLabel={t('work.artifacts.otherFormat')}
                createdLabel={t('work.artifacts.created')}
                {...sourceValue === undefined ? {} : { sourceValue }}
                inputsLabel={t('work.artifacts.inputs')}
                {...!refreshingCards && detail?.status === 'awaiting_confirm' && pinned && pinned.accepted === undefined && detail.results.at(-1)?.executionId === pinned.executionId
                  ? { continueWorkLabel: t('work.artifacts.continueWork'), onContinueWork: onContinueArtifactWork }
                  : {}}
                newWorkLabel={t('work.artifacts.newWork')}
                onOpenVersion={(fileId, versionId) => { void openFile(fileId, versionId) }}
                onLoadVersions={() => { void work.loadArtifactVersions(artifact.artifactId) }}
                workDetailsLabel={t('work.drawer.title')}
                onOpenWork={(taskId) => { void work.openTask(taskId, false) }}
                onStartNewWork={onStartNewWorkFromArtifact}
                onOpenInputs={(taskId, _executionId, snapshotId) => {
                  void work.openTask(taskId, false).then(() => work.selectContextSnapshot(snapshotId))
                }}
              >
                {!review || pinned?.accepted !== undefined || pinned === undefined || detail?.status !== 'awaiting_confirm' ||
                  detail.results.at(-1)?.executionId !== pinned.executionId ? null : (
                    <ResultCard t={t} taskId={artifact.taskId} result={pinned} embedded compact hasLinkedOutputs busy={cardBusy} onConfirm={work.confirmResult.bind(work)} />
                  )}
              </ArtifactCard>
            })}
            {responseRequestId === undefined ? null : <WorkReceipt key={responseRequestId} t={t} requestId={responseRequestId}
              title={receiptTitle} preview={preview}
              receiptButtons={receiptButtons} executionId={receiptExecutionId}
              trace={message.turnSeq === undefined ? undefined : state.turnWork?.get(message.turnSeq)}
              output={messageArtifacts}
              run={receiptDetail?.executions.find(item => item.executionId === receiptExecutionId)}
              onRead={requestId => work.readRequestContext(requestId)}
              onOpenFile={(fileId, versionId, extractionId) => { void openFile(fileId, versionId, extractionId) }} />}
            {message.role === 'assistant' && showReply && message.text && !message.supplemental ? (
              <div className={css.messageTools} data-visible={reactionMenu === message.id || reactions[message.id] !== undefined}>
                {responseRequestId && state.sessionId && allowFeedback &&
                  <QuestionFeedback t={t} sessionId={state.sessionId} requestId={responseRequestId} />}
                <ReplyCopy key={JSON.stringify([state.sessionId, message.id, message.turnSeq, responseRequestId])}
                  t={t} message={message} state={state} library={library} messageResources={messageResources} />
                <button type="button" title={t('topics.quote')} aria-label={t('topics.quote')} onClick={() => {
                  const draft = conversation.getSnapshot().draft
                  setDraft(message.text.split('\n').map(line => '> ' + line).join('\n') + '\n\n' + draft)
                  scroll.current?.parentElement?.querySelector('textarea')?.focus()
                }}><svg viewBox="0 0 20 20" aria-hidden="true"><path d="M9 3 2 10l7 6v-4c4 0 6 1 9 5C17 10 14 7 9 7Z"/></svg></button>
                <button type="button" aria-label={t('topics.reaction')} aria-expanded={reactionMenu === message.id}
                  onClick={() => setReactionMenu(previous => previous === message.id ? undefined : message.id)}>
                  {reactions[message.id] ?? <svg viewBox="0 0 20 20" aria-hidden="true"><circle cx="10" cy="10" r="8"/><path d="M7 8h.1m5.9 0h.1M7 12q3 4 6 0"/></svg>}
                </button>
                {reactionMenu !== message.id ? null : <div className={css.reactions} ref={revealReactions}>
                  {reactionsForChat.map(mark => <button key={mark} type="button"
                    aria-pressed={reactions[message.id] === mark} onClick={() => {
                      const next = { ...reactions }
                      if (next[message.id] === mark) delete next[message.id]
                      else next[message.id] = mark
                      setReactions(next)
                      setReactionMenu(undefined)
                      try { localStorage.setItem('athena.reactions.' + state.sessionId, JSON.stringify(next)) } catch { /* best effort */ }
                    }}>{mark}</button>)}
                </div>}
              </div>
            ) : null}
            {metrics && <ComparisonStats t={t} metrics={metrics} />}
          </article>
          {taskTitle === undefined || topicId?.startsWith('side:') || taskTitle === cards.tasks.get(topicWorkId ?? '')?.title ? null : (
            <p className={css.taskTag}>{t('quick.work')} · {taskTitle}</p>
          )}
          {userRequestId === undefined ? null : actions.get(userRequestId)?.map(card => {
            const turn = cards.byRequest.get(card.continuationRequestId ?? card.actionId)?.turnSeq
            return <WorkActionCard key={card.actionId} t={t} card={card} onOpen={() => { void work.openTask(card.taskId, false) }}
              showResult={turn === undefined || !finalTurns.has(turn)} hiddenOutputKeys={shownOutputs}
              onOpenFile={(fileId, versionId) => { void openFile(fileId, versionId) }} />
          })}
          {planList.map(plan => (
            <PlanCard
              key={planKeyOf(plan.planId, plan.version)}
              t={t}
              plan={plan}
              busy={cardBusy}
              onApprove={(value) => { void work.approvePlan(value) }}
              onRevise={value => setEditing(value)}
            />
          ))}
          {resultRows.map(({ taskId, ref, detail }) => {
            const result = detail.results.find(item => item.executionId === ref.executionId)
            if (result === undefined || messageArtifacts.some(item => item.kind === 'deliverable' && item.executionId === ref.executionId)) return null
            return (
              <ResultCard
                key={ref.executionId}
                t={t}
                taskId={taskId}
                result={result}
                cancelled={detail.status === 'cancelled'}
                compact={showReply}
                hasLinkedOutputs={messageArtifacts.length > 0}
                busy={cardBusy}
                onConfirm={work.confirmResult.bind(work)}
              />
            )
          })}
        </Fragment>
      )
    })}
    </>
  )
}
