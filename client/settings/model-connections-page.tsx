/** Athena provider list and model connection details. */
import { useEffect, useState, useSyncExternalStore } from 'react'
import type { SettingsPathOpView } from '@athena/platform/api-remotes/client'
import type { ModelCatalogModel } from '@athena/platform/api-session-controller/types'
import type { AthenaKey } from '../locales.ts'
import type { SharedConversation } from '../state/shared-conversation.ts'
import { useConversationView } from '../state/conversation/use-view.ts'
import type { ModelConnectionsStore, ProviderConnectionView } from '../state/model-connections.ts'
import { SettingsPane } from './panes.tsx'
import { CatalogCard } from './catalog-card.tsx'
import { AddProvider } from './add-provider.tsx'
import { StatusChip } from '../shell/status-chip.tsx'
import ui from '../theme/page.module.css'
import css from './model-connections-page.module.css'

/** @param props - provider, directory and conversation actions. @returns provider settings page. */
export function ModelConnectionsPage({ t, store, conversation, selectedProvider }: {
  readonly t: (key: AthenaKey) => string
  readonly store: ModelConnectionsStore
  readonly conversation: SharedConversation
  readonly selectedProvider?: string | undefined
}) {
  const state = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot)
  const [editTarget, setEditTarget] = useState<{ provider: string; request: number } | null>(null)
  const [actionError, setActionError] = useState<AthenaKey | null>(null)
  const [removing, setRemoving] = useState(false)
  const [adding, setAdding] = useState(false)
  const [selected, setSelected] = useState(selectedProvider)
  useEffect(() => { if (selectedProvider !== undefined) setSelected(selectedProvider) }, [selectedProvider])
  const providers = state.providers.filter(provider => provider.row.configured && (provider.state !== 'unconfigured' || provider.row.removable))
  const provider = providers.find(item => item.provider === selected) ?? providers.find(item => item.provider === state.current?.provider) ?? providers[0]
  const removeProvider = async (item: ProviderConnectionView): Promise<boolean> => {
    setRemoving(true)
    setActionError(null)
    try {
      const settings = store.settings.store.getSnapshot()
      const namespace = settings.namespaces.get(item.row.entry.settingsNs)
      const managedRef = store.deriveKeyRef(item.provider)
      const sharedCredential = state.providers.some(other => other.provider !== item.provider
        && (other.key?.ref === managedRef || other.row.apiKeyEnv === managedRef))
      if (item.key?.ref === managedRef && item.key.writable && !sharedCredential) {
        if (await store.operations.removeCredential(managedRef) !== undefined) {
          setActionError('connections.actionError')
          return false
        }
      }
      const ops: SettingsPathOpView[] = item.row.entry.settingsPath.length > 0
        ? [{ op: 'unset', path: [...item.row.entry.settingsPath] }]
        : Object.keys(namespace?.user ?? {}).map(key => ({ op: 'unset' as const, path: [key] }))
      if (ops.length > 0) {
        const result = await store.operations.writeSettings(item.row.entry.settingsNs, ops, namespace?.revision)
        if (result.kind !== 'written') {
          setActionError(result.kind === 'conflict' ? 'connections.conflict' : 'connections.actionError')
          return false
        }
      }
      await store.refresh()
      return true
    } catch (_error) {
      setActionError('connections.actionError')
      return false
    } finally { setRemoving(false) }
  }
  return <div className={`${ui.page} ${ui.wide}`}>
    {adding ? <AddProvider t={t} store={store} onClose={() => setAdding(false)}
      onAdded={(provider) => { setSelected(provider); setAdding(false) }} /> : null}
    <header className={ui.heading}>
      <div><h1>{t('settings.models')}</h1><p>{t('prefs.modelsHint')}</p></div>
      <button type="button" className={ui.primary} onClick={() => setAdding(true)}>{t('connections.add')}</button>
    </header>
    {state.catalog && state.current && (state.current.provider !== state.catalog.default.provider || state.current.model !== state.catalog.default.model) &&
      <div className={css.summary}>
        <span>{t('prefs.activeModel')}<strong>{state.current.provider} / {state.current.model}</strong></span>
        <span>{t('prefs.defaultModel')}<strong>{state.catalog.default.provider} / {state.catalog.default.model}</strong></span>
      </div>}
    {actionError === null ? null : <p className={ui.error} role="alert">{t(actionError)}</p>}
    {state.status === 'error' ? <p className={ui.error} role="alert">{t('connections.loadError')}
      <button type="button" onClick={() => { void store.refresh() }}>{t('connections.retry')}</button></p> : null}
    {state.status === 'loading' && providers.length === 0 ? <p>{t('connections.loading')}</p> : null}
    <div className={ui.catalog}>
      <SettingsPane t={t} title={t('prefs.connected')} count={providers.length} label={t('connections.providers')}>
        {providers.map(item => <CatalogCard key={item.provider} t={t} title={item.row.entry.displayName}
          selected={provider?.provider === item.provider} busy={removing}
          onSelect={() => setSelected(item.provider)}
          onEdit={() => { setSelected(item.provider); setEditTarget(previous => ({ provider: item.provider, request: (previous?.request ?? 0) + 1 })) }}
          onDelete={() => removeProvider(item)}>
          {state.catalog?.default.provider === item.provider ? <small>{t('connections.default')}</small> : null}
          <ProviderStatus t={t} provider={item} />
        </CatalogCard>)}
      </SettingsPane>
      {provider === undefined ? <div className={ui.detail}>{t('connections.empty')}</div>
        : <ProviderDetails key={provider.provider} t={t} store={store} provider={provider} conversation={conversation} editRequest={editTarget?.provider === provider.provider ? editTarget.request : 0} />}
    </div>
  </div>
}

/** @param props - localized provider state. @returns shared status chip. */
export function ProviderStatus({ t, provider }: {
  readonly t: (key: AthenaKey) => string
  readonly provider: ProviderConnectionView
}) {
  const tone = provider.state === 'available' ? 'ok'
    : provider.state === 'failed' ? 'danger' : provider.state === 'unconfigured' ? 'warning' : 'neutral'
  return <StatusChip tone={tone}>{t(`connections.${provider.reason ?? provider.state}`)}</StatusChip>
}

/** Format the check age using the page's active dictionary. */
function checkedAge(t: (key: AthenaKey) => string, checkedAt: string): string {
  const minutes = Math.max(0, Math.floor((Date.now() - Date.parse(checkedAt)) / 60000))
  if (minutes === 0) return t('connections.justNow')
  if (minutes < 60) return t('connections.minutesAgo').replace('{n}', String(minutes))
  if (minutes < 1440) return t('connections.hoursAgo').replace('{n}', String(Math.floor(minutes / 60)))
  return t('connections.daysAgo').replace('{n}', String(Math.floor(minutes / 1440)))
}

/** Stage the choice locally. DSH applies it to the session and saves the default on explicit submission. */
function ModelChoice({ t, model, current, isDefault, effort, defaultEffort, disabled, apply }: {
  t: (key: AthenaKey) => string
  model: ModelCatalogModel
  current: boolean
  isDefault: boolean
  effort: string | undefined
  defaultEffort: string | undefined
  disabled: boolean
  apply: (effort: string | undefined) => void
}) {
  const options = model.reasoning?.efforts ?? []
  const [draft, setDraft] = useState(effort)
  const selected = options.some(option => option.id === draft) ? draft : effort
  const canChoose = current && options.length > 1 && options.some(option => option.id === effort)
  const unchanged = isDefault && current && selected === effort && selected === defaultEffort
  return <div className={css.model}>
    <span className={css.wrap}>{model.name || model.id}{model.name === model.id ? null : <small>{model.id}</small>}</span>
    <div className={css.tags}>{isDefault && <small>{t('connections.default')}</small>}
      {current && <small>{t('connections.current')}</small>}</div>
    {canChoose && <label className={css.effort}>{t('connections.effort')}
      <select value={selected} disabled={disabled} onChange={event => setDraft(event.currentTarget.value)}>
        {options.map(({ id, name }) => <option key={id} value={id}>
          {id === 'off' || id === 'low' || id === 'medium' || id === 'high' || id === 'max'
            ? t(`connections.effort.${id}`) : name}
        </option>)}
      </select>
    </label>}
    <button type="button" disabled={disabled || unchanged} onClick={() => apply(selected)}>{t('connections.setDefault')}</button>
    {canChoose && <small className={css.scope}>{t('connections.effortScope')}</small>}
  </div>
}

function ProviderDetails({ t, store, provider, conversation, editRequest }: {
  t: (key: AthenaKey) => string
  store: ModelConnectionsStore
  provider: ProviderConnectionView
  conversation: SharedConversation
  editRequest: number
}) {
  const settings = useSyncExternalStore(store.settings.store.subscribe, store.settings.store.getSnapshot)
  const state = useSyncExternalStore(store.subscribe, store.getSnapshot)
  const conversationState = useConversationView(conversation)
  const namespace = settings.namespaces.get(provider.row.entry.settingsNs)
  const value = namespace === undefined ? undefined : store.schema.getPath(namespace.value, provider.row.entry.settingsPath)
  const baseURL = typeof value === 'object' && value !== null && 'baseURL' in value && typeof value.baseURL === 'string'
    ? value.baseURL : provider.row.entry.defaultBaseURL ?? ''
  const [editing, setEditing] = useState(false)
  const [filter, setFilter] = useState('')
  const models = provider.models.filter(model => `${model.name} ${model.id}`.toLowerCase().includes(filter.trim().toLowerCase()))
  const [endpointDraft, setEndpointDraft] = useState(baseURL)
  const [draft, setDraft] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<AthenaKey | null>(null)
  useEffect(() => {
    if (editRequest === 0) return
    setEditing(true)
    setEndpointDraft(baseURL)
    setDraft('')
    setError(null)
  }, [editRequest])
  const writable = settings.writable
  const save = async (): Promise<void> => {
    if (draft.trim() !== '' && store.apiKeyFailure(draft) !== undefined) {
      setError('connections.keyInvalid'); return
    }
    if (!/^https?:\/\/[^\s]+$/.test(endpointDraft.trim())) {
      setError('connections.addressInvalid'); return
    }
    setBusy(true); setError(null)
    try {
      const ref = provider.row.apiKeyEnv ?? store.deriveKeyRef(provider.provider)
      const ops: SettingsPathOpView[] = [{ op: 'set', path: [...provider.row.entry.settingsPath, 'baseURL'], value: endpointDraft.trim() }]
      if (draft.trim() !== '' && provider.row.apiKeyEnv === undefined) ops.push({ op: 'set', path: [...provider.row.entry.settingsPath, 'apiKeyEnv'], value: ref })
      if (ops.length > 0) {
        const result = await store.operations.writeSettings(provider.row.entry.settingsNs, ops, namespace?.revision)
        if (result.kind !== 'written') {
          setError(result.kind === 'conflict' ? 'connections.conflict' : 'connections.actionError'); return
        }
      }
      if (draft.trim() !== '' && await store.operations.storeCredential(ref, draft.trim()) !== undefined) {
        setError('connections.actionError'); return
      }
      setDraft(''); setEditing(false)
      await store.refresh()
      await store.check(provider.provider)
    } catch (_error) {
      setError('connections.actionError')
    } finally { setBusy(false) }
  }
  return <section className={ui.detail}>
    <header className={ui.row}><h2>{provider.row.entry.displayName}</h2><ProviderStatus t={t} provider={provider} /></header>
    {!editing && <div className={css.connection}>
    <div className={ui.row}><h3>{t('prefs.details')}</h3>
      <button type="button" disabled={!writable || busy} onClick={() => {
        setEndpointDraft(baseURL); setDraft(''); setError(null); setEditing(true)
      }}>{t('prefs.edit')}</button>
    </div>
    <div className={css.field}><span>{t('connections.key')}</span><code>{provider.key?.masked ?? t('connections.missing-key')}</code>
      {provider.key?.writable === false ? <small>{t('connections.envKey')}</small> : null}
    </div>
    <div className={css.field}><span>{t('connections.endpoint')}</span><span className={css.wrap}>{baseURL}</span></div>
    </div>}
    {!editing ? null : <form className={css.editor} onSubmit={event => { event.preventDefault(); void save() }}>
      <label>{t('connections.endpoint')}<input autoFocus type="url" value={endpointDraft} disabled={busy || !writable} onChange={event => setEndpointDraft(event.target.value)} /></label>
      <label>{t('connections.key')}<input type="password" autoComplete="off" value={draft} placeholder={provider.key?.masked ?? ''}
        disabled={busy || !writable || provider.key?.writable === false} onChange={event => setDraft(event.target.value)} /></label>
      {provider.key?.writable === false && <small>{t('connections.envKey')}</small>}
      <div className={ui.actions}><button type="submit" className={ui.primary} disabled={busy || !writable}>{t(busy ? 'connections.saving' : 'connections.save')}</button>
        <button type="button" disabled={busy} onClick={() => { setEditing(false); setDraft(''); setError(null) }}>{t('connections.cancel')}</button></div>
    </form>}
    {error === null ? null : <p className={ui.error} role="alert">{t(error)}</p>}
    <div className={css.check}><span>{t('connections.checkedAt')}
      <small title={provider.checkedAt === undefined ? undefined : new Date(provider.checkedAt).toLocaleString()}>
        {provider.checkedAt === undefined ? t('connections.neverChecked') : checkedAge(t, provider.checkedAt)}</small>
    </span><button type="button" disabled={busy || editing || provider.state === 'checking'}
      onClick={() => { void store.check(provider.provider) }}>{t(provider.state === 'checking'
        ? 'connections.checking' : 'connections.check')}</button></div>
    <section className={css.models}><h3>{t('connections.models')} · {provider.models.length}</h3>
      {(provider.models.length > 4 || filter) && <input className={css.filter} type="search" aria-label={t('prefs.providerFilter')} placeholder={t('prefs.providerFilter')} value={filter} onChange={event => setFilter(event.target.value)} />}
      {models.length === 0 ? <p>{t(provider.models.length ? 'prefs.noResults' : 'connections.noModels')}</p> : models.map((model) => {
        const isDefault = state.catalog?.default.provider === provider.provider && state.catalog.default.model === model.id
        const current = state.current?.provider === provider.provider && state.current.model === model.id
        const defaultEffort = (isDefault ? state.catalog?.default.reasoningEffort : undefined) ?? model.reasoning?.defaultEffort
        const effort = current ? state.current?.reasoningEffort ?? model.reasoning?.defaultEffort : defaultEffort
        return <ModelChoice key={JSON.stringify([conversationState.sessionId, model.id, current, effort])}
          t={t} model={model} isDefault={isDefault} current={current} effort={effort} defaultEffort={defaultEffort}
          disabled={busy || editing || conversationState.sessionId === null || conversationState.running || conversationState.sending}
          apply={reasoningEffort => {
            setBusy(true)
            void conversation.selectModel({ provider: provider.provider, model: model.id,
              ...(reasoningEffort === undefined ? {} : { reasoningEffort }) })
              .then(() => store.refresh()).finally(() => setBusy(false))
          }} />
      })}
      {conversationState.modelError ? <p className={ui.error} role="alert">{t('connections.actionError')}</p> : null}
    </section>

  </section>
}
