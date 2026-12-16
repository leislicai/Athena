/** All and pinned work lists over backend-owned task summaries. */

import type { AthenaTaskQueryRequest, AthenaTaskSummary as TaskSummary } from '@athena/contracts'
import type { AthenaKey } from '../locales.ts'
import { IconPinOutlineRegular, IconChecklistOutlineRegular } from '@athena/platform/client-ui-primitives'
import { TaskCard } from '../today/task-card.tsx'
import ui from '../theme/page.module.css'
import css from '../today/today.module.css'

/** Work list page inputs. */
export interface WorkListPageProps {
  readonly t: (key: AthenaKey) => string
  readonly scope: Extract<AthenaTaskQueryRequest['scope'], 'all' | 'pinned'>
  readonly tasks: readonly TaskSummary[]
  readonly loading: boolean
  readonly error: boolean
  readonly nextCursor?: string
  readonly onScopeChange: (scope: 'all' | 'pinned') => void
  readonly onOpen: (taskId: string) => void
  readonly onSetPinned: (taskId: string, pinned: boolean) => void
  readonly onLoadMore: () => void
}

/** Paged work history with a pinned scope. */
export function WorkListPage({
  t, scope, tasks, loading, error, nextCursor, onScopeChange, onOpen, onSetPinned, onLoadMore,
}: WorkListPageProps) {
  return (
    <section className={ui.page}>
      <header className={ui.heading}>
        <h1>{t('work.list.title')}</h1>
      </header>
      <div className={ui.tabs} role="tablist" aria-label={t('work.list.title')}>
        <button type="button" role="tab" aria-selected={scope === 'all'} onClick={() => onScopeChange('all')}>
          {t('work.today.all')}
        </button>
        <button type="button" role="tab" aria-selected={scope === 'pinned'} onClick={() => onScopeChange('pinned')}>
          {t('work.list.pinned')}
        </button>
      </div>
      {error ? <p className={ui.error} role="alert">{t('work.error.load')}</p> : null}
      {tasks.length === 0 && !loading && !error && (
        <p className={ui.empty}>
          {scope === 'pinned' ? <IconPinOutlineRegular size={26} /> : <IconChecklistOutlineRegular size={26} />}
          {t(scope === 'pinned' ? 'work.list.emptyPinned' : 'work.list.empty')}
        </p>
      )}
      <div className={css.list}>
        {tasks.map(task => (
          <TaskCard key={task.taskId} t={t} task={task} onOpen={onOpen} onSetPinned={onSetPinned} />
        ))}
      </div>
      {loading ? <p className={ui.loading}>{t('work.list.loading')}</p> : null}
      {nextCursor === undefined ? null : (
        <button type="button" className={ui.more} disabled={loading} onClick={onLoadMore}>
          {t('work.list.more')}
        </button>
      )}
    </section>
  )
}
