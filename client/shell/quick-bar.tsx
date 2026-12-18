/** Quick-mode header: brand, work status, and the two window actions. */

import type { AthenaKey } from '../locales.ts'
import { AppearanceToggle } from '../theme/toggle.tsx'
import { EditableAvatar, useIdentity } from './identity.tsx'
import { StatusChip } from './status-chip.tsx'
import { connectionIndicator, type ModelConnectionsState } from '../state/model-connections.ts'
import css from './quick.module.css'

/** Quick bar inputs. */
export interface QuickBarProps {
  readonly t: (key: AthenaKey) => string
  readonly models: ModelConnectionsState
  readonly onModelSettings: () => void
  /** Return to the workspace layout and focus the composer. */
  readonly onExpand: () => void
  /** Hide the window. */
  readonly onHide: () => void
}

/** Compact header for the quick presentation. */
export function QuickBar({ t, models, onModelSettings, onExpand, onHide }: QuickBarProps) {
  const identity = useIdentity()
  const indicator = connectionIndicator({ currentState: models.currentState, loading: models.status === 'loading' || models.status === 'idle' })
  return (
    <header className={css.bar}>
      <div className={css.barTop}>
        <div className={css.brand}>
          <EditableAvatar t={t} />
          <span>{identity.name}</span>
          <AppearanceToggle t={t} />
        </div>
        <div className={css.windowActions}>
          <button type="button" className={css.expand} onClick={onExpand}>{t('quick.expand')}</button>
          <button type="button" className={css.hide} onClick={onHide}>{t('quick.hide')}</button>
        </div>
      </div>
      <div className={css.barStatus}>
        <StatusChip tone={indicator.tone} title={models.currentReason === undefined ? undefined : t(`connections.${models.currentReason}`)}
          onClick={onModelSettings}>{t(indicator.key)}</StatusChip>
      </div>
    </header>
  )
}
