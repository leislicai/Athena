import { useCallback, useEffect, useRef } from 'react'
import { type AthenaRootProps } from './root-types.tsx'
import type { useWorkspaceNavigation } from './use-workspace-navigation.tsx'

type Inputs = Pick<AthenaRootProps, 'panel' | 'work' | 'library' | 'assistants' | 'conversation'>
  & Pick<ReturnType<typeof useWorkspaceNavigation>, 'setOverview' | 'setFocusTick' | 'state' | 'chooseTopic' | 'setSideBySide' | 'setView' | 'mode' | 'view' | 'quickVisible' | 'workState' | 'sideIdFor' | 'setArtifactContinuation' | 'artifactContinuationSequence' | 'narrow' | 'closeDetails'>

/** use workspace actions. */
export function useWorkspaceActions({
  setOverview, setFocusTick, panel, state, chooseTopic, setSideBySide, setView, work, mode, library,
  view, quickVisible, workState, sideIdFor, setArtifactContinuation, artifactContinuationSequence,
  assistants, narrow, closeDetails, conversation
}: Inputs) {
  const showWorkspace = useCallback(() => {
    setOverview(false)
    setFocusTick(tick => tick + 1)
    panel.setMode('workspace')
  }, [panel])

  // A main-chat visit preserves its transcript. New side chats are hosted separately.
  const visitTopic = useCallback((id: string | null) => {
    if (state.sending || !chooseTopic(id)) return false
    setSideBySide(false)
    setOverview(false)
    setView('conversation')
    setFocusTick(tick => tick + 1)
    panel.setMode('workspace')
    work.closeDrawer()
    void work.clearDiscussion()
    return true
  }, [panel, work, chooseTopic, state.sending])
  const startNewWork = useCallback(() => visitTopic('side:' + crypto.randomUUID()), [visitTopic])
  useEffect(() => {
    const listen = (event: KeyboardEvent) => {
      if (mode !== 'workspace' || event.isComposing || event.repeat || event.defaultPrevented || event.altKey ||
        !(event.metaKey || event.ctrlKey) || !event.shiftKey || event.code !== 'KeyO' ||
        document.querySelector('dialog[open], [aria-modal="true"]')) return
      event.preventDefault()
      startNewWork()
    }
    window.addEventListener('keydown', listen)
    return () => window.removeEventListener('keydown', listen)
  }, [mode, startNewWork])

  // The orb always targets a fresh conversation. Never fall back to the
  // previous draft when a prompt is still waiting for its acknowledgement.
  const pendingDrops = useRef<string[]>([])
  useEffect(() => {
    const drain = () => {
      if (!pendingDrops.current.length || conversation.getSnapshot().sending) return
      const files = pendingDrops.current
      pendingDrops.current = []
      if (startNewWork()) void library.stageDroppedFiles(files)
      else pendingDrops.current.unshift(...files)
    }
    drain()
    return window.dshDesktop?.panel?.onOrbFiles?.((paths) => {
      pendingDrops.current.push(...paths)
      drain()
    })
  }, [conversation, library, startNewWork])

  // Native dialogs receive their cancel event after keydown has bubbled to the window.
  useEffect(() => {
    if (mode !== 'quick') return
    const hidePanel = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing || event.repeat ||
        document.querySelector('dialog[open], [aria-modal="true"]')) return
      event.preventDefault()
      panel.hide()
    }
    window.addEventListener('keydown', hidePanel)
    return () => window.removeEventListener('keydown', hidePanel)
  }, [mode, panel])

  useEffect(() => {
    if ((view === 'activity' || quickVisible) && workState.activities === null) void work.loadActivity()
  }, [view, quickVisible, work, workState.activities])

  const openTask = useCallback((taskId: string, select = true) => {
    panel.setMode('workspace')
    setOverview(false)
    setSideBySide(false)
    if (select) chooseTopic(sideIdFor(taskId))
    setArtifactContinuation(null)
    setView('conversation')
    void work.openTask(taskId, select)
  }, [chooseTopic, panel, work, sideIdFor])

  const continueArtifactWork = useCallback((taskId: string, executionId: string) => {
    openTask(taskId)
    setArtifactContinuation({ taskId, executionId, actionId: ++artifactContinuationSequence.current })
  }, [openTask])

  const reloadContext = useCallback((taskId: string, executionId?: string) => {
    void work.loadContext(taskId, executionId)
  }, [work])

  const loadExecutionAssistant = useCallback((executionId: string) => {
    void assistants.loadExecution(executionId, true)
  }, [assistants])

  const locateMessage = useCallback((seq: number) => {
    // Browsing work leaves the selected chat alone until an explicit jump to its source.
    const taskId = work.getSnapshot().drawerTaskId
    if (taskId) {
      if (work.getSnapshot().detail?.sourceDeleted || conversation.getSnapshot().sending) return
      chooseTopic(sideIdFor(taskId))
    }
    if (narrow || taskId) closeDetails()
    setView('conversation')
    void conversation.whenReady().then(async ready => {
      if (!ready) return
      await conversation.loadThrough(seq)
      requestAnimationFrame(() => {
        document.getElementById(`message-${String(seq)}`)?.scrollIntoView({ block: 'center' })
      })
    })
  }, [conversation, narrow, closeDetails, chooseTopic, sideIdFor, work])
  return {
    continueArtifactWork, openTask, loadExecutionAssistant, locateMessage, reloadContext, visitTopic,
    startNewWork, showWorkspace
  }
}
