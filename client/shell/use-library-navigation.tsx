import { useCallback, useEffect } from 'react'
import { type LibraryViewMode } from '../library/page.tsx'
import { type AthenaRootProps } from './root-types.tsx'
import type { useWorkspaceNavigation } from './use-workspace-navigation.tsx'

type Inputs = Pick<AthenaRootProps, 'work' | 'goals' | 'library' | 'memory' | 'conversation' | 't' | 'panel'>
  & Pick<ReturnType<typeof useWorkspaceNavigation>, 'navigate' | 'libraryMode' | 'setView' | 'libraryRelationRequestId' | 'setLibraryMode' | 'setLibraryRelationId' | 'setLibraryLinkedFiles' | 'setLibraryLinksCursor' | 'libraryState' | 'view' | 'goalState' | 'libraryRelationId' | 'workState' | 'chooseTopic' | 'sideIdFor' | 'setFocusTick'>

/** use library navigation. */
export function useLibraryNavigation({
  navigate, work, goals, libraryMode, library, setView, memory, libraryRelationRequestId,
  setLibraryMode, setLibraryRelationId, setLibraryLinkedFiles, setLibraryLinksCursor, libraryState,
  view, goalState, libraryRelationId, workState, chooseTopic, sideIdFor, conversation, t,
  setFocusTick, panel
}: Inputs) {
  const showWorkList = useCallback((scope: 'all' | 'pinned') => {
    navigate('workList')
    void work.loadTaskList(scope)
  }, [work, navigate])

  const showActivity = useCallback(() => {
    navigate('activity')
  }, [navigate])

  const showGoals = useCallback(() => {
    navigate('goals')
    void goals.refresh()
  }, [goals, navigate])

  const showLibrary = useCallback(() => {
    navigate('library')
    if (libraryMode === 'recent') void library.loadRecent()
    else void library.start()
    void work.loadTaskList('all')
    void goals.refresh()
  }, [goals, library, libraryMode, work, navigate])

  const showMemory = useCallback(() => {
    setView('memory')
    void memory.load()
  }, [memory])

  const activateLibraryMode = useCallback((next: LibraryViewMode) => {
    libraryRelationRequestId.current += 1
    setLibraryMode(next)
    setLibraryRelationId(undefined)
    setLibraryLinkedFiles([])
    setLibraryLinksCursor(undefined)
  }, [])

  const changeLibraryMode = useCallback((next: LibraryViewMode) => {
    activateLibraryMode(next)
    if (next === 'recent') void library.loadRecent()
    if (next === 'folders' && libraryState.selectedRootId !== null) void library.loadLocation(libraryState.selectedRootId, '')
    if (next === 'work') void work.loadTaskList('all')
    if (next === 'goal') void goals.refresh()
  }, [activateLibraryMode, goals, library, libraryState.selectedRootId, work])

  const loadLibraryLinks = useCallback(async (targetKind: 'task' | 'goal', targetId: string, cursor?: string) => {
    const requestId = ++libraryRelationRequestId.current
    const result = await library.links({ targetKind, targetId, ...(cursor === undefined ? {} : { cursor }) })
    if (requestId !== libraryRelationRequestId.current || result === null) return
    setLibraryLinkedFiles(previous => cursor === undefined ? result.items : [...previous, ...result.items])
    setLibraryLinksCursor(result.nextCursor)
  }, [library])

  const selectLibraryRelation = useCallback((relationId: string) => {
    libraryRelationRequestId.current += 1
    setLibraryRelationId(relationId)
    const targetKind = libraryMode === 'work' ? 'task' : 'goal'
    setLibraryLinkedFiles([])
    setLibraryLinksCursor(undefined)
    void loadLibraryLinks(targetKind, relationId)
    if (targetKind === 'goal') void goals.selectGoal(relationId)
  }, [goals, libraryMode, loadLibraryLinks])

  useEffect(() => {
    if (view === 'goals') {
      void work.loadRelationArtifacts(goalState.linkedTasks.filter(task => task.status === 'confirmed').map(task => task.taskId))
      return
    }
    if (view !== 'library' || libraryRelationId === undefined) {
      void work.loadRelationArtifacts([])
      return
    }
    if (libraryMode === 'work') {
      void work.loadRelationArtifacts([libraryRelationId])
    } else if (libraryMode === 'goal') {
      if (goalState.selectedGoalId !== libraryRelationId) void goals.selectGoal(libraryRelationId)
      else void work.loadRelationArtifacts(goalState.linkedTasks.map(task => task.taskId))
    } else {
      void work.loadRelationArtifacts([])
    }
    return
  }, [goalState.linkedTasks, goalState.selectedGoalId, goals, libraryMode, libraryRelationId, view, work, workState.artifactRevision])

  useEffect(() => {
    if (view !== 'library' || libraryRelationId === undefined || (libraryMode !== 'work' && libraryMode !== 'goal')) return
    void loadLibraryLinks(libraryMode === 'work' ? 'task' : 'goal', libraryRelationId)
  }, [libraryMode, libraryRelationId, loadLibraryLinks, view, workState.artifactRevision])

  useEffect(() => {
    const event = workState.extractionReadyEvent
    if (event !== null) void library.onExtractionReady(event.fileId, event.versionId, event.extractionId, event.extractionState)
  }, [library, workState.extractionRevision])

  const startTaskDraft = useCallback((taskId: string, draft: string) => {
    void work.readDetail(taskId).then(async (detail) => {
      if (detail === undefined) return
      chooseTopic(sideIdFor(taskId))
      if (!await conversation.whenReady()) return
      await work.selectDiscussionTask(taskId)
      work.closeDrawer()
      conversation.setDraft(`${t('conversation.work.startNamed').replace('{title}', detail.title)}\n\n${draft}`)
      setView('conversation')
    })
  }, [chooseTopic, conversation, t, work, sideIdFor])

  const startNewWorkFromArtifact = useCallback((fileId: string, versionId: string) => {
    void (async () => {
      const cleared = await work.clearDiscussion()
      if (!cleared) return
      chooseTopic('side:' + crypto.randomUUID())
      const source = await library.stageVersionForNewWork(fileId, versionId)
      if (source === null) return
      work.closeDrawer()
      conversation.setDraft(`${t('work.artifacts.newWorkPrompt')}\n\n${source.fileName} · ${t('library.version')} ${source.versionNumber}`)
      setView('conversation')
      setFocusTick(tick => tick + 1)
      panel.setMode('workspace')
    })()
  }, [chooseTopic, conversation, library, panel, t, work])
  return {
    startNewWorkFromArtifact, showActivity, showWorkList, startTaskDraft, changeLibraryMode,
    selectLibraryRelation, activateLibraryMode, loadLibraryLinks, showMemory, showGoals, showLibrary
  }
}
