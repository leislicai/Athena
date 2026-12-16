import { ConversationPage } from '../conversation/page.tsx'
import { QuickPanel } from './quick-panel.tsx'
import { type AthenaRootProps } from './root-types.tsx'
import type { useWorkspaceNavigation } from './use-workspace-navigation.tsx'
import type { useQuickDrafts } from './use-quick-drafts.tsx'
import type { useWorkspaceActions } from './use-workspace-actions.tsx'
import type { useMaterialPicker } from './use-material-picker.tsx'
import type { useLibraryNavigation } from './use-library-navigation.tsx'
import type { useSplitView } from './use-split-view.tsx'

type Inputs = Pick<AthenaRootProps, 't' | 'conversation' | 'work' | 'goals' | 'library' | 'memory' | 'assistants' | 'shortcut' | 'panel'>
  & Pick<ReturnType<typeof useWorkspaceNavigation>, 'topic' | 'state' | 'positions' | 'receiptButtons' | 'attach' | 'topicWorkId' | 'projected' | 'assistantState' | 'focusTick' | 'quickVisible' | 'panelState' | 'shortcutState' | 'workState' | 'shortcutRecords' | 'mode' | 'closeQuick' | 'sideIdFor'>
  & Pick<ReturnType<typeof useQuickDrafts>, 'quickDrafts'>
  & Pick<ReturnType<typeof useWorkspaceActions>, 'continueArtifactWork' | 'openTask'>
  & Pick<ReturnType<typeof useMaterialPicker>, 'patchQuickDraft' | 'openQuickPicker' | 'readQuickDetail' | 'readQuickPlan' | 'openQuickMaterials'>
  & Pick<ReturnType<typeof useLibraryNavigation>, 'startNewWorkFromArtifact' | 'showActivity' | 'showWorkList'>
  & Pick<ReturnType<typeof useSplitView>, 'activityTasks' | 'pending' | 'setSplitWidth'>

/** use workspace panes. */
export function useWorkspacePanes({
  topic, state, positions, receiptButtons, attach, topicWorkId, projected, t, conversation, work,
  goals, library, memory, assistantState, assistants, focusTick, startNewWorkFromArtifact,
  continueArtifactWork, quickVisible, panelState, shortcutState, shortcut, workState,
  shortcutRecords, activityTasks, mode, closeQuick, openTask, panel, showActivity, showWorkList,
  pending, quickDrafts, patchQuickDraft, openQuickPicker, readQuickDetail, readQuickPlan,
  openQuickMaterials, sideIdFor, setSplitWidth
}: Inputs) {
  const chat = (
    <ConversationPage
      key={(topic ?? 'all') + (state.sessionId ?? '')}
      topicId={topic}
      positions={positions}
      receiptButtons={receiptButtons.current}
      onRequest={attach}
      topicWorkId={topicWorkId}
      blocked={state.running && !projected.running}
      t={t}
      state={projected}
      conversation={conversation}
      work={work}
      goals={goals}
      library={library}
      memory={memory}
      assistantChoice={assistantState.requestChoice}
      assistants={assistantState.assistants}
      onAssistantChoice={choice => assistants.setRequestChoice(choice)}
      focusTick={focusTick}
      onRetry={() => { void conversation.open() }}
      onStartNewWorkFromArtifact={startNewWorkFromArtifact}
      onContinueArtifactWork={continueArtifactWork}
    />
  )
  const quickPanel = quickVisible ? <QuickPanel
    key={panelState.focusToken}
    t={t}
    state={shortcutState}
    conversation={shortcut.chat}
    work={{ ...workState, index: shortcutRecords.index }}
    feed={{
      items: workState.activities ?? [], tasks: activityTasks, loading: workState.activityLoading,
      error: workState.error === 'load' && workState.activities === null,
      onRetry: () => { void work.loadActivity() },
      onOpenTask: (id, executionId) => {
        const button = mode === 'workspace' && executionId && receiptButtons.current.get(executionId)
        if (button) { closeQuick(); button.click() }
        else openTask(id, false)
      },
      onActivity: () => { panel.setMode('workspace'); showActivity() },
      onAllWork: () => { panel.setMode('workspace'); showWorkList('all') },
    }}
    pending={pending}
    assistants={assistantState.assistants}
    drafts={quickDrafts}
    onDraftChange={patchQuickDraft}
    onAddResources={openQuickPicker}
    onReadDetail={readQuickDetail}
    onReadPlan={readQuickPlan}
    onReadReceipt={requestId => work.readRequestContext(requestId)}
    onSupplement={openQuickMaterials}
    onResume={taskId => { void work.resumeTask(taskId) }}
    onApprove={plan => { void work.approvePlan(plan) }}
    onRevise={(plan, steps, summary) => work.revisePlan(plan, steps, summary)}
    onConfirmResult={(taskId, executionId, accepted, note) => { void work.confirmResult(taskId, executionId, accepted, note) }}
    onEnterWork={async taskId => {
      shortcut.chat.useSession(sideIdFor(taskId)?.slice(5) ?? null)
      return shortcut.chat.whenReady()
    }}
    onNewWork={async () => {
      shortcut.chat.useSession(crypto.randomUUID())
      return shortcut.chat.whenReady()
    }}
    onRefresh={() => { void work.refresh() }}
    onOpenInWorkspace={openTask}
    onOpenFile={(fileId, versionId, extractionId) => { void library.openFile(fileId, versionId, extractionId) }}
  /> : null
  const resize = (width: number) => setSplitWidth(Math.min(58, Math.max(34, Math.round(width))))
  return { chat, resize, quickPanel }
}
