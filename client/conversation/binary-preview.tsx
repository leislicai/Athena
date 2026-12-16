import { Component, Suspense, useEffect, useRef, useState, type ReactNode } from 'react'
import type { AthenaLibraryPreviewValue } from '@athena/contracts'
import type { AthenaKey } from '../locales.ts'
import DocumentView from '@athena/platform/document-view'
import css from './resource-reader.module.css'

export type PreviewLoader = (signal: AbortSignal) => Promise<AthenaLibraryPreviewValue>
type Props = { identity: string; fileName: string; load: PreviewLoader; t: (key: AthenaKey) => string }
type Payload = { data: Uint8Array; signal: AbortSignal; missingFonts: readonly string[] }

class PreviewBoundary extends Component<{ fallback: ReactNode; children: ReactNode }> {
  override state = { failed: false }
  static getDerivedStateFromError() { return { failed: true } }
  override render() { return this.state.failed ? this.props.fallback : this.props.children }
}

/** Retain bytes only in the open reader. An unrelated shell refresh must not restart conversion. */
export function BinaryPreview({ identity, fileName, load, t }: Props) {
  const [attempt, setAttempt] = useState(0)
  const [payload, setPayload] = useState<Payload | null>()
  const loader = useRef(load)
  useEffect(() => { loader.current = load }, [load])
  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    setPayload(undefined)
    void loader.current(signal).then(value => {
      if (!signal.aborted) setPayload({ ...value, signal })
    }, () => { if (!signal.aborted) setPayload(null) })
    return () => controller.abort()
  }, [identity, attempt])
  const loading = <div className={css.message} role="status">{t('library.readerLoading')}</div>
  const failed = <div className={css.message} role="alert">{t('library.previewFailed')}
    <button type="button" onClick={() => setAttempt(n => n + 1)}>{t('action.retry')}</button></div>
  if (payload === undefined) return loading
  if (payload === null) return failed
  return <PreviewBoundary key={attempt} fallback={failed}>
    {payload.missingFonts.length > 0 && <div role="note" className={css.notice} title={payload.missingFonts.join(', ')}>{t('library.previewFonts')}</div>}
    <div className={css.canvas}>
      <Suspense fallback={loading}>
        <DocumentView fileName={fileName} english={t('library.previewLocale') === 'en'} signal={payload.signal} data={payload.data} />
      </Suspense>
    </div>
  </PreviewBoundary>
}
