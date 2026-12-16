/** Today's open work, grouped by who needs to act. */

import { useState } from 'react'
import type { AthenaKey } from '../locales.ts'
import type { WorkGroups } from '../state/work.ts'
import { TaskCard } from './task-card.tsx'
import ui from '../theme/page.module.css'
import css from './today.module.css'

const filters = ['work.today.all', 'work.list.pinned', 'work.group.needsMaterials', 'work.group.needsResume'] as const

/** Today page inputs. */
export interface TodayPageProps {
  readonly t: (key: AthenaKey) => string
  readonly groups: WorkGroups | null
  readonly error: boolean
  readonly onOpen: (taskId: string) => void
  readonly onRetry: () => void
}

export function TodayPage({ t, groups, error, onOpen, onRetry }: TodayPageProps) {
  const [filter, setFilter] = useState<typeof filters[number]>('work.today.all')
  const pending = groups === null ? [] : [...groups.needsYou, ...groups.needsMaterials, ...groups.needsResume]
  const sections = [
    { key: 'work.today.pending', rows: pending, empty: 'work.today.empty' },
    { key: 'work.today.active', rows: groups?.active ?? [], empty: 'work.empty.active' },
  ] as const
  const visible = sections.map(section => ({
    ...section,
    rows: section.rows.filter(row => filter === 'work.today.all' || (filter === 'work.list.pinned' ? row.pinned
      : filter === 'work.group.needsMaterials' ? groups?.needsMaterials.includes(row) : groups?.needsResume.includes(row)))
      .sort((a, b) => Number(b.pinned) - Number(a.pinned)),
  }))
  return (
    <section className={ui.page}>
      <header className={ui.heading}>
        <h1>{t('nav.today')}</h1>
        <div role="group" aria-label={t('work.today.filter')} className={ui.tabs}>
          {filters.map(key => <button type="button" key={key} aria-pressed={key === filter} onClick={() => setFilter(key)}>{t(key)}</button>)}
        </div>
      </header>
      {error ? <p className={ui.error} role="alert">{t('work.error.load')}
        <button type="button" className={ui.subtle} onClick={onRetry}>{t('action.retry')}</button>
      </p> : null}
      {groups === null ? null : visible.map(section => section.rows.length === 0 && filter !== 'work.today.all' ? null : (
        <section key={section.key} className={css.group}>
          <h2>{t(section.key)} <span>{section.rows.length}</span></h2>
          {section.rows.length === 0 ? <p className={css.quiet}>{t(section.empty)}</p> : (
            <div>
              {section.rows.map(task => <TaskCard key={task.taskId} t={t} task={task} onOpen={onOpen} />)}
            </div>
          )}
        </section>
      ))}
      {groups !== null && filter !== 'work.today.all' && visible.every(section => section.rows.length === 0)
        ? <p className={ui.empty}>{t('work.today.noMatch')}</p> : null}
    </section>
  )
}
