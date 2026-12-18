/** Personal memory management page. */

import { QuestionPreferencePanel } from '../conversation/consultation.tsx'
import { useRef, useState, useSyncExternalStore } from 'react'
import type { AthenaMemoryRow, AthenaMemoryState } from '@athena/contracts'
import type { AthenaKey } from '../locales.ts'
import type { MemoryStore } from '../state/memory.ts'
import { IconChevronLeftOutlineRegular, IconEllipsisOutlineRegular, IconSearchOutlineRegular, Menu, useModalLayer } from '@athena/platform/client-ui-primitives'
import { IconMemory } from '../shell/nav-icons.tsx'
import ui from '../theme/page.module.css'
import css from './memory.module.css'

interface Props {
  readonly t: (key: AthenaKey) => string
  readonly store: MemoryStore
  readonly onBack?: () => void
  readonly onOpenTask: (taskId: string) => void
}

const GROUPS: readonly AthenaMemoryState[] = ['active', 'pending', 'archived']

/** Memory CRUD view with Host readback after every write. */
export function MemoryPage({ t, store, onOpenTask, onBack }: Props) {
  const state = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot)
  const [menuId, setMenuId] = useState<string | null>(null)
  const filtered = Boolean(state.query.trim())
  const [adding, setAdding] = useState(false)
  const [saving, setSaving] = useState(false)
  const [content, setContent] = useState('')
  const [editingId, setEditingId] = useState<string | null>(null)
  const [editContent, setEditContent] = useState('')
  const [deleteTarget, setDeleteTarget] = useState<AthenaMemoryRow | null>(null)

  const dialog = useRef<HTMLElement>(null)
  useModalLayer(dialog, deleteTarget !== null, () => setDeleteTarget(null))

  const submit = async (): Promise<void> => {
    const text = content.trim()
    if (text === '') return
    setSaving(true)
    if (await store.save({ content: text })) {
      setContent(''); setAdding(false)
    }
    setSaving(false)
  }

  const beginEdit = (row: AthenaMemoryRow): void => {
    setEditingId(row.memoryId ?? row.memoryRequestId ?? null)
    setEditContent(row.content)
  }

  const saveEdit = async (row: AthenaMemoryRow): Promise<void> => {
    const text = editContent.trim()
    if (text === '') return
    const saved = row.state === 'pending'
      ? await store.editAndConfirm(row, text)
      : await store.update(row, text)
    if (saved) setEditingId(null)
  }

  const add = <button type="button" className={onBack ? css.add : ui.primary} aria-label={t('prefs.addMemory')}
    title={t('prefs.addMemory')} disabled={adding || editingId !== null || state.busyId !== null} onClick={() => setAdding(true)}>
    <svg width="19" height="19" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round"><path d="M5 12h14M12 5v14"/></svg>
    {!onBack && t('prefs.addMemory')}
  </button>
  return (
    <section className={`${ui.page} ${css.page} ${onBack ? css.compact : ''}`}>
      {onBack ? <header className={css.top}>
        <button type="button" className={css.back} aria-label={t('identity.back')} onClick={onBack}><IconChevronLeftOutlineRegular size={19}/></button>
        <h1>{t('identity.memories')}</h1>
        {add}
      </header> : <header className={ui.heading}>
        <div><h1>{t('memory.title')}</h1><p>{t('memory.subtitle')}</p></div>
        {add}
      </header>}

      <QuestionPreferencePanel t={t} />
      {adding && <form className={css.composer} onSubmit={event => { event.preventDefault(); void submit() }}>
        <textarea rows={3} autoFocus disabled={saving} aria-label={t('memory.saveTitle')} value={content}
          onChange={event => setContent(event.target.value)} placeholder={t('prefs.memoryPrompt')} />
        <div className={css.actions}>
          <button type="button" disabled={saving} onClick={() => { setContent(''); setAdding(false) }}>{t('memory.cancel')}</button>
          <button type="submit" className={ui.primary} disabled={saving || content.trim() === ''}>{saving ? t('memory.saving') : t('memory.save')}</button>
        </div>
      </form>}

      <div className={css.filters}>
        <div className={css.search}>
          <IconSearchOutlineRegular size={17}/>
          <input type="search" aria-label={t('memory.search')} value={state.query} onChange={event => store.setQuery(event.target.value)} placeholder={t('memory.search')}/>
        </div>
        <div className={css.tabs} role="tablist" aria-label={t('memory.groups')}>
          {GROUPS.map(group => <button type="button" role="tab" aria-selected={state.state === group} key={group} onClick={() => {
            if (state.state !== group) { setEditingId(null); void store.selectState(group) }
          }}>
            {t(`memory.state.${group}`)}{state.counts[group] > 0 && <span>{state.counts[group]}</span>}
          </button>)}
        </div>
      </div>

      {state.error !== null ? <div className={ui.error} role="alert">
        <span>{t(state.error === 'load' ? 'memory.loadError' : 'memory.actionError')}</span>
        <button type="button" onClick={() => void store.load()}>{t('memory.retry')}</button>
      </div> : null}
      {state.notice !== null ? <p className={css.notice} role="status">{t(`memory.notice.${state.notice}`)}</p> : null}
      {state.loading && state.items.length === 0 ? <p className={ui.empty}>{t('memory.loading')}</p> : null}
      {state.loading && state.items.length > 0 ? <p className={ui.loading}>{t('memory.loading')}</p> : null}
      {!adding && !state.loading && state.items.length === 0 && state.error === null && <div className={css.empty}>
        <IconMemory size={24}/><p>{t(filtered ? 'memory.noneFound' : `memory.empty.${state.state}`)}</p>
        {filtered && <button type="button" onClick={() => store.setQuery('')}>{t('memory.clearSearch')}</button>}
      </div>}
      <div className={css.list}>
        {state.items.map(row => {
          const identity = row.memoryId ?? row.memoryRequestId ?? `${row.sourceSessionId}:${row.createdAt}`
          const editing = editingId === identity
          const busy = state.busyId !== null
          const date = new Date(row.updatedAt)
          const archived = row.state === 'archived'
          const pending = row.state === 'pending'
          const origin = t(`memory.origin.${row.saveOrigin}`)
          return <article data-state={row.state} className={css.card} key={identity}>
            <div className={css.glyph} aria-hidden="true"><IconMemory size={17}/></div>
            <div className={css.entry}>
              {editing ? <textarea autoFocus rows={3} value={editContent} onChange={event => setEditContent(event.target.value)} aria-label={t('memory.editContent')} />
                : <p className={css.content}>{row.content}</p>}
              <div className={css.meta}>
                <time dateTime={row.updatedAt} title={origin + ' · ' + date.toLocaleString(t('activity.locale'))}>
                  {date.toLocaleDateString(t('activity.locale'), { month: 'short', day: 'numeric', ...(date.getFullYear() === new Date().getFullYear() ? {} : { year: 'numeric' }) })}
                </time>
                {row.sourceTaskId ? <button type="button" onClick={() => onOpenTask(row.sourceTaskId!)}>{row.sourceTaskTitle ?? t('memory.sourceTask')}</button>
                  : row.saveOrigin === 'automatic' && <span>{origin}</span>}
              </div>
              {editing ? <div className={css.actions}>
                <button type="button" disabled={busy} onClick={() => setEditingId(null)}>{t('memory.cancel')}</button>
                <button type="button" className={ui.primary} disabled={busy || editContent.trim() === ''} onClick={() => void saveEdit(row)}>{t(pending ? 'memory.confirm' : 'memory.save')}</button>
              </div> : pending && <div className={css.actions}>
                <button type="button" className={ui.primary} disabled={busy} onClick={() => void store.confirm(row)}>{t('memory.confirm')}</button>
                <button type="button" disabled={busy} onClick={() => void store.reject(row)}>{t('memory.reject')}</button>
              </div>}
            </div>
            {!editing && <Menu open={menuId === identity} onClose={() => setMenuId(null)} align="end" portal autoFocus compact listClassName={css.menu}
              items={archived ? [{ id: 'restore', label: t('memory.restore') }, { id: 'delete', label: t('memory.delete'), danger: true }]
                : pending ? [{ id: 'edit', label: t('memory.editConfirm') }]
                  : [{ id: 'edit', label: t('memory.edit') }, { id: 'archive', label: t('memory.archive') }]}
              onSelect={action => {
                setMenuId(null)
                if (action === 'edit') beginEdit(row)
                if (action === 'archive') void store.archive(row)
                if (action === 'restore') void store.restore(row)
                if (action === 'delete') setDeleteTarget(row)
              }}
              anchor={<button type="button" className={css.more} disabled={busy || adding || editingId !== null}
                aria-label={t('catalog.more')} aria-haspopup="menu" aria-expanded={menuId === identity}
                onClick={() => setMenuId(menuId === identity ? null : identity)}><IconEllipsisOutlineRegular size={18}/></button>}/>}
          </article>
        })}
      </div>
      {state.nextCursor !== undefined ? <button className={ui.more} type="button" disabled={state.loading} onClick={() => void store.load(true)}>{state.loading ? t('memory.loading') : t('memory.more')}</button> : null}

      {deleteTarget !== null ? <div className={ui.backdrop} role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setDeleteTarget(null) }}>
        <section ref={dialog} className={ui.dialog} role="alertdialog" aria-modal="true" aria-labelledby="memory-delete-title">
          <h2 id="memory-delete-title">{t('memory.deleteTitle')}</h2><p>{t('memory.deleteWarning')}</p>
          <div className={ui.actions}>
            <button data-modal-autofocus type="button" onClick={() => setDeleteTarget(null)}>{t('memory.cancel')}</button>
            <button type="button" className={css.danger} disabled={state.busyId !== null} onClick={() => { const row = deleteTarget; setDeleteTarget(null); void store.permanentlyDelete(row) }}>{t('memory.deleteConfirm')}</button>
          </div>
        </section>
      </div> : null}
    </section>
  )
}
