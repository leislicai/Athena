/** Athena top bar: current page, work status, and the quick-panel entry. */

import { IconChevronLeftOutlineRegular, IconCompareSplitOutlineRegular } from '@athena/platform/client-ui-primitives'
import type { AthenaTaskSummary } from '@athena/contracts'
import type { AthenaKey } from '../locales.ts'
import css from './shell.module.css'

import { IdentityAvatar, useIdentity } from './identity.tsx'
import { StatusChip } from './status-chip.tsx'
import { connectionIndicator, type ModelConnectionsState } from '../state/model-connections.ts'

/** Top bar inputs. */
export interface TopbarProps {
  readonly t: (key: AthenaKey) => string
  readonly title: string
  readonly backLabel?: string
  readonly onBack?: () => void
  readonly models: ModelConnectionsState
  readonly onModelSettings: () => void
  /** Toggle the same in-place panel from the brand or the toolbar. */
  readonly onQuick: () => void
  readonly indicators?: { pending: number; running: boolean; unread: boolean }
  readonly overview?: boolean
  readonly split?: boolean
  readonly onSplit?: () => void
  readonly discussion?: readonly Pick<AthenaTaskSummary, 'taskId' | 'title'>[]
  readonly onOpenDiscussion?: (taskId: string) => void
}

/** Main area header. */
export function Topbar({ indicators, t, title, backLabel, onBack, models, onModelSettings, onQuick, overview = false, split, onSplit, discussion = [], onOpenDiscussion }: TopbarProps) {
  const identity = useIdentity()
  const indicator = connectionIndicator({ currentState: models.currentState, loading: models.status === 'loading' || models.status === 'idle' })
  const signals = {
    'data-running': indicators?.running || undefined,
    'data-unread': indicators?.unread || undefined,
    'data-pending': indicators?.pending ? (indicators.pending > 99 ? '99+' : indicators.pending) : undefined,
    'aria-description': [indicators?.pending && t('work.today.pending') + ' ' + indicators.pending,
      indicators?.running && t('quick.inProgress'), indicators?.unread && t('quick.unread')].filter(Boolean).join(' ') || undefined,
  }
  const first = discussion[0]
  return (
    <header className={css.topbar} aria-label={title}>
      {!onBack ? <button type="button" className={css.identity} {...signals} aria-expanded={overview} aria-controls="athena-quick"
        aria-label={identity.name + ' · ' + t('quick.open')} title={t('quick.open')} onClick={onQuick}><IdentityAvatar avatar={identity.avatar} /><span>{identity.name}</span></button>
        : <button className={css.back} type="button" onClick={onBack} title={backLabel} aria-label={backLabel}>
          <IconChevronLeftOutlineRegular size={16} /><span>{backLabel}</span>
        </button>}
      <div className={css.topbarRight}>
        {first !== undefined && (discussion.length === 1
          ? <button type="button" className={css.discussion} title={first.title} onClick={() => onOpenDiscussion?.(first.taskId)}>
            {t('conversation.work.focus')} · {first.title}
          </button>
          : <details className={css.discussionGroup} key={discussion.map(item => item.taskId).join(':')}>
            <summary className={css.discussion}>{t('conversation.work.multiple').replace('{count}', String(discussion.length))}</summary>
            <ul className={css.discussionList}>
              {discussion.map(item => <li key={item.taskId}><button type="button" onClick={event => {
                event.currentTarget.closest('details')?.removeAttribute('open')
                onOpenDiscussion?.(item.taskId)
              }}>{item.title}</button></li>)}
            </ul>
          </details>)}
        <StatusChip tone={indicator.tone} title={models.currentReason === undefined ? t('settings.models') : t(`connections.${models.currentReason}`)}
          onClick={onModelSettings}>{t(indicator.key)}</StatusChip>
        {onSplit ? <button type="button" aria-pressed={split} className={css.quickOpen} {...signals} onClick={onSplit}
          aria-label={t(split ? 'topics.unsplit' : 'topics.split')} title={t(split ? 'topics.unsplit' : 'topics.split')}>
          <IconCompareSplitOutlineRegular size={16} /><span>{t(split ? 'topics.unsplit' : 'topics.split')}</span>
        </button> : null}
        <button type="button" className={css.quickOpen} onClick={onQuick} aria-expanded={overview} aria-controls="athena-quick" aria-label={t('quick.open')} title={t('quick.open')}>
          <svg width="16" height="16" viewBox="0 0 20 20" stroke="currentColor" strokeWidth="1.5" fill="none" aria-hidden="true">
            <rect x="2" y="3" width="16" height="14" rx="3"/><rect x="9" y="9" width="7" height="6" rx="1.5" fill="currentColor" stroke="none"/>
          </svg><span>{t('quick.open')}</span>
        </button>
      </div>
    </header>
  )
}
