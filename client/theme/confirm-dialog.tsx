import { useId, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { IconWarningOutlineRegular, useModalLayer } from '@athena/platform/client-ui-primitives'
import type { AthenaKey } from '../locales.ts'
import ui from './page.module.css'
import modal from './modal.module.css'

interface ConfirmProps {
  t: (key: AthenaKey) => string
  title: string
  target?: string | undefined
  children: ReactNode
  confirm: string
  cancel: string
  onConfirm: () => void | Promise<boolean>
  onClose: () => void
  destructive?: boolean
  disabled?: boolean
  failure?: string
  requireNewReview?: boolean
}

/** The caller owns the operation and its revision. Only a successful decision closes the dialog. */
export function ConfirmDialog({ t, title, target, children, confirm, cancel, onConfirm, onClose,
  destructive = true, disabled = false, failure, requireNewReview = false }: ConfirmProps) {
  const panel = useRef<HTMLElement>(null)
  const safe = useRef<HTMLButtonElement>(null)
  const heading = useId()
  const description = useId()
  const [pending, setPending] = useState(false)
  const [failed, setFailed] = useState(false)
  const blocked = pending || disabled || (failed && requireNewReview)
  const dismiss = () => { if (!pending) onClose() }
  useModalLayer(panel, true, dismiss)

  async function decide() {
    if (blocked) return
    setPending(true)
    setFailed(false)
    try {
      const result = onConfirm()
      if (result === undefined || await result) { onClose(); return }
    } catch { /* Keep the target in view on failure. */ }
    setPending(false)
    setFailed(true)
    safe.current?.focus({ preventScroll: true })
  }

  return createPortal(<div className={ui.backdrop} onClick={event => {
    if (event.currentTarget === event.target) dismiss()
  }}>
    <section ref={panel} className={[ui.dialog, modal.frame, modal.confirm].join(' ')}
      role="alertdialog" aria-modal="true" aria-labelledby={heading} aria-describedby={description} aria-busy={pending}>
      <header className={modal.header}>
        {destructive && <IconWarningOutlineRegular size={21} aria-hidden="true" className={modal.warning}/>}
        <h2 id={heading}>{title}</h2>
      </header>
      <div className={modal.body} id={description}>
        <div className={modal.description}>
          {target && <strong className={modal.target}>{target}</strong>}
          {children}
        </div>
      </div>
      {failed && <p role="alert" className={modal.error}>{failure ?? t('action.failed')}</p>}
      <footer className={modal.footer}>
        <button type="button" ref={safe} data-modal-autofocus aria-disabled={pending} onClick={dismiss}>{cancel}</button>
        <button type="button" className={destructive ? modal.destructive : modal.primary}
          disabled={blocked} onClick={() => void decide()}>{pending ? t('action.working') : confirm}</button>
      </footer>
    </section>
  </div>, document.body)
}
