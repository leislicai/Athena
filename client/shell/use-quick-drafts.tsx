import { useEffect, useRef, useState } from 'react'
import { type ResourcePickerSelection } from '../conversation/resource-picker.tsx'
import { type QuickWorkDraft } from './quick-panel.tsx'
import { type AthenaRootProps } from './root-types.tsx'
import type { useWorkspaceNavigation } from './use-workspace-navigation.tsx'

type Inputs = Pick<AthenaRootProps, 'library' | 'assistants'>
  & Pick<ReturnType<typeof useWorkspaceNavigation>, 'mode' | 'readingAlongside' | 'panelState' | 'view' | 'quickVisible' | 'sideBySide' | 'state' | 'workState'>

/** use quick drafts. */
export function useQuickDrafts({
  mode, readingAlongside, library, panelState, view, quickVisible, sideBySide, assistants, state,
  workState
}: Inputs) {
  const materialSelection = useRef<string | undefined>(undefined)
  const [pickerGoalId, setPickerGoalId] = useState<string | null>(null)
  const [quickPickerInputsTaskId, setQuickPickerInputsTaskId] = useState<string | null>(null)
  const [quickPickerTaskId, setQuickPickerTaskId] = useState<string | null>(null)
  const [quickDrafts, setQuickDrafts] = useState<Readonly<Partial<Record<string, QuickWorkDraft>>>>({})
  const [quickPickerOpen, setQuickPickerOpen] = useState(false)
  const [quickPickerScope, setQuickPickerScope] = useState<'all' | 'folders' | 'recent'>('folders')
  const [quickPickerSelection, setQuickPickerSelection] = useState<readonly ResourcePickerSelection[]>([])

  useEffect(() => {
    if (mode !== 'quick') return
    setQuickPickerOpen(false)
    readingAlongside.current = false
    library.closeReader()
  }, [library, mode, panelState.focusToken])

  const assistantPickerVisible = view === 'settings' || quickVisible || sideBySide || view === 'conversation'
  useEffect(() => {
    if (assistantPickerVisible) void assistants.load(state.sessionId)
  }, [assistants, state.sessionId, assistantPickerVisible])

  useEffect(() => {
    const taskId = workState.drawerTaskId
    if (taskId === null) return
    void assistants.loadTaskSelection(taskId, { forceExecutionRefresh: true })
  }, [assistants, workState.detail?.execution?.executionId, workState.drawerTaskId])

  useEffect(() => {
    const executionId = workState.detail?.execution?.executionId
    if (executionId === undefined || workState.assistantAdoptionRevision === 0) return
    void assistants.loadExecution(executionId, true)
  }, [assistants, workState.assistantAdoptionRevision, workState.detail?.execution?.executionId])

  useEffect(() => {
    for (const execution of workState.detail?.executions ?? []) void assistants.loadExecution(execution.executionId)
  }, [assistants, workState.detail?.executions])

  // Expand back to the last workspace page.
  return {
    setQuickDrafts, setPickerGoalId, setQuickPickerInputsTaskId, setQuickPickerTaskId,
    setQuickPickerSelection, quickDrafts, setQuickPickerScope, setQuickPickerOpen, quickPickerOpen,
    materialSelection, pickerGoalId, quickPickerInputsTaskId, quickPickerTaskId, quickPickerScope,
    quickPickerSelection
  }
}
