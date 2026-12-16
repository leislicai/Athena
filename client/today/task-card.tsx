/** Shared summary for Today and the full work history. */
import type { AthenaTaskSummary as TaskSummary } from '@athena/contracts'
import {
  IconChecklistOutlineRegular, IconCheckCircleOutlineRegular, IconClockOutlineRegular,
  IconPinFillRegular, IconPinOutlineRegular, Tooltip,
} from '@athena/platform/client-ui-primitives'
import type { AthenaKey } from '../locales.ts'
import { summaryStatusLabelKey, workPresentation } from '../state/work-status.ts'
import ui from '../theme/page.module.css'
import css from './today.module.css'

/** Work list supplies pin controls. Today shows the current pin and next action. */
export interface TaskCardProps {
  readonly t: (key: AthenaKey) => string
  readonly task: TaskSummary
  readonly onOpen: (taskId: string) => void
  readonly onSetPinned?: (taskId: string, pinned: boolean) => void
}

/** @param props - Latest work projection and supported actions. @returns One work row. */
export function TaskCard({ t, task, onOpen, onSetPinned }: TaskCardProps) {
  const presentation = workPresentation(task)
  const status = t(presentation.status)
  const action = t(onSetPinned ? 'work.open' : presentation.action)
  const next = task.nextText.trim()
  const { done, total } = task.stepCounts
  const pinLabel = t(task.pinned ? 'work.list.unpin' : 'work.list.pin')
  const Glyph = task.status === 'confirmed' ? IconCheckCircleOutlineRegular
    : task.status === 'running' || task.status === 'planning' ? IconClockOutlineRegular : IconChecklistOutlineRegular
  const Pin = task.pinned ? IconPinFillRegular : IconPinOutlineRegular
  return (
    <article className={css.card} data-state={task.status}>
      <span className={css.glyph}><Glyph size={21} /></span>
      <div className={css.copy}>
        <h3>{task.title}{task.pinned && !onSetPinned && <Pin size={14} />}</h3>
        {next && ![task.title, status, action, t(presentation.action)].includes(next) && <p>{next}</p>}
        {presentation.summary && presentation.summary !== task.title && <p>{presentation.summary}</p>}
        <div className={css.meta}>
          <span>{status}</span>
          {total > 0 && <span>{t('work.steps')} {done}/{total}</span>}
          {task.resultCount > 0 && <span>{t('work.results')} {task.resultCount}</span>}
          {onSetPinned && task.summaryStatus !== 'current' && <span>{t(summaryStatusLabelKey(task.summaryStatus))}</span>}
        </div>
      </div>
      <div className={ui.actions}>
        {onSetPinned && <Tooltip portal label={pinLabel} side="top">
          <button type="button" className={css.pin} aria-label={pinLabel} aria-pressed={task.pinned}
            onClick={() => onSetPinned(task.taskId, !task.pinned)}><Pin size={17} /></button>
        </Tooltip>}
        <button type="button" className={css.open} onClick={() => onOpen(task.taskId)}>{action}</button>
      </div>
    </article>
  )
}
