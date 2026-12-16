import { useRef, useState, type FormEvent } from 'react'
import type { AthenaGoalSuggestionValue, AthenaGoalValue } from '@athena/contracts'
import { IconGoalOutlineRegular, IconChecklistOutlineRegular, useModalLayer } from '@athena/platform/client-ui-primitives'
import { statusLabelKey } from '../state/work-status.ts'
import { Evidence } from './analysis.tsx'
import { Outcomes } from './workspace.tsx'
import type { GoalContent, GoalOverlay, GoalsPageProps } from './types.ts'
import { DetailHeader } from '../theme/detail-header.tsx'
import pane from '../theme/detail.module.css'
import ui from '../theme/page.module.css'
import css from './goals.module.css'

type Dialog = { props: GoalContent; close: () => void }

export function GoalEditor({props, goal, close}: {props: GoalsPageProps; goal?: AthenaGoalValue; close: () => void}) {
  const { t } = props
  const ref = useRef<HTMLFormElement>(null)
  useModalLayer(ref, true, close)
  const heading = t(goal ? 'goal.edit' : 'goal.create')
  const [revision] = useState(goal?.revision)
  const save = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const read = (key: string) => String(form.get(key) ?? '').trim()
    const title = read('title'), expectedOutcome = read('outcome'), completionCondition = read('condition')
    if (!title) return
    if (goal && revision !== undefined) {
      props.onUpdateGoal({ goalId: goal.goalId, expectedRevision: revision, title,
        expectedOutcome: expectedOutcome || null, completionCondition: completionCondition || null })
    } else {
      props.onCreateGoal({ title, ...(expectedOutcome && {expectedOutcome}), ...(completionCondition && {completionCondition}) })
    }
    close()
  }
  return <div className={ui.backdrop}>
    <form ref={ref} aria-modal="true" role="dialog" className={`${ui.dialog} ${css.editor}`} onSubmit={save} aria-label={heading}>
      <h2>{heading}</h2>
      <label>{t('goal.name')}<input name="title" required data-modal-autofocus defaultValue={goal?.title} /></label>
      <label>{t('goal.outcome')}<textarea name="outcome" defaultValue={goal?.expectedOutcome} /></label>
      <label>{t('goal.condition')}<textarea name="condition" defaultValue={goal?.completionCondition} /></label>
      <div className={ui.actions}>
        <button type="button" onClick={close}>{t('work.editor.cancel')}</button>
        <button type="submit" className={ui.primary} disabled={props.busy || goal?.status === 'achieved'}>{t('goal.save')}</button>
      </div>
    </form>
  </div>
}

function Details({ props, close }: Dialog) {
  const { goal, t } = props
  const [confirm, setConfirm] = useState(false)
  const [note, setNote] = useState('')
  const [revision] = useState(goal.revision)
  return <>
    <h2>{goal.title}</h2>
    {goal.expectedOutcome && <section><h3>{t('goal.outcome')}</h3><p>{goal.expectedOutcome}</p></section>}
    {goal.completionCondition && <section><h3>{t('goal.condition')}</h3><p>{goal.completionCondition}</p></section>}
    <section><h3>{t('goal.progress')}</h3><p>{goal.progress.summary}</p><Outcomes props={props} /></section>
    {goal.achievedNote && <section><h3>{t('goal.noteLabel')}</h3><p>{goal.achievedNote}</p></section>}
    {goal.status === 'active' && <section>
      <h3>{t('goal.confirmTitle')}</h3><p>{t('goal.confirmHint')}</p>
      {!confirm ? <button onClick={() => setConfirm(true)} disabled={props.busy}>{t('goal.markAchieved')}</button> : <>
        <textarea aria-label={t('goal.note')} value={note} onChange={e => setNote(e.target.value)} placeholder={t('goal.note')} />
        <div className={ui.actions}>
          <button onClick={() => setConfirm(false)}>{t('work.editor.cancel')}</button>
          <button className={ui.primary} disabled={props.busy} onClick={() => {
            props.onConfirmAchieved({ goalId: goal.goalId, expectedRevision: revision, ...(note.trim() && { note: note.trim() }) })
            close()
          }}>{t('goal.confirm')}</button>
        </div>
      </>}
    </section>}
  </>
}

function FullAnalysis({ props, close }: Dialog) {
  const {analysis, t} = props
  if (!analysis) return <p>{t('goal.unanalysed')}</p>
  return <>
    <small>{new Date(analysis.analyzedAt).toLocaleString()}</small>
    <section><h3>{t('goal.situation')}</h3><p>{analysis.summary}</p></section>
    {analysis.view && <div className={css.evidence}><Evidence t={t} view={analysis.view} expanded /></div>}
    <section><h3>{t('goal.gaps')}</h3><p>{analysis.gaps}</p></section>
    {!!analysis.concerns?.length && <section><h3>{t('goal.concerns')}</h3>
      {analysis.concerns.map((x,i) => <p key={i}><strong>{x.title} · {t(`goal.${x.state}`)}</strong><br />{x.detail}</p>)}
    </section>}
    <section><h3>{t('goal.changes')}</h3><p>{analysis.changes}</p></section>
    {!!analysis.sources.length && <section><h3>{t('goal.sources')}</h3>
      {analysis.sources.map(source => <button className={css.link} key={source.versionId} onClick={() => {
        close()
        props.onOpenMaterial?.(source.fileId, source.versionId)
      }}>{source.name}</button>)}
    </section>}
  </>
}

function LinkWork({props, close, suggestion}: Dialog & {suggestion?: AthenaGoalSuggestionValue}) {
  const { goal, t, taskChoices, busy } = props
  const decision = suggestion?.decision
  const [editing, setEditing] = useState(false)
  const [selection, setSelection] = useState('')
  const clarify = decision?.kind === 'choose' && !editing
  const manual = !suggestion || editing || clarify
  const choices = suggestion ? taskChoices.filter(item => item.status !== 'confirmed' && item.status !== 'cancelled')
    : taskChoices.filter(item => item.goalId !== goal.goalId)
  const candidates = decision?.candidates ?? []
  const selected = (clarify ? candidates : choices).find(item => item.taskId === selection)
  const create = !!suggestion && selection === 'create'
  const submit = () => {
    if (suggestion) {
      props.onAccept({ suggestionId: suggestion.suggestionId, expectedRevision: suggestion.goalRevision,
        ...(decision && { decisionToken: decision.token }),
        ...(create ? { forceCreate: true } : selected ? { linkTaskId: selected.taskId } : {}) })
    } else props.onLinkTask({goalId: goal.goalId, taskId: selection})
    close()
  }
  return <>
    {suggestion && <>
      <section>
        <h2>{suggestion.title}</h2>
        <small>{t(suggestion.complexity === 'complex' ? 'goal.complex' : 'goal.simple')} · {t('goal.proposed')}</small>
      </section>
      {decision && <section className={css.decision} data-kind={decision.kind}>
        <div className={css.row}>
          <h3>{t(editing ? 'goal.decision.override' : `goal.decision.${decision.kind}`)}</h3>
          <button className={css.link} onClick={() => { setEditing(!editing); setSelection('') }}>
            {t(editing ? 'goal.decision.reset' : clarify ? 'goal.decision.other' : 'goal.decision.change')}
          </button>
        </div>
        {!editing && <>
          {!clarify && candidates[0] && <strong>{candidates[0].title}</strong>}
          <p>{t(`goal.decision.${decision.reason}`)}</p>
          {clarify && <>
            {candidates.map(item => <button key={item.taskId} className={css.candidate}
              aria-pressed={selection === item.taskId} onClick={() => setSelection(item.taskId)}>
              <strong>{item.title}</strong>
              <small>{t(statusLabelKey(item.status))} · {new Date(item.updatedAt).toLocaleString()}</small>
              <span>{item.objective}</span>
            </button>)}
            <button className={css.candidate} aria-pressed={create} onClick={() => setSelection('create')}>{t('goal.createNewWork')}</button>
          </>}
        </>}
        {editing && <Picker props={props} choices={choices} selection={selection} select={setSelection} allowCreate />}
        {selected && <small>{t('goal.decision.manual')}</small>}
      </section>}
      <section><h3>{t(decision?.kind === 'supplement' && !editing ? 'goal.decision.addition' : 'goal.decision.objective')}</h3>
        <p>{suggestion.objective}</p></section>
      {suggestion.rationale && <section><h3>{t('goal.why')}</h3><p>{suggestion.rationale}</p></section>}
      <small>{t('goal.acceptNoStart')}</small>
    </>}
    {!suggestion && <Picker props={props} choices={choices} selection={selection} select={setSelection} />}
    <footer className={pane.dock}>
      <button onClick={close}>{t('work.editor.cancel')}</button>
      <button className={pane.primary} onClick={submit} disabled={busy || goal.status === 'achieved' || (manual && !selected && !create)}>
        {t(suggestion ? 'goal.acceptConfirm' : 'goal.linkTask')}</button>
    </footer>
  </>
}

function Picker({ props, choices, selection, select, allowCreate }: {
  props: GoalContent; choices: GoalContent['taskChoices']; selection: string; select: (id: string) => void; allowCreate?: boolean
}) {
  const { t } = props
  return <>
    <select aria-label={t('goal.chooseTask')} value={selection} onChange={event => select(event.target.value)}>
      <option value="">{t('goal.chooseTask')}</option>
      {allowCreate && <option value="create">{t('goal.createNewWork')}</option>}
      {choices.map(task => <option key={task.taskId} value={task.taskId}>{task.title} · {t(statusLabelKey(task.status))}</option>)}
    </select>
    {props.taskChoicesCursor !== undefined && <button className={css.link} onClick={props.onLoadMoreTaskChoices}>{t('goal.moreTaskChoices')}</button>}
  </>
}

export function GoalPanel({props, panel, close}: Dialog & {panel: Exclude<GoalOverlay, 'edit'>}) {
  const { t } = props
  const ref = useRef<HTMLDivElement>(null)
  useModalLayer(ref, true, close)
  const heading = t(panel === 'details' ? 'goal.details' : panel === 'analysis' ? 'goal.analysis' :
    panel === 'link' ? 'goal.linkTask' : 'goal.suggestions')
  const suggestion = typeof panel === 'object' ? props.suggestions.find(s => s.suggestionId === panel.suggestionId && s.status === 'proposed') : null
  return <div className={`${ui.backdrop} ${css.scrim}`} onClick={e => { if (e.target === e.currentTarget) close() }}>
    <div ref={ref} aria-label={heading} role="dialog" aria-modal="true" className={`${ui.dialog} ${pane.pane} ${css.drawer}`}>
      <DetailHeader title={heading} closeLabel={t('goal.close')} onClose={close}
        icon={panel === 'analysis' || panel === 'details' ? <IconGoalOutlineRegular size={19} /> : <IconChecklistOutlineRegular size={19} />} />
      <div className={`${pane.scroll} ${css.content}`}>
      {panel === 'details' ? <Details props={props} close={close} />
        : panel === 'analysis' ? <FullAnalysis props={props} close={close} />
        : panel === 'link' ? <LinkWork props={props} close={close} />
        : suggestion ? <LinkWork key={suggestion.decision?.token ?? suggestion.suggestionId} props={props} close={close} suggestion={suggestion} />
        : <p>{t('goal.stale')}</p>}
      </div>
    </div>
  </div>
}
