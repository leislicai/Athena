/** Shared provider and connection status treatment. */
import type { ReactNode } from 'react'
import css from './status-chip.module.css'

/** @param props - status, optional reason and navigation action. @returns shared status chip. */
export function StatusChip({ tone, children, title, onClick }: {
  readonly tone: 'neutral' | 'ok' | 'busy' | 'danger' | 'warning'
  readonly children: ReactNode
  readonly title?: string | undefined
  readonly onClick?: (() => void) | undefined
}) {
  const className = `${css.chip} ${css[tone]}`
  return onClick === undefined ? <span className={className} title={title}>{children}</span>
    : <button type="button" className={className} title={title} onClick={onClick}>{children}</button>
}
