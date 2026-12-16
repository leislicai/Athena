/** Task context preview and immutable model context snapshots. */

import { useEffect } from 'react'
import type {
  AthenaAssistantSummary,
  AthenaAssistantOptionsValue,
  AthenaTaskAssistantSelectionValue,
  AthenaExecutionAssistantGetValue,
  AthenaExecutionValue,
  AthenaContextPreviewValue,
  AthenaContextSnapshot,
  AthenaExecutionContextBaseline,
  AthenaMemoryRow,
  AthenaMemorySelectionValue,
} from '@athena/contracts'
import type { AssistantChoice } from '../state/assistants.ts'
import type { AthenaKey } from '../locales.ts'
import { toolLabel } from '../settings/capability-labels.ts'
import css from './drawer.module.css'

/** Context data and actions for work and conversation material views. */
export interface ContextPanelProps {
  readonly t: (key: AthenaKey) => string
  readonly mode?: 'task' | 'request'
  readonly onClose?: () => void
  readonly preview: AthenaContextPreviewValue | null
  readonly selection: AthenaMemorySelectionValue | null
  readonly baseline: AthenaExecutionContextBaseline | null
  readonly latestRequest: AthenaContextSnapshot | null
  readonly requests: readonly AthenaContextSnapshot[]
  readonly selectedSnapshotId: string | null
  readonly loading: boolean
  readonly busy: boolean
  readonly error: boolean
  readonly onSetMemorySelection: (mode: 'automatic' | 'custom', memoryIds: readonly string[], excludedMemoryIds: readonly string[]) => void
  readonly onSelectSnapshot: (snapshotId: string | null) => void
  readonly onOpenFile: (fileId: string, versionId: string, sourceExtractionId?: string) => void
  readonly onOpenTask: (taskId: string) => void
  readonly onRetry: () => void
  readonly assistants: readonly AthenaAssistantSummary[]
  readonly assistantSelection: AthenaTaskAssistantSelectionValue | null
  readonly executionAssistants: Readonly<Record<string, AthenaExecutionAssistantGetValue>>
  readonly executionHistory: readonly AthenaExecutionValue[]
  readonly assistantProfiles: AthenaAssistantOptionsValue['toolProfiles']
  readonly assistantBusy: boolean
  readonly assistantError: 'load' | 'action' | null
  readonly onSetAssistantSelection: (choice: AssistantChoice) => void
  readonly onLoadExecutionAssistant: (executionId: string) => void
  readonly onRetryAssistantSelection: () => void
}

function assistantSelectionKey(assistantId: string, versionId: string): string {
  return JSON.stringify([assistantId, versionId])
}

/** Render next-use choices separately from the execution baseline and real request steps. */
export function ContextPanel({
  t, mode = 'task', onClose, preview, selection, baseline, latestRequest, requests, selectedSnapshotId, loading, busy, error,
  onSetMemorySelection, onSelectSnapshot, onOpenFile, onOpenTask, onRetry,
  assistants, assistantSelection, executionAssistants, executionHistory, assistantProfiles, assistantBusy, assistantError,
  onSetAssistantSelection, onLoadExecutionAssistant, onRetryAssistantSelection,
}: ContextPanelProps) {
  const snapshot = selectedSnapshotId === null
    ? latestRequest
    : requests.find(item => item.snapshotId === selectedSnapshotId) ?? latestRequest
  const selectedExecutionId = snapshot?.executionId
  useEffect(() => {
    if (selectedExecutionId !== undefined && executionAssistants[selectedExecutionId] === undefined) {
      onLoadExecutionAssistant(selectedExecutionId)
    }
  }, [executionAssistants, onLoadExecutionAssistant, selectedExecutionId])

  const currentExecutionId = assistantSelection?.currentExecution?.executionId
  const currentExecution = currentExecutionId === undefined ? undefined : executionAssistants[currentExecutionId]
  const nextAssistant = assistantSelection?.assistantId === undefined
    ? undefined
    : assistants.find(item => item.assistantId === assistantSelection.assistantId)
  const nextValue = assistantSelection?.assistantId === undefined || assistantSelection.versionId === undefined
    ? ''
    : assistantSelectionKey(assistantSelection.assistantId, assistantSelection.versionId)
  const selectedExecution = selectedExecutionId === undefined ? undefined : executionAssistants[selectedExecutionId]

  const toggleMemory = (row: AthenaMemoryRow, checked: boolean): void => {
    if (row.memoryId === undefined || selection === null) return
    const chosen = new Set(selection.memoryIds)
    const excluded = new Set(selection.excludedMemoryIds)
    const effective = new Set(selection.effective.flatMap(item => item.memoryId === undefined ? [] : [item.memoryId]))
    if (selection.mode === 'custom') {
      if (checked) chosen.add(row.memoryId)
      else chosen.delete(row.memoryId)
      onSetMemorySelection('custom', [...chosen], [...excluded])
    } else if (checked && !effective.has(row.memoryId)) {
      chosen.clear()
      effective.forEach(id => chosen.add(id))
      chosen.add(row.memoryId)
      onSetMemorySelection('custom', [...chosen], [])
    } else {
      if (checked) excluded.delete(row.memoryId)
      else excluded.add(row.memoryId)
      onSetMemorySelection('automatic', [], [...excluded])
    }
  }

  return (
    <section className={css.section}>
      {mode === 'request' ? <div className={css.contextHeading}><h3>{t('context.requestTitle')}</h3>{onClose === undefined ? null : <button type="button" className={css.link} onClick={onClose}>{t('context.close')}</button>}</div> : <h3>{t('context.title')}</h3>}
      {error ? <p className={css.error}>{t('context.error')} <button type="button" className={css.link} onClick={onRetry}>{t('memory.retry')}</button></p> : null}
      {mode === 'request' || assistantError === null ? null : <p className={css.error} role="alert">{t(assistantError === 'load' ? 'assistant.loadError' : 'assistant.actionError')} {assistantError === 'load' ? <button type="button" className={css.link} onClick={onRetryAssistantSelection}>{t('memory.retry')}</button> : null}</p>}
      {loading && preview === null ? <p className={css.muted}>{t('context.loading')}</p> : null}

      {mode === 'request' ? null : <>
        <h4 className={css.subhead}>{t('assistant.taskSelection')}</h4>
        <label className={css.assistantPicker}>
          <span>{t('assistant.forNextExecution')}</span>
          <select disabled={busy || assistantBusy || assistantSelection === null} value={nextValue} onChange={(event) => {
            const assistant = assistants.find(item => assistantSelectionKey(item.assistantId, item.headVersionId) === event.target.value)
            if (assistant !== undefined) onSetAssistantSelection({ assistantId: assistant.assistantId, versionId: assistant.headVersionId })
          }}>
            {assistantSelection?.assistantId === undefined ? <option value="">{t('assistant.useDefault')}</option> : null}
            {nextAssistant !== undefined && nextValue !== assistantSelectionKey(nextAssistant.assistantId, nextAssistant.headVersionId) ? <option value={nextValue}>{nextAssistant.name} · {t('assistant.savedVersion')}</option> : null}
            {assistants.filter(item => item.state === 'active').map(item => <option key={item.assistantId} value={assistantSelectionKey(item.assistantId, item.headVersionId)}>{item.name} · v{item.headVersion}</option>)}
          </select>
        </label>
        <p className={css.muted}>{t('assistant.nextExecutionHint')}</p>
        {currentExecutionId === undefined ? <p className={css.muted}>{t('assistant.noCurrentAdoption')}</p> : <div className={css.contextSnapshot}>
          <strong>{t('assistant.currentAdoption')}</strong>
          {currentExecution === undefined
            ? <p className={css.muted}>{t('assistant.loadingAdoption')} <button type="button" className={css.link} onClick={() => onLoadExecutionAssistant(currentExecutionId)}>{t('memory.retry')}</button></p>
            : currentExecution.adoptionStatus === 'not-recorded'
              ? <p className={css.muted}>{t('assistant.notRecorded')}</p>
              : currentExecution.assistant === undefined
                ? <p className={css.muted}>{t('assistant.adoptionUnavailable')}</p>
                : <AdoptionDetails t={t} details={currentExecution} profiles={assistantProfiles} />}
        </div>}
        {executionHistory.filter(item => item.executionId !== currentExecutionId).length === 0 ? null : <>
          <h4 className={css.subhead}>{t('assistant.executionHistory')}</h4>
          {executionHistory.filter(item => item.executionId !== currentExecutionId).map((execution, index) => {
            const recorded = executionAssistants[execution.executionId]
            return <div className={css.contextSnapshot} key={execution.executionId}>
              <strong>{t('assistant.executionNumber')} {index + 1} · {new Date(execution.startedAt).toLocaleString()}</strong>
              {recorded === undefined
                ? <p className={css.muted}>{t('assistant.loadingAdoption')} <button type="button" className={css.link} onClick={() => onLoadExecutionAssistant(execution.executionId)}>{t('memory.retry')}</button></p>
                : recorded.adoptionStatus === 'not-recorded'
                  ? <p className={css.muted}>{t('assistant.notRecorded')}</p>
                  : recorded.assistant === undefined
                    ? <p className={css.muted}>{t('assistant.adoptionUnavailable')}</p>
                    : <AdoptionDetails t={t} details={recorded} profiles={assistantProfiles} />}
            </div>
          })}
        </>}
        <h4 className={css.subhead}>{t('context.nextSelection')}</h4>
        {preview === null ? <p className={css.muted}>{t('context.unavailable')}</p> : <>
          {preview.effective.goal === undefined ? null : <div className={css.contextSnapshot}>
            <strong>{preview.effective.goal.title}</strong>
            {preview.effective.goal.expectedOutcome === undefined
              ? null
              : <p className={css.text}>{preview.effective.goal.expectedOutcome}</p>}
          </div>}
          <ul className={css.plainList}>
            {preview.effective.requirements.map(item => <li key={item.requirementId}>
              <span className={css.muted}>{t(item.status === 'met' ? 'context.requirementMet' : 'context.requirementOpen')}</span> {item.text}
            </li>)}
          </ul>
          {preview.effective.plan === undefined ? null : <div className={css.contextSnapshot}>
            <strong>{preview.effective.plan.summary}</strong>
            <ol className={css.steps}>{preview.effective.plan.steps.map(step => <li key={step.stepId}>
              <span>{step.title}</span><span className={css.stepState}>{t(`work.step.${step.status}`)}</span>
            </li>)}</ol>
          </div>}
          {(preview.nextSelection?.fileRefs ?? []).length === 0 ? <p className={css.muted}>{t('context.noFiles')}</p> : (
            <ul className={css.plainList}>{(preview.nextSelection?.fileRefs ?? []).map(file => <li key={`${file.fileId}:${file.versionId}`}>
              {file.fileName} · {t('library.version')} {file.versionNumber}
              <button type="button" className={css.link} onClick={() => onOpenFile(file.fileId, file.versionId, file.sourceExtractionId)}>{t('work.drawer.view')}</button>
            </li>)}</ul>
          )}
        </>}

        <h4 className={css.subhead}>{t('context.memorySelection')}</h4>
        {selection === null ? <p className={css.muted}>{t('context.loading')}</p> : <>
          <label className={css.contextChoice}>
            <input type="radio" disabled={busy} checked={selection.mode === 'automatic'} onChange={() => onSetMemorySelection('automatic', [], [])} />
            {t('context.automatic')}
          </label>
          <label className={css.contextChoice}>
            <input type="radio" disabled={busy} checked={selection.mode === 'custom'} onChange={() => onSetMemorySelection('custom', selection.effective.map(row => row.memoryId).filter((id): id is string => id !== undefined), [])} />
            {t('context.custom')}
          </label>
          {selection.available.length === 0 ? <p className={css.muted}>{t('context.noMemories')}</p> : (
            <ul className={css.plainList}>{selection.available.map((row) => {
              const id = row.memoryId
              if (id === undefined) return null
              const checked = selection.mode === 'custom'
                ? selection.memoryIds.includes(id)
                : selection.effective.some(item => item.memoryId === id) && !selection.excludedMemoryIds.includes(id)
              return <li key={id}>
                <label className={css.contextChoice}>
                  <input type="checkbox" disabled={busy} checked={checked} onChange={event => toggleMemory(row, event.target.checked)} />
                  <span>{row.content} <span className={css.muted}>· {t(`memory.category.${row.category}`)}</span></span>
                </label>
                {row.sourceTaskId === undefined ? null : <button type="button" className={css.link}
                  onClick={() => { if (row.sourceTaskId !== undefined) onOpenTask(row.sourceTaskId) }}>
                  {row.sourceTaskTitle ?? t('memory.sourceTask')}
                </button>}
              </li>
            })}</ul>
          )}
        </>}

        <h4 className={css.subhead}>{t('context.baseline')}</h4>
        {baseline === null ? <p className={css.muted}>{t('context.noBaseline')}</p> : (
          <div className={css.contextSnapshot}>
            <p className={css.muted}>{t('context.baselineHint')} · {new Date(baseline.createdAt).toLocaleString()}</p>
            {baseline.effective.title === undefined ? null : <strong>{baseline.effective.title}</strong>}
            {baseline.effective.objective === undefined ? null : <p className={css.text}>{baseline.effective.objective}</p>}
            {baseline.effective.goal === undefined ? null : <p className={css.text}><strong>{baseline.effective.goal.title}</strong>{baseline.effective.goal.expectedOutcome === undefined ? null : ` · ${baseline.effective.goal.expectedOutcome}`}</p>}
            {baseline.summaryText === undefined ? null : <div><strong>{t('context.summaryAtStart')}</strong><p className={css.text}>{baseline.summaryText}</p></div>}
            {baseline.requirements.length === 0 ? null : <div><strong>{t('context.requirements')}</strong><ul className={css.plainList}>{baseline.requirements.map(item => <li key={item.requirementId}><span className={css.muted}>{t(item.status === 'met' ? 'context.requirementMet' : 'context.requirementOpen')}</span> {item.text}</li>)}</ul></div>}
            {baseline.planSteps.length === 0 ? null : <div><strong>{t('context.planSteps')}</strong><ol className={css.steps}>{baseline.planSteps.map(step => <li key={step.stepId}><span>{step.title}</span><span className={css.stepState}>{t(`work.step.${step.status}`)}</span></li>)}</ol></div>}
            {baseline.files.map(file => <div className={css.contextRow} key={`${file.fileId}:${file.versionId}`}>
              <span>{file.name} · {t('library.version')} {file.versionNumber}</span>
              <button type="button" className={css.link} onClick={() => onOpenFile(file.fileId, file.versionId)}>{t('work.drawer.view')}</button>
            </div>)}
            {baseline.memories.map(row => (
              <MemorySnapshotRow key={row.memoryId ?? row.memoryRequestId ?? row.createdAt} t={t} row={row} onOpenTask={onOpenTask} />
            ))}
          </div>
        )}
      </>}

      <h4 className={css.subhead}>{t(mode === 'request' ? 'context.requestUsed' : 'context.actualStep')}</h4>
      {mode !== 'request' && selectedExecutionId !== undefined ? <div className={css.contextSnapshot}>
        <strong>{t('assistant.historyAdoption')}</strong>
        {selectedExecution === undefined
          ? <p className={css.muted}>{t('assistant.loadingAdoption')} <button type="button" className={css.link} onClick={() => onLoadExecutionAssistant(selectedExecutionId)}>{t('memory.retry')}</button></p>
          : selectedExecution.adoptionStatus === 'not-recorded'
            ? <p className={css.muted}>{t('assistant.notRecorded')}</p>
            : selectedExecution.assistant === undefined
              ? <p className={css.muted}>{t('assistant.adoptionUnavailable')}</p>
              : <AdoptionDetails t={t} details={selectedExecution} profiles={assistantProfiles} />}
      </div> : null}
      {requests.length > 1 ? <label className={css.snapshotPicker}>{t('context.stepHistory')}
        <select value={selectedSnapshotId ?? latestRequest?.snapshotId ?? ''} onChange={event => onSelectSnapshot(event.target.value === latestRequest?.snapshotId ? null : event.target.value)}>
          {requests.map(item => <option value={item.snapshotId} key={item.snapshotId}>{item.snapshotId === latestRequest?.snapshotId ? t('context.latestStep') : `${t('context.stepLabel')} ${item.step}`} · {new Date(item.createdAt).toLocaleString()}</option>)}
        </select>
      </label> : null}
      {snapshot === null ? <p className={css.muted}>{t('context.noSnapshot')}</p> : <div className={css.contextSnapshot}>
        <p className={css.muted}>{t('context.actualStepHint')} · {new Date(snapshot.createdAt).toLocaleString()} · {t('context.stepLabel')} {snapshot.step}</p>
        {snapshot.effective.title === undefined ? null : <strong>{snapshot.effective.title}</strong>}
        {snapshot.effective.objective === undefined ? null : <p className={css.text}>{snapshot.effective.objective}</p>}
        {snapshot.effective.goal === undefined ? null : <p className={css.text}><strong>{snapshot.effective.goal.title}</strong>{snapshot.effective.goal.expectedOutcome === undefined ? null : ` · ${snapshot.effective.goal.expectedOutcome}`}</p>}
        {snapshot.summaryText === undefined ? null : <div><strong>{t('context.summaryStep')}</strong><p className={css.text}>{snapshot.summaryText}</p></div>}
        {snapshot.requirements.length === 0 ? null : <div><strong>{t('context.requirements')}</strong><ul className={css.plainList}>{snapshot.requirements.map(item => <li key={item.requirementId}><span className={css.muted}>{t(item.status === 'met' ? 'context.requirementMet' : 'context.requirementOpen')}</span> {item.text}</li>)}</ul></div>}
        {snapshot.planSteps.length === 0 ? null : <div><strong>{t('context.planSteps')}</strong><ol className={css.steps}>{snapshot.planSteps.map(step => <li key={step.stepId}><span>{step.title}</span><span className={css.stepState}>{t(`work.step.${step.status}`)}</span></li>)}</ol></div>}
        {snapshot.files.map(file => <div key={`${file.fileId}:${file.versionId}`} className={css.contextRow}>
          <span>{file.name} · {t('library.version')} {file.versionNumber}</span>
          <button type="button" className={css.link} onClick={() => onOpenFile(file.fileId, file.versionId)}>{t('work.drawer.view')}</button>
        </div>)}
        {snapshot.memories.map(row => (
          <MemorySnapshotRow key={row.memoryId ?? row.memoryRequestId ?? row.createdAt} t={t} row={row} onOpenTask={onOpenTask} />
        ))}
      </div>}
    </section>
  )
}

function AdoptionDetails({
  t, details, profiles,
}: { t: ContextPanelProps['t']; details: AthenaExecutionAssistantGetValue; profiles: AthenaAssistantOptionsValue['toolProfiles'] }) {
  const assistant = details.assistant
  const adoption = details.adoption
  const appliedSkills = adoption?.appliedSkills ?? []
  if (assistant === undefined) return <p className={css.muted}>{t('assistant.adoptionUnavailable')}</p>
  const profile = adoption?.toolProfileKey === undefined ? undefined : profiles.find(item => item.key === adoption.toolProfileKey)
  const modelLabel = (label: string, reasoningLabel?: string): string => reasoningLabel === undefined ? label : `${label} · ${reasoningLabel}`
  return <div className={css.contextSnapshot}>
    <strong>{assistant.name} · v{assistant.version}</strong>
    {assistant.role === '' ? null : <p className={css.text}>{assistant.role}</p>}
    {assistant.methodSteps.length === 0 ? null : <div><span className={css.muted}>{t('assistant.executionMethod')}</span><ol className={css.steps}>{assistant.methodSteps.map(step => <li key={step.stepId}><span>{step.title}</span></li>)}</ol></div>}
    {adoption?.configuredModel === undefined ? null : <p className={css.text}>{t('assistant.configuredModel')}: {modelLabel(adoption.configuredModel.label, adoption.configuredModel.reasoningLabel)}</p>}
    {adoption?.appliedModel === undefined ? null : <p className={css.text}>{t('assistant.appliedModel')}: {modelLabel(adoption.appliedModel.label, adoption.appliedModel.reasoningLabel)}</p>}
    {adoption?.toolNames === undefined
      ? adoption?.toolProfileKey === undefined ? null : <p className={css.text}>{profile?.name}</p>
      : <div><span className={css.muted}>{t('capabilities.toolSelection')}</span>
        <ul className={css.plainList}>{adoption.toolNames.map(name => <li key={name}>{toolLabel(t, name)}</li>)}</ul></div>}
    {appliedSkills.length === 0 ? null : <div><span className={css.muted}>{t('assistant.appliedSkills')}</span>
      <ul className={css.plainList}>{appliedSkills.map(skill => <li key={skill.name}>{skill.name}</li>)}</ul></div>}
  </div>
}

function MemorySnapshotRow({ t, row, onOpenTask }: { t: ContextPanelProps['t']; row: AthenaMemoryRow; onOpenTask: ContextPanelProps['onOpenTask'] }) {
  return <div className={css.contextMemory}>
    <p>{row.content} <span className={css.muted}>· {t(`memory.category.${row.category}`)}</span></p>
    {row.sourceTaskId === undefined ? <span className={css.muted}>{t('memory.sourcePersonal')}</span> :
      <button type="button" className={css.link} onClick={() => { if (row.sourceTaskId !== undefined) onOpenTask(row.sourceTaskId) }}>
        {row.sourceTaskTitle ?? t('memory.sourceTask')}
      </button>}
  </div>
}
