import { RecoveryContext } from '../conversation/reply-failure.tsx'
import { openWorkSections } from '../state/work/open-sections.ts'
import { WorkAssistantContext } from '../conversation/work-assistant.tsx'
import { VoiceContext } from '../conversation/voice.ts'
import { ScheduleContext } from '../schedules/context.tsx'
import { zh, en } from '../locales/schedules.ts'
import { useState, useEffect, useSyncExternalStore } from 'react'
import { pendingTopics } from '../state/questions.ts'
import { signalWorkspaceReady } from '../state/panel-mode.ts'
import { IdentityProvider } from './identity.tsx'
import { QuickFlyout } from './quick-flyout.tsx'
import { LabProvider } from '../conversation/consultation.tsx'
import { FirstTurnComparison } from '../conversation/first-comparison.tsx'
import { ComparisonDraft } from '../conversation/comparison-draft.tsx'
import { QuestionsContext } from '../conversation/question-panel.tsx'
import { ApprovalCard, ApprovalNotice } from './approval-card.tsx'
import { QuickBar } from './quick-bar.tsx'
import { Sidebar } from './sidebar.tsx'
import { Topbar } from './topbar.tsx'
import css from './shell.module.css'
import { type AthenaRootProps } from './root-types.tsx'
import { useWorkspaceNavigation } from './use-workspace-navigation.tsx'
import { useQuickDrafts } from './use-quick-drafts.tsx'
import { useWorkspaceActions } from './use-workspace-actions.tsx'
import { useMaterialPicker } from './use-material-picker.tsx'
import { useLibraryNavigation } from './use-library-navigation.tsx'
import { useSplitView } from './use-split-view.tsx'
import { useWorkspacePanes } from './use-workspace-panes.tsx'
import { renderWorkspaceContent } from './workspace-content.tsx'
import { renderWorkspacePicker } from './workspace-picker.tsx'
import { renderWorkspaceOverlays } from './workspace-overlays.tsx'

export { type AthenaRootInjected, type AthenaRootProps } from './root-types.tsx'

/** Athena application frame. */
export function AthenaRoot({
  scheduleAPI, voice, t, conversation, alongside, shortcut, approvals, questions, panel, work, goals, library, memory, identity, assistants, modelConnections, lab, renderSlot,
}: AthenaRootProps) {
  const [scheduleId,selectSchedule] = useState('')
  useEffect(signalWorkspaceReady, [])
  const {
    mode, readingAlongside, panelState, view, quickVisible, sideBySide, state, workState, setOverview,
    setFocusTick, chooseTopic, setSideBySide, setView, sideIdFor, setArtifactContinuation,
    artifactContinuationSequence, narrow, closeDetails, libraryState, quickGeneration, goalState,
    navigate, libraryMode, libraryRelationRequestId, setLibraryMode, setLibraryRelationId,
    setLibraryLinkedFiles, setLibraryLinksCursor, libraryRelationId, topic, topicWorkId,
    approvalState, other, sideTitles, attach, assistantState, positions, receiptButtons, projected,
    focusTick, shortcutState, shortcutRecords, closeQuick, directoryPickerError, libraryLinkedFiles,
    libraryLinksCursor, setDirectoryPickerError, settingsTarget, artifactContinuation, modalDetails,
    readingDocument, selectedReadVersion, readerFile, readerVersionId, showOverview, titles, drafts,
    activeTitle, modelState, openPreferences, openModelSettings, openLibrarySettings, toggleQuick
  } = useWorkspaceNavigation({
    t, conversation, approvals, panel, work, goals, library, memory, assistants, modelConnections,
    shortcut, alongside
  })
  const waiting = useSyncExternalStore(questions.subscribe, questions.snapshot, questions.snapshot)
  const awaitingReply = pendingTopics(waiting, state.mainSessionId, sideTitles, shortcutState)
  const firstWaiting = awaitingReply[0]
  const sections = workState.today && !workState.todayError ? openWorkSections(workState.today) : null
  const pendingCount = sections?.pending.length ?? 0
  const running = Boolean(sections?.active.length)
  const unread = Boolean(workState.unreadResultSeq)
  useEffect(() => {
    window.dshDesktop?.panel?.setIndicators?.({ pending: pendingCount, running, unread })
  }, [pendingCount, running, unread])
  const {
    setQuickDrafts, setPickerGoalId, setQuickPickerInputsTaskId, setQuickPickerTaskId,
    setQuickPickerSelection, quickDrafts, setQuickPickerScope, setQuickPickerOpen, quickPickerOpen,
    materialSelection, pickerGoalId, quickPickerInputsTaskId, quickPickerTaskId, quickPickerScope,
    quickPickerSelection
  } = useQuickDrafts({
    mode, readingAlongside, library, panelState, view, quickVisible, sideBySide, assistants, state,
    workState
  })
  const {
    continueArtifactWork, openTask, loadExecutionAssistant, locateMessage, reloadContext, visitTopic,
    startNewWork, showWorkspace
  } = useWorkspaceActions({
    setOverview, setFocusTick, panel, state, chooseTopic, setSideBySide, setView, work, mode, library,
    view, quickVisible, workState, sideIdFor, setArtifactContinuation, artifactContinuationSequence,
    assistants, narrow, closeDetails, conversation
  })
  const {
    patchQuickDraft, openQuickPicker, readQuickDetail, readQuickPlan, openQuickMaterials,
    chooseGoalMaterials, quickPickerFiles, confirmQuickPicker
  } = useMaterialPicker({
    work, setQuickDrafts, setPickerGoalId, setQuickPickerInputsTaskId, setQuickPickerTaskId,
    setQuickPickerSelection, quickDrafts, setQuickPickerScope, libraryState, library,
    setQuickPickerOpen, panel, quickGeneration, quickPickerOpen, materialSelection, goalState, goals,
    pickerGoalId, quickPickerInputsTaskId, quickPickerTaskId
  })
  const {
    startNewWorkFromArtifact, showActivity, showWorkList, workEntry, returnToWork, returnToActivity, showLinkedGoal, startTaskDraft, changeLibraryMode,
    selectLibraryRelation, activateLibraryMode, loadLibraryLinks, showMemory, showGoals, showLibrary
  } = useLibraryNavigation({
    navigate, work, goals, libraryMode, library, setView, memory, libraryRelationRequestId,
    setLibraryMode, setLibraryRelationId, setLibraryLinkedFiles, setLibraryLinksCursor, libraryState,
    view, goalState, libraryRelationId, workState, chooseTopic, sideIdFor, conversation, t,
    setFocusTick, panel
  })
  const {
    activityTasks, pending, setSplitWidth, parallel, split, toggleSplit, discussion, splitWidth,
    rightId, openRight, choices, sibling
  } = useSplitView({
    workState, view, topic, topicWorkId, approvalState, sideBySide, other, t, sideTitles, setOverview,
    setSideBySide, chooseTopic, attach, readingAlongside, work, goals, library, memory,
    assistantState, startNewWorkFromArtifact, continueArtifactWork
  })
  const { chat, resize, quickPanel } = useWorkspacePanes({
    onReturnToQuestion: firstWaiting === undefined || state.sending ? undefined : () => visitTopic(firstWaiting),
    view, topic, state, positions, receiptButtons, attach, topicWorkId, projected, t, conversation, work,
    goals, library, memory, assistantState, assistants, focusTick, startNewWorkFromArtifact,
    continueArtifactWork, quickVisible, panelState, shortcutState, shortcut, workState,
    shortcutRecords, activityTasks, mode, closeQuick, openTask, panel, showActivity, showWorkList, goalState, showLinkedGoal,
    pending, quickDrafts, patchQuickDraft, openQuickPicker, readQuickDetail, readQuickPlan,
    openQuickMaterials, sideIdFor, setSplitWidth
  })
  return (
    <RecoveryContext.Provider value={{ models: modelState, openSettings: openModelSettings }}>
    <LabProvider store={lab}>
    <QuestionsContext.Provider value={questions}>
    <WorkAssistantContext.Provider value={assistants}>
    <VoiceContext.Provider value={voice}>
    <ScheduleContext.Provider value={{...(scheduleAPI ? {api:scheduleAPI}:{}),id:scheduleId,labels:t('topics.search') === '搜索' ? zh : en,
      open:id=>{selectSchedule(id); navigate('schedules')} }}>
    <IdentityProvider store={identity} memory={memory} onOpenTask={openTask}>
    <div className={css.app} data-mode={mode}>
      {renderSlot('shell.overlay', {}, { only: 'schedule.delete-toast' })}
      {mode === 'workspace' ? (
        <Sidebar
          t={t}
          view={view}
          inert={modalDetails}
          onConversation={() => visitTopic(null)}
          topics={[...sideTitles, ...titles]}
          onChangeTopic={async change => {
            const id = 'side:' + change.id
            const removed = change.action === 'archive' || change.action === 'delete'
            if (removed && ((topic === id && state.sending) || (other.id === id && other.state.sending))) throw new Error('chat busy')
            const result = await conversation.changeSideChat(change)
            if (!result.changed) return result
            if (removed) {
              if (topic === id) visitTopic(null)
              if (other.id === id) { setSideBySide(false); other.choose(null) }
              if (change.action === 'delete') {
                drafts.delete(id)
                lab.releaseDraft(change.id)
                positions.delete(id)
                other.positions.delete(id)
                if (shortcut.chat.getSnapshot().sideChatId === change.id) shortcut.chat.useSession(null)
              }
            }
            await work.refresh()
            return result
          }}
          messages={projected.messages}
          searchSessions={conversation.searchSessions}
          searchWork={work.queryWork}
          onInspectTask={taskId => { void work.openTask(taskId, false) }}
          onReadFile={(fileId, versionId, beforeOpen) => library.openFile(fileId, versionId, undefined, beforeOpen)}
          mainSessionId={state.mainSessionId}
          pendingTopics={awaitingReply}
          selectedTopic={topic}
          selectedTaskId={workState.drawerTaskId ?? workState.focus?.selectedTaskId ?? null}
          onTopic={visitTopic}
          onLab={() => navigate('lab')}
          onSettings={openPreferences}
          recent={workState.recent ?? []}
          pinned={workState.pinned ?? []}
          onOpenTask={openTask}
          onSetPinned={(taskId, pinned) => { void work.setPinned(taskId, pinned) }}
          onWorkList={showWorkList}
          onSchedules={() => {selectSchedule(''); navigate('schedules')}}
          onActivity={showActivity}
          onGoals={showGoals}
          onLibrary={showLibrary}
          onNewWork={startNewWork}
        />
      ) : null}
      <main className={css.main} {...(modalDetails ? { inert: '' } : {})} data-chat={mode === 'workspace' && view === 'conversation'} data-split={split}>
        {mode === 'workspace' ? (
          <Topbar indicators={{ pending: pendingCount, running, unread }}
            t={t}
            title={view === 'work' ? t('nav.work')
              : view === 'conversation' ? topic === null ? t('topics.all') : activeTitle ?? t('action.newWork')
                : view === 'schedules' ? t('nav.schedules')
                  : view === 'lab' ? t('lab.title')
                  : view === 'settings' ? t('settings.title')
                  : view === 'goals' ? t('nav.goals')
                    : view === 'library' ? t('nav.library') : view === 'memory' ? t('nav.memory') : t('nav.activity')}
            models={modelState}
            {...view === 'conversation' ? {} : {
              backLabel: t(returnToWork ? 'nav.backWork' : returnToActivity ? 'activity.back' : view === 'memory' ? 'nav.settings' : 'nav.backChat'),
              onBack: () => navigate(returnToWork ? 'work' : returnToActivity ? 'activity' : view === 'memory' ? 'settings' : 'conversation'),
            }}
            onModelSettings={openModelSettings}
            onQuick={toggleQuick} overview={showOverview}
            split={split} onSplit={toggleSplit}
            discussion={discussion}
            onOpenDiscussion={taskId => { void work.openTask(taskId, false) }}
          />
        ) : (
          <QuickBar
            t={t}
            models={modelState}
            onModelSettings={openModelSettings}
            onExpand={showWorkspace}
            onHide={() => panel.hide()}
          />
        )}
        {workState.error === 'review' && workState.drawerTaskId === null ? <div role="alert" className={css.reviewError}>
          {t('work.reviewFailure')} <button type="button" onClick={() => { void work.refresh() }}>{t('action.retry')}</button>
        </div> : null}
        {pending !== undefined ? <ApprovalCard t={t} pending={pending} /> : state.approvalIssue !== undefined
          ? <ApprovalNotice t={t} issue={state.approvalIssue} stop={() => { void conversation.stop() }} /> : null}
        {mode === 'workspace' && split && parallel && workState.sideChats && <>
          <FirstTurnComparison t={t} chats={workState.sideChats}
            leftId={topic} rightId={rightId} left={state} right={other.state}/>
          <ComparisonDraft t={t} library={library} chats={workState.sideChats}
            leftId={topic} rightId={rightId} left={state} right={other.state} prepare={other.prepareComparison}
            blank={!other.state.sending && !other.state.running && other.state.draft==='' && other.files.length===0}/>
        </>}
        {mode === 'workspace' ? (
          <div className={css.panes} data-split={split}>
          {renderWorkspaceContent({
            view, workEntry, returnToWork, returnToActivity, showLinkedGoal, renderSlot, t, workState, openTask, work, chat, activityTasks, goalState, library,
            chooseGoalMaterials, goals, startTaskDraft, directoryPickerError, libraryMode, libraryState,
            libraryLinkedFiles, libraryRelationId, libraryLinksCursor, changeLibraryMode,
            selectLibraryRelation, startNewWorkFromArtifact, setDirectoryPickerError, activateLibraryMode,
            loadLibraryLinks, showMemory, settingsTarget, conversation, modelConnections, lab, assistants,
            assistantState, memory, openLibrarySettings, setSideBySide
          })}
          {split ? <>
            <div role="separator" aria-label={t('topics.resize')} aria-orientation="vertical" aria-valuenow={splitWidth}
              aria-valuemin={34} aria-valuemax={58} tabIndex={0} className={css.grip}
              onKeyDown={event => {
                if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
                  event.preventDefault()
                  resize(splitWidth + (event.key === 'ArrowLeft' ? 2 : -2))
                }
              }}
              onPointerDown={event => event.currentTarget.setPointerCapture(event.pointerId)}
              onPointerMove={event => {
                if (!event.currentTarget.hasPointerCapture(event.pointerId)) return
                const rect = event.currentTarget.parentElement!.getBoundingClientRect()
                resize((rect.right - event.clientX) / rect.width * 100)
              }}
              onDoubleClick={() => resize(43)} />
            <aside className={css.chatPane} aria-label={t('topics.split')} style={{ width: String(splitWidth) + '%' }}>
              <header>
                <select aria-label={t('topics.chooseChat')} value={rightId ?? ''}
                  disabled={parallel ? other.state.sending : state.sending}
                  onChange={event => openRight(event.target.value || null)}>
                  {!choices.some(item => item.id === rightId) ? <option value={rightId ?? ''}>{parallel ? t('topics.newChat') : activeTitle ?? t('topics.newChat')}</option> : null}
                  {choices.map(item => <option key={item.id ?? 'main'} value={item.id ?? ''}>{item.title}</option>)}
                  <option value="@new">＋ {t('topics.newChat')}</option>
                </select>
                <button type="button" disabled={state.sending || (parallel && other.state.sending)}
                  onClick={() => visitTopic(rightId)}>{t('topics.maximize')}</button>
                <button type="button" onClick={() => setSideBySide(false)} aria-label={t('topics.unsplit')}>×</button>
              </header>
              {sibling ?? chat}
            </aside>
          </> : null}
          </div>
        ) : (
          quickPanel
        )}
        {renderWorkspacePicker({
          quickPickerOpen, t, pickerGoalId, quickPickerInputsTaskId, quickPickerScope, libraryState, quickPickerFiles,
          quickPickerSelection, setQuickPickerScope, library, setQuickPickerSelection, setQuickPickerOpen,
          confirmQuickPicker
        })}
      </main>
      {renderWorkspaceOverlays({
        mode, workState, t, work, library, assistantState, assistants, loadExecutionAssistant,
        artifactContinuation, modalDetails, closeDetails, locateMessage,
        startTaskDraft, reloadContext, openTask, libraryState, readingDocument, selectedReadVersion,
        readerFile, readerVersionId, readingAlongside, showOverview, parallel, split, other, view, setView, setSideBySide
      })}
      {showOverview && <QuickFlyout t={t} models={modelState} onModelSettings={openModelSettings} onClose={closeQuick}>{quickPanel}</QuickFlyout>}
    </div>
    </IdentityProvider>
    </ScheduleContext.Provider>
    </VoiceContext.Provider>
    </WorkAssistantContext.Provider>
    </QuestionsContext.Provider>
    </LabProvider>
    </RecoveryContext.Provider>
  )
}
