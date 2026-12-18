import { useCallback, useLayoutEffect, useRef, type ReactNode } from 'react'
import type { AthenaKey } from '../locales.ts'
import { connectionIndicator, type ModelConnectionsState } from '../state/model-connections.ts'
import { StatusChip } from './status-chip.tsx'
import { EditableAvatar, useIdentity } from './identity.tsx'
import css from './shell.module.css'

/** A non-modal right sidebar. Only compact windows dismiss it on outside clicks. */
export function QuickFlyout({ t, children, onClose, models, onModelSettings, overlay = false }: {
  readonly overlay?: boolean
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
  const opener = useRef<HTMLElement | null>(null)
  useLayoutEffect(() => {
    if (document.activeElement instanceof HTMLElement) opener.current = document.activeElement
    close.current?.focus({ preventScroll: true })
  }, [])
  const dismissAndRestore = useCallback(() => {
    onClose()
    opener.current?.focus({ preventScroll: true })
  }, [onClose])
  useLayoutEffect(() => {
    function dismiss(event: KeyboardEvent) {
      if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing || event.repeat ||
        document.querySelector('dialog[open], [aria-modal="true"]')) return
      if (!overlay && event.target instanceof Element && !panel.current?.contains(event.target)
        && event.target.closest('input, textarea, select, [contenteditable=true], [role=menu]')) return
      event.preventDefault()
      dismissAndRestore()
    }
    function outside(event: PointerEvent) {
      if (!(event.target instanceof Element) || panel.current?.contains(event.target) ||
        event.target.closest('[aria-controls="athena-quick"]') || document.querySelector('dialog[open], [aria-modal="true"]')) return
      onClose()
    }
    window.addEventListener('keydown', dismiss)
    if (overlay) document.addEventListener('pointerdown', outside)
    return () => {
      window.removeEventListener('keydown', dismiss)
      document.removeEventListener('pointerdown', outside)
    }
  }, [dismissAndRestore, onClose, overlay])
  return <aside ref={panel} className={css.quickSidebar} data-overlay={overlay} id="athena-quick" aria-label={t('quick.open')}>
    <header className={css.profile}>
      <EditableAvatar t={t} /><strong>{identity.name}</strong>
      {indicator && <StatusChip tone={indicator.tone} onClick={onModelSettings}
        title={models?.currentReason === undefined ? undefined : t(`connections.${models.currentReason}`)}>{t(indicator.key)}</StatusChip>}
      <button ref={close} className={css.dismiss} type="button" aria-label={t('work.drawer.close')} title={t('quick.hide')} onClick={dismissAndRestore}>
        <svg width="19" height="19" viewBox="0 0 24 24" aria-hidden="true" stroke="currentColor" fill="none" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round">
          <rect x="2.75" y="4" width="18.5" height="16" rx="3" />
          <path d="M15 4v16M7.5 9.5l2.5 2.5-2.5 2.5" />
        </svg>
      </button>
    </header>
    {children}
  </aside>
}
