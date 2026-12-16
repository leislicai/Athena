/** Activity shared by the workspace flyout and the desktop shortcut. */
import type { AthenaActivityItem, AthenaTaskSummary } from '@athena/contracts'
import type { AthenaKey } from '../locales.ts'
import { activityTypeLabelKey } from '../state/activity-types.ts'
import { IconToday, IconWorkList } from './nav-icons.tsx'
import css from './quick.module.css'

export interface QuickActivity {
  readonly items: readonly AthenaActivityItem[]
  readonly tasks: readonly AthenaTaskSummary[]
  readonly loading: boolean
  readonly error: boolean
  readonly onRetry: () => void
  readonly onOpenTask: (id: string, executionId?: string) => void
  readonly onActivity: () => void
  readonly onAllWork: () => void
}

export function ChatActivity({ t, feed, outputs }: {
  t: (key: AthenaKey) => string
  feed: QuickActivity
  outputs: boolean
}) {
  const taskById = new Map(feed.tasks.map(item => [item.taskId, item]))
  const activities = feed.items.filter(item => !outputs || item.type === 'task.awaiting_confirm' || item.type === 'task.confirmed')
    .sort((a, b) => b.seq - a.seq)
  return <>
    {feed.error ? <p className={css.notice} role="alert">{t('work.error.load')}
      <button type="button" className={css.secondaryButton} onClick={feed.onRetry}>{t('action.retry')}</button>
    </p> : feed.loading ? <p className={css.secondary} role="status">{t('activity.loading')}</p> : null}
    {!activities.length && !feed.error && !feed.loading && <p className={css.secondary}>{t('activity.empty')}</p>}
    {activities.map(row => {
      const task = row.taskId && taskById.get(row.taskId)
      const title = task ? task.title : t(activityTypeLabelKey(row.type))
      const summary = row.summary === title ? t(activityTypeLabelKey(row.type)) : row.summary
      const complete = row.type === 'task.awaiting_confirm' || row.type === 'task.confirmed'
      return <button type="button" key={row.seq} className={css.feedRow}
        onClick={() => row.taskId ? feed.onOpenTask(row.taskId, row.executionId) : feed.onActivity()}>
        <span className={css.workIcon}>{complete ? <IconWorkList size={18} /> : <IconToday size={18} />}</span>
        <span><strong>{title}</strong><span>{summary}</span>
          <time dateTime={row.at}>{new Date(row.at).toLocaleString(undefined, { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })}</time>
        </span>
      </button>
    })}
    <button type="button" className={css.activityLink} onClick={feed.onActivity}>{t('activity.title')} ›</button>
  </>
}
