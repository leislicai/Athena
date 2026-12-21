/** Manage tool connections through the existing DSH source services. */
import { useId, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useModalLayer } from '@athena/platform/client-ui-primitives'
import type { AthenaToolConnectionConfig } from '@athena/contracts'
import type { AthenaKey } from '../locales.ts'
import type { AssistantState, AssistantStore } from '../state/assistants.ts'
import { ConfirmDialog } from '../theme/confirm-dialog.tsx'
import ui from '../theme/page.module.css'
import modal from '../theme/modal.module.css'
import css from './capabilities-page.module.css'

const empty: AthenaToolConnectionConfig = { name: '', transport: 'streamable-http', url: '', command: '', args: [], cwd: '', env: {}, headers: {}, enabled: true }
type Translate = (key: AthenaKey) => string
const statusKeys: Readonly<Record<string, AthenaKey>> = {
  connected: 'sources.connected', connecting: 'sources.connecting', reconnecting: 'sources.reconnecting',
  'waiting-credentials': 'sources.credentials', failed: 'sources.error', disabled: 'sources.disabled', closed: 'sources.closed',
}

function stringRecord(text: string): Record<string, string> {
  const value: unknown = JSON.parse(text)
  if (value === null || typeof value !== 'object' || Array.isArray(value) ||
    Object.values(value).some(item => typeof item !== 'string')) throw new Error('invalid')
  return value as Record<string, string>
}

function readConnections(text: string): AthenaToolConnectionConfig[] {
  const { mcpServers } = JSON.parse(text) as { mcpServers?: Record<string, Record<string, unknown>> }
  if (!mcpServers || typeof mcpServers !== 'object' || Array.isArray(mcpServers) || !Object.keys(mcpServers).length) throw new Error('invalid')
  return Object.entries(mcpServers).map(([name, value]) => ({
    ...empty, name, transport: typeof value.url === 'string' ? 'streamable-http' : 'stdio',
    url: typeof value.url === 'string' ? value.url : '', command: typeof value.command === 'string' ? value.command : '',
    args: Array.isArray(value.args) ? value.args.map(String) : [], cwd: typeof value.cwd === 'string' ? value.cwd : '',
    env: (value.env ?? {}) as Record<string, string>, headers: (value.headers ?? {}) as Record<string, string>, enabled: value.disabled !== true,
  }))
}

/** Discovery and save share one draft. Editing the connection invalidates discovery. */
export function ToolSources({ t, state, store, close }: {
  t: Translate; state: AssistantState; store: AssistantStore; close: () => void
}) {
  const dialog = useRef<HTMLElement>(null)
  const done = useRef<HTMLButtonElement>(null)
  const form = useId()
  const [mode, setMode] = useState<'mcp' | 'plugin'>('mcp')
  const [draft, setDraft] = useState(empty)
  const [original, setOriginal] = useState<string>()
  const [env, setEnv] = useState('{}')
  const [headers, setHeaders] = useState('{}')
  const [spec, setSpec] = useState('')
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')
  const [pending, setPending] = useState(false)
  const [preview, setPreview] = useState<readonly string[] | null>(null)
  const [pendingDelete, setPendingDelete] = useState<{ name: string; revision: number }>()
  const [imports, setImports] = useState<readonly AthenaToolConnectionConfig[]>([])
  const busy = state.busy || pending
  const canSave = !busy && (original !== undefined || preview !== null)
  const changed = pendingDelete && pendingDelete.revision !== state.toolSources?.revision
  const dismiss = () => { if (!busy) close() }
  useModalLayer(dialog, true, dismiss)

  function clearNotice() { setNotice(''); setError('') }
  function invalidate() { setPreview(null); clearNotice() }
  function edit(value: AthenaToolConnectionConfig, name?: string) {
    setDraft(value)
    setOriginal(name)
    setEnv(JSON.stringify(value.env, null, 2))
    setHeaders(JSON.stringify(value.headers, null, 2))
    invalidate()
  }
  function change(value: Partial<AthenaToolConnectionConfig>) {
    setDraft({ ...draft, ...value })
    invalidate()
  }
  async function read(file: File) {
    setPending(true)
    invalidate()
    try {
      const values = readConnections(await file.text())
      setImports(values)
      edit(values[0]!)
    } catch { setError(t('sources.badFile')) }
    finally { setPending(false) }
  }
  async function action(save: boolean) {
    if (busy || (save && !canSave)) return
    clearNotice()
    let config: AthenaToolConnectionConfig
    try { config = { ...draft, env: stringRecord(env), headers: stringRecord(headers) } }
    catch { setError(t('sources.invalid')); return }
    setPending(true)
    try {
      if (save) {
        if (await store.saveToolConnection({ config, ...(original === undefined ? {} : { originalName: original }),
          ...(state.toolSources === null ? {} : { expectedRevision: state.toolSources.revision }) })) {
          setOriginal(config.name)
          setNotice(t('sources.saved'))
        }
      } else {
        const result = await store.previewToolConnection(config)
        setPreview(result?.connected ? result.toolNames : null)
        if (result?.connected) setNotice(t('sources.found').replace('{count}', String(result.toolNames.length)))
        else if (result) setError(result.message || t('sources.failed'))
      }
    } catch { setError(t('action.failed')) }
    finally { setPending(false) }
  }
  const warning = state.toolSourceError || error
  return createPortal(<div className={ui.backdrop}>
    <section className={[ui.dialog, modal.frame, css.sourceDialog].join(' ')} ref={dialog}
      role="dialog" aria-modal="true" aria-label={t('prefs.sources')} aria-busy={busy}>
      <header className={modal.header}>
        <h2>{t('prefs.sources')}</h2>
        <button ref={done} data-modal-autofocus aria-disabled={busy} type="button" onClick={dismiss}>{t('sources.done')}</button>
      </header>
      <nav className={ui.tabs+' '+css.sourceTabs}>
        {(['mcp', 'plugin'] as const).map(tab=><button key={tab} type="button" disabled={busy} aria-pressed={mode===tab}
          onClick={() => { clearNotice(); setMode(tab) }}>{t(tab==='mcp'?'sources.mcp':'sources.plugins')}</button>)}
      </nav>
      <div className={modal.body} key={mode}>
        {mode === 'mcp' ? <div className={ui.split+' '+css.sourceGrid}>
          <aside className={ui.index}>
            <button type="button" disabled={busy} onClick={() => { setImports([]); edit(empty) }}>＋ {t('sources.new')}</button>
            {state.toolSources?.connections.map(item => {
              const status = statusKeys[item.state]
              return <div key={item.name}>
                <button type="button" disabled={busy || !item.config} aria-pressed={original === item.name}
                  onClick={() => { if (item.config) { setImports([]); edit(item.config, item.name) } }}>
                  <strong>{item.name}</strong><small>{status ? t(status) : item.state}</small>
                </button>
                {item.message && <small>{item.message}</small>}
                <div className={ui.actions}>
                  <button type="button" disabled={busy} onClick={() => { clearNotice(); void store.reconnectToolSource(item.name) }}>{t('sources.reconnect')}</button>
                  <button type="button" className={css.removeSource} disabled={busy} onClick={() => {
                    if (state.toolSources) setPendingDelete({ name: item.name, revision: state.toolSources.revision })
                  }}>{t('sources.remove')}</button>
                </div>
              </div>
            })}
          </aside>
          <form id={form} onSubmit={event => { event.preventDefault(); event.stopPropagation(); void action(true) }}>
            <fieldset className={css.sourceForm} disabled={busy}>
              <p className={css.hint}>{t('sources.hint')}</p>
              <label className={css.field}>{t('sources.import')}<input type="file" accept=".json,application/json" onChange={event => {
                const file = event.target.files?.[0]
                event.target.value = ''
                if (file) void read(file)
              }} /></label>
              {imports.length > 1 && <label className={css.field}>{t('sources.select')}
                <select value={draft.name} onChange={event => {
                  const value = imports.find(item => item.name === event.target.value)
                  if (value) edit(value)
                }}>{imports.map(item => <option key={item.name}>{item.name}</option>)}</select>
              </label>}
              <label className={css.field}>{t('sources.name')}<input value={draft.name} disabled={original !== undefined}
                onChange={event => change({ name: event.target.value })} placeholder="office-tools" required /></label>
              <label className={css.field}>{t('sources.transport')}
                <select value={draft.transport} onChange={event => change({ transport: event.target.value as AthenaToolConnectionConfig['transport'] })}>
                  <option value="streamable-http">{t('sources.remote')}</option><option value="stdio">{t('sources.local')}</option>
                </select>
              </label>
              {draft.transport === 'streamable-http' ? <label className={css.field}>{t('sources.url')}
                <input value={draft.url} onChange={event => change({ url: event.target.value })} placeholder="https://example.com/mcp" required />
              </label> : <>
                <label className={css.field}>{t('sources.command')}<input value={draft.command} onChange={event => change({ command: event.target.value })} placeholder={t('sources.commandHint')} required /></label>
                <label className={css.field}>{t('sources.args')}<textarea rows={3} value={draft.args.join('\n')} onChange={event => change({ args: event.target.value.split('\n').filter(Boolean) })} /></label>
                <label className={css.field}>{t('sources.cwd')}<input value={draft.cwd} onChange={event => change({ cwd: event.target.value })} /></label>
              </>}
              <details className={css.advanced} key={original ?? 'new'}>
                <summary>{t('sources.advanced')}</summary>
                <label className={css.field}>{t('sources.env')}<textarea rows={2} value={env} onChange={event => { setEnv(event.target.value); invalidate() }} /></label>
                <label className={css.field}>{t('sources.headers')}<textarea rows={2} value={headers} onChange={event => { setHeaders(event.target.value); invalidate() }} /></label>
              </details>
              <label><input type="checkbox" checked={draft.enabled} onChange={event => change({ enabled: event.target.checked })} /> {t('sources.enable')}</label>
              {preview && <div className={css.preview}><strong>{t('sources.list')}</strong>{preview.map(name => <p key={name}>{name}</p>)}</div>}
            </fieldset>
          </form>
        </div> : <div className={css.sourceForm}>
          <p>{t('sources.pluginHint')}</p>
          <label className={css.field}>{t('sources.package')}<input value={spec} disabled={busy}
            onChange={event => { setSpec(event.target.value); clearNotice() }} placeholder={t('sources.path')} /></label>
          {state.toolSources?.plugins.map(plugin => <p key={plugin.name}>{plugin.name} · {t(plugin.enabled ? 'sources.enabled' : 'sources.disabled')}</p>)}
        </div>}
      </div>
      {warning ? <p role="alert" className={modal.error}>{warning}</p> :
        notice && <p role="status" className={css.sourceNotice}>{notice}</p>}
      <footer className={modal.footer}>
        {mode === 'mcp' ? <>
          <button type="button" disabled={busy} onClick={() => void action(false)}>{t('sources.discover')}</button>
          <button type="submit" form={form} className={modal.primary} disabled={!canSave}>{t('sources.save')}</button>
        </> : <button type="button" className={modal.primary} disabled={busy || !spec.trim()} onClick={() => {
          clearNotice()
          void store.installToolPlugin(spec).then(message => { if (message !== null) setNotice(message) })
        }}>{t('sources.install')}</button>}
      </footer>
    </section>
    {pendingDelete && <ConfirmDialog t={t} title={t('sources.confirm')} target={pendingDelete.name}
      cancel={t('catalog.cancel')} confirm={t('sources.remove')} onClose={() => setPendingDelete(undefined)}
      disabled={busy || !!changed} onConfirm={async () => {
        const ok = await store.removeToolConnection(pendingDelete.name)
        if (ok) {
          if (original === pendingDelete.name) edit(empty)
          done.current?.focus({ preventScroll: true })
        }
        return ok
      }}>
      <p>{t('sources.impact')}</p>
      {changed && <p role="alert">{t('sources.changed')}</p>}
    </ConfirmDialog>}
  </div>, document.body)
}
