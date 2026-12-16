import { WorkContextPanel } from './work-context-panel.tsx'
import css from './drawer.module.css'
import { type TaskDrawerProps } from './drawer-types.tsx'
import type { useDrawerState } from './use-drawer-state.tsx'
import type { useDrawerInputs } from './use-drawer-inputs.tsx'

type Inputs = Pick<TaskDrawerProps, 't' | 'state' | 'library' | 'assistants' | 'assistantSelection' | 'executionAssistants' | 'assistantProfiles' | 'assistantBusy' | 'assistantError' | 'onSetAssistantSelection' | 'onLoadExecutionAssistant' | 'onRetryAssistantSelection' | 'onSetMemorySelection' | 'onSelectContextSnapshot' | 'onOpenTask' | 'onReloadContext'>
  & { detail: NonNullable<ReturnType<typeof useDrawerState>['detail']> }
  & Pick<ReturnType<typeof useDrawerState>, 'executionInputs' | 'libraryState'>
  & Pick<ReturnType<typeof useDrawerInputs>, 'setPickerScope' | 'setPickerOpen'>

/** materials section. */
export function renderMaterialsSection({
  t, executionInputs, state, library, assistants, assistantSelection, executionAssistants, detail,
  assistantProfiles, assistantBusy, assistantError, onSetAssistantSelection,
  onLoadExecutionAssistant, onRetryAssistantSelection, onSetMemorySelection,
  onSelectContextSnapshot, onOpenTask, onReloadContext, libraryState, setPickerScope, setPickerOpen
}: Inputs) {
  return (
    <details className={css.detailGroup}>
      <summary>
        <strong>{t('work.details.materials')}</strong>
        <span>
          {executionInputs.length} {t('work.details.filesUnit')} ·{' '}
          {state.executionContext?.latestRequest?.memories.length ?? state.executionContext?.baseline?.memories.length ?? 0}
          {' '}{t('work.details.preferencesUnit')}
        </span>
      </summary>
      <div className={css.detailContent}>
        {executionInputs.length === 0 ? null : <section className={css.contextSection}>
          <h4>{t('work.details.usedFiles')}</h4>
          <ul className={css.plainList}>{executionInputs.map(ref => (
            <li key={`${ref.fileId}:${ref.versionId}`}>
              <span>{ref.fileName} · {t('library.version')} {ref.versionNumber}</span>
              <button type="button" className={css.link}
                onClick={() => { void library.openFile(ref.fileId, ref.versionId, ref.sourceExtractionId) }}>
                {t('work.drawer.view')}
              </button>
            </li>
          ))}</ul>
        </section>}
        <WorkContextPanel
          t={t}
          assistants={assistants}
          assistantSelection={assistantSelection}
          executionAssistants={executionAssistants}
          executionHistory={detail?.executions ?? []}
          assistantProfiles={assistantProfiles}
          assistantBusy={assistantBusy}
          assistantError={assistantError}
          onSetAssistantSelection={(choice) => { if (detail !== null) onSetAssistantSelection(detail.taskId, choice) }}
          onLoadExecutionAssistant={onLoadExecutionAssistant}
          onRetryAssistantSelection={() => { if (detail !== null) onRetryAssistantSelection(detail.taskId) }}
          preview={state.contextPreview}
          selection={state.memorySelection}
          baseline={state.executionContext?.baseline ?? null}
          latestRequest={state.executionContext?.latestRequest ?? null}
          requests={state.executionContext?.requests ?? []}
          selectedSnapshotId={state.selectedContextSnapshotId}
          loading={state.contextLoading}
          busy={state.contextBusy}
          error={state.contextError}
          onSetMemorySelection={onSetMemorySelection}
          onSelectSnapshot={onSelectContextSnapshot}
          onOpenFile={(fileId, versionId, extractionId) => { void library.openFile(fileId, versionId, extractionId) }}
          onOpenTask={onOpenTask}
          onRetry={() => onReloadContext(detail.taskId, detail.execution?.executionId)}
        />
        <section className={css.contextSection}>
          <h4>{t('work.details.nextFiles')}</h4>
          <button type="button" className={css.secondary}
            disabled={libraryState.loading || libraryState.inputTaskId !== detail.taskId
              || libraryState.selectionRevision === null}
            onClick={() => {
              setPickerScope('folders')
              if (libraryState.selectedRootId !== null) void library.loadLocation(libraryState.selectedRootId, '')
              setPickerOpen(true)
            }}>{t('library.pickerTitle')}</button>
          {libraryState.pendingInputs.length === 0 ? null : <ul className={css.plainList}>
            {libraryState.pendingInputs.map(ref => <li key={`${ref.fileId}:${ref.versionId}`}>
              <span>{ref.fileName} · {t('library.version')} {ref.versionNumber}</span>
              <button type="button" className={css.link}
                onClick={() => { void library.openFile(ref.fileId, ref.versionId, ref.sourceExtractionId) }}>
                {t('work.drawer.view')}
              </button>
            </li>)}
          </ul>}
        </section>
      </div>
    </details>
  )
}
