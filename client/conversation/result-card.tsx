/** Result card bound to one execution's reported result. */

import { useState } from 'react'
import type { AthenaResultRef } from '@athena/contracts'
import type { AthenaKey } from '../locales.ts'
import css from './work-cards.module.css'

/** Result card inputs. */
export interface ResultCardProps {
  readonly t: (key: AthenaKey) => string
  readonly taskId: string
  /** Confirmed detail result, carrying the execution's report. */
  readonly result: AthenaResultRef
  readonly busy: boolean
  readonly cancelled?: boolean
  readonly compact?: boolean
  readonly embedded?: boolean
  readonly hasLinkedOutputs?: boolean
  readonly onConfirm: (taskId: string, executionId: string, accepted: boolean, note?: string) => void
}

/** Result summary with confirmation or a change request. */
export function ResultCard({ t, taskId, result, busy, cancelled = false, embedded = false, compact = false, hasLinkedOutputs = false, onConfirm }: ResultCardProps) {
  const [requesting, setRequesting] = useState(false)
  const [note, setNote] = useState('')
  const accepted = result.accepted
  const stateText = accepted === true
    ? t('work.result.accepted')
    : accepted === false ? t('work.result.changesRequested') : t(cancelled ? 'work.status.cancelled' : 'work.result.pending')

  return (
    <article className={embedded ? css.embedded : css.card}>
      {embedded ? null : <header className={css.head}>
        <span className={css.title}>{t(compact ? 'work.drawer.results' : 'work.result.summary')}</span>
        <span className={css.badge}>{stateText}</span>
      </header>}
      {compact ? null : <p className={css.summary}>{result.report.summary}</p>}
      {hasLinkedOutputs || result.report.outputs === undefined || result.report.outputs.length === 0 ? null : (
        <ul className={css.outputs}>
          {result.report.outputs.map(output => <li key={output}>{output}</li>)}
        </ul>
      )}
      {accepted === undefined && !cancelled ? (
        requesting ? (
          <div className={css.actions}>
            <textarea
              className={css.note}
              rows={2}
              value={note}
              placeholder={t('work.result.notePlaceholder')}
              aria-label={t('work.result.notePlaceholder')}
              onChange={event => setNote(event.target.value)}
            />
            <button type="button" className={css.secondary} disabled={busy} onClick={() => setRequesting(false)}>
              {t('work.result.cancel')}
            </button>
            <button
              type="button"
              className={css.primary}
              disabled={busy || note.trim() === ''}
              onClick={() => onConfirm(taskId, result.executionId, false, note)}
            >
              {t('work.result.submitChanges')}
            </button>
          </div>
        ) : (
          <div className={css.actions}>
            <button type="button" className={css.secondary} disabled={busy} onClick={() => setRequesting(true)}>
              {t('work.result.requestChanges')}
            </button>
            <button type="button" className={css.primary} disabled={busy} onClick={() => onConfirm(taskId, result.executionId, true)}>
              {t('work.result.confirm')}
            </button>
          </div>
        )
      ) : null}
    </article>
  )
}
