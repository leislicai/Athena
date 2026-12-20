import { pickerFilesFor } from '../conversation/picker-files.ts'
import { citationFields, resourceRef } from '../../contracts/resource-reference.ts'
import { useCallback } from 'react'
import { type ResourcePickerSelection } from '../conversation/resource-picker.tsx'
import { type LibraryDraftResource } from '../state/library.ts'
import { EMPTY_QUICK_DRAFT, type QuickPanelProps } from './quick-panel.tsx'
import { type AthenaRootProps } from './root-types.tsx'
import type { useWorkspaceNavigation } from './use-workspace-navigation.tsx'
import type { useQuickDrafts } from './use-quick-drafts.tsx'

type Inputs = Pick<AthenaRootProps, 'work' | 'library' | 'panel' | 'goals'>
  & Pick<ReturnType<typeof useWorkspaceNavigation>, 'libraryState' | 'quickGeneration' | 'goalState'>
  & Pick<ReturnType<typeof useQuickDrafts>, 'setQuickDrafts' | 'setPickerGoalId' | 'setQuickPickerInputsTaskId' | 'setQuickPickerTaskId' | 'setQuickPickerSelection' | 'quickDrafts' | 'setQuickPickerScope' | 'setQuickPickerOpen' | 'quickPickerOpen' | 'materialSelection' | 'pickerGoalId' | 'quickPickerInputsTaskId' | 'quickPickerTaskId'>

/** use material picker. */
export function useMaterialPicker({
  work, setQuickDrafts, setPickerGoalId, setQuickPickerInputsTaskId, setQuickPickerTaskId,
  setQuickPickerSelection, quickDrafts, setQuickPickerScope, libraryState, library,
  setQuickPickerOpen, panel, quickGeneration, materialSelection, goalState, goals,
  pickerGoalId, quickPickerInputsTaskId, quickPickerTaskId
}: Inputs) {
  const readQuickPlan = useCallback((taskId: string, version: number) => work.readPlan(taskId, version), [work])
  const readQuickDetail = useCallback((taskId: string) => work.readQuickDetail(taskId), [work])
  const patchQuickDraft = useCallback<QuickPanelProps['onDraftChange']>((taskId, patch) => {
    setQuickDrafts(previous => {
      const current = previous[taskId] ?? EMPTY_QUICK_DRAFT
      const updates = typeof patch === 'function' ? patch(current) : patch
      return { ...previous, [taskId]: { ...current, ...updates } }
    })
  }, [])
  const openQuickPicker = (taskId: string): void => {
    setPickerGoalId(null)
    setQuickPickerInputsTaskId(null)
    setQuickPickerTaskId(taskId)
    setQuickPickerSelection((quickDrafts[taskId]?.resources ?? []).map(({ ref, fileName, versionNumber }) => ({ ...ref, fileName, versionNumber })))
    setQuickPickerScope('folders')
    if (libraryState.roots.length === 0) void library.start()
    else void library.openFolders()
    setQuickPickerOpen(true)
  }

  const openQuickMaterials = async (taskId: string): Promise<boolean> => {
    const token = panel.getSnapshot().focusToken
    const generation = quickGeneration.current
    await library.loadTaskInputs(taskId)
    const { inputTaskId, selectionRevision, pendingInputs } = library.getSnapshot()
    if (generation !== quickGeneration.current || panel.getSnapshot().focusToken !== token || inputTaskId !== taskId || selectionRevision === null) return false
    setPickerGoalId(null)
    setQuickPickerTaskId(null)
    setQuickPickerInputsTaskId(taskId)
    setQuickPickerSelection(pendingInputs.map(item =>
      ({ fileId:item.fileId, versionId:item.versionId, ...citationFields(item), fileName:item.fileName, versionNumber:item.versionNumber })))
    setQuickPickerScope('folders')
    if (libraryState.roots.length === 0) void library.start()
    else void library.openFolders()
    setQuickPickerOpen(true)
    return true
  }

  const quickPickerFiles = pickerFilesFor(libraryState)

  const chooseGoalMaterials = (goalId: string): void => {
    materialSelection.current = goalState.overview?.selection
    setPickerGoalId(goalId)
    setQuickPickerInputsTaskId(null)
    setQuickPickerTaskId(null)
    setQuickPickerSelection(goalState.materials.map(item => ({ fileId: item.fileId, versionId: item.versionId, fileName: item.fileName, versionNumber: item.versionNumber })))
    setQuickPickerScope('folders')
    if (libraryState.selectedRootId === null) void library.start()
    else void library.loadLocation(libraryState.selectedRootId, '')
    setQuickPickerOpen(true)
  }
  const saveGoalMaterials = async (goalId: string, selection: readonly ResourcePickerSelection[]): Promise<void> => {
    const expectedSelection = materialSelection.current
    if (expectedSelection === undefined) return
    const files = selection.map(({ fileId, versionId }) => ({ fileId, versionId }))
    if (await goals.saveMaterials({ goalId, expectedSelection, files })) setQuickPickerOpen(false)
  }
  const confirmQuickPicker = (selection: readonly ResourcePickerSelection[]): void | Promise<void> => {
    if (pickerGoalId !== null) return saveGoalMaterials(pickerGoalId, selection)
    const next: LibraryDraftResource[] = selection.map(item => ({
      ref: resourceRef({ ...item, purpose: quickPickerInputsTaskId === null ? 'conversation-message' : 'task-input' }),
      fileName: item.fileName, versionNumber: item.versionNumber,
    }))
    if (quickPickerInputsTaskId !== null) return library.setTaskInputs(quickPickerInputsTaskId, next.map(item => item.ref)).then(async saved => {
      if (saved === null) { throw new Error('Unable to save work inputs') }
      setQuickPickerOpen(false)
      await work.refresh()
    })
    if (quickPickerTaskId !== null) patchQuickDraft(quickPickerTaskId, { resources: next })
    setQuickPickerOpen(false)
  }
  return {
    patchQuickDraft, openQuickPicker, readQuickDetail, readQuickPlan, openQuickMaterials,
    chooseGoalMaterials, quickPickerFiles, confirmQuickPicker
  }
}
