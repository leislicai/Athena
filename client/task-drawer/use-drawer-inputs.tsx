import { useEffect, useRef, useState } from 'react'
import { type ResourcePickerFileView, type ResourcePickerScope, type ResourcePickerSelection } from '../conversation/resource-picker.tsx'
import { isLibraryVersionSelectable } from '../state/library.ts'
import { type TaskDrawerProps } from './drawer-types.tsx'
import type { useDrawerState } from './use-drawer-state.tsx'

type Inputs = Pick<TaskDrawerProps, 'onClose' | 'state' | 'library' | 'continueArtifact' | 'work' | 'onReloadContext'>
  & Pick<ReturnType<typeof useDrawerState>, 'closeButton' | 'ending' | 'setEnding' | 'setNote' | 'setChangeOpen' | 'libraryState' | 'setCurrentPlan' | 'readPlanRef'>

/** use drawer inputs. */
export function useDrawerInputs({
  closeButton, ending, setEnding, onClose, state, library, continueArtifact, setNote, setChangeOpen,
  work, onReloadContext, libraryState, setCurrentPlan, readPlanRef
}: Inputs) {
  const [pickerOpen, setPickerOpen] = useState(false)
  const [pickerScope, setPickerScope] = useState<ResourcePickerScope>('folders')
  const [pickerSelection, setPickerSelection] = useState<readonly ResourcePickerSelection[]>([])
  const handledArtifactAction = useRef<number | null>(null)

  useEffect(() => {
    const trigger = document.activeElement
    closeButton.current?.focus({ preventScroll: true })
    return () => {
      if (trigger instanceof HTMLElement && trigger.isConnected && document.activeElement === document.body) {
        trigger.focus({ preventScroll: true })
      }
    }
  }, [])
  useEffect(() => {
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing || event.repeat) return
      if (document.querySelector('dialog[open]')) return
      if (document.querySelector('[aria-modal="true"]:not([data-work-details])')) return
      if (ending) setEnding(false)
      else onClose()
      event.preventDefault()
    }
    window.addEventListener('keydown', escape)
    return () => window.removeEventListener('keydown', escape)
  }, [onClose, ending])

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
    const pending = state.detail.results.some(result => result.executionId === target.executionId && result.accepted === undefined)
    if (!pending) return
    handledArtifactAction.current = target.actionId
    setNote('')
    setChangeOpen(target.executionId)
    requestAnimationFrame(() => document.getElementById(`result-${target.executionId}`)?.scrollIntoView({ block: 'center' }))
  }, [continueArtifact, state.detail?.taskId, state.detail?.results])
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
      ...(ref.sourceExtractionId === undefined ? {} : { sourceExtractionId: ref.sourceExtractionId }),
      ...(ref.blockIds === undefined ? {} : { blockIds: ref.blockIds }),
      ...(ref.excerpt === undefined ? {} : { excerpt: ref.excerpt }),
      ...(ref.excerptSha256 === undefined ? {} : { excerptSha256: ref.excerptSha256 }),
      ...(ref.location === undefined ? {} : { location: ref.location }) })))
  }, [libraryState.pendingInputs])

  const pickerFiles: readonly ResourcePickerFileView[] = libraryState.files.map((file) => {
    const versions = libraryState.versionsByFileId[file.fileId]
    return {
      fileId: file.fileId, fileName: file.name, displayPath: file.displayPath,
      ...(file.sourcePath === undefined ? {} : { originPath: file.sourcePath }),
      versions: versions === undefined
        ? [{ versionId: file.currentVersionId, versionNumber: file.currentVersionNumber,
          readable: file.kind === 'text' || file.supported === true }]
        : versions.map(version => ({
          versionId: version.versionId, versionNumber: version.versionNumber,
          readable: isLibraryVersionSelectable(file, version),
          ...(version.extractionId === undefined ? {} : { sourceExtractionId: version.extractionId }),
        })),
    }
  })
  return {
    setPickerScope, setPickerOpen, pickerOpen, pickerScope, pickerFiles, pickerSelection,
    setPickerSelection
  }
}
