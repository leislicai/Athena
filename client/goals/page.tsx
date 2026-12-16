/** Long-term goals and their linked work, using Host-owned goal projections. */

import { useEffect, useRef, useState, type FormEvent } from 'react'
import type {
  AthenaArtifactValue,
  AthenaGoalAnalysis,
  AthenaResourceLinkValue,
  AthenaGoalAcceptSuggestionRequest,
  AthenaGoalConfirmAchievedRequest,
  AthenaGoalCreateRequest,
  AthenaGoalLinkTaskRequest,
  AthenaGoalSuggestionGenerationValue,
  AthenaGoalSuggestionValue,
  AthenaGoalUpdateRequest,
  AthenaGoalValue,
  AthenaTaskSummary,
} from '@athena/contracts'
import type { AthenaKey } from '../locales.ts'
import { statusLabelKey } from '../state/work-status.ts'
import { IconGoalOutlineRegular, IconPlusOutlineRegular, useModalLayer } from '@athena/platform/client-ui-primitives'
import ui from '../theme/page.module.css'
import css from './goals.module.css'

/** Host-backed inputs and actions for the goals page. */
export interface GoalsPageProps {
  readonly analysis?: AthenaGoalAnalysis | undefined
  readonly acceptedFiles?: readonly AthenaArtifactValue[]
  readonly materials?: readonly AthenaResourceLinkValue[]
  readonly onChooseMaterials?: (goalId: string) => void
  readonly onOpenMaterial?: (fileId: string, versionId: string) => void
  readonly onRemoveMaterial?: (linkId: string) => void
  readonly t: (key: AthenaKey) => string
  readonly goals: readonly AthenaGoalValue[] | null
  readonly selectedGoalId: string | null
  readonly nextTask?: AthenaTaskSummary
  readonly linkedTasks: readonly AthenaTaskSummary[]
  readonly linkedTaskCursor?: string
  readonly taskChoices: readonly AthenaTaskSummary[]
  readonly taskChoicesCursor?: string
  readonly suggestions: readonly AthenaGoalSuggestionValue[]
  readonly generations: readonly AthenaGoalSuggestionGenerationValue[]
  readonly loading: boolean
  readonly busy: boolean
  readonly error: boolean
  readonly onSelectGoal: (goalId: string) => void
  readonly onCreateGoal: (request: AthenaGoalCreateRequest) => void
  readonly onUpdateGoal: (request: AthenaGoalUpdateRequest) => void
  readonly onLinkTask: (request: AthenaGoalLinkTaskRequest) => void
  readonly onLoadMoreLinkedTasks: () => void
  readonly onLoadMoreTaskChoices: () => void
  readonly onSuggest: (goalId: string) => void
  readonly onAccept: (request: AthenaGoalAcceptSuggestionRequest) => void
  readonly onConfirmAchieved: (request: AthenaGoalConfirmAchievedRequest) => void
  readonly onOpenTask: (taskId: string) => void
  readonly onStartDraft: (taskId: string, draft: string) => void
  readonly onRetry: () => void
}

type GoalForm = { title: string; expectedOutcome: string; completionCondition: string }

const emptyForm = (): GoalForm => ({ title: '', expectedOutcome: '', completionCondition: '' })

/** Goal list, detail, proposals and explicit confirmation flows. */
export function GoalsPage(props: GoalsPageProps) {
  const { t, goals, selectedGoalId, linkedTasks, taskChoices, suggestions, generations, loading, busy, error } = props
  const [formMode, setFormMode] = useState<'create' | 'edit' | null>(null)
  const [form, setForm] = useState<GoalForm>(emptyForm)
  const [linkTaskId, setLinkTaskId] = useState('')
  const [accepting, setAccepting] = useState<AthenaGoalSuggestionValue | null>(null)
  const editor = useRef<HTMLFormElement>(null)
  const acceptDialog = useRef<HTMLDivElement>(null)
  useModalLayer(editor, formMode !== null, () => setFormMode(null))
  useModalLayer(acceptDialog, accepting !== null, () => setAccepting(null))
  const [acceptMode, setAcceptMode] = useState<'create' | 'link'>('create')
  const [achieving, setAchieving] = useState(false)
  const [achievedNote, setAchievedNote] = useState('')
  useEffect(() => {
    setLinkTaskId('')
    setAccepting(null)
    setAchieving(false)
    setAchievedNote('')
    setFormMode(null)
  }, [selectedGoalId])
  const latestGeneration = props.analysis?.generationId ?? generations.find(item => item.status === 'ready')?.generationId
  const visibleSuggestions = latestGeneration === undefined ? suggestions : suggestions.filter(item => item.generationId === latestGeneration)
  const openWork = props.nextTask
  const selected = goals?.find(goal => goal.goalId === selectedGoalId) ?? null

  const openCreate = (): void => { setForm(emptyForm()); setFormMode('create') }
  const openEdit = (): void => {
    if (selected === null || selected.status === 'achieved') return
    setForm({ title: selected.title, expectedOutcome: selected.expectedOutcome ?? '', completionCondition: selected.completionCondition ?? '' })
    setFormMode('edit')
  }
  const saveForm = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault()
    const title = form.title.trim()
    if (!title) return
    if (formMode === 'create') {
      props.onCreateGoal({ title, ...(form.expectedOutcome.trim() ? { expectedOutcome: form.expectedOutcome.trim() } : {}), ...(form.completionCondition.trim() ? { completionCondition: form.completionCondition.trim() } : {}) })
    } else if (selected !== null) {
      props.onUpdateGoal({ goalId: selected.goalId, expectedRevision: selected.revision, title, expectedOutcome: form.expectedOutcome.trim() || null, completionCondition: form.completionCondition.trim() || null })
    }
    setFormMode(null)
  }
  const submitLink = (): void => {
    if (selected === null || !linkTaskId) return
    props.onLinkTask({ goalId: selected.goalId, taskId: linkTaskId })
    setLinkTaskId('')
  }
  const confirmAccept = (): void => {
    if (selected === null || accepting === null) return
    props.onAccept({ suggestionId: accepting.suggestionId, expectedRevision: selected.revision, ...(acceptMode === 'link' && linkTaskId ? { linkTaskId } : {}) })
    setAccepting(null)
    setLinkTaskId('')
  }

  return (
    <section className={`${ui.page} ${ui.wide}`}>
      <header className={ui.heading}>
        <h1>{t('goal.title')}</h1>
        <button type="button" className={ui.primary} onClick={openCreate} disabled={busy}><IconPlusOutlineRegular size={16} />{t('goal.create')}</button>
      </header>
      {error ? <div className={ui.error} role="alert">{t('goal.error')} <button type="button" onClick={props.onRetry}>{t('action.retry')}</button></div> : null}
      {loading && goals === null ? <p className={ui.empty}>{t('goal.loading')}</p> : null}
      {goals !== null && goals.length === 0 ? <div className={ui.empty}><IconGoalOutlineRegular size={28} /><p>{t('goal.empty')}</p><small>{t('goal.subtitle')}</small></div> : null}
      {goals !== null && goals.length > 0 ? (
        <div className={ui.split}>
          <nav className={ui.index} aria-label={t('goal.title')}>
            {goals.map(goal => (
              <button type="button" key={goal.goalId} className={css.goalCard} aria-current={selected?.goalId === goal.goalId ? 'true' : undefined} onClick={() => props.onSelectGoal(goal.goalId)}>
                <span className={css.cardTitle}>{goal.title}</span>
                <span className={css.cardSummary}>{goal.expectedOutcome || goal.progress.summary}</span>
                <span className={css.cardMeta}>{goal.status === 'achieved' ? t('goal.achieved') : t('goal.active')} · {goal.progress.linkedTaskCount} {t('goal.linkedCount')}</span>
              </button>
            ))}
          </nav>
          {selected === null ? <div className={ui.empty}>{t('goal.choose')}</div> : (
            <article className={ui.detail}>
              <header className={ui.row}>
                <div><span className={css.eyebrow}>{selected.status === 'achieved' ? t('goal.achieved') : t('goal.active')}</span><h2>{selected.title}</h2></div>
                {selected.status === 'active' ? <button type="button" onClick={openEdit} disabled={busy}>{t('goal.edit')}</button> : null}
              </header>
              {selected.status === 'active' && !loading && !error && !props.onChooseMaterials
                ? <p role="status" className={css.muted}>{t('goal.upgradeHost')}</p> : null}
              {selected.status !== 'active' || !props.onChooseMaterials ? null : <section className={css.next}>
                <h3>{t('goal.nextStep')}</h3>
                {openWork === undefined ? <p>{t(linkedTasks.length === 0 ? 'goal.startAction' : 'goal.checkProgress')}</p>
                  : <button type="button" className={css.nextAction} onClick={() => props.onOpenTask(openWork.taskId)}>{openWork.title} · {openWork.nextText}</button>}
              </section>}
              {selected.expectedOutcome ? <section className={css.fact}><h3>{t('goal.outcome')}</h3><p>{selected.expectedOutcome}</p></section> : null}
              {selected.completionCondition ? <section className={css.fact}><h3>{t('goal.condition')}</h3><p>{selected.completionCondition}</p></section> : null}
              <section className={css.section}>
                <div className={css.sectionHeading}><h3>{t('goal.materials')}</h3>
                  {selected.status === 'active' && props.onChooseMaterials !== undefined ? <button type="button" onClick={() => props.onChooseMaterials?.(selected.goalId)}>{t('goal.chooseMaterials')}</button> : null}</div>
                {(props.materials?.length ?? 0) === 0 ? <p className={css.muted}>{t('goal.noMaterials')}</p> : <div className={css.materials}>
                  {props.materials?.map(item => <div key={item.linkId}><button type="button" onClick={() => props.onOpenMaterial?.(item.fileId, item.versionId)}>{item.fileName}</button>
                    <small>v{item.versionNumber}</small>{selected.status === 'active' && props.onRemoveMaterial !== undefined ? <button type="button" aria-label={`${t('goal.removeMaterial')} ${item.fileName}`} onClick={() => props.onRemoveMaterial?.(item.linkId)}>×</button> : null}</div>)}
                </div>}
              </section>
              {props.analysis === undefined ? null : <section className={css.section}>
                <div className={css.sectionHeading}><h3>{t('goal.analysis')}</h3><small>{new Date(props.analysis.analyzedAt).toLocaleString()}</small></div>
                <div className={css.fact}><h3>{t('goal.situation')}</h3><p>{props.analysis.summary}</p></div>
                <div className={css.fact}><h3>{t('goal.gaps')}</h3><p>{props.analysis.gaps}</p></div>
                <div className={css.fact}><h3>{t('goal.changes')}</h3><p>{props.analysis.changes}</p></div>
              </section>}
              {!props.acceptedFiles?.length ? null : <section className={css.fact}>
                <h3>{t('goal.received')}</h3>
                {props.acceptedFiles.map(file => <button type="button" key={file.versionId} className={css.nextAction}
                  onClick={() => props.onOpenMaterial?.(file.fileId, file.versionId)}>{file.name} · v{file.versionNumber}</button>)}
              </section>}
              <section className={css.progress}><h3>{t('goal.progress')}</h3><p>{selected.progress.summary}</p></section>
              <section className={css.section}>
                <div className={css.sectionHeading}><h3>{t('goal.linkedTasks')}</h3>{selected.status === 'active' ? <div className={css.inline}><select aria-label={t('goal.chooseTask')} value={linkTaskId} onChange={event => setLinkTaskId(event.target.value)}><option value="">{t('goal.chooseTask')}</option>{taskChoices.map(task => <option key={task.taskId} value={task.taskId}>{task.title}</option>)}</select><button type="button" onClick={submitLink} disabled={busy || !linkTaskId}>{t('goal.linkTask')}</button></div> : null}</div>
                {selected.status === 'active' && props.taskChoicesCursor !== undefined ? <button type="button" className={css.linkMore} onClick={props.onLoadMoreTaskChoices}>{t('goal.moreTaskChoices')}</button> : null}
                {linkedTasks.length === 0 ? <p className={css.muted}>{t('goal.noLinkedTasks')}</p> : <div className={css.taskList}>{linkedTasks.map(task => <button type="button" className={css.task} key={task.taskId} onClick={() => props.onOpenTask(task.taskId)}><span><strong>{task.title}</strong><small>{task.nextText}{task.resultCount > 0 ? ` · ${t('work.results')} ${task.resultCount}` : ''}</small></span><span className={css.pill}>{t(statusLabelKey(task.status))}</span></button>)}</div>}
                {props.linkedTaskCursor !== undefined ? <button type="button" className={css.linkMore} onClick={props.onLoadMoreLinkedTasks}>{t('goal.moreLinkedTasks')}</button> : null}
              </section>
              <section className={css.section}>
                <div className={css.sectionHeading}><div><h3>{t('goal.suggestions')}</h3><p>{t('goal.suggestionsHint')}</p></div>{selected.status === 'active' ? <button type="button" onClick={() => props.onSuggest(selected.goalId)} disabled={busy || generations.some(item => item.status === 'generating')}>{t('goal.generate')}</button> : null}</div>
                {generations.slice(0, 1).map(generation => <p className={css.generation} key={generation.generationId}>{generation.status === 'generating' ? t('goal.generating') : generation.status === 'failed' ? generation.errorSummary || t('goal.generationFailed') : t('goal.generationReady')}</p>)}
                {visibleSuggestions.length === 0 ? <p className={css.muted}>{t('goal.noSuggestions')}</p> : visibleSuggestions.map((suggestion) => {
                  const acceptedTaskId = suggestion.taskId
                  return (
                    <article className={css.suggestion} key={suggestion.suggestionId}>
                      <div className={css.sectionHeading}><div><h4>{suggestion.title}</h4><span className={css.pill}>{t(suggestion.complexity === 'complex' ? 'goal.complex' : 'goal.simple')}</span></div><span className={css.pill}>{t(suggestion.status === 'accepted' ? 'goal.accepted' : suggestion.status === 'stale' ? 'goal.stale' : 'goal.proposed')}</span></div>
                      <p>{suggestion.objective}</p>{suggestion.rationale ? <small>{suggestion.rationale}</small> : null}
                      {suggestion.status === 'proposed' && selected.status === 'active' ? <button type="button" onClick={() => { setAccepting(suggestion); setAcceptMode('create') }} disabled={busy}>{t('goal.accept')}</button> : null}
                      {suggestion.status === 'accepted' && acceptedTaskId !== undefined ? <div className={css.inline}><button type="button" onClick={() => props.onOpenTask(acceptedTaskId)}>{t('work.open')}</button>{linkedTasks.find(task => task.taskId === acceptedTaskId)?.status === 'awaiting_start' ? <button type="button" onClick={() => props.onStartDraft(acceptedTaskId, `${suggestion.objective}\n\n${suggestion.complexity === 'complex' ? t('goal.startComplexHint') : t('goal.startSimpleHint')}`)}>{t('goal.toConversation')}</button> : null}</div> : null}
                    </article>
                  )
                })}
              </section>
              {selected.status === 'active' ? <section className={css.achieve}><h3>{t('goal.confirmTitle')}</h3><p>{t('goal.confirmHint')}</p>{achieving ? <div className={css.inline}><input aria-label={t('goal.note')} value={achievedNote} onChange={event => setAchievedNote(event.target.value)} placeholder={t('goal.note')} /><button type="button" onClick={() => { props.onConfirmAchieved({ goalId: selected.goalId, expectedRevision: selected.revision, ...(achievedNote.trim() ? { note: achievedNote.trim() } : {}) }); setAchieving(false) }} disabled={busy}>{t('goal.confirm')}</button><button type="button" onClick={() => setAchieving(false)}>{t('work.editor.cancel')}</button></div> : <button type="button" onClick={() => setAchieving(true)} disabled={busy}>{t('goal.markAchieved')}</button>}</section> : null}
            </article>
          )}
        </div>
      ) : null}
      {formMode !== null ? <div className={ui.backdrop} role="presentation"><form ref={editor} role="dialog" aria-modal="true" className={`${ui.dialog} ${css.editor}`} onSubmit={saveForm} aria-label={t(formMode === 'create' ? 'goal.create' : 'goal.edit')}><h2>{t(formMode === 'create' ? 'goal.create' : 'goal.edit')}</h2><label>{t('goal.name')}<input required data-modal-autofocus value={form.title} onChange={event => setForm({ ...form, title: event.target.value })} /></label><label>{t('goal.outcome')}<textarea value={form.expectedOutcome} onChange={event => setForm({ ...form, expectedOutcome: event.target.value })} /></label><label>{t('goal.condition')}<textarea value={form.completionCondition} onChange={event => setForm({ ...form, completionCondition: event.target.value })} /></label><div className={ui.actions}><button type="button" onClick={() => setFormMode(null)}>{t('work.editor.cancel')}</button><button type="submit" className={ui.primary} disabled={busy}>{t('goal.save')}</button></div></form></div> : null}
      {accepting !== null ? <div className={ui.backdrop} role="presentation"><div ref={acceptDialog} aria-label={t('goal.acceptTitle')} className={`${ui.dialog} ${css.editor}`} role="dialog" aria-modal="true"><h2>{t('goal.acceptTitle')}</h2><p>{accepting.title}</p><div className={ui.tabs}><button type="button" data-modal-autofocus aria-pressed={acceptMode === 'create'} onClick={() => setAcceptMode('create')}>{t('goal.createNewWork')}</button><button type="button" aria-pressed={acceptMode === 'link'} onClick={() => setAcceptMode('link')}>{t('goal.linkExisting')}</button></div>{acceptMode === 'link' ? <><select aria-label={t('goal.chooseTask')} value={linkTaskId} onChange={event => setLinkTaskId(event.target.value)}><option value="">{t('goal.chooseTask')}</option>{taskChoices.map(task => <option key={task.taskId} value={task.taskId}>{task.title}</option>)}</select>{props.taskChoicesCursor !== undefined ? <button type="button" className={css.linkMore} onClick={props.onLoadMoreTaskChoices}>{t('goal.moreTaskChoices')}</button> : null}</> : null}<p className={css.muted}>{t('goal.acceptNoStart')}</p><div className={ui.actions}><button type="button" onClick={() => setAccepting(null)}>{t('work.editor.cancel')}</button><button type="button" className={ui.primary} onClick={confirmAccept} disabled={busy || (acceptMode === 'link' && !linkTaskId)}>{t('goal.acceptConfirm')}</button></div></div></div> : null}
    </section>
  )
}
