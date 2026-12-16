/** Personal memory management page. */

import { useRef, useState, useSyncExternalStore } from 'react'
import type { AthenaMemoryCategory, AthenaMemoryRow, AthenaMemoryRowCategory, AthenaMemoryState } from '@athena/contracts'
import type { AthenaKey } from '../locales.ts'
import type { MemoryStore } from '../state/memory.ts'
import { IconSearchOutlineRegular, useModalLayer } from '@athena/platform/client-ui-primitives'
import { IconMemory } from '../shell/nav-icons.tsx'
import ui from '../theme/page.module.css'
import css from './memory.module.css'

interface Props {
  readonly t: (key: AthenaKey) => string
  readonly store: MemoryStore
  readonly onOpenTask: (taskId: string) => void
}

const CATEGORIES: readonly AthenaMemoryCategory[] = ['preference', 'habit']
const GROUPS: readonly AthenaMemoryState[] = ['active', 'archived']

/** Memory CRUD view with Host readback after every write. */
export function MemoryPage({ t, store, onOpenTask }: Props) {
  const state = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot)
  const [saving, setSaving] = useState(false)
  const [content, setContent] = useState('')
  const [category, setCategory] = useState<AthenaMemoryCategory>('preference')
  const [editingId, setEditingId] = useState<string | null>(null)
  const [editContent, setEditContent] = useState('')
  const [deleteTarget, setDeleteTarget] = useState<AthenaMemoryRow | null>(null)

  const dialog = useRef<HTMLElement>(null)
  useModalLayer(dialog, deleteTarget !== null, () => setDeleteTarget(null))

  const submit = async (): Promise<void> => {
    const text = content.trim()
    if (text === '') return
    setSaving(true)
    if (await store.save({ content: text, category })) setContent('')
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

  return (
    <section className={ui.page}>
      <header className={ui.heading}>
        <div><h1>{t('memory.title')}</h1><p>{t('memory.subtitle')}</p></div>
      </header>

      <form className={css.saveForm} onSubmit={(event) => { event.preventDefault(); void submit() }}>
        <IconMemory size={20} />
        <div className={css.formRow}>
          <select value={category} aria-label={t('memory.category')} onChange={event => setCategory(event.target.value as AthenaMemoryCategory)}>
            {CATEGORIES.map(item => <option key={item} value={item}>{t(`memory.category.${item}`)}</option>)}
          </select>
          <input aria-label={t('memory.saveTitle')} value={content} onChange={event => setContent(event.target.value)} placeholder={t('memory.contentPlaceholder')} />
          <button type="submit" className={ui.primary} disabled={saving || content.trim() === ''}>{saving ? t('memory.saving') : t('memory.save')}</button>
        </div>
      </form>

      <div className={css.filters}>
        <div className={ui.tabs} role="tablist" aria-label={t('memory.groups')}>
          {GROUPS.map(group => <button type="button" role="tab" aria-selected={state.state === group} key={group} onClick={() => void store.selectState(group)}>
            {t(`memory.state.${group}`)} <span>{state.counts[group]}</span>
          </button>)}
        </div>
        <label className={ui.search}>
          <IconSearchOutlineRegular size={16} />
          <input type="search" aria-label={t('memory.search')} value={state.query} onChange={event => store.setQuery(event.target.value)} placeholder={t('memory.search')} />
        </label>
        <select value={state.category ?? ''} aria-label={t('memory.categoryFilter')} onChange={event => void store.selectCategory(event.target.value === '' ? null : event.target.value as AthenaMemoryRowCategory)}>
          <option value="">{t('memory.allCategories')}</option>
          {CATEGORIES.map(item => <option key={item} value={item}>{t(`memory.category.${item}`)}</option>)}
        </select>
      </div>

      {state.error !== null ? <div className={ui.error} role="alert">
        <span>{t(state.error === 'load' ? 'memory.loadError' : 'memory.actionError')}</span>
        <button type="button" onClick={() => void store.load()}>{t('memory.retry')}</button>
      </div> : null}
      {state.notice !== null ? <p className={css.notice} role="status">{t(`memory.notice.${state.notice}`)}</p> : null}
      {state.loading && state.items.length === 0 ? <p className={ui.empty}>{t('memory.loading')}</p> : null}
      {state.loading && state.items.length > 0 ? <p className={ui.loading}>{t('memory.loading')}</p> : null}
      {!state.loading && state.items.length === 0 && state.error === null ? <p className={ui.empty}><IconMemory size={26} />{t(`memory.empty.${state.state}`)}</p> : null}

      <div className={css.list}>
        {state.items.map((row) => {
          const identity = row.memoryId ?? row.memoryRequestId ?? `${row.sourceSessionId}:${row.createdAt}`
          const editing = editingId === identity
          const busy = state.busyId !== null
          return <article className={css.card} key={identity}>
            <div className={css.cardMeta}>
              <span className={css.category}>{t(`memory.category.${row.category}`)}</span>
              <span>{t(`memory.origin.${row.saveOrigin}`)}</span>
              <time dateTime={row.updatedAt}>{new Date(row.updatedAt).toLocaleDateString()}</time>
            </div>
            {editing
              ? <textarea value={editContent} onChange={event => setEditContent(event.target.value)} aria-label={t('memory.editContent')} />
              : <p className={css.content}>{row.content}</p>}
            <div className={css.footer}>
              <div className={css.source}>
                {row.sourceTaskId !== undefined
                  ? <button type="button" onClick={() => onOpenTask(row.sourceTaskId!)}>{row.sourceTaskTitle ?? t('memory.sourceTask')}</button>
                  : <span>{t('memory.sourcePersonal')}</span>}
              </div>
              <div className={ui.actions}>
                {editing ? <>
                  <button type="button" disabled={busy || editContent.trim() === ''} onClick={() => void saveEdit(row)}>{t('memory.save')}</button>
                  <button type="button" disabled={busy} onClick={() => setEditingId(null)}>{t('memory.cancel')}</button>
                </> : row.state === 'pending' ? <>
                  <button type="button" disabled={busy} onClick={() => void store.confirm(row)}>{t('memory.confirm')}</button>
                  <button type="button" disabled={busy} onClick={() => beginEdit(row)}>{t('memory.editConfirm')}</button>
                  <button type="button" disabled={busy} onClick={() => void store.reject(row)}>{t('memory.reject')}</button>
                </> : row.state === 'active' ? <>
                  <button type="button" disabled={busy} onClick={() => beginEdit(row)}>{t('memory.edit')}</button>
                  <button type="button" disabled={busy} onClick={() => void store.archive(row)}>{t('memory.archive')}</button>
                </> : <>
                  <button type="button" disabled={busy} onClick={() => void store.restore(row)}>{t('memory.restore')}</button>
                  <button type="button" className={css.danger} disabled={busy} onClick={() => setDeleteTarget(row)}>{t('memory.delete')}</button>
                </>}
              </div>
            </div>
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
