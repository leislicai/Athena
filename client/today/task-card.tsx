/** Shared summary for Today and the full work history. */
import type { AthenaTaskSummary as TaskSummary } from '@athena/contracts'
import {
  IconChecklistOutlineRegular, IconCheckCircleOutlineRegular, IconClockOutlineRegular,
  IconGoalOutlineRegular, IconPinFillRegular, IconPinOutlineRegular, Tooltip,
} from '@athena/platform/client-ui-primitives'
import { DeliveryFiles } from './delivery-files.tsx'
import type { WorkPageProps } from '../work-list/page.tsx'
import type { AthenaKey } from '../locales.ts'
import { workPresentation } from '../state/work-status.ts'
import ui from '../theme/page.module.css'
import css from './today.module.css'

export interface WorkGoalLinks {
  readonly titles: ReadonlyMap<string, string>
  readonly open: (goalId: string, node: HTMLButtonElement) => void
}

/** Work summary and independent pin / detail actions. */
export interface TaskCardProps extends Pick<WorkPageProps, 'onOpenFile'> {
  readonly search: string
  readonly t: (key: AthenaKey) => string
  readonly links: WorkGoalLinks
  readonly task: TaskSummary
  readonly onOpen: (taskId: string) => void
  readonly onSetPinned: (taskId: string, pinned: boolean) => void
}

/** @param props - Latest work projection and supported actions. @returns One work row. */
export function TaskCard({ t, links, task, onOpen, onSetPinned, search, onOpenFile }: TaskCardProps) {
  const goalId = task.goalId
  const goalTitle = goalId && (links.titles.get(goalId) ?? task.goalTitle)
  const presentation = workPresentation(task)
  const status = task.group === 'needs_materials' ? t('work.group.needsMaterials')
    : task.status === 'plan_pending' && task.pendingPlanVersion ? t(presentation.status) + ' · v' + task.pendingPlanVersion
      : t(presentation.status)
  const action = t(presentation.action)
  const closed = task.status === 'confirmed' || task.status === 'cancelled'
  const files = (task.status === 'awaiting_confirm' || task.status === 'confirmed') && task.deliveryFiles
  const next = task.status === 'running' ? task.activeStepTitle : task.status === 'blocked' ? task.blocker : undefined
  const { done, total } = task.stepCounts
  const pinLabel = t(task.pinned ? 'work.list.unpin' : 'work.list.pin')
  const Glyph = task.status === 'confirmed' ? IconCheckCircleOutlineRegular
    : task.status === 'running' || task.status === 'planning' ? IconClockOutlineRegular : IconChecklistOutlineRegular
  const Pin = task.pinned ? IconPinFillRegular : IconPinOutlineRegular
  return (
    <article className={css.card} data-state={task.status} aria-label={task.title}>
      <span className={css.glyph}><Glyph size={21} /></span>
      <div className={css.copy}>
        <h3>{task.title}</h3>
        {next && ![task.title, status, action].includes(next) && <p>{next}</p>}
        {presentation.summary && presentation.summary !== task.title && presentation.summary !== next && <p>{presentation.summary}</p>}
        {files && files.length > 0 && onOpenFile && <DeliveryFiles
          key={JSON.stringify(files.map(file => file.versionId))} files={files} search={search} t={t}
          approved={task.status === 'confirmed'} open={onOpenFile} />}
        <div className={css.meta}>
          <span>{status}</span>
          {task.sourceDeleted && <span>{t('topics.sourceDeleted')}</span>}
          {goalTitle && goalId ? <button type="button" className={css.goal} title={goalTitle}
            aria-label={t('nav.goals') + ' · ' + goalTitle} onClick={event => links.open(goalId, event.currentTarget)}>
            <IconGoalOutlineRegular size={14} /><span>{goalTitle}</span>
          </button> : <span>{t(goalId ? 'work.list.linked' : 'work.list.independent')}</span>}
          {total > 0 && <span>{t('work.steps')} {done}/{total}</span>}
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
