import { IconDeliverDocRegular } from '@athena/platform/client-ui-primitives'
import pane from '../theme/detail.module.css'
import css from './drawer.module.css'
import type { TaskDrawerProps } from './drawer-types.tsx'
import type { useDrawerState } from './use-drawer-state.tsx'
import type { useDrawerArtifacts } from './use-drawer-artifacts.tsx'

type Result = Pick<TaskDrawerProps, 't' | 'state'>
  & { detail: NonNullable<ReturnType<typeof useDrawerState>['detail']> }
  & Pick<ReturnType<typeof useDrawerArtifacts>, 'latest' | 'missing'>

type Inputs = Result & Pick<TaskDrawerProps, 'onLocate' | 'work'>
  & Pick<ReturnType<typeof useDrawerArtifacts>, 'outputs' | 'renderFile'>

export function ArtifactSection({ latest, outputs, t, onLocate, renderFile, missing, state, work, detail }: Inputs) {
  if (!latest && !outputs.length && detail.status !== 'awaiting_confirm') return null
  const unreviewed = detail.status === 'cancelled' && latest?.accepted !== true
  const heading = t(unreviewed ? detail.sourceDeleted ? 'work.archivedOutput' : 'work.cancelledOutput' : 'work.currentOutput')
  return <section className={css.output} aria-label={heading}>
    <div className={css.sectionTitle}>
      <h3><IconDeliverDocRegular size={18} />{heading}</h3>
      {latest && !detail.sourceDeleted && <button type="button" className={css.link} onClick={() => onLocate(latest.messageSeq)}>{t('work.drawer.locate')}</button>}
    </div>
    {outputs.map(renderFile)}
    {missing && !state.artifactsLoading && <p role="alert" className={css.error}>{t('work.missing')}
      <button type="button" className={css.link} onClick={() => { void work.loadTaskArtifacts(detail.taskId) }}>{t('action.retry')}</button>
    </p>}
    {latest ? <div id={'result-' + latest.executionId} className={css.result}>
      <p className={css.text}>{latest.report.summary}</p>
      {!outputs.length && latest.report.outputs?.map((text, i) => <p className={css.text} key={i}>{text}</p>)}
    </div> : detail.status === 'awaiting_confirm' && !outputs.length && <p className={css.muted}>
      {t('work.drawer.noResult')} <button className={css.link} onClick={() => { void work.refresh() }}>{t('action.retry')}</button>
    </p>}
  </section>
}

type Review = Result & Pick<TaskDrawerProps, 'onConfirmResult'>
  & Pick<ReturnType<typeof useDrawerState>, 'changeOpen' | 'note' | 'setNote' | 'setChangeOpen'>

/** Keep the decision visible while reviewing long results. Never confirm a previous execution. */
export function ReviewActions({ latest, t, state, detail, missing, changeOpen, note, setNote, setChangeOpen, onConfirmResult }: Review) {
  if (!latest || detail.status !== 'awaiting_confirm' || latest.accepted !== undefined) return null
  return <footer className={pane.dock} aria-label={t('work.status.awaitingConfirm')}>
    {changeOpen === latest.executionId ? <>
      <div className={css.change}>
        <textarea rows={2} autoFocus value={note} placeholder={t('work.result.notePlaceholder')}
          aria-label={t('work.result.notePlaceholder')} onChange={event => setNote(event.target.value)} />
      </div>
      <button type="button" className={css.secondary} onClick={() => setChangeOpen(null)}>{t('work.result.cancel')}</button>
      <button type="button" className={pane.primary} disabled={state.busy || !note.trim()}
        onClick={() => onConfirmResult(detail.taskId, latest.executionId, false, note)}>{t('work.result.submitChanges')}</button>
    </> : <>
      <button type="button" className={css.secondary} disabled={state.busy}
        onClick={() => { setNote(''); setChangeOpen(latest.executionId) }}>{t('work.result.requestChanges')}</button>
      <button type="button" className={pane.primary} disabled={state.busy || missing || state.artifactsLoading}
        onClick={() => onConfirmResult(detail.taskId, latest.executionId, true)}>{t('work.result.confirm')}</button>
    </>}
  </footer>
}
