import { PlanCard } from '../conversation/plan-card.tsx'
import { ResultCard } from '../conversation/result-card.tsx'
import css from './quick.module.css'
import { WorkDetails, type QuickPanelProps } from './quick-panel-types.tsx'
import type { useQuickRoute } from './use-quick-route.tsx'
import type { useQuickDetail } from './use-quick-detail.tsx'
import type { useQuickActions } from './use-quick-actions.tsx'

type Inputs = Pick<QuickPanelProps, 't' | 'work' | 'onApprove' | 'onConfirmResult' | 'onOpenFile'>
  & { task: NonNullable<ReturnType<typeof useQuickRoute>['task']> }
  & Pick<ReturnType<typeof useQuickRoute>, 'plan' | 'setEditing' | 'planError' | 'setRetry' | 'currentDetail' | 'loadError'>
  & Pick<ReturnType<typeof useQuickDetail>, 'pendingPlanVersion'>
  & Pick<ReturnType<typeof useQuickActions>, 'nextStep'>

/** quick detail. */
export function renderQuickDetail({
  t, task, nextStep, pendingPlanVersion, plan, work, onApprove, setEditing, planError, setRetry,
  currentDetail, onConfirmResult, loadError, onOpenFile
}: Inputs) {
  return (
    <>
      <section className={css.nextCard}>
        {task.sourceDeleted && task.status === 'cancelled' ? <p role="status">{t('topics.workClosed')}</p>
          : <><h3>{t('work.drawer.next')}</h3><p>{task.nextText}</p></>}
        {task.status === 'cancelled' || nextStep === undefined ? null : <p className={css.secondary}>{nextStep.title}</p>}
      </section>
      {pendingPlanVersion !== undefined ? plan?.taskId === task.taskId && plan.version === pendingPlanVersion
        ? <div className={css.quickReview}><PlanCard t={t} plan={plan} busy={work.busy} onApprove={onApprove} onRevise={setEditing} /></div>
        : <p className={css.secondary}>{t(planError ? 'work.error.load' : 'work.details.loading')}
          {planError ? <button type="button" className={css.secondaryButton} onClick={() => setRetry(value => value + 1)}>{t('action.retry')}</button> : null}</p>
        : null}
      {task.status === 'awaiting_confirm' && currentDetail !== undefined ? currentDetail.task.results.slice(-1).filter(result => result.accepted === undefined).map(result => (
        <div key={result.executionId} className={css.quickReview}>
          <ResultCard t={t} taskId={task.taskId} result={result} busy={work.busy}
            hasLinkedOutputs={currentDetail.artifacts?.some(file => file.executionId === result.executionId && file.kind === 'deliverable') ?? false}
            onConfirm={onConfirmResult} />
        </div>
      )) : null}
      {loadError ? <p className={css.empty} role="status">{t('work.error.load')}<button type="button" className={css.secondaryButton} onClick={() => setRetry(value => value + 1)}>{t('action.retry')}</button></p>
        : currentDetail === undefined ? <p className={css.empty} role="status">{t('work.details.loading')}</p>
          : <WorkDetails detail={currentDetail} t={t} onOpenFile={onOpenFile} />}
    </>
  )
}
