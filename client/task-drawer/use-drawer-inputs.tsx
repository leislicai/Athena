import { citationFields } from '../../contracts/resource-reference.ts'
import { pickerFilesFor } from '../conversation/picker-files.ts'
import { useEffect, useRef, useState } from 'react'
import { useModalLayer } from '@athena/platform/client-ui-primitives'
import { type ResourcePickerScope, type ResourcePickerSelection } from '../conversation/resource-picker.tsx'
import { type TaskDrawerProps } from './drawer-types.tsx'
import type { useDrawerState } from './use-drawer-state.tsx'

type Inputs = Pick<TaskDrawerProps, 'modal' | 'onClose' | 'state' | 'library' | 'continueArtifact' | 'work' | 'onReloadContext'>
  & Pick<ReturnType<typeof useDrawerState>, 'closeButton' | 'setNote' | 'setChangeOpen' | 'libraryState' | 'setCurrentPlan' | 'readPlanRef'>

/** use drawer inputs. */
export function useDrawerInputs({
  modal, closeButton, onClose, state, library, continueArtifact, setNote, setChangeOpen,
  work, onReloadContext, libraryState, setCurrentPlan, readPlanRef
}: Inputs) {
  const [pickerOpen, setPickerOpen] = useState(false)
  const [pickerScope, setPickerScope] = useState<ResourcePickerScope>('folders')
  const [pickerSelection, setPickerSelection] = useState<readonly ResourcePickerSelection[]>([])
  const handledArtifactAction = useRef<number | null>(null)
  const panel = useRef<HTMLElement>(null)
  const open = state.drawerTaskId !== null

  useModalLayer(panel, modal && open, onClose)

  useEffect(() => {
    if (modal || !open) return
    const trigger = document.activeElement
    closeButton.current?.focus({ preventScroll: true })
    return () => {
      if (trigger instanceof HTMLElement && trigger.isConnected && document.activeElement === document.body) {
        trigger.focus({ preventScroll: true })
      }
    }
  }, [modal, open, closeButton])
  useEffect(() => {
    if (modal || !open) return
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing || event.repeat) return
      if (document.querySelector('dialog[open]')) return
      if (document.querySelector('[aria-modal="true"]:not([data-work-details])')) return
      onClose()
      event.preventDefault()
    }
    window.addEventListener('keydown', escape)
    return () => window.removeEventListener('keydown', escape)
  }, [modal, open, onClose])

  useEffect(() => {
    const taskId = state.detail?.taskId
    if (taskId !== undefined) void library.loadTaskInputs(taskId)
  }, [library, state.detail?.taskId])
  useEffect(() => {
    const executionId = state.detail?.execution?.executionId
    if (executionId !== undefined) void library.loadExecutionInputs(executionId)
  }, [library, state.detail?.execution?.executionId])
  useEffect(() => {
    const target = continueArtifact
    if (target === null || state.detail?.taskId !== target.taskId || handledArtifactAction.current === target.actionId) return
    const result = state.detail.results.at(-1)
    if (state.detail.status !== 'awaiting_confirm' || result?.executionId !== target.executionId || result.accepted !== undefined) return
    handledArtifactAction.current = target.actionId
    setNote('')
    setChangeOpen(target.executionId)
    requestAnimationFrame(() => document.getElementById(`result-${target.executionId}`)?.scrollIntoView({ block: 'center' }))
  }, [continueArtifact, state.detail?.taskId, state.detail?.status, state.detail?.results])
  useEffect(() => {
    const taskId = state.detail?.taskId
    if (taskId === undefined) return
    void work.loadWorkspace(taskId)
    void work.loadTaskArtifacts(taskId)
  }, [work, state.detail?.taskId, state.artifactRevision])
  useEffect(() => {
    if (state.detail !== null) onReloadContext(state.detail.taskId, state.detail.execution?.executionId)
  }, [onReloadContext, state.detail?.taskId, state.detail?.execution?.executionId, libraryState.selectionRevision])
  useEffect(() => {
    const detail = state.detail
    if (detail?.plan === undefined) { setCurrentPlan(null); return }
    let cancelled = false
    void readPlanRef.current(detail.taskId, detail.plan.version).then((plan) => {
      if (!cancelled) setCurrentPlan(plan ?? detail.plan ?? null)
    })
    return () => { cancelled = true }
  }, [state.detail?.taskId, state.detail?.plan?.version])
  useEffect(() => {
    setPickerSelection(libraryState.pendingInputs.map(ref => ({ fileId: ref.fileId, versionId: ref.versionId,
      fileName: ref.fileName, versionNumber: ref.versionNumber,
      ...citationFields(ref) })))
  }, [libraryState.pendingInputs])

  const pickerFiles = pickerFilesFor(libraryState)
  return {
    panel, setPickerScope, setPickerOpen, pickerOpen, pickerScope, pickerFiles, pickerSelection,
    setPickerSelection
  }
}
