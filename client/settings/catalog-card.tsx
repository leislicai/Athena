/** Selectable directory card with editing actions kept beside its title. */
import { useContext, useEffect, useRef, useState } from 'react'
import { Menu, IconEllipsisOutlineRegular } from '@athena/platform/client-ui-primitives'
import { createPortal } from 'react-dom'
import type { ReactNode } from 'react'
import type { AthenaKey } from '../locales.ts'
import ui from '../theme/page.module.css'
import { CatalogSelection } from './panes.tsx'
import css from './catalog-card.module.css'

/** @param props - card content and operations. @returns card with an overflow menu. */
export function CatalogCard({ t, title, selected, busy, children, onSelect, onEdit, onDelete, onCopy }: {
  readonly t: (key: AthenaKey) => string
  readonly title: string
  readonly selected: boolean
  readonly busy: boolean
  readonly children: ReactNode
  readonly onSelect: () => void
  readonly onEdit?: (() => void) | undefined
  readonly onDelete?: (() => Promise<boolean>) | undefined
  readonly onCopy?: (() => void) | undefined
}) {
  const showDetail = useContext(CatalogSelection)
  const [menu, setMenu] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const cancel = useRef<HTMLButtonElement>(null)
  useEffect(() => { if (confirming) cancel.current?.focus() }, [confirming])
  return <div className={css.card}>
    <button type="button" className={css.select} aria-current={selected ? 'true' : undefined} onClick={() => { onSelect(); showDetail?.() }}>
      <strong>{title}</strong>{children}
    </button>
    {onCopy === undefined && onEdit === undefined && onDelete === undefined ? null : (
      <Menu open={menu} onClose={() => setMenu(false)} align="end" portal autoFocus compact
        className={css.trigger} listClassName={css.menu}
        items={[
          ...(onCopy ? [{ id: 'copy', label: t('catalog.copy') }] : []),
          ...(onEdit ? [{ id: 'edit', label: t('catalog.edit') }] : []),
          ...(onDelete ? [{ id: 'delete', label: t('catalog.delete'), danger: true }] : []),
        ]}
        onSelect={id => {
          setMenu(false)
          if (id === 'copy') onCopy?.()
          if (id === 'edit') onEdit?.()
          if (id === 'delete') setConfirming(true)
        }}
        anchor={<button type="button" className={css.more} disabled={busy} aria-label={`${title} · ${t('catalog.more')}`}
          aria-expanded={menu} aria-haspopup="menu" onClick={() => setMenu(!menu)}>
          <IconEllipsisOutlineRegular size={17} />
        </button>}
      />
    )}
    {!confirming ? null : createPortal(<div className={ui.backdrop}>
      <div className={`${ui.dialog} ${css.dialog}`} role="dialog" aria-modal="true" aria-label={t('catalog.deleteTitle')} onKeyDown={event => {
        if (event.key === 'Escape' && !busy) setConfirming(false)
        if (event.key === 'Tab') {
          const buttons = event.currentTarget.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')
          const first = buttons[0], last = buttons[buttons.length - 1]
          if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus() }
          else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus() }
        }
      }}>
        <h2>{t('catalog.deleteTitle')}</h2><p>{t('catalog.deletePrompt').replace('{name}', title)}</p>
        <div className={ui.actions}><button type="button" ref={cancel} disabled={busy} onClick={() => setConfirming(false)}>{t('catalog.cancel')}</button>
          <button type="button" className={css.danger} disabled={busy} onClick={() => { void onDelete?.().then(done => { if (done) setConfirming(false) }) }}>{t('catalog.delete')}</button></div>
      </div>
    </div>, document.body)}
  </div>
}
