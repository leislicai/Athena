/** Read-only timeline of backend-projected work activity. */

import type { AthenaActivityItem, AthenaTaskSummary as TaskSummary } from '@athena/contracts'
import type { AthenaKey } from '../locales.ts'
import { activityTypeLabelKey } from '../state/activity-types.ts'
import { IconChecklistOutlineRegular } from '@athena/platform/client-ui-primitives'
import { IconActivity, IconSchedule } from '../shell/nav-icons.tsx'
import ui from '../theme/page.module.css'
import css from './activity.module.css'

/** Activity timeline inputs. */
export interface ActivityPageProps {
  readonly onSchedules?: () => void
  readonly t: (key: AthenaKey) => string
  readonly items: readonly AthenaActivityItem[]
  readonly tasks: readonly TaskSummary[]
  readonly loading: boolean
  readonly error: boolean
  readonly nextBeforeSeq?: number
  readonly onOpenTask: (taskId: string) => void
  readonly onLoadOlder: () => void
}

/** Group one event sequence into its local calendar day. */
function dayKey(at: string): string {
  const date = new Date(at)
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
}

/** Human-readable day heading for the activity stream. */
function dayLabel(day: string, t: (key: AthenaKey) => string): string {
  const now = new Date()
  const today = dayKey(now.toISOString())
  const yesterday = dayKey(new Date(now.getTime() - 86_400_000).toISOString())
  if (day === today) return t('activity.today')
  if (day === yesterday) return t('activity.yesterday')
  return new Date(`${day}T12:00:00`).toLocaleDateString(undefined, { month: 'long', day: 'numeric' })
}

/** Timeline of durable business activity, oldest first within the loaded range. */
export function ActivityPage({ t, items, tasks, loading, error, nextBeforeSeq, onOpenTask, onLoadOlder, onSchedules }: ActivityPageProps) {
  const byDay = new Map<string, Map<string, AthenaActivityItem[]>>()
  for (const item of items) {
    const day = dayKey(item.at)
    let dayGroups = byDay.get(day)
    if (dayGroups === undefined) {
      dayGroups = new Map()
      byDay.set(day, dayGroups)
    }
    const entity = item.taskId ?? ''
    const group = dayGroups.get(entity)
    if (group === undefined) dayGroups.set(entity, [item])
    else group.push(item)
  }
  const taskTitles = new Map(tasks.map(task => [task.taskId, task.title]))

  return (
    <section className={ui.page}>
      <header className={ui.heading}>
        <h1>{t('activity.title')}</h1>
        {onSchedules && <button type="button" onClick={onSchedules}>
          <IconSchedule size={16} /> {t('nav.schedules')}
        </button>}
      </header>
      {error ? <p className={ui.error} role="alert">{t('work.error.load')}</p> : null}
      {items.length === 0 && !loading && !error ? <p className={ui.empty}><IconActivity size={26} />{t('activity.empty')}</p> : null}
      {[...byDay.entries()].map(([day, dayGroups]) => (
        <section className={css.day} key={day}>
          <h2>{dayLabel(day, t)}</h2>
          {[...dayGroups.entries()].map(([taskId, taskItems]) => (
            <article className={css.workGroup} key={taskId || 'personal'}>
              <header className={css.workHeading}>
                <span>{taskId ? <IconChecklistOutlineRegular size={19} /> : <IconActivity size={19} />}</span>
                <h3>{taskId === '' ? t('activity.personal') : taskTitles.get(taskId) ?? t('activity.work')}</h3>
                {taskId === '' ? null : (
                  <button type="button" className={ui.subtle} onClick={() => onOpenTask(taskId)}>
                    {t('work.open')}
                  </button>
                )}
              </header>
              <div>
                {taskItems.map(item => (
                  <article className={css.event} key={item.seq}>
                    <time className={css.time} dateTime={item.at}>
                      {new Date(item.at).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}
                    </time>
                    <span className={css.dot} aria-hidden="true" />
                    <span className={css.kind}>{t(activityTypeLabelKey(item.type))}</span>
                    <p className={css.summary} title={item.summary}>{item.summary}</p>
                  </article>
                ))}
              </div>
            </article>
          ))}
        </section>
      ))}
      {loading ? <p className={ui.loading}>{t('activity.loading')}</p> : null}
      {nextBeforeSeq === undefined ? null : (
        <button type="button" className={ui.more} disabled={loading} onClick={onLoadOlder}>
          {t('activity.older')}
        </button>
      )}
    </section>
  )
}
