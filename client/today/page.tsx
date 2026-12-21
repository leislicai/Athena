/** Yesterday's unfinished work stays here until it is resolved. */
import type { WorkPageProps } from '../work-list/page.tsx'
import type { todayRows } from '../work-list/filters.ts'
import { TaskCard, type WorkGoalLinks } from './task-card.tsx'
import ui from '../theme/page.module.css'
import css from './today.module.css'

type Props = Pick<WorkPageProps, 't' | 'error' | 'onOpen' | 'onRetry' | 'onSetPinned' | 'onOpenFile'> & {
  links: WorkGoalLinks
  rows: ReturnType<typeof todayRows> | null
  search: string
  filtered: boolean
  showAll: () => void
}

export function TodayPage({ rows, error, onRetry, filtered, showAll, ...actions }: Props) {
  const { t, search } = actions
  const sections = [
    { key: 'work.today.pending', rows: rows?.pending ?? [] },
    { key: 'work.today.active', rows: rows?.active ?? [] },
  ] as const
  return <>
    {error && <p className={ui.error} role="alert">{t('work.error.load')}
      <button type="button" className={ui.subtle} onClick={onRetry}>{t('action.retry')}</button>
    </p>}
    {!rows && !error && <p role="status" className={ui.loading}>{t('work.list.loading')}</p>}
    {sections.map(section => section.rows.length > 0 && <section key={section.key} className={css.group}>
      <h2>{t(section.key)} <span>{section.rows.length}</span></h2>
      {section.rows.map(task => <TaskCard key={task.taskId} task={task} {...actions} />)}
    </section>)}
    {rows && !error && sections.every(section => !section.rows.length)
      && <div className={ui.empty}>
        <p role="status">{t(filtered ? 'work.today.noMatch' : 'work.today.empty')}</p>
        {search && <button type="button" onClick={showAll}>{t('work.list.searchAll')}</button>}
      </div>}
  </>
}
