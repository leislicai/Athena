/** Plan card bound to one task, message and plan version. */

import type { AthenaPlanValue as PlanValue } from '@athena/contracts'
import type { AthenaKey } from '../locales.ts'
import css from './work-cards.module.css'

/** Plan states in business words. */
const PLAN_STATUS: Readonly<Record<string, AthenaKey>> = {
  proposed: 'work.plan.proposed',
  approved: 'work.plan.approved',
  superseded: 'work.plan.superseded',
}

/** Step states in business words. */
const STEP_STATUS: Readonly<Record<string, AthenaKey>> = {
  pending: 'work.step.pending',
  in_progress: 'work.step.in_progress',
  completed: 'work.step.completed',
  blocked: 'work.step.blocked',
}

/** Plan card inputs. */
export interface PlanCardProps {
  readonly t: (key: AthenaKey) => string
  readonly plan: PlanValue
  readonly busy: boolean
  readonly onApprove: (plan: PlanValue) => void
  readonly onRevise: (plan: PlanValue) => void
}

/** Proposed plan preview with its two decisions. */
export function PlanCard({ t, plan, busy, onApprove, onRevise }: PlanCardProps) {
  const proposed = plan.status === 'proposed'
  return (
    <article className={css.card}>
      <header className={css.head}>
        <span className={css.title}>{t('work.plan.versionLabel')} v{plan.version}</span>
        <span className={css.badge}>{t(PLAN_STATUS[plan.status] ?? 'work.plan.superseded')}</span>
      </header>
      {plan.summary === '' ? null : <p className={css.summary}>{plan.summary}</p>}
      {plan.projectScope === undefined ? null : (
        <section className={css.inputs} aria-label={t('project.scope.title')}>
          <strong>{t('project.scope.title')}: {plan.projectScope.displayPath}</strong>
          <p>{plan.projectScope.summary}</p>
          <strong>{t('project.scope.paths')}</strong>
          <ul>{plan.projectScope.paths.map(path => <li key={path}>{path}</li>)}</ul>
          <strong>{t('project.scope.actions')}</strong>
          <ul>{plan.projectScope.actions.map((action, index) => <li key={`${String(index)}:${action}`}>{action}</li>)}</ul>
          <strong>{t('project.scope.commands')}</strong>
          <ul>{plan.projectScope.commands.map((command, index) => <li key={`${String(index)}:${command}`}><code>{command}</code></li>)}</ul>
        </section>
      )}
      {plan.inputSelectionRevision === undefined ? null : (
        <div className={css.inputs}>
          <strong>{t('work.plan.inputs')}</strong>
          {plan.inputRefs?.length ? plan.inputRefs.map(ref => (
            <span key={`${ref.fileId}:${ref.versionId}`}>{ref.fileName} · {t('library.version')} {ref.versionNumber}</span>
          )) : <span>{t('work.plan.inputsEmpty')}</span>}
        </div>
      )}
      {plan.steps.length === 0 ? <p className={css.muted}>{t('work.plan.stepsEmpty')}</p> : (
        <ol className={css.steps}>
          {plan.steps.map(step => (
            <li key={step.stepId} className={css.step}>
              <span className={css.stepTitle}>{step.title}</span>
              <span className={css.stepState}>{t(STEP_STATUS[step.status] ?? 'work.step.pending')}</span>
            </li>
          ))}
        </ol>
      )}
      {proposed ? (
        <div className={css.actions}>
          <button type="button" className={css.secondary} disabled={busy} onClick={() => onRevise(plan)}>
            {t('work.plan.revise')}
          </button>
          <button type="button" className={css.primary} disabled={busy} onClick={() => onApprove(plan)}>
            {t('work.plan.approve')}
          </button>
        </div>
      ) : null}
    </article>
  )
}
