import { useId, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { AthenaSideChatChange, AthenaSideDeleteImpact } from '@athena/contracts'
import { IconArchiveOffOutlineRegular, IconArchiveOutlineRegular, IconCloseOutlineRegular,
  IconTrashOutlineRegular, IconWarningOutlineRegular } from '@athena/platform/client-ui-primitives'
import type { AthenaKey } from '../locales.ts'
import type { SidebarProps } from './sidebar.tsx'
import ui from '../theme/page.module.css'
import modal from '../theme/modal.module.css'
import css from './chat-actions.module.css'

type Action = AthenaSideChatChange['action']
const normalize = (name: string) => name.trim().replace(/\s+/gu, ' ')

/** The name can wrap on screen but is stored as one line, just as in the host. */
export function ChatActions({ topic, t, change, close }: {
  topic: SidebarProps['topics'][number]
  t: SidebarProps['t']
  change: NonNullable<SidebarProps['onChangeTopic']>
  close: () => void
}) {
  const heading = useId()
  const field = useId()
  const dialog = useRef<HTMLDialogElement>(null)
  const input = useRef<HTMLTextAreaElement>(null)
  const cancel = useRef<HTMLButtonElement>(null)
  const summary = useRef<HTMLDivElement>(null)
  const generation = useRef(0)
  const originalTitle = topic.editTitle ?? topic.title
  const [title, setTitle] = useState(originalTitle)
  const [review, setReview] = useState(false)
  const [pending, setPending] = useState<Action>()
  const [impact, setImpact] = useState<AthenaSideDeleteImpact>()
  const [error, setError] = useState<AthenaKey>()
  const locked = !!pending && pending !== 'previewDelete'
  const name = normalize(title)
  const changed = name !== normalize(originalTitle)
  // Imported and older names can exceed today's limit. Validate only a proposed rename.
  const tooLong = changed && name.length > 80
  const canRename = changed && !!name && !tooLong && !pending && !review
  const stopping = impact && (impact.processing || impact.active > 0 || impact.pending > 0 || impact.pauseSchedules > 0)
  const ArchiveIcon = topic.archived ? IconArchiveOffOutlineRegular : IconArchiveOutlineRegular

  useLayoutEffect(() => {
    const node = dialog.current!
    node.showModal()
    return () => { generation.current++; node.close() }
  }, [])
  useLayoutEffect(() => {
    if (review) {
      if (!locked) cancel.current?.focus({ preventScroll: true })
      if (summary.current) summary.current.scrollTop = 0
    } else if (!locked) {
      input.current?.focus({ preventScroll: true })
    }
  }, [review, locked, impact])

  function dismiss() {
    if (locked) return
    if (!review) { close(); return }
    // A read-only preview may resolve after the user goes back or tries again.
    generation.current++
    setPending(undefined)
    setError(undefined)
    setImpact(undefined)
    setReview(false)
  }

  async function apply(action: Action) {
    if (pending || (action === 'rename' && !canRename) || (action === 'delete' && !impact)) return
    const request = ++generation.current
    setPending(action)
    setError(undefined)
    if (action === 'previewDelete') setReview(true)
    try {
      const result = await change({ id: topic.id.slice(5), action,
        ...(action === 'rename' ? { title: name } : {}),
        ...(action === 'delete' && impact ? { revision: impact.revision } : {}) })
      if (generation.current !== request) return
      if (result.changed) { close(); return }
      setImpact(result.impact)
      if (result.reason === 'changed') setError('topics.changed')
      else if (result.reason === 'stop_failed') setError('topics.stopFailed')
      else if (!result.impact) setError('topics.failed')
    } catch {
      if (generation.current !== request) return
      setImpact(undefined)
      setError('topics.failed')
    } finally {
      if (generation.current === request) setPending(undefined)
    }
  }

  return createPortal(<dialog ref={dialog} className={[ui.dialog, modal.native, modal.frame, css.editor].join(' ')}
    aria-labelledby={heading} aria-describedby={review ? heading+'-review' : undefined}
    onKeyDown={event => {
      event.stopPropagation()
      if (event.key === 'Escape' && event.repeat) event.preventDefault()
    }}
    onCancel={event => { event.preventDefault(); dismiss() }}
    onClick={event => { if (event.target === event.currentTarget && (review || !changed)) dismiss() }}>
    <header className={modal.header}>
      <h2 id={heading}>
        {review && <IconWarningOutlineRegular className={modal.warning} size={20} aria-hidden="true"/>}
        {t(review ? 'topics.confirmDelete' : 'topics.manage')}
      </h2>
      <button type="button" className={modal.close} aria-label={t('reply.close')} disabled={locked}
        onClick={close}><IconCloseOutlineRegular size={18}/></button>
    </header>
    <div className={modal.body} ref={summary}>
      {review ? <div className={modal.description} id={heading+'-review'}>
        <strong className={modal.target}>{topic.title}</strong>
        {impact ? <>
          <p>{t('topics.keepWork')}</p>
          <DeletionSummary t={t} impact={impact} />
          {stopping && !topic.archived && <p>{t('topics.archiveHint')}</p>}
        </> : pending && <p role="status">{t('topics.preview')}</p>}
      </div> : <>
        <div className={css.label}>
          <label htmlFor={field}>{t('topics.name')}</label>
          {(changed || name.length <= 80) && <small aria-hidden="true" data-invalid={tooLong}>{name.length} / 80</small>}
        </div>
        <textarea id={field} rows={2} ref={input} value={title} disabled={locked}
          aria-invalid={tooLong} aria-describedby={tooLong ? field+'-limit' : undefined}
          onChange={event => { setTitle(event.currentTarget.value.replace(/[\r\n]+/g, ' ')); setError(undefined) }}
          onKeyDown={event => {
            if (event.key !== 'Enter' || event.nativeEvent.isComposing || event.keyCode === 229) return
            event.preventDefault()
            if (!event.repeat && canRename) void apply('rename')
          }} />
        {tooLong && <p role="alert" id={field+'-limit'}>{t('topics.tooLong')}</p>}
      </>}
    </div>
    {error && <p role="alert" className={modal.error}>{t(error)}</p>}
    <footer className={modal.footer}>
      {!review && <div className={css.tools}>
        {changed ? <button type="button" disabled={locked} onClick={() => {
          setTitle(originalTitle); setError(undefined); input.current?.focus()
        }}>{t('topics.revert')}</button> : <>
          <button type="button" disabled={locked} onClick={() => void apply(topic.archived ? 'restore' : 'archive')}>
            <ArchiveIcon size={17} aria-hidden="true"/>{t(topic.archived ? 'topics.restore' : 'topics.archive')}
          </button>
          <button type="button" className={css.remove} disabled={locked} onClick={() => void apply('previewDelete')}>
            <IconTrashOutlineRegular size={17} aria-hidden="true"/>{t('topics.delete')}
          </button>
        </>}
      </div>}
      <div className={modal.buttons}>
        <button type="button" ref={cancel} disabled={locked} onClick={dismiss}>{t('topics.cancel')}</button>
        {review && stopping && !topic.archived && <button type="button" disabled={locked}
          onClick={() => void apply('archive')}>{t('topics.archive')}</button>}
        {review ? impact ? <button type="button" className={modal.destructive} disabled={locked} onClick={() => void apply('delete')}>
          {t(pending === 'delete' ? 'topics.deleting' : stopping ? 'topics.stopDelete' : 'topics.delete')}
        </button> : !pending && <button type="button" onClick={() => void apply('previewDelete')}>{t('action.retry')}</button>
          : <button type="button" className={modal.primary} disabled={!canRename} onClick={() => void apply('rename')}>
            {t(pending === 'rename' ? 'action.working' : 'topics.rename')}
          </button>}
      </div>
    </footer>
  </dialog>, document.body)
}

function DeletionSummary({ t, impact }: { t: SidebarProps['t']; impact: AthenaSideDeleteImpact }) {
  const rows: [AthenaKey, number][] = [
    ['topics.stopActive', impact.active], ['topics.withdrawPending', impact.pending],
    ['topics.pauseSchedules', impact.pauseSchedules], ['topics.shared', impact.shared],
    ['topics.keepSchedules', impact.keepSchedules], ['topics.files', impact.files], ['topics.reports', impact.reports]
  ]
  const items = rows.filter(([, n]) => n > 0)
  const turn = impact.processing && !impact.active
  if (!turn && !items.length) return null
  return <ul>
    {turn && <li>{t('topics.stopTurn')}</li>}
    {items.map(([key, n]) => <li key={key}>{t(key).replace('{n}', String(n))}</li>)}
  </ul>
}
