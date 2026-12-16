/** Materials, preferences and continuation settings inside work details. */

import { useEffect } from 'react'
import type { AthenaMemoryRow, AthenaExecutionAssistantGetValue } from '@athena/contracts'
import type { ContextPanelProps } from './context-panel.tsx'
import { toolLabel } from '../settings/capability-labels.ts'
import css from './drawer.module.css'

function assistantSelectionKey(assistantId: string, versionId: string): string {
  return JSON.stringify([assistantId, versionId])
}

/** Summarize the preferences used and expose controls for continuing a work. */
export function WorkContextPanel({
  t, selection, baseline, latestRequest, requests, selectedSnapshotId, loading, busy, error,
  onSetMemorySelection, onSelectSnapshot, onOpenFile, onOpenTask, onRetry,
  assistants, assistantSelection, executionAssistants, assistantProfiles, assistantBusy, assistantError,
  onSetAssistantSelection, onLoadExecutionAssistant, onRetryAssistantSelection,
}: ContextPanelProps) {
  const snapshot = selectedSnapshotId === null
    ? latestRequest
    : requests.find(item => item.snapshotId === selectedSnapshotId) ?? latestRequest
  const record = snapshot ?? baseline
  const currentRecord = latestRequest ?? baseline
  const memories = currentRecord?.memories ?? []
  const currentAssistant = currentRecord?.executionId === undefined ? undefined : executionAssistants[currentRecord.executionId]
  const executionId = record?.executionId
  const assistant = executionId === undefined ? undefined : executionAssistants[executionId]
  const nextAssistant = assistants.find(item => item.assistantId === assistantSelection?.assistantId)
  const nextValue = assistantSelection?.assistantId === undefined || assistantSelection.versionId === undefined
    ? '' : assistantSelectionKey(assistantSelection.assistantId, assistantSelection.versionId)

  useEffect(() => {
    if (executionId !== undefined && executionAssistants[executionId] === undefined) onLoadExecutionAssistant(executionId)
  }, [executionAssistants, executionId, onLoadExecutionAssistant])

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
      effective.add(row.memoryId)
      onSetMemorySelection('custom', [...effective], [])
    } else {
      if (checked) excluded.delete(row.memoryId)
      else excluded.add(row.memoryId)
      onSetMemorySelection('automatic', [], [...excluded])
    }
  }

  return <div className={css.contextContent}>
    {error ? <p className={css.error}>
      {t('work.details.loadError')} <button type="button" className={css.link} onClick={onRetry}>{t('memory.retry')}</button>
    </p> : null}
    {loading && record === null ? <p className={css.muted}>{t('work.details.loading')}</p> : null}

    {currentAssistant?.assistant !== undefined ? <div className={css.assistantLine}>
      <span>{t('work.details.handledBy')}</span><strong>{currentAssistant.assistant.name}</strong>
    </div> : null}

    {memories.length > 0 ? <details className={css.inlineDisclosure}>
      <summary>{t('work.details.usedPreferences')}<span>{memories.length} {t('work.details.items')}</span></summary>
      <ul className={css.preferenceList}>{memories.map(row => <li key={row.memoryId ?? row.memoryRequestId ?? row.createdAt}>
        <p>{row.content}</p>
        {row.sourceTaskId === undefined ? null : <button type="button" className={css.link}
          onClick={() => { if (row.sourceTaskId !== undefined) onOpenTask(row.sourceTaskId) }}>
          {row.sourceTaskTitle ?? t('memory.sourceTask')}
        </button>}
      </li>)}</ul>
    </details> : null}

    {record === null ? null : <details className={css.inlineDisclosure}>
      <summary>{t('work.details.processingRecord')}</summary>
      {requests.length > 1 ? <label className={css.snapshotPicker}>
        {t('work.details.recordTime')}
        <select value={selectedSnapshotId ?? latestRequest?.snapshotId ?? ''}
          onChange={event => onSelectSnapshot(event.target.value === latestRequest?.snapshotId ? null : event.target.value)}>
          {requests.map((item, index) => <option value={item.snapshotId} key={item.snapshotId}>
            {t('work.details.record')} {index + 1} · {new Date(item.createdAt).toLocaleString()}
          </option>)}
        </select>
      </label> : <p className={css.muted}>{new Date(record.createdAt).toLocaleString()}</p>}
      {assistant?.assistant === undefined ? null : <WorkAssistantDetails t={t} details={assistant} profiles={assistantProfiles} />}
      {record.summaryText === undefined ? null : <p className={css.text}>{record.summaryText}</p>}
      {record.requirements.length === 0 ? null : <ul className={css.plainList}>
        {record.requirements.map(item => <li key={item.requirementId}>{item.text}</li>)}
      </ul>}
      {record.files.length === 0 ? null : <ul className={css.plainList}>
        {record.files.map(file => <li key={`${file.fileId}:${file.versionId}`}>
          <span>{file.name} · {t('library.version')} {file.versionNumber}</span>
          <button type="button" className={css.link}
            onClick={() => onOpenFile(file.fileId, file.versionId, file.sourceExtractionId)}>{t('work.drawer.view')}</button>
        </li>)}
      </ul>}
      {selectedSnapshotId === null || record.memories.length === 0 ? null : <ul className={css.preferenceList}>
        {record.memories.map(row => <li key={row.memoryId ?? row.memoryRequestId ?? row.createdAt}>{row.content}</li>)}
      </ul>}
      {baseline === null ? null : <details className={css.inlineDisclosure}>
        <summary>{t('work.details.originalRequest')}</summary>
        {baseline.effective.objective === undefined ? null : <p className={css.text}>{baseline.effective.objective}</p>}
        {baseline.files.map(file => <div className={css.contextRow} key={`${file.fileId}:${file.versionId}`}>
          <span>{file.name} · {t('library.version')} {file.versionNumber}</span>
          <button type="button" className={css.link}
            onClick={() => onOpenFile(file.fileId, file.versionId, file.sourceExtractionId)}>{t('work.drawer.view')}</button>
        </div>)}
      </details>}
    </details>}

    <details className={css.inlineDisclosure}>
      <summary>{t('work.details.nextSettings')}</summary>
      {assistantError === null ? null : <p className={css.error} role="alert">
        {t(assistantError === 'load' ? 'assistant.loadError' : 'assistant.actionError')}
        <button type="button" className={css.link} onClick={onRetryAssistantSelection}>{t('memory.retry')}</button>
      </p>}
      <label className={css.assistantPicker}>
        <span>{t('work.details.chooseAssistant')}</span>
        <select disabled={busy || assistantBusy || assistantSelection === null} value={nextValue} onChange={(event) => {
          const choice = assistants.find(item => assistantSelectionKey(item.assistantId, item.headVersionId) === event.target.value)
          if (choice !== undefined) onSetAssistantSelection({ assistantId: choice.assistantId, versionId: choice.headVersionId })
        }}>
          {assistantSelection?.assistantId === undefined ? <option value="">{t('assistant.useDefault')}</option> : null}
          {nextAssistant !== undefined && nextValue !== assistantSelectionKey(nextAssistant.assistantId, nextAssistant.headVersionId)
            ? <option value={nextValue}>{nextAssistant.name} · {t('assistant.savedVersion')}</option> : null}
          {assistants.filter(item => item.state === 'active').map(item => <option key={item.assistantId}
            value={assistantSelectionKey(item.assistantId, item.headVersionId)}>{item.name}</option>)}
        </select>
      </label>
      {selection === null ? <p className={css.muted}>{t('work.details.loading')}</p> : <>
        <h4>{t('work.details.choosePreferences')}</h4>
        <label className={css.contextChoice}>
          <input type="radio" disabled={busy} checked={selection.mode === 'automatic'}
            onChange={() => onSetMemorySelection('automatic', [], [])} />{t('work.details.automaticPreferences')}
        </label>
        <label className={css.contextChoice}>
          <input type="radio" disabled={busy} checked={selection.mode === 'custom'} onChange={() => onSetMemorySelection('custom',
            selection.effective.flatMap(row => row.memoryId === undefined ? [] : [row.memoryId]), [])} />
          {t('work.details.customPreferences')}
        </label>
        <ul className={css.preferenceList}>{selection.available.map((row) => {
          const id = row.memoryId
          if (id === undefined) return null
          const checked = selection.mode === 'custom' ? selection.memoryIds.includes(id)
            : selection.effective.some(item => item.memoryId === id) && !selection.excludedMemoryIds.includes(id)
          return <li key={id}><label className={css.contextChoice}>
            <input type="checkbox" disabled={busy} checked={checked} onChange={event => toggleMemory(row, event.target.checked)} />
            <span>{row.content}</span>
          </label></li>
        })}</ul>
      </>}
    </details>
  </div>
}

function WorkAssistantDetails({
  t, details, profiles,
}: { t: ContextPanelProps['t']; details: AthenaExecutionAssistantGetValue; profiles: ContextPanelProps['assistantProfiles'] }) {
  const assistant = details.assistant
  const adoption = details.adoption
  if (assistant === undefined) return null
  const model = adoption?.appliedModel ?? adoption?.configuredModel
  const profile = profiles.find(item => item.key === adoption?.toolProfileKey)
  const skills = adoption?.appliedSkills ?? []
  return <div className={css.recordAssistant}>
    <strong>{assistant.name} · {t('library.version')} {assistant.version}</strong>
    <details className={css.inlineDisclosure}>
      <summary>{t('work.details.assistantSettings')}</summary>
      {assistant.role === '' ? null : <p className={css.text}>{assistant.role}</p>}
      {model === undefined ? null : <p className={css.text}>{t('work.details.model')} {model.label}</p>}
      {adoption?.toolNames === undefined
        ? profile === undefined ? null : <p className={css.text}>{profile.name}</p>
        : <div><p>{t('capabilities.toolSelection')}</p><ul className={css.plainList}>
          {adoption.toolNames.map(name => <li key={name}>{toolLabel(t, name)}</li>)}</ul></div>}
      {skills.length === 0 ? null : <ul className={css.plainList}>
        {skills.map(skill => <li key={skill.name}>{skill.name}</li>)}
      </ul>}
    </details>
  </div>
}
