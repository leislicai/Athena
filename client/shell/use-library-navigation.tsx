import { useCallback, useEffect, useRef, useState } from 'react'
import { type LibraryViewMode } from '../library/page.tsx'
import { type AthenaRootProps } from './root-types.tsx'
import type { useWorkspaceNavigation } from './use-workspace-navigation.tsx'

type Inputs = Pick<AthenaRootProps, 'work' | 'goals' | 'library' | 'memory' | 'conversation' | 't' | 'panel'>
  & Pick<ReturnType<typeof useWorkspaceNavigation>, 'navigate' | 'libraryMode' | 'setView' | 'libraryRelationRequestId' | 'setLibraryMode' | 'setLibraryRelationId' | 'setLibraryLinkedFiles' | 'setLibraryLinksCursor' | 'libraryState' | 'view' | 'goalState' | 'libraryRelationId' | 'workState' | 'chooseTopic' | 'sideIdFor' | 'setFocusTick'>

/** use library navigation. */
export function useLibraryNavigation({
  navigate, work, goals, libraryMode, library, setView, memory, libraryRelationRequestId,
  setLibraryMode, setLibraryRelationId, setLibraryLinkedFiles, setLibraryLinksCursor,
  view, goalState, libraryRelationId, workState, chooseTopic, sideIdFor, conversation, t,
  setFocusTick, panel
}: Inputs) {
  type Entry = 'today' | 'all' | 'pinned'
  const [workEntry, setWorkEntry] = useState<{ scope: Entry; request: number; search?: string }>({ scope: 'today', request: 0 })
  const showWorkList = useCallback((scope: Entry, search?: string) => {
    setWorkEntry(previous => ({ scope, request: previous.request + 1, ...(search ? { search } : {}) }))
    navigate('work')
  }, [navigate])

  const showActivity = useCallback(() => {
    navigate('activity')
    if (goals.getSnapshot().goals === null) void goals.refresh()
  }, [navigate, goals])

  // Keep exactly one work list alive while inspecting its linked goal.
  const [fromWork, setFromWork] = useState(false)
  const [fromActivity, setFromActivity] = useState(false)
  const returnToActivity = view === 'goals' && fromActivity
  const returnToWork = view === 'goals' && fromWork
  const goalRequest = useRef(0)
  useEffect(() => () => { goalRequest.current++ }, [view, workEntry.request])
  useEffect(() => {
    if (view !== 'goals') { setFromWork(false); setFromActivity(false) }
  }, [view])
  const showLinkedGoal = useCallback((id: string) => {
    const request = ++goalRequest.current
    const open = () => {
      if (request !== goalRequest.current || !goals.getSnapshot().goals?.some(goal => goal.goalId === id)) return false
      setFromWork(view === 'work' || returnToWork)
      setFromActivity(view === 'activity' || returnToActivity)
      navigate('goals')
      void goals.selectGoal(id)
      return true
    }
    if (open()) return
    // A fresh work page can arrive before the goal index or after a goal was removed.
    void work.refresh()
    void goals.refresh().then(open)
  }, [goals, navigate, work, view, returnToWork, returnToActivity])

  const showGoals = useCallback(() => {
    setFromWork(false)
    setFromActivity(false)
    navigate('goals')
    void goals.refresh()
  }, [goals, navigate])

  const showLibrary = useCallback(() => {
    navigate('library')
    void library.start()
    void work.loadTaskList('all')
    void goals.refresh()
  }, [goals, library, libraryMode, work, navigate])

  const showMemory = useCallback(() => {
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
    if (next === 'work') void work.loadTaskList('all')
    if (next === 'goal') void goals.refresh()
  }, [activateLibraryMode, goals, work])

  const loadLibraryLinks = useCallback(async (targetKind: 'task' | 'goal', targetId: string, cursor?: string) => {
    const requestId = ++libraryRelationRequestId.current
    const result = await library.links({ targetKind, targetId, ...(cursor === undefined ? {} : { cursor }) })
    if (requestId !== libraryRelationRequestId.current || result === null) return
    setLibraryLinkedFiles(previous => cursor === undefined ? result.items : [...previous, ...result.items])
    setLibraryLinksCursor(result.nextCursor)
  }, [library])

  const selectLibraryRelation = useCallback((relationId: string) => {
    if (relationId === libraryRelationId) return
    libraryRelationRequestId.current += 1
    setLibraryRelationId(relationId)
    setLibraryLinkedFiles([])
    setLibraryLinksCursor(undefined)
    // The effect below loads and clears artifacts after React commits the selected ID.
    // Writing to the external store here could re-enter selection before that commit.
  }, [libraryRelationId])

  // The goals page already receives all approved versions in its overview. Only the library
  // needs the complete artifact list, including drafts and in-progress files.
  const libraryTasks = view === 'library' && libraryMode === 'goal' ? goalState.linkedTasks : undefined
  useEffect(() => {
    if (view !== 'library' || libraryRelationId === undefined) {
      void work.loadRelationArtifacts([])
      return
    }
    if (libraryMode === 'work') {
      void work.loadRelationArtifacts([libraryRelationId])
    } else if (libraryTasks) {
      if (goalState.selectedGoalId !== libraryRelationId) {
        void work.loadRelationArtifacts([])
        void goals.selectGoal(libraryRelationId)
      }
      else void work.loadRelationArtifacts(libraryTasks.map(task => task.taskId))
    } else {
      void work.loadRelationArtifacts([])
    }
    return
  }, [libraryTasks, goalState.selectedGoalId, goals, libraryMode, libraryRelationId, view, work, workState.artifactRevision])

  useEffect(() => {
    if (view !== 'library' || libraryRelationId === undefined || (libraryMode !== 'work' && libraryMode !== 'goal')) return
    void loadLibraryLinks(libraryMode === 'work' ? 'task' : 'goal', libraryRelationId)
  }, [libraryMode, libraryRelationId, loadLibraryLinks, view, workState.artifactRevision])

  useEffect(() => {
    const event = workState.extractionReadyEvent
    if (event !== null) void library.onExtractionReady(event.fileId, event.versionId, event.extractionId, event.extractionState)
  }, [library, workState.extractionRevision])

  const starting = useRef(0)
  const startTaskDraft = useCallback((taskId: string, draft: string) => {
    if (conversation.getSnapshot().sending) return
    const request = ++starting.current
    const origin = library.draftSignal
    void work.readDetail(taskId).then(async (detail) => {
      if (!detail || origin.aborted || request !== starting.current || conversation.getSnapshot().sending) return
      if (!chooseTopic(sideIdFor(taskId))) return
      const target = library.draftSignal
      const current = () => !target.aborted && request === starting.current && !conversation.getSnapshot().sending
      if (!await conversation.whenReady() || !current()) return
      if (!await work.selectDiscussionTask(taskId) || !current()) return
      work.closeDrawer()
      if (!conversation.getSnapshot().draft) {
        conversation.setDraft(`${t('conversation.work.startNamed').replace('{title}', detail.title)}\n\n${draft}`)
      }
      setView('conversation')
    })
  }, [chooseTopic, conversation, t, work, sideIdFor, library, setView])

  const startNewWorkFromArtifact = useCallback((fileId: string, versionId: string) => {
    if (conversation.getSnapshot().sending) return
    const request = ++starting.current
    const origin = library.draftSignal
    void (async () => {
      const cleared = await work.clearDiscussion()
      if (!cleared || origin.aborted || request !== starting.current || conversation.getSnapshot().sending) return
      if (!chooseTopic('side:' + crypto.randomUUID())) return
      const target = library.draftSignal
      const current = () => !target.aborted && request === starting.current && !conversation.getSnapshot().sending
      const source = await library.stageVersionForNewWork(fileId, versionId, current)
      if (source === null || !current()) return
      work.closeDrawer()
      if (!conversation.getSnapshot().draft) {
        conversation.setDraft(`${t('work.artifacts.newWorkPrompt')}\n\n${source.fileName} · ${t('library.version')} ${source.versionNumber}`)
      }
      setView('conversation')
      setFocusTick(tick => tick + 1)
      panel.setMode('workspace')
    })()
  }, [chooseTopic, conversation, library, panel, t, work, setView, setFocusTick])
  return {
    startNewWorkFromArtifact, showActivity, showWorkList, workEntry, returnToWork, returnToActivity, showLinkedGoal, startTaskDraft, changeLibraryMode,
    selectLibraryRelation, activateLibraryMode, loadLibraryLinks, showMemory, showGoals, showLibrary
  }
}
