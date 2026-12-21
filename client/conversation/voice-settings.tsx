import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { AthenaKey } from '../locales.ts'
import { voiceReady, type VoiceGateway, type VoicePreparation, type VoiceStatus } from './voice.ts'
import ui from '../theme/page.module.css'
import modal from '../theme/modal.module.css'
import css from './voice.module.css'

const languages: Record<string, AthenaKey> = {
  auto: 'voice.auto', zh: 'voice.zh', en: 'voice.en', yue: 'voice.yue', ja: 'voice.ja', ko: 'voice.ko',
}

function setupFailure(state: Extract<VoicePreparation, { phase: 'failed' }>): AthenaKey {
  switch (state.download?.reason) {
    case 'storage': return 'voice.storage'
    case 'integrity': return 'voice.integrity'
    case undefined: case 'unknown': return 'voice.setupFailed'
    default: return 'voice.network'
  }
}

/** Observing setup never starts a download, microphone, or transcription. */
export function VoiceSettings({ gateway, t, close, start }: {
  gateway: VoiceGateway
  t: (key: AthenaKey) => string
  close: () => void
  start: () => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const title = useId()
  const [attempt, retry] = useState(0)
  const [status, setStatus] = useState<VoiceStatus>()
  const [source, setSource] = useState('')
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<AthenaKey>()
  useLayoutEffect(() => {
    const node = dialog.current!
    node.showModal()
    return () => node.close()
  }, [])
  useEffect(() => {
    return gateway.observe(next => {
      setStatus(next)
      setError(current => !next ? 'voice.disconnected' : current === 'voice.disconnected' ? undefined : current)
    })
  }, [gateway, attempt])

  async function change(action: () => Promise<void>, failure: AthenaKey = 'voice.setupFailed') {
    if (pending) return
    setError(undefined)
    setPending(true)
    try { await action() }
    catch { setError(failure) }
    finally { setPending(false) }
  }

  const state = status?.preparation
  const ready = state && voiceReady(state)
  const preparing = state && ['checking', 'downloading', 'loading', 'cancelling'].includes(state.phase)
  return createPortal(<dialog ref={dialog} className={[ui.dialog, modal.native, modal.frame, css.setup].join(' ')}
    aria-labelledby={title} onCancel={event => { event.preventDefault(); close() }}
    onKeyDown={event => event.stopPropagation()}>
    <header className={modal.header}>
      <h2 id={title}>{t('voice.settings')}</h2>
      <button type="button" className={modal.close} aria-label={t('reply.close')} onClick={close}>×</button>
    </header>
    <div className={modal.body+' '+modal.fields}>
      <p>{gateway.local ? t('voice.local') : t('voice.remote').replace('{host}', window.location.host)}</p>
      {!status && !error && <p role="status">{t('voice.checking')}</p>}
      {status && state && <>
        {!ready && <p>{t('voice.install')}</p>}
        <label>{t('voice.language')}
          <select value={status.language} disabled={pending} onChange={event => {
            const language = event.currentTarget.value
            void change(() => gateway.configure(language), 'voice.saveFailed')
          }}>
            {status.languages.map(code => <option key={code} value={code}>
              {languages[code] ? t(languages[code]) : code}
            </option>)}
          </select>
        </label>
        {!ready && !preparing && status.sources.length > 0 && <label>{t('voice.source')}
          <select value={source} disabled={pending} onChange={event => setSource(event.currentTarget.value)}>
            <option value="">{t('voice.automatic')}</option>
            {status.sources.map(origin => <option value={origin} key={origin}>{origin.replace(/^https?:\/\//u, '')}</option>)}
          </select>
        </label>}
        {ready && <p className={css.ready} role="status">{t('voice.ready').replace('{n}', String(status.seconds))}</p>}
        {state.phase === 'downloading' && <div className={css.download}>
          <span>{t('voice.downloading')} {state.resource}</span>
          <progress aria-label={t('voice.downloading')} max={state.totalBytes} value={state.totalBytes ? state.completedBytes : undefined}/>
          <span>{(state.completedBytes / 1e6).toFixed(1)}
            {state.totalBytes ? ' / ' + (state.totalBytes / 1e6).toFixed(1) : ''} MB</span>
        </div>}
        {(state.phase === 'checking' || state.phase === 'loading' || state.phase === 'cancelling' || state.phase === 'cancelled') &&
          <p role="status">{t(`voice.${state.phase}`)}</p>}
        {preparing && state.phase !== 'cancelling' && <p>{t('voice.background')}</p>}
        {state.phase === 'failed' && !error && <p role="alert">{t(setupFailure(state))}</p>}
      </>}
      {error && <p role="alert">{t(error)}</p>}
    </div>
    <footer className={modal.footer}>
      <button type="button" onClick={close}>{t('reply.close')}</button>
      {!status && error && <button type="button" className={modal.primary} onClick={() => {
        setError(undefined)
        retry(value => value + 1)
      }}>{t('action.retry')}</button>}
      {status && state && (ready
        ? <button type="button" className={modal.primary} disabled={pending} onClick={start}>{t('voice.start')}</button>
        : preparing
          ? <button type="button" disabled={pending || state.phase === 'cancelling'}
              onClick={() => void change(() => gateway.cancelPreparation())}>{t('voice.cancelSetup')}</button>
          : <button type="button" className={modal.primary} disabled={pending}
              onClick={() => void change(() => gateway.prepare(source))}>
              {t(state.phase === 'failed' ? 'action.retry' : 'voice.prepare')}
            </button>)}
    </footer>
  </dialog>, document.body)
}
