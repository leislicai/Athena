import { useRef, useState } from 'react'
import { ConfirmDialog } from '../theme/confirm-dialog.tsx'
import { IconEllipsisOutlineRegular, Menu } from '@athena/platform/client-ui-primitives'
import pane from '../theme/detail.module.css'
import css from './drawer.module.css'
import type { TaskDrawerProps } from './drawer-types.tsx'

type Props = Pick<TaskDrawerProps, 't' | 'onCancel'> & { taskId: string; title: string; busy: boolean }

/** Mounted only for a single open task. A status change or task switch dismisses both layers. */
export function TaskMenu({ t, taskId, title, busy, onCancel }: Props) {
  const [open, setOpen] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const trigger = useRef<HTMLButtonElement>(null)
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
    {confirming && <ConfirmDialog t={t} title={t('work.drawer.endConfirm')} target={title}
      confirm={t('work.drawer.end')} cancel={t('work.drawer.endCancel')} disabled={busy}
      onClose={() => setConfirming(false)} onConfirm={() => onCancel(taskId)}>
      <p>{t('work.drawer.endHint')}</p>
    </ConfirmDialog>}
  </>
}
