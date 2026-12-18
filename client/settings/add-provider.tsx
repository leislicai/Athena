/** Add catalog or custom model providers through DSH settings operations. */
import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { createPortal } from 'react-dom'
import type { JsonValue } from '@athena/platform/util-values'
import type { LlmDiscoveredModel } from '@athena/platform/api-remotes/client'
import type { AthenaKey } from '../locales.ts'
import type { ModelConnectionsStore } from '../state/model-connections.ts'
import ui from '../theme/page.module.css'
import css from './model-connections-page.module.css'

/** @param props - provider store and completion handlers. @returns add-provider dialog. */
export function AddProvider({ t, store, onClose, onAdded }: {
  readonly t: (key: AthenaKey) => string
  readonly store: ModelConnectionsStore
  readonly onClose: () => void
  readonly onAdded: (provider: string) => void
}) {
  const settings = useSyncExternalStore(store.settings.store.subscribe, store.settings.store.getSnapshot)
  const dialog = useRef<HTMLDivElement>(null)
  const [mode, setMode] = useState<'catalog' | 'custom'>('catalog')
  const [search, setSearch] = useState('')
  const [chosen, setChosen] = useState('')
  const [name, setName] = useState('')
  const [route, setRoute] = useState('')
  const [endpoint, setEndpoint] = useState('')
  const namespace = settings.namespaces.get('llm-pi-ai')
  const protocols = store.protocolChoices()
  const [protocol, setProtocol] = useState(protocols[0] ?? '')
  const [key, setKey] = useState('')
  const [candidates, setCandidates] = useState<readonly LlmDiscoveredModel[]>([])
  const [selected, setSelected] = useState<readonly string[]>([])
  const [busy, setBusy] = useState(false)
  const [discovering, setDiscovering] = useState(false)
  const [error, setError] = useState<AthenaKey | null>(null)
  const [committed, setCommitted] = useState<string | null>(null)
  const catalog = settings.rows.filter(row => row.entry.provider !== 'deepseek-account'
    && (!row.configured || !(row.credential?.configured || row.derivedCredential?.configured))
    && row.entry.displayName.toLowerCase().includes(search.toLowerCase()))
  const row = catalog.find(item => item.entry.provider === chosen)
  useEffect(() => {
    const previous = document.activeElement
    dialog.current?.focus()
    return () => { if (previous instanceof HTMLElement) previous.focus() }
  }, [])

  const discover = async (): Promise<void> => {
    if (!/^https?:\/\/[^\s]+$/.test(endpoint.trim())) { setError('connections.addressInvalid'); return }
    if (store.apiKeyFailure(key) !== undefined) { setError('connections.keyInvalid'); return }
    setDiscovering(true); setError(null)
    try {
      const response = await store.operations.discoverModels('llm-pi-ai', {
        baseURL: endpoint.trim(), api: protocol, ...key.trim() === '' ? {} : { apiKey: key.trim() },
      })
      if (response.kind !== 'found' || response.models.length === 0) {
        setError('connections.discoverFailed'); return
      }
      setCandidates(response.models); setSelected(response.models.map(model => model.id))
    } catch (_error) { setError('connections.discoverFailed') } finally { setDiscovering(false) }
  }

  const save = async (): Promise<void> => {
    if (key.trim() === '' || store.apiKeyFailure(key) !== undefined) { setError('connections.keyInvalid'); return }
    if (mode === 'catalog' && row === undefined && committed === null) { setError('connections.required'); return }
    if (mode === 'custom' && (!/^[a-z][a-z0-9-]*$/.test(route) || name.trim() === ''
      || !/^https?:\/\/[^\s]+$/.test(endpoint.trim()) || selected.length === 0 || !protocols.includes(protocol)
      || (committed === null && settings.rows.some(item => item.entry.provider === route)))) {
      setError('connections.required'); return
    }
    setBusy(true); setError(null)
    const provider = committed ?? (mode === 'catalog' ? chosen : route)
    const ref = mode === 'catalog' ? row?.apiKeyEnv ?? store.deriveKeyRef(provider) : store.deriveKeyRef(provider)
    try {
      if (committed === null) {
        const ns = mode === 'catalog' ? row?.entry.settingsNs ?? 'llm-pi-ai' : 'llm-pi-ai'
        const view = settings.namespaces.get(ns)
        const profile: JsonValue = mode === 'catalog' ? null : {
          displayName: name.trim(), api: protocol, baseURL: endpoint.trim(), apiKeyEnv: ref,
          models: candidates.filter(model => selected.includes(model.id)).map(model => ({
            id: model.id, ...model.name === undefined ? {} : { name: model.name },
            ...model.contextWindow === undefined ? {} : { contextWindow: model.contextWindow },
            ...model.maxTokens === undefined ? {} : { maxTokens: model.maxTokens },
            ...model.inputModalities === undefined ? {} : { input: [...model.inputModalities] },
          })),
        }
        const result = await store.operations.writeSettings(ns, mode === 'catalog'
          ? [{ op: 'set', path: [...row?.entry.settingsPath ?? [], 'apiKeyEnv'], value: ref }]
          : [{ op: 'set', path: ['providers', provider], value: profile }], view?.revision)
        if (result.kind !== 'written') {
          setError(result.kind === 'conflict' ? 'connections.conflict' : 'connections.actionError'); return
        }
        setCommitted(provider)
      }
      if (await store.operations.storeCredential(ref, key.trim()) !== undefined) { setError('connections.actionError'); return }
      setKey('')
      await store.refresh()
      onAdded(provider)
      await store.check(provider)
    } catch (_error) { setError('connections.actionError') } finally { setBusy(false) }
  }

  return createPortal(<div className={ui.backdrop} onMouseDown={(event) => {
    if (event.target === event.currentTarget && !busy) onClose()
  }}>
    <div ref={dialog} className={`${ui.dialog} ${css.dialog}`} role="dialog" aria-modal="true" aria-labelledby="add-provider-title"
      tabIndex={-1} onKeyDown={(event) => {
        if (event.key === 'Escape' && !busy) { event.stopPropagation(); onClose() }
        if (event.key === 'Tab') {
          const fields = dialog.current?.querySelectorAll<HTMLElement>('button:not(:disabled),input:not(:disabled),select:not(:disabled)')
          const first = fields?.[0]
          const last = fields?.[fields.length - 1]
          if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus() }
          else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus() }
        }
      }}>
      <h2 id="add-provider-title">{t('connections.add')}</h2>
      <div className={ui.tabs}>
        <button type="button" disabled={busy || committed !== null} aria-pressed={mode === 'catalog'}
          onClick={() => { setMode('catalog'); setError(null) }}>{t('connections.catalog')}</button>
        <button type="button" disabled={busy || committed !== null || namespace === undefined} aria-pressed={mode === 'custom'}
          onClick={() => { setMode('custom'); setError(null) }}>{t('connections.custom')}</button>
      </div>
      <form onSubmit={(event) => { event.preventDefault(); void save() }}>
        <h3>{t('prefs.identity')}</h3>
        {mode === 'catalog' ? <>
          <label>{t('connections.search')}<input value={search} disabled={busy || committed !== null}
            onChange={event => setSearch(event.target.value)} /></label>
          <label>{t('connections.providers')}<select value={chosen} disabled={busy || committed !== null}
            onChange={event => setChosen(event.target.value)}>
            <option value="">{t('connections.catalog')}</option>
            {catalog.map(item => <option key={item.entry.provider} value={item.entry.provider}>{item.entry.displayName}</option>)}
          </select></label>
          {catalog.length === 0 ? <p>{t('connections.noCandidates')}</p> : null}
        </> : <>
          <label>{t('connections.name')}<input value={name} disabled={busy || committed !== null}
            onChange={event => setName(event.target.value)} /></label>
          <label>{t('connections.route')}<input value={route} disabled={busy || committed !== null}
            onChange={event => setRoute(event.target.value)} /></label>
          <label>{t('connections.protocol')}<select value={protocol} disabled={busy || committed !== null}
            onChange={(event) => { setProtocol(event.target.value); setCandidates([]); setSelected([]) }}>
            {protocols.map(item => <option key={item} value={item}>{item}</option>)}</select></label>
          <label>{t('connections.endpoint')}<input type="url" value={endpoint} disabled={busy || committed !== null}
            onChange={(event) => { setEndpoint(event.target.value); setCandidates([]); setSelected([]) }} /></label>
        </>}
        <h3>{t('prefs.access')}</h3>
        <label>{t('connections.key')}<input type="password" autoComplete="off" value={key} disabled={busy || discovering}
          onChange={event => { setKey(event.target.value); if (!committed) { setCandidates([]); setSelected([]) } }} /></label>
        {mode === 'custom' ? <>
          <h3>{t('prefs.discovery')}</h3>
          <button type="button" disabled={busy || discovering || committed !== null} onClick={() => { void discover() }}>
            {t(discovering ? 'connections.discovering' : 'connections.discover')}</button>
          {candidates.length === 0 ? null : <fieldset className={css.candidates}><legend>{t('connections.chooseModels')}</legend>
            {candidates.map(model => <label className={css.choice} key={model.id}>
              <input type="checkbox" disabled={busy || committed !== null} checked={selected.includes(model.id)}
                onChange={event => setSelected(event.target.checked ? [...selected, model.id] : selected.filter(id => id !== model.id))} />
              {model.name ?? model.id}</label>)}</fieldset>}
        </> : null}
        {error === null ? null : <p className={ui.error} role="alert">{t(error)}</p>}
        <div className={`${ui.actions} ${css.footer}`}><button type="submit" className={ui.primary} disabled={busy || discovering || !settings.writable}>
          {t(busy ? 'connections.saving' : 'connections.save')}</button>
        <button type="button" disabled={busy} onClick={onClose}>{t('connections.cancel')}</button></div>
      </form>
    </div>
  </div>, document.body)
}
