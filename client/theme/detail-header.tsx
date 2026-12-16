import type { ReactNode, Ref } from 'react'
import { IconCloseOutlineRegular, Tooltip } from '@athena/platform/client-ui-primitives'
import css from './detail.module.css'

/** Shared title bar. The host decides whether this pane is modal or docked. */
export function DetailHeader({ title, icon, closeLabel, closeRef, onClose, children }: {
  title: string
  icon: ReactNode
  closeLabel: string
  closeRef?: Ref<HTMLButtonElement>
  onClose: () => void
  children?: ReactNode
}) {
  return <header className={css.head}>
    {icon}<span>{title}</span>
    {children}
    <Tooltip portal side="bottom" label={closeLabel}>
      <button type="button" ref={closeRef} className={css.icon} data-modal-autofocus aria-label={closeLabel} onClick={onClose}>
        <IconCloseOutlineRegular size={17} />
      </button>
    </Tooltip>
  </header>
}
