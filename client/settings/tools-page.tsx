/** Inspect atomic operations and maintain personal tool presentation. */
import { useEffect, useState } from 'react'
import type { AthenaAtomicTool, AthenaPersonalToolConfig } from '@athena/contracts'
import type { AthenaKey } from '../locales.ts'
import type { AssistantState, AssistantStore } from '../state/assistants.ts'
import { describeTool, toolLabel } from './capability-labels.ts'
import { SettingsPane } from './panes.tsx'
import { CatalogCard } from './catalog-card.tsx'
import { ToolSources } from './tool-sources.tsx'
import ui from '../theme/page.module.css'
import css from './capabilities-page.module.css'

/** @returns default operation directory and personal configuration workspace. */
export function ToolsPage({ t, store, state }: {
  readonly t: (key: AthenaKey) => string
  readonly store: AssistantStore
  readonly state: AssistantState
}) {
  const [origin, setOrigin] = useState<'default' | 'personal'>('default')
  const [tab, setTab] = useState<'description' | 'input' | 'output'>('description')
  const [search, setSearch] = useState('')
  const [selected, setSelected] = useState<string | null>(null)
  const [source, setSource] = useState('all')
  const [internal, setInternal] = useState(false)
  const [sourcesOpen, setSourcesOpen] = useState(false)
  const [draft, setDraft] = useState<AthenaPersonalToolConfig | null>(null)
  const connecting = state.toolSources?.connections.some(item => ['connecting', 'reconnecting'].includes(item.state)) ?? false
  useEffect(() => {
    if (!connecting) return
    const timer = setInterval(() => { void store.loadToolSources().then(() => store.loadTools()) }, 2000)
    return () => clearInterval(timer)
  }, [connecting, store])
  const tools = state.capabilities?.tools ?? state.options?.tools ?? []
  const isDefault = (tool: AthenaAtomicTool): boolean => tool.source === 'builtin' || tool.system || tool.source === undefined
  const label = (tool: AthenaAtomicTool): string => origin === 'personal' ? tool.personal?.name ?? toolLabel(t, tool.name) : toolLabel(t, tool.name)
  const original = (tool: AthenaAtomicTool): string => isDefault(tool) ? describeTool(t, tool.name, tool.description) : tool.description
  const description = (tool: AthenaAtomicTool): string => origin === 'personal' ? tool.personal?.description ?? original(tool) : original(tool)
  const matches = tools.filter(tool => (internal || !tool.system) && (source === 'all' || (tool.source ?? 'builtin') === source))
    .filter(tool => origin === 'default' ? isDefault(tool) : tool.personal !== undefined || !isDefault(tool))
    .filter(tool => `${label(tool)} ${tool.name} ${description(tool)}`.toLowerCase().includes(search.toLowerCase()))
  const current = tools.find(tool => tool.name === draft?.toolName) ?? matches.find(tool => tool.name === selected) ?? matches[0]
  const edit = (tool: AthenaAtomicTool): void => {
    setSelected(tool.name)
    setDraft({ toolName: tool.name, name: tool.personal?.name ?? toolLabel(t, tool.name), description: tool.personal?.description ?? original(tool) })
    setTab('description')
  }
  const switchOrigin = (value: 'default' | 'personal'): void => { setOrigin(value); setSource('all'); setSearch(''); setDraft(null); setSelected(null); setTab('description') }
  return <section className={`${ui.page} ${ui.wide}`}>
    <header className={ui.heading}><div><h1>{t('capabilities.tools')}</h1><p>{t('prefs.toolsHint')}</p></div>
      <div className={ui.actions}><button type="button" disabled={state.toolsLoading} onClick={() => { void Promise.all([store.loadTools(), store.loadToolSources()]) }}>{t('capabilities.retry')}</button>
        <button type="button" className={ui.primary} onClick={() => { setSourcesOpen(true); void store.loadToolSources() }}>{t('prefs.sources')}</button></div></header>
    {state.toolsError ? <p className={ui.error} role="alert">{t('capabilities.error')}</p> : null}
    {state.toolSourceError === null ? null : <p className={ui.error} role="alert">{state.toolSourceError}</p>}
    <div className={ui.catalog}>
      <SettingsPane t={t} title={t('settings.toolList')} count={matches.length}>
        <nav className={ui.tabs}><button type="button" aria-pressed={origin === 'default'} onClick={() => switchOrigin('default')}>{t('prefs.builtin')}</button><button type="button" aria-pressed={origin === 'personal'} onClick={() => switchOrigin('personal')}>{t('prefs.mine')}</button></nav>
        <input type="search" aria-label={t('capabilities.searchTools')} placeholder={t('capabilities.searchTools')} value={search} onChange={event => setSearch(event.target.value)} />
        <select aria-label="工具来源" value={source} onChange={event => setSource(event.target.value)}>
          <option value="all">全部来源</option>
          <option value="builtin">系统工具</option>
          {origin === 'personal' && <><option value="mcp">MCP 工具</option><option value="plugin">插件工具</option></>}
        </select>
        {origin === 'default' ? <label><input type="checkbox" checked={internal} onChange={event => setInternal(event.target.checked)} /> 显示应用内部能力</label> : null}
        {matches.length === 0 ? <p>{state.toolsLoading ? t('capabilities.loading') : search || source !== 'all' ? '没有找到匹配的工具。' : origin === 'personal' ? '还没有个人工具，可以接入工具或从内置工具复制。' : '还没有内置工具。'}</p> : null}
        {matches.map(tool => <CatalogCard key={tool.name} t={t} title={label(tool)} selected={current?.name === tool.name} busy={state.busy}
          onSelect={() => { setSelected(tool.name); setDraft(null); setTab('description') }}
          onCopy={tool.system || origin === 'personal' ? undefined : () => { switchOrigin('personal'); edit(tool) }}
          onEdit={origin === 'personal' ? () => edit(tool) : undefined}
          onDelete={origin === 'personal' && tool.personal !== undefined ? async () => {
            const done = await store.removePersonalTool(tool.name)
            if (done) { setSelected(null); setDraft(null) }
            return done
          } : undefined}>
          <span className={css.excerpt}>{description(tool)}</span><small>{sourceLabel(tool.source)}{tool.source === 'mcp' && tool.sourceLabel ? ` · ${tool.sourceLabel}` : ''} · {tool.available === false ? '等待连接' : t(tool.system ? 'capabilities.system' : tool.enabled ? 'capabilities.enabled' : 'capabilities.disabled')}</small>
        </CatalogCard>)}
      </SettingsPane>
      <section className={`${ui.detail} ${css.detail}`}>
        {current === undefined ? <p>{t('capabilities.chooseTool')}</p> : <>
          <header className={ui.row}><h2>{draft === null ? label(current) : '个人工具配置'}</h2>
            {!current.system ? <button type="button" disabled={state.busy} onClick={() => { void store.setCapabilityEnabled('tool', current.name, !current.enabled) }}>{t(current.enabled ? 'capabilities.disable' : 'capabilities.enable')}</button> : null}</header>
          <small>{sourceLabel(current.source)}{current.sourceLabel && current.source !== 'builtin' ? ` · ${current.sourceLabel}` : ''} · {current.name}</small>
          {current.available === false ? <p>连接成功后即可使用这个工具。</p> : null}
          {draft === null ? <>
            <nav className={ui.tabs}>{(['description', 'input', 'output'] as const).map(key => <button type="button" key={key} aria-pressed={tab === key} onClick={() => setTab(key)}>{t(`capabilities.${key}`)}</button>)}</nav>
            {tab === 'description' ? <article className={css.guide}>
              <p>{description(current)}</p>
              {description(current) !== current.description && <details><summary>{t('prefs.toolOriginal')}</summary><p>{current.description}</p></details>}
            </article> : <pre className={css.schemaBody}>{tab === 'input' ? current.inputSchema : current.outputSchema}</pre>}
            {origin === 'default' && !current.system ? <div className={ui.actions}><button type="button" onClick={() => { switchOrigin('personal'); edit(current) }}>复制到个人</button></div> : null}
          </> : <form className={css.skillForm} onSubmit={event => {
            event.preventDefault()
            void store.savePersonalTool(draft).then(done => { if (done) { setSelected(draft.toolName); setDraft(null) } })
          }}><label className={css.field}>名称<input required value={draft.name} onChange={event => setDraft({ ...draft, name: event.target.value })} /></label>
            <label className={`${css.field} ${css.contentField}`}>用途说明<textarea required value={draft.description} onChange={event => setDraft({ ...draft, description: event.target.value })} /></label>
            <div className={ui.actions}><button type="submit" className={ui.primary} disabled={state.busy}>保存到个人</button><button type="button" onClick={() => setDraft(null)}>取消</button></div>
          </form>}
        </>}
      </section>
    </div>
    {sourcesOpen ? <ToolSources t={t} state={state} store={store} close={() => setSourcesOpen(false)} /> : null}
  </section>
}

/** @returns readable provenance. */
function sourceLabel(source?: string): string { return source === 'mcp' ? 'MCP 工具' : source === 'plugin' ? '插件工具' : '系统工具' }
