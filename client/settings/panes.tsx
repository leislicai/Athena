import { createContext, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import type { AthenaKey } from '../locales.ts'
import css from './settings-page.module.css'

export const CatalogSelection = createContext<(() => void) | null>(null)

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
  const toggle = useRef<HTMLButtonElement>(null)
  const body = useRef<HTMLDivElement>(null)
  const position = useRef(0)
  const showDetail = () => {
    if (!body.current || getComputedStyle(body.current).getPropertyValue('--stacked-list').trim() !== '1') return
    position.current = body.current.scrollTop
    setOpen(false)
    toggle.current?.focus({ preventScroll: true })
  }
  useLayoutEffect(() => {
    if (open && body.current) body.current.scrollTop = position.current
    if (!open && toggle.current === document.activeElement) toggle.current?.scrollIntoView?.({ block: 'nearest' })
  }, [open])
  const id = useId()
  const action = t(open ? 'settings.hidePane' : 'settings.showPane').replace('{pane}', title)
  const Element = count === undefined || label ? 'nav' : 'aside'
  return <Element className={count === undefined ? css.navigation : css.index} aria-label={label ?? title} data-open={open}>
    <button ref={toggle} type="button" className={css.toggle} aria-label={action} title={action}
      aria-controls={id} aria-expanded={open} onClick={() => {
        if (open) position.current = body.current?.scrollTop ?? 0
        setOpen(!open)
      }}>
      <span>{open ? title : action}</span>
      {count !== undefined && <small>{count}</small>}
      <svg width="18" height="18" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="1.65" fill="none" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <rect x="2.75" y="4" width="18.5" height="16" rx="3" />
        <path d="M9 4v16" />
        <path d={open ? 'm16.5 9.5-2.5 2.5 2.5 2.5' : 'm14 9.5 2.5 2.5-2.5 2.5'} />
      </svg>
    </button>
    <div id={id} ref={body} hidden={!open} className={css.paneBody}>
      <CatalogSelection.Provider value={Element === 'aside' ? showDetail : null}>{children}</CatalogSelection.Provider>
    </div>
  </Element>
}
