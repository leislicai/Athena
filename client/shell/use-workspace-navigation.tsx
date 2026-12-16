import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import type { AthenaResourceLinkValue } from '@athena/contracts'
import { useAlongside } from '../state/alongside.ts'
import { type LibraryViewMode } from '../library/page.tsx'
import { useTopics } from '../state/topics.ts'
import { type RootView } from './sidebar.tsx'
import { type AthenaRootProps } from './root-types.tsx'

type Inputs = Pick<AthenaRootProps, 'conversation' | 'approvals' | 'panel' | 'work' | 'goals' | 'library' | 'memory' | 'assistants' | 'modelConnections' | 'shortcut' | 'alongside'>

/** use workspace navigation. */
export function useWorkspaceNavigation({
  conversation, approvals, panel, work, goals, library, memory, assistants, modelConnections,
  shortcut, alongside
}: Inputs) {
  const state = useSyncExternalStore(
    conversation.subscribe,
    conversation.getSnapshot,
    conversation.getSnapshot,
  )
  const approvalState = useSyncExternalStore(
    approvals.subscribe,
    approvals.getSnapshot,
    approvals.getSnapshot,
  )
  const panelState = useSyncExternalStore(
    panel.subscribe,
    panel.getSnapshot,
    panel.getSnapshot,
  )
  const workState = useSyncExternalStore(
    work.subscribe,
    work.getSnapshot,
    work.getSnapshot,
  )
  const goalState = useSyncExternalStore(goals.subscribe, goals.getSnapshot, goals.getSnapshot)
  const libraryState = useSyncExternalStore(library.subscribe, library.getSnapshot, library.getSnapshot)
  useSyncExternalStore(memory.subscribe, memory.getSnapshot, memory.getSnapshot)
  const assistantState = useSyncExternalStore(assistants.subscribe, assistants.getSnapshot, assistants.getSnapshot)
  const mode = panelState.mode
  const selectedReadVersion = libraryState.versions.find(version => version.versionId === libraryState.readVersionId)
  const readingDocument = libraryState.selectedFile?.kind === 'office' || selectedReadVersion?.contentKind === 'binary'
  const readingAlongside = useRef(false)
  const readerFile = libraryState.selectedFile
  const readerVersionId = libraryState.readVersionId
  const modelState = useSyncExternalStore(modelConnections.subscribe, modelConnections.getSnapshot)
  const [settingsTarget, setSettingsTarget] = useState<{
    section: 'assistants' | 'models'
    provider?: string | undefined
    request: number
  }>({ section: 'assistants', request: 0 })
  const openModelSettings = (): void => {
    setSettingsTarget(previous => ({ section: 'models', provider: modelState.current?.provider, request: previous.request + 1 }))
    panel.setMode('workspace')
    navigate('settings')
  }
  const receiptButtons = useRef(new Map<string, HTMLButtonElement>())
  const [overview, setOverview] = useState(false)
  const [sideBySide, setSideBySide] = useState(false)
  const closeQuick = useCallback(() => setOverview(false), [])
  const shortcutState = useSyncExternalStore(shortcut.chat.subscribe, shortcut.chat.getSnapshot)
  const shortcutRecords = useSyncExternalStore(shortcut.records.subscribe, shortcut.records.getSnapshot)
  const [view, setView] = useState<RootView>('conversation')
  const detailsOpen = mode === 'workspace' && workState.drawerTaskId !== null
  const [compact] = useState(() => window.matchMedia('(max-width: 920px)'))
  const subscribeWidth = useCallback((update: () => void) => {
    compact.addEventListener('change', update)
    return () => compact.removeEventListener('change', update)
  }, [compact])
  const narrow = useSyncExternalStore(subscribeWidth, () => compact.matches)
  const modalDetails = detailsOpen && (narrow || view === 'goals')
  const showOverview = overview && mode === 'workspace' && !detailsOpen
  const quickVisible = showOverview || mode === 'quick'
  const quickGeneration = useRef(0)
  useEffect(() => {
    quickGeneration.current++
    const current = shortcut.chat.getSnapshot()
    if (quickVisible && current.sessionId === null && !current.sideChatId) shortcut.chat.useSession(null)
    if (mode === 'quick' || detailsOpen) setOverview(false)
  }, [quickVisible, detailsOpen, mode, shortcut])
  const [libraryMode, setLibraryMode] = useState<LibraryViewMode>('folders')
  const [libraryRelationId, setLibraryRelationId] = useState<string | undefined>()
  const [libraryLinkedFiles, setLibraryLinkedFiles] = useState<readonly AthenaResourceLinkValue[]>([])
  const [libraryLinksCursor, setLibraryLinksCursor] = useState<string | undefined>()
  const libraryRelationRequestId = useRef(0)
  const [artifactContinuation, setArtifactContinuation] = useState<{ taskId: string; executionId: string; actionId: number } | null>(null)
  const artifactContinuationSequence = useRef(0)
  const closeDetails = useCallback(() => {
    setArtifactContinuation(null)
    work.closeDrawer()
  }, [work])
  const toggleQuick = useCallback(() => {
    if (document.querySelector('dialog[open], [aria-modal="true"]')) return
    if (work.getSnapshot().drawerTaskId !== null) closeDetails()
    setOverview(visible => !visible)
  }, [closeDetails, work])
  useEffect(() => window.dshDesktop?.panel?.onToggleQuick?.(toggleQuick), [toggleQuick])

  const navigate = useCallback((next: RootView) => {
    setOverview(false)
    if (work.getSnapshot().drawerTaskId !== null) closeDetails()
    if (next === 'conversation') setSideBySide(false)
    setView(next)
  }, [closeDetails, work])
  const [directoryPickerError, setDirectoryPickerError] = useState(false)
  const [focusTick, setFocusTick] = useState(0)
  const { selected: topic, choose: chooseTopic, attach, titles, projected, positions, requests, drafts } = useTopics(state, conversation, library)
  const other = useAlongside(alongside, drafts)
  const sides = workState.sideChats ?? []
  const sideIdFor = useCallback((taskId: string): string | null => {
    const side = sides.find(chat => chat.tasks.some(task => task.taskId === taskId))
    return side === undefined ? null : 'side:' + side.id
  }, [sides])
  const sideTitles = sides.map(chat => ({ id: 'side:' + chat.id, sessionId: chat.sessionId, title: chat.title, archived: !!chat.archived }))
  const activeTitle = [...sideTitles, ...titles].find(row => row.id === topic)?.title
  const topicWorkId = topic?.startsWith('side:') ? workState.index?.tasks.find(task =>
    task.taskId === workState.focus?.selectedTaskId)?.taskId ?? workState.index?.discussionTaskIds?.at(-1) ?? null
    : workState.index?.bindings.findLast(binding => requests?.includes(binding.requestId))?.taskId ?? null
  const latestPrompt = state.messages.findLast(row => row.role === 'user')?.id
  useEffect(() => {
    if (state.sideChatId && latestPrompt) void work.refresh()
  }, [state.sideChatId, latestPrompt, work])
  return {
    mode, readingAlongside, panelState, view, quickVisible, sideBySide, state, workState, setOverview,
    setFocusTick, chooseTopic, setSideBySide, setView, sideIdFor, setArtifactContinuation,
    artifactContinuationSequence, narrow, closeDetails, libraryState, quickGeneration, goalState,
    navigate, libraryMode, libraryRelationRequestId, setLibraryMode, setLibraryRelationId,
    setLibraryLinkedFiles, setLibraryLinksCursor, libraryRelationId, topic, topicWorkId,
    approvalState, other, sideTitles, attach, assistantState, positions, receiptButtons, projected,
    focusTick, shortcutState, shortcutRecords, closeQuick, directoryPickerError, libraryLinkedFiles,
    libraryLinksCursor, setDirectoryPickerError, settingsTarget, artifactContinuation, modalDetails,
    readingDocument, selectedReadVersion, readerFile, readerVersionId, showOverview, titles, drafts,
    activeTitle, modelState, openModelSettings, toggleQuick
  }
}
