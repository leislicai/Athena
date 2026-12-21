/** Visible progress while work runs and an optional account of what was used afterwards. */

import { useEffect, useRef, useState } from 'react'
import { IconCloseOutlineRegular } from '@athena/platform/client-ui-primitives'
import type { AthenaContextRequestSnapshotValue } from '@athena/contracts'
import type { AthenaKey } from '../locales.ts'
import type { TurnWork } from '../state/turn-work.ts'
import { PagePreview } from '../library/artifact-card.tsx'
import modal from '../theme/modal.module.css'
import css from './work-receipt.module.css'

type Translate = (key: AthenaKey) => string

/** One status row replaces provisional assistant messages while this turn is active. */
export function ConversationProgress({ t, pending, pendingFile, thinking, title }: {
  readonly t: Translate; readonly pending?: TurnWork['pending']; readonly pendingFile?: string | undefined; readonly thinking: boolean; readonly title?: string | undefined
}) {
  const [seconds, setSeconds] = useState(0)
  useEffect(() => {
    const start = Date.now()
    const interval = setInterval(() => setSeconds(Math.floor((Date.now() - start) / 1000)), 1000)
    return () => clearInterval(interval)
  }, [])
  return <div className={css.progress} role="status">
    <span className={css.indicator} aria-hidden="true" />
    {title === undefined ? null : <strong>{title}</strong>}
    <span>{t(pending === undefined ? thinking ? 'messages.thinking' : 'messages.working' : `reply.progress.${pending}`)}{pending === 'read' && pendingFile !== undefined ? ` · ${pendingFile}` : ''}</span>
    {seconds > 0 ? <span aria-hidden="true" className={css.elapsed}>· {t('messages.elapsed').replace('{n}', String(seconds))}</span> : null}
  </div>
}

/** Record of the exact request and the confirmed actions from its turn. */
export function WorkReceipt({ t, requestId, trace, onRead, onOpenFile, output, run, title, preview, receiptButtons, executionId }: {
  readonly t: Translate
  readonly requestId: string
  readonly receiptButtons?: Map<string, HTMLButtonElement> | undefined
  readonly executionId?: string | undefined
  readonly title?: string | undefined
  readonly preview?: ((fileId: string, versionId: string, office: boolean) => Promise<string>) | undefined
  readonly trace?: TurnWork | undefined
  readonly output?: ReadonlyArray<{ name: string; fileId: string; versionId: string; versionNumber: number }>
  readonly run?: { startedAt: string; endedAt?: string; report?: { summary: string } } | undefined
  readonly onRead: (requestId: string) => Promise<AthenaContextRequestSnapshotValue | null>
  readonly onOpenFile: (fileId: string, versionId: string, extractionId?: string) => void
}) {
  const [data, setData] = useState<AthenaContextRequestSnapshotValue | null>()
  const [loading, setLoading] = useState(false)
  const [open, setOpen] = useState(false)
  const panel = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const node = panel.current
    if (!open || !node) return
    node.showModal()
    return () => node.close()
  }, [open])
  const [page, setPage] = useState<{ id: string; body: string }>()
  const first = output?.[0]
  useEffect(() => {
    if (!open || !first || !preview) return
    let active = true
    const { fileId, versionId, name } = first
    void preview(fileId, versionId, /\.(docx?|xlsx?|pptx?|pdf)$/iu.test(name)).then(body => {
      if (active) setPage({ id: versionId, body })
    }, () => undefined)
    return () => { active = false }
  }, [open, first, preview])
  const snapshots = data?.snapshots ?? []
  const files = [...new Map(snapshots.flatMap(item => item.files).map(file => [`${file.fileId}:${file.versionId}`, file])).values()]
  const memories = [...new Map(snapshots.flatMap(item => item.memories)
    .filter(row => row.category === 'preference' || row.category === 'habit')
    .map(row => [`${row.memoryId ?? row.memoryRequestId ?? row.content}:${row.revision}`, row])).values()]
  const stepTitles = new Map(snapshots.flatMap(item => item.planSteps).map(step => [step.stepId, step.title]))
  const actions = [...new Set((trace?.actions ?? []).flatMap(action => {
    if (action.kind === 'read') return [`${t('reply.record.read')}：${action.name}`]
    if (action.kind === 'saved') return [t('reply.record.saved')]
    const title = stepTitles.get(action.stepId)
    return title === undefined ? [] : [`${t('reply.record.step')}：${title}`]
  }))]

  function load(): void {
    if (loading) return
    setLoading(true)
    void onRead(requestId).then(setData, () => setData(null)).finally(() => setLoading(false))
  }

  return <div className={css.record} data-output={!!output?.length}>
    <button type="button" className={css.toggle} ref={button => {
      if (!receiptButtons || !executionId) return
      if (button) receiptButtons.set(executionId, button)
      else receiptButtons.delete(executionId)
    }} aria-haspopup="dialog" aria-expanded={open} onClick={() => {
      setOpen(!open)
      if (!open && data === undefined) load()
    }}>{t(open ? 'reply.record.hide' : 'reply.record.show')}</button>
    {!open ? null : <dialog ref={panel} className={modal.native+' '+css.recordBody} aria-label={t('reply.record.show')}
      onKeyDown={event => event.stopPropagation()}
      onClose={() => setOpen(false)} onClick={event => {
        if (event.target !== panel.current) return
        const bounds = event.currentTarget.getBoundingClientRect()
        if (event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom) panel.current?.close()
      }}>
      <header>
        <div><small>{t('topics.runDone')}</small><strong>{title || t('chat.expandRuns')}</strong></div>
        <button type="button" className={css.close} aria-label={t('reply.record.hide')} onClick={() => panel.current?.close()}>
          <IconCloseOutlineRegular size={18}/>
        </button>
      </header>
      <div className={css.contents}>
      <section className={css.timeline}>
        <ol>
          <li>{t('topics.runStart')} <time>{(run?.startedAt ?? snapshots[0]?.createdAt) ?
            new Date(run?.startedAt ?? snapshots[0]!.createdAt).toLocaleTimeString() : ''}</time></li>
          {actions.map((action, index) => <li key={index}>{action}</li>)}
          {output?.map(item => <li key={item.versionId}>{item.name} · v{item.versionNumber}</li>)}
          <li>{t('topics.runDone')} <time>{run?.endedAt ? new Date(run.endedAt).toLocaleTimeString() : ''}</time></li>
        </ol>
      </section>
      <div className={css.overview}>
      {run?.report?.summary ? <section><h4>{t('chat.summary')}</h4><p>{run.report.summary}</p></section> : null}
      {page?.body && first && page.id === first.versionId ? (
        <button type="button" className={css.paper} aria-label={first.name} onClick={() => {
          panel.current?.close()
          onOpenFile(first.fileId, first.versionId)
        }}><PagePreview body={page.body} name={first.name} /></button>
      ) : null}
      {!output?.length ? null : <section><h4>{t('topics.runOutput')}</h4>
        {output.map(item => <button key={item.versionId} type="button" className={css.toggle} onClick={() => {
          panel.current?.close()
          onOpenFile(item.fileId, item.versionId)
        }}>{item.name} · v{item.versionNumber}</button>)}
      </section>}
      {loading ? <p role="status">{t('context.loading')}</p> : data === null ? <p>{t('context.unavailable')} <button type="button" className={css.toggle} onClick={load}>{t('action.retry')}</button></p> : null}
      {files.length === 0 ? null : <section>
        <h4>{t('reply.record.files')}</h4>
        <ul>{files.map(file => <li key={`${file.fileId}:${file.versionId}`}>
          <button type="button" className={css.toggle} onClick={() => { panel.current?.close(); onOpenFile(file.fileId, file.versionId, file.sourceExtractionId) }}>{file.name}</button>
          {' · '}{t('library.version')} {file.versionNumber}
        </li>)}</ul>
      </section>}
      {memories.length === 0 ? null : <section>
        <h4>{t('reply.record.defaults')}</h4>
        <ul>{memories.map((row, index) => <li key={index}>{row.content}</li>)}</ul>
      </section>}
      {data != null && !run && !output?.length && snapshots.length === 0 && files.length === 0 && memories.length === 0 && actions.length === 0 ? <p>{t('reply.record.empty')}</p> : null}
      </div>
      </div>
    </dialog>}
  </div>
}
