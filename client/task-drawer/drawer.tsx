import {
  IconChecklistOutlineRegular, IconChevronLeftOutlineRegular, IconChevronRightOutlineRegular,
  Tooltip
} from '@athena/platform/client-ui-primitives'
import { PlanEditor } from '../conversation/plan-editor.tsx'
import { statusLabelKey } from '../state/work-status.ts'
import css from './drawer.module.css'
import { type TaskDrawerProps } from './drawer-types.tsx'
import { useDrawerState } from './use-drawer-state.tsx'
import { useDrawerInputs } from './use-drawer-inputs.tsx'
import { useDrawerArtifacts } from './use-drawer-artifacts.tsx'
import { TaskMenu } from './task-menu.tsx'
import { DetailHeader } from '../theme/detail-header.tsx'
import pane from '../theme/detail.module.css'
import { ArtifactSection, ReviewActions } from './artifact-section.tsx'
import { CurrentInstructions } from './current-instructions.tsx'
import { renderTaskActions } from './task-actions.tsx'
import { renderPlanSection } from './plan-section.tsx'
import { renderMaterialsSection } from './materials-section.tsx'
import { renderDrawerPicker } from './drawer-picker.tsx'

export { type TaskDrawerProps } from './drawer-types.tsx'

/** Right-side work drawer for the workspace layout. */
export function TaskDrawer({
  t, state, work, library, assistants, assistantSelection, executionAssistants, assistantProfiles, assistantBusy, assistantError,
  onSetAssistantSelection, onLoadExecutionAssistant, onRetryAssistantSelection, modal, onClose, onApprove, onRevise, onReadPlan,
  onConfirmResult, onCancel, onPause, onResume, onAddRequirement, onLocate, onStartDraft, onReloadContext, onSetMemorySelection,
  onSelectContextSnapshot, onOpenTask,
  continueArtifact,
}: TaskDrawerProps) {
  const {
    closeButton, setNote, setChangeOpen, libraryState, setCurrentPlan, readPlanRef,
    detail, changeOpen, note, requirement, setRequirement, currentPlan, setEditing,
    setInspected, inspected, executionInputs, wide, sizeLabel, setWide, editing
  } = useDrawerState({ library, state, onReadPlan, t })
  const {
    panel, setPickerScope, setPickerOpen, pickerOpen, pickerScope, pickerFiles, pickerSelection,
    setPickerSelection
  } = useDrawerInputs({
    modal, closeButton, onClose, state, library, continueArtifact, setNote, setChangeOpen,
    work, onReloadContext, libraryState, setCurrentPlan, readPlanRef
  })
  const { latest, outputs, renderFile, missing, previous, other, process } = useDrawerArtifacts({ detail, state, t, library })
  const taskId = state.drawerTaskId
  if (taskId === null) return null
  const status = detail && t(statusLabelKey(detail.status))
  const showNext = detail && detail.nextText && detail.nextText !== status && detail.nextText !== detail.title &&
    !(detail.status === 'awaiting_confirm' && outputs.length > 0)

  return (
    <>
      {modal && <button type="button" aria-hidden="true" tabIndex={-1} className={css.scrim} onClick={onClose} />}
      <aside ref={panel} className={`${pane.pane} ${css.drawer}`} data-status={detail?.status} data-work-details={wide ? 'wide' : 'normal'}
        role={modal ? 'dialog' : 'complementary'} aria-modal={modal || undefined} aria-label={t('work.drawer.title')}>
        <DetailHeader title={t('work.drawer.title')} icon={<IconChecklistOutlineRegular size={19} />}
          closeLabel={t('work.drawer.close')} closeRef={closeButton} onClose={onClose}>
          {!modal && <Tooltip portal side="bottom" label={sizeLabel}>
            <button type="button" className={pane.icon} aria-label={sizeLabel} onClick={() => setWide(value => !value)}>
              {wide ? <IconChevronRightOutlineRegular size={17} /> : <IconChevronLeftOutlineRegular size={17} />}
            </button>
          </Tooltip>}
          {detail && detail.taskId === taskId && detail.status !== 'confirmed' && detail.status !== 'cancelled' &&
            <TaskMenu key={taskId} t={t} taskId={taskId} title={detail.title} busy={state.busy} onCancel={onCancel} />}
        </DetailHeader>

        {detail === null ? (
          state.busy ? <div role="status" className={css.loading} aria-label={t('work.drawer.loading')} />
            : <div className={css.failure} role="alert">{t('work.error.load')}
              <button type="button" className={css.secondary} onClick={() => { void work.openTask(taskId, false) }}>
                {t('action.retry')}
              </button>
            </div>
        ) : (
          <div className={pane.scroll} key={detail.taskId}>
            <div className={css.overview}>
              <h2>{detail.title}</h2>
              {detail.sourceDeleted && <p className={css.muted}>{t('topics.sourceDeleted')}</p>}
              <div className={css.status}>
                <span className={css.badge}>{status}</span>
                <span>{t(detail.complexity === 'complex' ? 'goal.complex' : 'goal.simple')}</span>
                <time dateTime={detail.updatedAt}>{new Date(detail.updatedAt).toLocaleDateString()}</time>
              </div>
              {showNext && <p className={css.next}>{detail.nextText}</p>}
            </div>
            {state.error === 'action' || libraryState.error === 'action' ? <p role="alert" className={css.error}>{t('work.error.action')}</p> : null}

            {/* Awaiting start: prompt to begin */}
            {detail.status === 'awaiting_start' ? (
              <section className={css.section}>
                <h3>{t('work.drawer.next')}</h3>
                <p className={css.text}>{t(detail.complexity === 'complex' ? 'goal.startComplexHint' : 'goal.startSimpleHint')}</p>
                <button
                  type="button"
                  className={pane.primary}
                  disabled={state.busy}
                  onClick={() => onStartDraft(detail.taskId, `${detail.objective}\n\n${t(detail.complexity === 'complex' ? 'goal.startComplexHint' : 'goal.startSimpleHint')}`)}
                >
                  {t('goal.toConversation')}
                </button>
              </section>
            ) : null}

            <CurrentInstructions items={detail.currentInstructions} t={t} onLocate={onLocate} />
            <ArtifactSection {...{latest, outputs, t, onLocate, renderFile, missing, state, work, detail}} />
            {state.error === 'review' ? <p role="alert" className={css.error}>{t('work.reviewFailure')}
              <button type="button" className={css.link} onClick={() => { void work.refresh() }}>{t('action.retry')}</button>
            </p> : null}
            {renderPlanSection({
              detail, t, currentPlan, state, setEditing, onApprove, onReadPlan, setInspected,
              onLocate, inspected, executionAssistants
            })}

            {previous.length === 0 ? null : <details className={css.detailGroup}>
              <summary>{t('work.priorOutputs')} · {previous.length}</summary>
              {previous.slice().reverse().map(row => <div className={css.detailContent} key={row.executionId}>
                <strong>{t(row.accepted ? 'work.fileAccepted' : 'work.result.changesRequested')}</strong>
                <p className={css.text}>{row.report.summary}</p>
                {state.artifacts.filter(file => file.kind === 'deliverable' && file.executionId === row.executionId).map(renderFile)}
                {!detail.sourceDeleted && <button type="button" className={css.link} onClick={() => onLocate(row.messageSeq)}>{t('work.drawer.locate')}</button>}
              </div>)}
            </details>}
            {other.length > 0 && <details className={css.detailGroup}>
              <summary>{t('work.otherFiles')} · {other.length}</summary>
              <div className={css.detailContent}>{other.map(renderFile)}</div>
            </details>}
            {process.length === 0 ? null : <details className={css.detailGroup}>
              <summary>{t('work.artifacts.process')} · {process.length}</summary>
              <div className={css.detailContent}>{process.map(renderFile)}</div>
            </details>}
            {state.artifactCursor === undefined ? null : (
              <button type="button" className={css.link} disabled={state.artifactsLoading}
                onClick={() => { void work.loadTaskArtifacts(detail.taskId, state.artifactCursor) }}>
                {t('library.loadMore')}
              </button>
            )}
            <details className={css.detailGroup} open={detail.status === 'blocked'}>
              <summary>{t('work.inputBrief')}</summary>
              <div className={css.detailContent}>
                <p className={css.text}>{detail.objective}</p>
                {detail.requirements.length === 0 ? null : (
                  <ul className={css.reqList}>
                    {detail.requirements.map(req => (
                      <li key={req.requirementId}>{req.text}</li>
                    ))}
                  </ul>
                )}
              </div>
            </details>

            {renderTaskActions({ detail, t, requirement, state, setRequirement, onAddRequirement, onPause, onResume })}
            {detail.executions.some(execution => state.projectExecutions[execution.executionId] != null) ? (
              <section className={css.section}>
                <h3>{t('project.results.title')}</h3>
                {detail.executions.map((execution) => {
                  const projectExecution = state.projectExecutions[execution.executionId]
                  if (projectExecution === undefined || projectExecution === null) return null
                  return <div key={execution.executionId} className={css.projectExecution}>
                    <p className={css.muted}>{projectExecution.project.displayPath} · plan v{projectExecution.project.planVersion}</p>
                    <h4>{t('project.results.diff')}</h4>
                    {projectExecution.changes.length === 0 ? <p className={css.muted}>{t('project.results.noChanges')}</p> : projectExecution.changes.map(change => (
                      <details key={change.path} className={css.projectChange}>
                        <summary>{change.path}</summary>
                        <pre>{change.diff.join('\n')}</pre>
                      </details>
                    ))}
                    {projectExecution.commands.length === 0 ? null : <>
                      <h4>{t('project.results.commands')}</h4>
                      {projectExecution.commands.map(command => <div key={command.toolCallId} className={css.projectCommand}>
                        <code>{command.command}</code>
                        <p>{t('project.results.exitCode')}: {command.exitCode === null ? '—' : command.exitCode}
                          {command.signal == null ? '' : ` · ${t('project.results.signal')}: ${command.signal}`}
                          {command.timedOut ? ` · ${t('project.results.timedOut')}` : ''}
                          {command.aborted ? ` · ${t('project.results.aborted')}` : ''}</p>
                        {command.stdout.text === '' ? null : <><strong>{t('project.results.stdout')}{command.stdout.truncated ? ` · ${t('project.results.truncated')}` : ''}</strong><pre>{command.stdout.text}</pre></>}
                        {command.stderr.text === '' ? null : <><strong>{t('project.results.stderr')}{command.stderr.truncated ? ` · ${t('project.results.truncated')}` : ''}</strong><pre>{command.stderr.text}</pre></>}
                      </div>)}
                    </>}
                  </div>
                })}
              </section>
            ) : null}

            {renderMaterialsSection({
              t, executionInputs, state, library, assistants, assistantSelection, executionAssistants, detail,
              assistantProfiles, assistantBusy, assistantError, onSetAssistantSelection,
              onLoadExecutionAssistant, onRetryAssistantSelection, onSetMemorySelection,
              onSelectContextSnapshot, onOpenTask, onReloadContext, libraryState, setPickerScope, setPickerOpen
            })}
            {state.workspace === null ? null : <details className={css.detailGroup}>
              <summary>
                <strong>{t('work.details.location')}</strong>
                <span>{t('work.details.workFolder')}</span>
              </summary>
              <div className={css.detailContent}>
                <p className={css.folderPath}>{state.workspace.displayPath}</p>
                <button type="button" className={css.secondary} disabled={state.workspace.state !== 'ready'}
                  onClick={() => { void work.workspaceAction(detail.taskId, 'open') }}>{t('work.workspace.open')}</button>
              </div>
            </details>}
          </div>
        )}
        {detail && <ReviewActions {...{
          latest, t, state, detail, missing, changeOpen, note, setNote, setChangeOpen, onConfirmResult
        }} />}
      </aside>

      {editing === null ? null : (
        <PlanEditor
          t={t}
          plan={editing}
          busy={state.busy}
          onCancel={() => setEditing(null)}
          onSubmit={(steps, summary) => {
            setEditing(null)
            onRevise(editing, steps, summary)
          }}
        />
      )}
      {renderDrawerPicker({
        pickerOpen, t, pickerScope, libraryState, pickerFiles, pickerSelection, setPickerScope, library,
        setPickerSelection, setPickerOpen, detail
      })}
    </>
  )
}
