import { useId, useRef, type FormEvent, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { useModalLayer } from '@athena/platform/client-ui-primitives'
import ui from './page.module.css'
import modal from './modal.module.css'

interface EditorProps {
  title: string
  cancel: string
  submit: string
  onCancel: () => void
  onSubmit: (event: FormEvent<HTMLFormElement>) => void
  children: ReactNode
  className?: string | undefined
  fields?: string | undefined
  error?: string | undefined
  extra?: ReactNode
  context?: ReactNode
  disabled?: boolean
  busy?: boolean
  destructive?: boolean
}

/** Keep scrolling local to the fields. A stray click outside never loses an edit. */
export function EditorDialog({title, cancel, submit, onCancel, onSubmit, children, className, fields, error,
  extra, context, disabled, busy = false, destructive = false}: EditorProps) {
  const panel = useRef<HTMLFormElement>(null)
  const heading = useId()
  useModalLayer(panel, true, () => { if (!busy) onCancel() })
  return createPortal(<div className={ui.backdrop}>
    <form ref={panel} role="dialog" aria-modal="true" aria-labelledby={heading} aria-busy={busy}
      className={[ui.dialog, modal.frame, className].join(' ')} onSubmit={event => {
        event.preventDefault()
        event.stopPropagation()
        if (!busy && !disabled) onSubmit(event)
      }}>
      <header className={modal.header}><h2 id={heading}>{title}</h2>{context}</header>
      <div className={[modal.body, modal.fields, fields].join(' ')}>{children}</div>
      {error && <p role="alert" className={modal.error}>{error}</p>}
      <footer className={modal.footer}>
        {extra && <div className={modal.extra}>{extra}</div>}
        <div className={modal.buttons}>
          <button type="button" data-modal-autofocus={destructive || undefined} disabled={busy} onClick={onCancel}>{cancel}</button>
          <button type="submit" disabled={busy || !!disabled} className={destructive ? modal.destructive : modal.primary}>{submit}</button>
        </div>
      </footer>
    </form>
  </div>, document.body)
}
