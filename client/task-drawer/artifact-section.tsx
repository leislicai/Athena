import css from './drawer.module.css'
import { type TaskDrawerProps } from './drawer-types.tsx'
import type { useDrawerState } from './use-drawer-state.tsx'
import type { useDrawerArtifacts } from './use-drawer-artifacts.tsx'

type Inputs = Pick<TaskDrawerProps, 't' | 'onLocate' | 'state' | 'work' | 'onConfirmResult'>
  & { detail: NonNullable<ReturnType<typeof useDrawerState>['detail']> }
  & Pick<ReturnType<typeof useDrawerState>, 'changeOpen' | 'note' | 'setNote' | 'setChangeOpen'>
  & Pick<ReturnType<typeof useDrawerArtifacts>, 'latest' | 'outputs' | 'renderFile' | 'missing'>

/** artifact section. */
export function renderArtifactSection({
  latest, outputs, t, onLocate, renderFile, missing, state, work, detail, changeOpen, note, setNote,
  setChangeOpen, onConfirmResult
}: Inputs) {
  return (
    <>
    {latest !== undefined || outputs.length > 0 ? (
      <section className={css.section}>
        <div className={css.sectionTitle}>
          <h3>{t('work.currentOutput')}</h3>
          {latest && <button type="button" className={css.link} onClick={() => onLocate(latest.messageSeq)}>{t('work.drawer.locate')}</button>}
        </div>
        {outputs.map(renderFile)}
        {missing && !state.artifactsLoading ? <p role="alert" className={css.error}>{t('work.missing')}
          <button type="button" className={css.link} onClick={() => { void work.loadTaskArtifacts(detail.taskId) }}>{t('action.retry')}</button>
        </p> : null}
        {latest === undefined ? null : <div id={'result-' + latest.executionId} className={css.result}>
          <p className={css.text}>{latest.report.summary}</p>
          {outputs.length > 0 ? null : latest.report.outputs?.map((text, index) => <p className={css.text} key={index}>{text}</p>)}
          {detail.status !== 'awaiting_confirm' || latest.accepted !== undefined ? null : changeOpen === latest.executionId ? (
            <div className={css.change}>
              <textarea
                rows={2}
                value={note}
                placeholder={t('work.result.notePlaceholder')}
                aria-label={t('work.result.notePlaceholder')}
                onChange={event => setNote(event.target.value)}
              />
              <div className={css.actions}>
                <button type="button" className={css.secondary} onClick={() => setChangeOpen(null)}>
                  {t('work.result.cancel')}
                </button>
                <button
                  type="button"
                  className={css.primary}
                  disabled={state.busy || note.trim() === ''}
                  onClick={() => onConfirmResult(detail.taskId, latest.executionId, false, note)}
                >
                  {t('work.result.submitChanges')}
                </button>
              </div>
            </div>
          ) : (
            <div className={css.actions}>
              <button type="button" className={css.secondary} disabled={state.busy}
                onClick={() => { setNote(''); setChangeOpen(latest.executionId) }}>
                {t('work.result.requestChanges')}
              </button>
              <button type="button" className={css.primary} disabled={state.busy || missing || state.artifactsLoading}
                onClick={() => onConfirmResult(detail.taskId, latest.executionId, true)}>
                {t('work.result.confirm')}
              </button>
            </div>
          )}
        </div>}
      </section>
    ) : null}
    </>
  )
}
