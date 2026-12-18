import { assistantName } from '../state/assistants/presentation.ts'
import { statusLabelKey } from '../state/work-status.ts'
import css from './drawer.module.css'
import { STEP_KEYS, type TaskDrawerProps } from './drawer-types.tsx'
import type { useDrawerState } from './use-drawer-state.tsx'

type Inputs = Pick<TaskDrawerProps, 't' | 'state' | 'onApprove' | 'onReadPlan' | 'onLocate' | 'executionAssistants'>
  & { detail: NonNullable<ReturnType<typeof useDrawerState>['detail']> }
  & Pick<ReturnType<typeof useDrawerState>, 'currentPlan' | 'setEditing' | 'setInspected' | 'inspected'>

/** plan section. */
export function renderPlanSection({
  detail, t, currentPlan, state, setEditing, onApprove, onReadPlan, setInspected,
  onLocate, inspected, executionAssistants
}: Inputs) {
  return (
    <>
    {detail.plan !== undefined ? (
      <details className={css.detailGroup} open={detail.plan.status === 'proposed'}>
        <summary><strong>{t('work.details.process')}</strong><span>
          {detail.plan.steps.filter(step => step.status === 'completed').length}/{detail.plan.steps.length}
          {' '}{t('work.details.stepsDone')}
        </span></summary>
        <div className={css.detailContent}>
          <div className={css.planHead}>
            <span>{t('work.plan.versionLabel')} v{detail.plan.version}</span>
            <span className={css.badge}>{t(detail.plan.status === 'proposed' ? 'work.plan.proposed' : 'work.plan.approved')}</span>
          </div>
          {detail.plan.summary === '' ? null : <p className={css.text}>{detail.plan.summary}</p>}
          {currentPlan?.projectScope === undefined ? null : (
            <div className={css.projectScope}>
              <strong>{t('project.scope.title')}: {currentPlan.projectScope.displayPath}</strong>
              <p>{currentPlan.projectScope.summary}</p>
              <strong>{t('project.scope.paths')}</strong>
              <ul>{currentPlan.projectScope.paths.map(path => <li key={path}>{path}</li>)}</ul>
              <strong>{t('project.scope.actions')}</strong>
              <ul>{currentPlan.projectScope.actions.map((action, index) => <li key={`${String(index)}:${action}`}>{action}</li>)}</ul>
              <strong>{t('project.scope.commands')}</strong>
              <ul>{currentPlan.projectScope.commands.map((command, index) => <li key={`${String(index)}:${command}`}><code>{command}</code></li>)}</ul>
            </div>
          )}
          <ol className={css.steps}>
            {detail.plan.steps.map(step => (
              <li key={step.stepId}>
                <span>{step.title}</span>
                <span className={css.stepState}>{t(STEP_KEYS[step.status] ?? 'work.step.pending')}</span>
              </li>
            ))}
          </ol>
          {detail.plan.status === 'proposed' ? (
            <div className={css.actions}>
              <button type="button" className={css.secondary} disabled={state.busy || currentPlan === null}
                onClick={() => setEditing(currentPlan)}>
                {t('work.plan.revise')}
              </button>
              <button type="button" className={css.primary} disabled={state.busy || currentPlan === null}
                onClick={() => { if (currentPlan !== null) onApprove(currentPlan) }}>
                {t('work.plan.approve')}
              </button>
            </div>
          ) : null}
          {detail.plans.length <= 1 ? null : (
            <>
              <h4 className={css.subhead}>{t('work.drawer.history')}</h4>
              <ul className={css.history}>
                {detail.plans.map(plan => (
                  <li key={plan.planId}>
                    <span>v{plan.version}</span>
                    <span className={css.muted}>
                      {t(plan.status === 'proposed' ? 'work.plan.proposed' : plan.status === 'approved' ? 'work.plan.approved' : 'work.plan.superseded')}
                    </span>
                    <button type="button" className={css.link}
                      onClick={() => {
                        void onReadPlan(detail.taskId, plan.version).then((planValue) => { setInspected(planValue ?? null) })
                      }}>
                      {t('work.drawer.view')}
                    </button>
                    {detail.sourceDeleted || plan.sourceUserSeq === undefined ? null : (
                      <button type="button" className={css.link}
                        onClick={() => { if (plan.sourceUserSeq !== undefined) onLocate(plan.sourceUserSeq) }}>
                        {t('work.drawer.locate')}
                      </button>
                    )}
                  </li>
                ))}
              </ul>
              {inspected === null ? null : (
                <div className={css.inspected}>
                  <span className={css.muted}>{t('work.plan.versionLabel')} v{inspected.version}</span>
                  <p className={css.text}>{inspected.summary}</p>
                  <ol className={css.steps}>
                    {inspected.steps.map(step => (
                      <li key={step.stepId}><span>{step.title}</span><span className={css.stepState}>{t(STEP_KEYS[step.status] ?? 'work.step.pending')}</span></li>
                    ))}
                  </ol>
                </div>
              )}
            </>
          )}
        </div>
      </details>
    ) : <details className={css.detailGroup}>
      <summary><strong>{t('work.details.process')}</strong><span>
        {detail.executions.length} {t('work.details.processingRounds')}
      </span></summary>
      <div className={css.detailContent}>
        <ol className={css.processingList}>{detail.executions.map((execution, index) => {
          const method = executionAssistants[execution.executionId]?.assistant
          return <li key={execution.executionId}>
            <div><strong>{t('work.details.processingRound').replace('{n}', String(index + 1))}</strong>
              <span>{t(statusLabelKey(execution.status))}</span></div>
            <time>{new Date(execution.startedAt).toLocaleString()}</time>
            {method && <p>{assistantName(method, t)}</p>}
          </li>
        })}</ol>
      </div>
    </details>}
    </>
  )
}
