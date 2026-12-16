import { ChatActivity } from './chat-activity.tsx'
import css from './quick.module.css'
import { Icon, WorkBadge, primaryLabel, type QuickPanelProps } from './quick-panel-types.tsx'
import type { useQuickRoute } from './use-quick-route.tsx'
import type { useQuickDetail } from './use-quick-detail.tsx'
import type { useQuickActions } from './use-quick-actions.tsx'

type Inputs = Pick<QuickPanelProps, 't' | 'work' | 'onRefresh' | 'state' | 'feed'>
  & Pick<ReturnType<typeof useQuickRoute>, 'filter' | 'heading' | 'visibleRows' | 'entering' | 'supplementing'>
  & Pick<ReturnType<typeof useQuickDetail>, 'showDetail'>
  & Pick<ReturnType<typeof useQuickActions>, 'primaryAction'>

/** quick list. */
export function renderQuickList({
  filter, heading, t, visibleRows, work, onRefresh, showDetail, entering, state, supplementing,
  primaryAction, feed
}: Inputs) {
  return (
    <>
    {filter !== 'quick.outputsFilter' && <>
      <div className={css.listHeading}>
        <h1 ref={heading} tabIndex={-1}>{t('quick.inProgress')}</h1>
        {visibleRows === null ? null : <span className={css.count}>{visibleRows.length}</span>}
      </div>
      {visibleRows === null ? <p className={css.empty} role="status">{t(work.error === 'load' ? 'work.error.load' : 'work.list.loading')}
        {work.error !== 'load' ? null : <button type="button" className={css.secondaryButton} onClick={onRefresh}>{t('action.retry')}</button>}
      </p> : visibleRows.length === 0 ? <div className={css.empty}><span className={css.emptyIcon}><Icon name="work" /></span>{t('quick.noWork')}</div> : (
        <ul className={css.list}>{visibleRows.map(row => (
          <li className={css.workRow} key={row.taskId}>
            <button type="button" className={css.rowDetail} onClick={() => showDetail(row)} disabled={entering !== null}>
              <span className={css.workIcon}><Icon name="work" /></span>
              <span className={css.rowText}><strong title={row.title}>{row.title}</strong><WorkBadge t={t} task={row} /></span>
            </button>
            <button type="button" className={css.rowEnter} aria-label={`${t(primaryLabel(row))}：${row.title}`} disabled={entering !== null || state.sending || supplementing} onClick={() => primaryAction(row)}>
              {t(entering === row.taskId ? 'quick.entering' : primaryLabel(row))}<Icon name="next" />
            </button>
          </li>
        ))}</ul>
      )}
    </>}
    {filter === 'quick.all' ? <h2 className={css.recent}>{t('activity.title')}</h2> : null}
    {filter !== 'quick.active' ? <ChatActivity t={t} feed={feed} outputs={filter === 'quick.outputsFilter'} /> : null}
    </>
  )
}
