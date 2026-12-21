/** Selectable directory card with editing actions kept beside its title. */
import { useContext, useRef, useState } from 'react'
import { Menu, IconEllipsisOutlineRegular } from '@athena/platform/client-ui-primitives'
import { ConfirmDialog } from '../theme/confirm-dialog.tsx'
import type { ReactNode } from 'react'
import type { AthenaKey } from '../locales.ts'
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
  const trigger = useRef<HTMLButtonElement>(null)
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
          if (id === 'delete' && !busy) { trigger.current?.focus({ preventScroll: true }); setConfirming(true) }
        }}
        anchor={<button ref={trigger} type="button" className={css.more} disabled={busy} aria-label={`${title} · ${t('catalog.more')}`}
          aria-expanded={menu} aria-haspopup="menu" onClick={() => setMenu(!menu)}>
          <IconEllipsisOutlineRegular size={17} />
        </button>}
      />
    )}
    {confirming && onDelete && <ConfirmDialog t={t} title={t('catalog.deleteTitle')} target={title}
      confirm={t('catalog.delete')} cancel={t('catalog.cancel')} disabled={busy}
      onClose={() => setConfirming(false)} onConfirm={onDelete}>
      <p>{t('catalog.deletePrompt')}</p>
    </ConfirmDialog>}
  </div>
}
