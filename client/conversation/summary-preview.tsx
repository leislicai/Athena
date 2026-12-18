import { useCallback, useEffect, useRef, useState } from 'react'
import type { AthenaSummaryReviewRequest, AthenaSummaryReviewValue } from '@athena/contracts'
import type { AthenaKey } from '../locales.ts'
import css from './summary-preview.module.css'

interface Props {
  t: (key: AthenaKey) => string
  request: (args: AthenaSummaryReviewRequest) => Promise<AthenaSummaryReviewValue>
  sessionId: string
  sideChatId: string
  busy: boolean
  latest: string
}

export function SummaryPreview({ t, request, sessionId, sideChatId, busy, latest }: Props) {
  const [row, show] = useState<AthenaSummaryReviewValue['preview']>()
  const [body, edit] = useState('')
  const [ids, select] = useState<string[]>([])
  const [error, fail] = useState(false)
  const [working, wait] = useState(false)
  const [expired, expire] = useState(false)
  const seq = useRef(0)
  const run = useCallback(async (args: Omit<AthenaSummaryReviewRequest, 'sessionId' | 'sideChatId'>) => {
    const turn = ++seq.current
    wait(true)
    try {
      const { preview } = await request({ sideChatId, sessionId, ...args })
      if (turn !== seq.current) return
      fail(false)
      show(preview)
      edit(preview?.body ?? '')
      select(preview?.versionIds ?? [])
      expire(!!preview && preview.expires <= Date.now())
    } catch {
      if (turn === seq.current && args.action !== 'read') fail(true)
    } finally {
      if (turn === seq.current) wait(false)
    }
  }, [request, sessionId, sideChatId])
  useEffect(() => {
    if (!busy) void run({ action: 'read' })
    return () => { ++seq.current }
  }, [run, latest, busy])
  useEffect(() => {
    if (row?.status !== 'draft') return
    const timer = setTimeout(() => expire(true), Math.max(0, row.expires - Date.now()))
    return () => clearTimeout(timer)
  }, [row])
  if (!row) return null
  const disabled = working || busy
  const stamp = { id: row.id, revision: row.revision, token: row.token }
  const dirty = body !== row.body || JSON.stringify(ids) !== JSON.stringify(row.versionIds)
  const missing = ids.some(id => !row.files.some(f => f.id === id))
  const version = (key: AthenaKey) => t(key).replace('{n}', String(row.revision))
  const pending = row.status === 'pending' || row.status === 'unknown'
  return <section className={css.preview} aria-busy={working}>
    <header><strong>{version('review.heading')}</strong>{row.textOnly && <span>{t('review.only')}</span>}</header>
    {error ? <>
      <p role="alert">{t('review.error')}</p>
      <button type="button" disabled={disabled} onClick={() => void run({ action: 'read' })}>{t('review.reload')}</button>
    </> : row.status === 'draft' ? <>
      <textarea aria-label={t('review.edit')} placeholder={t('review.body')} rows={4} maxLength={12000}
        value={body} disabled={disabled} onChange={e => edit(e.target.value)} />
      {!row.textOnly && row.files.length > 0 && <fieldset disabled={disabled}>
        <legend>{t('review.choose')}</legend>
        {row.files.map(file => <label key={file.id}>
          <input type="checkbox" checked={ids.includes(file.id)} onChange={e =>
            select(e.target.checked ? [...ids, file.id] : ids.filter(id => id !== file.id))} />
          {file.name} · v{file.version}
        </label>)}
      </fieldset>}
      {expired && <p role="status">{t('review.expired')}</p>}
      {missing && <p role="status">{t('review.missing')}</p>}
      <footer>
        <button type="button" disabled={disabled} onClick={() => void run({ action:'cancel', ...stamp })}>{t('review.cancel')}</button>
        {dirty || expired || missing ? <button type="button" className={css.primary} disabled={disabled || !body.trim()}
          onClick={() => void run({ action:'save', ...stamp, body, versionIds: ids.filter(id => row.files.some(f => f.id === id)) })}>
          {t('review.save')}</button> : <button type="button" className={css.primary} disabled={disabled}
          onClick={() => void run({ action:'send', ...stamp })}>{version('review.send')}</button>}
      </footer>
    </> : pending ? <>
      <p role="status">{t(row.stopRequested ? 'review.stopped' : 'review.unknown')}</p>
      <footer>
        {!row.stopRequested && <button type="button" disabled={disabled}
          onClick={() => void run({ action:'cancel', ...stamp })}>{t('review.stop')}</button>}
        <button type="button" disabled={disabled} onClick={() => void run({ action:'check', ...stamp })}>{t('review.check')}</button>
      </footer>
    </> : <p role="status">{t(row.status === 'cancelled' ? 'review.cancelled' : row.stopRequested ? 'review.late' : 'review.delivered')}</p>}
  </section>
}
