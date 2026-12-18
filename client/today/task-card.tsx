/** Shared summary for Today and the full work history. */
import type { AthenaTaskSummary as TaskSummary } from '@athena/contracts'
import {
  IconChecklistOutlineRegular, IconCheckCircleOutlineRegular, IconClockOutlineRegular,
  IconGoalOutlineRegular, IconPinFillRegular, IconPinOutlineRegular, Tooltip,
} from '@athena/platform/client-ui-primitives'
import type { AthenaKey } from '../locales.ts'
import { workPresentation } from '../state/work-status.ts'
import ui from '../theme/page.module.css'
import css from './today.module.css'

export interface WorkGoalLinks {
  readonly titles: ReadonlyMap<string, string>
  readonly open: (goalId: string, node: HTMLButtonElement) => void
}

/** Work summary and independent pin / detail actions. */
export interface TaskCardProps {
  readonly t: (key: AthenaKey) => string
  readonly links: WorkGoalLinks
  readonly task: TaskSummary
  readonly onOpen: (taskId: string) => void
  readonly onSetPinned: (taskId: string, pinned: boolean) => void
}

/** @param props - Latest work projection and supported actions. @returns One work row. */
export function TaskCard({ t, links, task, onOpen, onSetPinned }: TaskCardProps) {
  const goalId = task.goalId
  const goalTitle = goalId && links.titles.get(goalId)
  const presentation = workPresentation(task)
  const status = t(presentation.status)
  const action = t(presentation.action)
  const closed = task.status === 'confirmed' || task.status === 'cancelled'
  const next = closed || (task.status === 'running' && !task.stepCounts.total) ? '' : task.nextText.trim()
  const { done, total } = task.stepCounts
  const pinLabel = t(task.pinned ? 'work.list.unpin' : 'work.list.pin')
  const Glyph = task.status === 'confirmed' ? IconCheckCircleOutlineRegular
    : task.status === 'running' || task.status === 'planning' ? IconClockOutlineRegular : IconChecklistOutlineRegular
  const Pin = task.pinned ? IconPinFillRegular : IconPinOutlineRegular
  return (
    <article className={css.card} data-state={task.status}>
      <span className={css.glyph}><Glyph size={21} /></span>
      <div className={css.copy}>
        <h3>{task.title}</h3>
        {next && ![task.title, status, action].includes(next) && <p>{next}</p>}
        {presentation.summary && presentation.summary !== task.title && <p>{presentation.summary}</p>}
        <div className={css.meta}>
          <span>{status}</span>
          {task.sourceDeleted && <span>{t('topics.sourceDeleted')}</span>}
          {goalTitle && goalId ? <button type="button" className={css.goal} title={goalTitle}
            aria-label={t('nav.goals') + ' · ' + goalTitle} onClick={event => links.open(goalId, event.currentTarget)}>
            <IconGoalOutlineRegular size={14} /><span>{goalTitle}</span>
          </button> : <span>{t(goalId ? 'work.list.linked' : 'work.list.independent')}</span>}
          {total > 0 && <span>{t('work.steps')} {done}/{total}</span>}
          {task.resultCount > 0 && <span>{t('work.results')} {task.resultCount}</span>}
          {closed && <time dateTime={task.lastActivityAt}>{new Date(task.lastActivityAt).toLocaleDateString()}</time>}
        </div>
      </div>
      <div className={ui.actions}>
        <Tooltip portal label={pinLabel} side="top">
          <button type="button" className={css.pin} aria-label={pinLabel} aria-pressed={task.pinned}
            onClick={() => onSetPinned(task.taskId, !task.pinned)}><Pin size={17} /></button>
        </Tooltip>
        <button type="button" className={css.open} onClick={() => onOpen(task.taskId)}>{action}</button>
      </div>
    </article>
  )
}
