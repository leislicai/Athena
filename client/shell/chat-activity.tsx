/** Activity shared by the workspace sidebar and the desktop shortcut. */
import type { AthenaActivityItem, AthenaActivityListValue, AthenaTaskSummary } from '@athena/contracts'
import type { AthenaKey } from '../locales.ts'
import { QuickGroup } from './quick-groups.tsx'
import { dayKey, dayLabel } from '../activity/days.ts'
import { activityTypeLabelKey } from '../state/activity-types.ts'
import { IconToday, IconWorkList, IconGoals } from './nav-icons.tsx'
import css from './quick.module.css'

export interface QuickActivity {
  readonly items: readonly AthenaActivityItem[]
  readonly tasks: readonly AthenaTaskSummary[]
  readonly loading: boolean
  readonly error: boolean
  readonly unread?: boolean
  readonly onResultsSeen?: (seq: number) => void
  readonly onOpenFile?: (fileId: string, versionId: string) => void
  readonly readResults?: (beforeSeq?: number) => Promise<AthenaActivityListValue>
  readonly goals?: readonly { goalId: string; title: string }[] | null
  readonly onOpenGoal?: (id: string) => void
  readonly onRetry: () => void
  readonly onOpenTask: (id: string, executionId?: string) => void
  readonly onActivity: () => void
  readonly onAllWork: () => void
}

export function ChatActivity({ t, feed, outputs, latestResultRef }: {
  t: (key: AthenaKey) => string
  feed: QuickActivity
  outputs: boolean
  latestResultRef?: (node: HTMLElement | null) => void
}) {
  const taskById = new Map(feed.tasks.map(item => [item.taskId, item]))
  const goals = new Map(feed.goals?.map(goal => [goal.goalId, goal.title]))
  const yesterday = new Date()
  yesterday.setDate(yesterday.getDate() - 1)
  const previousDay = dayKey(yesterday.toISOString())
  const days = new Map<string, AthenaActivityItem[]>()
  const deliveries = new Set<string>()
  for (const item of [...feed.items].sort((a, b) => b.seq - a.seq)) {
    if (outputs) {
      if (item.type !== 'task.awaiting_confirm' && item.type !== 'task.confirmed') continue
      // Submission and acceptance of the same delivery are separate events, but one result.
      if (item.taskId && item.executionId) {
        const key = JSON.stringify([item.taskId, item.executionId])
        if (deliveries.has(key)) continue
        deliveries.add(key)
      }
    }
    const date = dayKey(item.at)
    const day = !outputs && date < previousDay ? 'earlier' : date
    const rows = days.get(day)
    if (rows) rows.push(item)
    else days.set(day, [item])
  }
  return <>
    {feed.error ? <p className={css.notice} role="alert">{t(outputs ? 'quick.resultsError' : 'work.error.load')}
      <button type="button" className={css.secondaryButton} onClick={feed.onRetry}>{t('action.retry')}</button>
    </p> : feed.loading ? <p className={css.secondary} role="status">{t(outputs ? 'quick.resultsLoading' : 'activity.loading')}</p> : null}
    {!days.size && !feed.error && !feed.loading && <p className={css.secondary}>{t(outputs ? 'quick.noOutputs' : 'activity.empty')}</p>}
    {Array.from(days, ([day, items]) => <QuickGroup key={day} name={(outputs ? 'outputs:' : 'activity:') + day}
      title={day === 'earlier' ? t('quick.earlier') : dayLabel(day, t)}>
      {items.map(row => {
        const ref = outputs && row.seq === feed.items.at(-1)?.seq ? latestResultRef : undefined
        const task = row.taskId ? taskById.get(row.taskId) : undefined
        const goal = !row.taskId && row.goalId && row.type !== 'goal.deleted' ? goals.get(row.goalId) : undefined
        const title = task?.title ?? row.taskTitle ?? goal ?? t(activityTypeLabelKey(row.type))
        const summary = row.summary === title ? (outputs ? '' : t(activityTypeLabelKey(row.type))) : row.summary
        const complete = row.type === 'task.awaiting_confirm' || row.type === 'task.confirmed'
        if (outputs && row.files?.length && feed.onOpenFile) {
          return <div ref={ref} key={row.seq} className={css.delivery}>
            {row.files.map(file => <button type="button" key={file.versionId} className={css.fileLink}
              onClick={() => feed.onOpenFile?.(file.fileId, file.versionId)}>
              <span aria-hidden="true">{file.name.match(/\.([a-z0-9]{1,5})$/i)?.[1]?.toUpperCase() ?? 'FILE'}</span>
              <strong>{file.name}</strong>
            </button>)}
            <span>{title} · <time dateTime={row.at}>{day === 'earlier' ? dayLabel(dayKey(row.at), t) + ' ' : ''}{new Date(row.at).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}</time></span>
            <div>
              <span className={css.reviewState} data-confirmed={row.type === 'task.confirmed'}>
                {t(row.type === 'task.confirmed' ? 'work.result.accepted' : 'work.result.pending')}
              </span>
              <button type="button" className={css.activityLink} onClick={() => row.taskId && feed.onOpenTask(row.taskId, row.executionId)}>
                {t('work.drawer.title')} ›
              </button>
            </div>
          </div>
        }
        const Glyph = complete ? IconWorkList : goal ? IconGoals : IconToday
        return <button ref={ref} type="button" key={row.seq} className={css.feedRow} onClick={() => {
          if (row.taskId) feed.onOpenTask(row.taskId, row.executionId)
          else if (row.goalId && goal && feed.onOpenGoal) feed.onOpenGoal(row.goalId)
          else feed.onActivity()
        }}>
          <span className={css.workIcon}><Glyph size={18} /></span>
          <span><strong title={title}>{title}</strong>{summary && <span title={summary}>{summary}</span>}
            <time dateTime={row.at}>{day === 'earlier' ? dayLabel(dayKey(row.at), t) + ' ' : ''}{new Date(row.at).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}</time>
          </span>
          {outputs && <span className={css.reviewState} data-confirmed={row.type === 'task.confirmed'}>
            {t(row.type === 'task.confirmed' ? 'work.result.accepted' : 'work.result.pending')}
          </span>}
        </button>
      })}
    </QuickGroup>)}
    {!outputs && <button type="button" className={css.activityLink} onClick={feed.onActivity}>{t('activity.title')} ›</button>}
  </>
}
