import { useId, useState, type ReactNode } from 'react'
import type { AthenaKey } from '../locales.ts'
import css from './settings-page.module.css'

type PaneProps = {
  readonly t: (key: AthenaKey) => string
  readonly title: string
  readonly children: ReactNode
  readonly count?: number
  readonly label?: string
}

/** Keep the contents mounted so a collapsed list retains its query and scroll position. */
export function SettingsPane({ t, title, label, children, count }: PaneProps) {
  const [open, setOpen] = useState(true)
  const id = useId()
  const action = t(open ? 'settings.hidePane' : 'settings.showPane').replace('{pane}', title)
  const Element = count === undefined || label ? 'nav' : 'aside'
  return <Element className={count === undefined ? css.navigation : css.index} aria-label={label ?? title} data-open={open}>
    <button type="button" className={css.toggle} aria-label={action} title={action}
      aria-controls={id} aria-expanded={open} onClick={() => setOpen(value => !value)}>
      <span>{title}</span>
      {count !== undefined && <small>{count}</small>}
      <svg width="18" height="18" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="1.65" fill="none" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <rect x="2.75" y="4" width="18.5" height="16" rx="3" />
        <path d="M9 4v16" />
        <path d={open ? 'm16.5 9.5-2.5 2.5 2.5 2.5' : 'm14 9.5 2.5 2.5-2.5 2.5'} />
      </svg>
    </button>
    <div id={id} hidden={!open} className={css.paneBody}>{children}</div>
  </Element>
}
