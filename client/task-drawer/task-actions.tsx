import css from './drawer.module.css'
import { type TaskDrawerProps } from './drawer-types.tsx'
import type { useDrawerState } from './use-drawer-state.tsx'

type Inputs = Pick<TaskDrawerProps, 't' | 'state' | 'onAddRequirement' | 'onPause' | 'onResume'>
  & { detail: NonNullable<ReturnType<typeof useDrawerState>['detail']> }
  & Pick<ReturnType<typeof useDrawerState>, 'requirement' | 'setRequirement'>

/** task actions. */
export function renderTaskActions({ detail, t, requirement, state, setRequirement, onAddRequirement, onPause, onResume }: Inputs) {
  return (
    <>
    {/* Add requirement (running/paused/blocked only) */}
    {['running', 'paused', 'blocked'].includes(detail.status) ? (
      <section className={css.section}>
        <h3>{t('work.requirement.title')}</h3>
        <textarea
          className={css.requirementInput}
          rows={2}
          value={requirement}
          placeholder={t('work.requirement.placeholder')}
          aria-label={t('work.requirement.placeholder')}
          disabled={state.busy}
          onChange={event => setRequirement(event.target.value)}
        />
        <div className={css.actions}>
          <button
            type="button"
            className={css.secondary}
            disabled={state.busy || requirement.trim() === ''}
            onClick={() => {
              void onAddRequirement(detail.taskId, requirement).then((saved) => {
                if (saved) setRequirement('')
              })
            }}
          >
            {t('work.requirement.submit')}
          </button>
        </div>
      </section>
    ) : null}

    {/* Task control actions */}
    {detail.status === 'running' ? (
      <section className={css.section}>
        <button type="button" className={css.secondary} disabled={state.busy} onClick={() => onPause(detail.taskId)}>
          {t('work.action.pause')}
        </button>
      </section>
    ) : ['paused', 'interrupted', 'blocked'].includes(detail.status) ? (
      <section className={css.section}>
        <button type="button" className={css.primary} disabled={state.busy} onClick={() => onResume(detail.taskId)}>
          {t('work.action.resume')}
        </button>
      </section>
    ) : null}

    {/* Project execution diff (non-empty only) */}
    </>
  )
}
