import { IconChevronRightOutlineRegular, IconPlusOutlineRegular } from '@athena/platform/client-ui-primitives'
import type { AthenaTaskSummary } from '@athena/contracts'
import { workPresentation } from '../state/work-status.ts'
import type { GoalContent, GoalOverlay } from './types.ts'
import { GoalMenu } from './goal-menu.tsx'
import css from './goals.module.css'

function WorkCard({ props, task }: { props: GoalContent; task: AthenaTaskSummary }) {
  const { t, goal, busy, onOpenTask, onStartDraft } = props
  const source = props.suggestions.find(s => s.taskId === task.taskId && s.status === 'accepted')
  const { status, action, summary } = workPresentation(task)
  const start = goal.status === 'active' && task.status === 'awaiting_start' && source
  const steps = task.stepCounts
  const version = task.pendingPlanVersion ?? task.planVersion
  const subtitle = task.status === 'awaiting_confirm' && task.nextText.includes(' · v') ? task.nextText
    : summary || (task.status === 'awaiting_start' && start ? start.objective : '')
      || (task.status === 'blocked' && task.group === 'needs_materials' ? task.nextText : '')
      || (steps.total ? `${t('goal.steps')} ${steps.done}/${steps.total}`
        : version ? `${t('goal.plan')} v${version}` : t(task.complexity === 'complex' ? 'goal.complex' : 'goal.simple'))
  const details = () => onOpenTask(task.taskId)
  const launch = () => {
    if (!start) return details()
    const text = start.disposition && start.disposition !== 'created' ? t('goal.decision.startExisting') : start.objective
    onStartDraft(task.taskId, `${text}\n\n${t(task.complexity === 'complex' ? 'goal.startComplexHint' : 'goal.startSimpleHint')}`)
  }
  const label = start ? 'goal.toConversation'
    : task.status === 'awaiting_start' || task.status === 'paused' || task.status === 'interrupted'
      || action === 'quick.supplement' ? 'work.drawer.title' : action
  return <article className={css.workCard} aria-label={task.title}>
    <div className={css.workTop}>
      <span className={css.workStatus} data-status={task.status}>{t(status)}</span>
      <GoalMenu props={props} task={task} />
    </div>
    <button type="button" className={css.workTitle} title={task.title} onClick={details}>{task.title}</button>
    <span className={css.workSubtitle} title={subtitle}>{subtitle}</span>
    <div className={css.workFoot}>
      <span>{task.resultCount > 0 && `${t('work.results')} ${task.resultCount}`}</span>
      <button type="button" disabled={busy} onClick={launch}>{t(label)}<IconChevronRightOutlineRegular size={13} /></button>
    </div>
  </article>
}

export function LinkedWork({ props, open }: { props: GoalContent; open: (panel: GoalOverlay) => void }) {
  const { t, linkedTasks, goal, busy } = props
  return <section className={css.section} aria-label={t('goal.linked')}>
    <div className={css.row}>
      <h3>{t('goal.linked')} <small>{goal.progress.linkedTaskCount}</small></h3>
      {goal.status === 'active' && props.overview && <button className={css.link} onClick={() => open('link')} disabled={busy}>
        <IconPlusOutlineRegular size={15} />{t('goal.link')}</button>}
    </div>
    {!linkedTasks.length && (props.loading
      ? <p role="status" className={css.muted}>{t('goal.loading')}</p>
      : !props.error && (goal.progress.linkedTaskCount
        ? <p role="status" className={css.muted}>{t('goal.checkLinkedTasks')} <button className={css.link} onClick={props.onRetry}>{t('action.retry')}</button></p>
        : <p className={css.muted}>{t('goal.noLinkedTasks')}</p>))}
    {linkedTasks.map(task => <WorkCard key={task.taskId} props={props} task={task} />)}
    {props.linkedTaskCursor !== undefined && <button className={css.link} onClick={props.onLoadMoreLinkedTasks}>{t('goal.moreLinkedTasks')}</button>}
  </section>
}
