import { useLayoutEffect, useRef, type ReactNode } from 'react'
import type { AthenaKey } from '../locales.ts'
import { connectionIndicator, type ModelConnectionsState } from '../state/model-connections.ts'
import { StatusChip } from './status-chip.tsx'
import { EditableAvatar, useIdentity } from './identity.tsx'
import css from './shell.module.css'

/** A non-modal panel. Keep the page, its input and any split open underneath. */
export function QuickFlyout({ t, children, onClose, models, onModelSettings }: {
  readonly models?: ModelConnectionsState
  readonly onModelSettings?: () => void
  readonly t: (key: AthenaKey) => string
  readonly children: ReactNode
  readonly onClose: () => void
}) {
  const identity = useIdentity()
  const indicator = models && connectionIndicator({
    currentState: models.currentState, loading: models.status === 'loading' || models.status === 'idle',
  })
  const panel = useRef<HTMLElement>(null)
  const close = useRef<HTMLButtonElement>(null)
  useLayoutEffect(() => {
    const opener = document.activeElement
    close.current?.focus({ preventScroll: true })
    function dismiss(event: KeyboardEvent) {
      if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing || event.repeat ||
        document.querySelector('dialog[open], [aria-modal="true"]')) return
      event.preventDefault()
      onClose()
      if (opener instanceof HTMLElement) opener.focus({ preventScroll: true })
    }
    function outside(event: PointerEvent) {
      if (!(event.target instanceof Element) || panel.current?.contains(event.target) ||
        event.target.closest('[aria-controls="athena-quick"]') || document.querySelector('dialog[open], [aria-modal="true"]')) return
      onClose()
    }
    window.addEventListener('keydown', dismiss)
    document.addEventListener('pointerdown', outside)
    return () => {
      window.removeEventListener('keydown', dismiss)
      document.removeEventListener('pointerdown', outside)
    }
  }, [onClose])
  return <aside ref={panel} className={css.activityPanel} id="athena-quick" aria-label={t('quick.open')}>
    <header className={css.profile}>
      <EditableAvatar t={t} /><strong>{identity.name}</strong>
      {indicator && <StatusChip tone={indicator.tone} onClick={onModelSettings}
        title={models?.currentReason === undefined ? undefined : t(`connections.${models.currentReason}`)}>{t(indicator.key)}</StatusChip>}
      <button ref={close} className={css.dismiss} type="button" aria-label={t('work.drawer.close')} onClick={onClose}>×</button>
    </header>
    {children}
  </aside>
}
