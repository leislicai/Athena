import { useId, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { IconEllipsisOutlineRegular, Menu, useModalLayer } from '@athena/platform/client-ui-primitives'
import pane from '../theme/detail.module.css'
import ui from '../theme/page.module.css'
import css from './drawer.module.css'
import type { TaskDrawerProps } from './drawer-types.tsx'

type Props = Pick<TaskDrawerProps, 't' | 'onCancel'> & { taskId: string; title: string; busy: boolean }

/** Mounted only for a single open task. A status change or task switch dismisses both layers. */
export function TaskMenu({ t, taskId, title, busy, onCancel }: Props) {
  const [open, setOpen] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const trigger = useRef<HTMLButtonElement>(null)
  const dialog = useRef<HTMLDivElement>(null)
  const description = useId()
  const dismiss = () => setConfirming(false)
  useModalLayer(dialog, confirming, dismiss)

  return <>
    <Menu open={open} onClose={() => setOpen(false)} align="end" portal autoFocus compact
      listClassName={css.taskMenu}
      items={[{ id: 'cancel', label: t('work.drawer.end'), danger: true, disabled: busy }]}
      onSelect={() => {
        setOpen(false)
        trigger.current?.focus({ preventScroll: true })
        if (!busy) setConfirming(true)
      }}
      anchor={<button type="button" className={pane.icon} ref={trigger} disabled={busy}
        aria-label={t('work.drawer.more')} aria-expanded={open} aria-haspopup="menu" onClick={() => setOpen(!open)}>
        <IconEllipsisOutlineRegular size={18} />
      </button>}
    />
    {confirming && createPortal(<div className={ui.backdrop} onClick={event => {
      if (event.target === event.currentTarget) dismiss()
    }}>
      <div ref={dialog} className={`${ui.dialog} ${css.cancelDialog}`} role="alertdialog" aria-modal="true"
        aria-label={t('work.drawer.endConfirm')} aria-describedby={description}>
        <h2>{t('work.drawer.endConfirm')}</h2>
        <div id={description}>
          <strong>{title}</strong>
          <p>{t('work.drawer.endHint')}</p>
        </div>
        <div className={ui.actions}>
          <button type="button" data-modal-autofocus onClick={dismiss}>{t('work.drawer.endCancel')}</button>
          <button type="button" className={css.danger} disabled={busy} onClick={() => {
            dismiss()
            onCancel(taskId)
          }}>{t('work.drawer.end')}</button>
        </div>
      </div>
    </div>, document.body)}
  </>
}
