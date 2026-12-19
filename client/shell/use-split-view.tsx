import { useState } from 'react'
import { ConversationPage } from '../conversation/page.tsx'
import { type AthenaRootProps } from './root-types.tsx'
import type { useWorkspaceNavigation } from './use-workspace-navigation.tsx'
import type { useWorkspaceActions } from './use-workspace-actions.tsx'
import type { useLibraryNavigation } from './use-library-navigation.tsx'

type Inputs = Pick<AthenaRootProps, 't' | 'work' | 'goals' | 'library' | 'memory'>
  & Pick<ReturnType<typeof useWorkspaceNavigation>, 'workState' | 'view' | 'topic' | 'topicWorkId' | 'approvalState' | 'sideBySide' | 'other' | 'sideTitles' | 'setOverview' | 'setSideBySide' | 'chooseTopic' | 'attach' | 'readingAlongside' | 'assistantState'>
  & Pick<ReturnType<typeof useWorkspaceActions>, 'continueArtifactWork'>
  & Pick<ReturnType<typeof useLibraryNavigation>, 'startNewWorkFromArtifact'>

/** use split view. */
export function useSplitView({
  workState, view, topic, topicWorkId, approvalState, sideBySide, other, t, sideTitles, setOverview,
  setSideBySide, chooseTopic, attach, readingAlongside, work, goals, library, memory,
  assistantState, startNewWorkFromArtifact, continueArtifactWork
}: Inputs) {
  const { index } = workState
  const discussion = view === 'conversation' && index !== null
    ? (topic !== null ? (topicWorkId === null ? [] : [topicWorkId]) : workState.focus?.selectedTaskId !== undefined
      ? [workState.focus.selectedTaskId] : index.discussionTaskIds ?? []).flatMap(taskId => {
        const task = index.tasks.find(item => item.taskId === taskId)
        return task === undefined ? [] : [task]
      }) : []
  const pending = approvalState.pending[0]
  const activityTasks = [...new Map([
    ...(workState.index?.tasks ?? []),
    ...(workState.recent ?? []),
    ...(workState.pinned ?? []),
    ...(workState.taskList ?? []),
  ].map(task => [task.taskId, task])).values()]

  const [splitWidth, setSplitWidth] = useState(43)
  const parallel = view === 'conversation'
  const leftId = topic?.startsWith('side:') ? topic : null
  const split = sideBySide && (!parallel || (other.id !== undefined && other.id !== leftId))
  const rightId = parallel ? other.id ?? null : topic
  const choices = [{ id: null, title: t('topics.main') }, ...sideTitles.filter(chat => !chat.archived || chat.id === rightId)]
    .filter(item => !parallel || item.id !== leftId)
  const toggleSplit = () => {
    setOverview(false)
    if (!split && parallel) {
      const target = other.id !== undefined && other.id !== leftId ? other.id : choices[0]?.id
      other.choose(target === undefined ? 'side:' + crypto.randomUUID() : target, target === undefined)
    }
    setSideBySide(!split)
  }
  const openRight = (choice: string | null) => {
    const id = choice === '@new' ? 'side:' + crypto.randomUUID() : choice
    if (parallel) other.choose(id, choice === '@new')
    else chooseTopic(id)
  }
  const sibling = parallel && split ? <ConversationPage
    key={String(rightId) + (other.state.sessionId ?? '')}
    topicId={rightId} positions={other.positions}
    onRequest={attach} topicWorkId={other.state.sessionId === null ? null : other.index?.discussionTaskIds?.at(-1) ?? null}
    blocked={false} t={t} state={other.state} companion={{ ...other, onRead: () => { readingAlongside.current = true } }}
    conversation={other.chat} work={work} goals={goals} library={library} memory={memory}
    assistantChoice={other.assistant} assistants={assistantState.assistants}
    onAssistantChoice={(choice, submitted) => other.setAssistant(current => !submitted || current === submitted ? choice : current)}
    focusTick={other.focusTick} onRetry={() => { void other.chat.open() }}
    onStartNewWorkFromArtifact={startNewWorkFromArtifact} onContinueArtifactWork={continueArtifactWork}
  /> : null
  return {
    activityTasks, pending, setSplitWidth, parallel, split, toggleSplit, discussion, splitWidth,
    rightId, openRight, choices, sibling
  }
}
