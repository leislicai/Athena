/** Manage tool connections through the existing DSH source services. */
import { useRef, useState } from 'react'
import { useModalLayer } from '@athena/platform/client-ui-primitives'
import type { AthenaToolConnectionConfig } from '@athena/contracts'
import type { AssistantState, AssistantStore } from '../state/assistants.ts'
import ui from '../theme/page.module.css'
import css from './capabilities-page.module.css'

const empty: AthenaToolConnectionConfig = { name: '', transport: 'streamable-http', url: '', command: '', args: [], cwd: '', env: {}, headers: {}, enabled: true }

/** @returns source editor with discovery before connection. */
export function ToolSources({ state, store, close }: { readonly state: AssistantState; readonly store: AssistantStore; readonly close: () => void }) {
  const dialog = useRef<HTMLElement>(null)
  useModalLayer(dialog, true, () => { if (!state.busy) close() })
  const [mode, setMode] = useState<'mcp' | 'plugin'>('mcp')
  const [draft, setDraft] = useState(empty)
  const [original, setOriginal] = useState<string>()
  const [env, setEnv] = useState('{}')
  const [headers, setHeaders] = useState('{}')
  const [spec, setSpec] = useState('')
  const [notice, setNotice] = useState('')
  const [preview, setPreview] = useState<readonly string[] | null>(null)
  const [pendingDelete, setPendingDelete] = useState<string | null>(null)
  const [imports, setImports] = useState<readonly AthenaToolConnectionConfig[]>([])
  const edit = (value: AthenaToolConnectionConfig, name?: string): void => {
    setDraft(value); setOriginal(name); setEnv(JSON.stringify(value.env, null, 2)); setHeaders(JSON.stringify(value.headers, null, 2)); setPreview(null); setNotice('')
  }
  const change = (value: Partial<AthenaToolConnectionConfig>): void => { setDraft({ ...draft, ...value }); setPreview(null) }
  const config = (): AthenaToolConnectionConfig => {
    const record = (text: string): Record<string, string> => {
      const value: unknown = JSON.parse(text)
      if (value === null || typeof value !== 'object' || Array.isArray(value) || Object.values(value).some(item => typeof item !== 'string')) throw new Error('环境变量和请求头请填写名称与文本值组成的 JSON。')
      return value as Record<string, string>
    }
    return { ...draft, env: record(env), headers: record(headers) }
  }
  const action = async (save: boolean): Promise<void> => {
    try {
      const value = config()
      if (save) {
        if (await store.saveToolConnection({ config: value, ...(original === undefined ? {} : { originalName: original }), ...(state.toolSources === null ? {} : { expectedRevision: state.toolSources.revision }) })) {
          setOriginal(value.name); setNotice('连接已保存，连接成功后工具会自动加入目录。')
        }
      } else {
        const result = await store.previewToolConnection(value)
        setPreview(result?.connected ? result.toolNames : null); setNotice(result === null ? '' : result.connected ? `已发现 ${result.toolNames.length} 个工具` : result.message ?? '连接未成功')
      }
    } catch (error) { setNotice(error instanceof Error ? error.message : '请检查填写内容。') }
  }
  return <div className={ui.backdrop}><section className={`${ui.dialog} ${css.sourceDialog}`} ref={dialog} role="dialog" aria-modal="true" aria-label="工具连接">
    <header className={ui.row}><h2>工具连接</h2><button data-modal-autofocus disabled={state.busy} type="button" onClick={close}>完成</button></header>
    <nav className={ui.tabs}><button type="button" aria-pressed={mode === 'mcp'} onClick={() => setMode('mcp')}>MCP 服务</button><button type="button" aria-pressed={mode === 'plugin'} onClick={() => setMode('plugin')}>插件工具</button></nav>
    {state.toolSourceError === null ? null : <p className={ui.error} role="alert">{state.toolSourceError}</p>}
    {notice === '' ? null : <p role="status">{notice}</p>}
    {mode === 'mcp' ? <div className={`${ui.split} ${css.sourceGrid}`}>
      <aside className={ui.index}><button type="button" onClick={() => { setImports([]); edit(empty) }}>＋ 新建连接</button>
        {(state.toolSources?.connections ?? []).map(item => <div key={item.name}>
          <button type="button" disabled={!item.config} aria-pressed={original === item.name} onClick={() => { if (item.config !== undefined) edit(item.config, item.name) }}><strong>{item.name}</strong><small>{statusLabel(item.state)}</small></button>
          {item.message === undefined ? null : <small>{item.message}</small>}
          <div className={ui.actions}><button type="button" disabled={state.busy} onClick={() => { void store.reconnectToolSource(item.name) }}>重新连接</button><button type="button" disabled={state.busy} onClick={() => setPendingDelete(item.name)}>移除</button></div>
          {pendingDelete === item.name ? <div><p>移除这个连接？</p><button type="button" disabled={state.busy} onClick={() => { void store.removeToolConnection(item.name).then(ok => { if (ok) { setPendingDelete(null); if (original === item.name) edit(empty) } }) }}>确认移除</button><button type="button" onClick={() => setPendingDelete(null)}>取消</button></div> : null}
        </div>)}
      </aside>
      <form className={css.sourceForm} onSubmit={event => { event.preventDefault(); void action(true) }}>
        <p className={css.hint}>导入配置或填写服务信息，点击「发现工具」核对清单后再保存。</p>
        <label className={css.field}>导入 MCP 配置<input type="file" accept=".json,application/json" onChange={event => {
          const file = event.target.files?.[0]; event.target.value = ''; if (file === undefined) return
          void file.text().then(text => {
            const parsed = JSON.parse(text) as { mcpServers?: Record<string, Record<string, unknown>> }
            if (parsed.mcpServers === undefined) throw new Error('请选择包含 mcpServers 的 JSON 配置。')
            const values = Object.entries(parsed.mcpServers).map(([name, value]) => ({ ...empty, name,
              transport: typeof value.url === 'string' ? 'streamable-http' as const : 'stdio' as const,
              url: typeof value.url === 'string' ? value.url : '', command: typeof value.command === 'string' ? value.command : '',
              args: Array.isArray(value.args) ? value.args.map(String) : [], cwd: typeof value.cwd === 'string' ? value.cwd : '',
              env: (value.env ?? {}) as Record<string, string>, headers: (value.headers ?? {}) as Record<string, string>, enabled: value.disabled !== true }))
            setImports(values); if (values[0] !== undefined) edit(values[0])
          }).catch(error => setNotice(error instanceof Error ? error.message : '配置读取失败。'))
        }} /></label>
        {imports.length > 1 ? <label className={css.field}>选择待接入的服务<select value={draft.name} onChange={event => { const value = imports.find(item => item.name === event.target.value); if (value !== undefined) edit(value) }}>{imports.map(item => <option key={item.name}>{item.name}</option>)}</select></label> : null}
        <label className={css.field}>服务标识<input value={draft.name} disabled={original !== undefined} onChange={event => change({ name: event.target.value })} placeholder="如 office-tools" required /></label>
        <label className={css.field}>连接方式<select value={draft.transport} onChange={event => change({ transport: event.target.value as AthenaToolConnectionConfig['transport'] })}><option value="streamable-http">远程服务</option><option value="stdio">本地程序</option></select></label>
        {draft.transport === 'streamable-http' ? <label className={css.field}>服务地址<input value={draft.url} onChange={event => change({ url: event.target.value })} placeholder="https://example.com/mcp" required /></label> : <>
          <label className={css.field}>启动程序<input value={draft.command} onChange={event => change({ command: event.target.value })} placeholder="如 npx 或程序路径" required /></label>
          <label className={css.field}>启动参数（每行一个）<textarea rows={3} value={draft.args.join('\n')} onChange={event => change({ args: event.target.value.split('\n').filter(Boolean) })} /></label>
          <label className={css.field}>运行目录<input value={draft.cwd} onChange={event => change({ cwd: event.target.value })} /></label></>}
        <details className={css.advanced} key={original ?? 'new'}>
          <summary>高级设置 · 环境变量与请求头</summary>
        <label className={css.field}>环境变量（JSON）<textarea rows={2} value={env} onChange={event => { setEnv(event.target.value); setPreview(null) }} /></label>
        <label className={css.field}>请求头（JSON）<textarea rows={2} value={headers} onChange={event => { setHeaders(event.target.value); setPreview(null) }} /></label>
        </details>
        <label><input type="checkbox" checked={draft.enabled} onChange={event => change({ enabled: event.target.checked })} /> 启用连接</label>
        {preview === null ? null : <div className={css.preview}><strong>可接入的工具</strong>{preview.map(name => <p key={name}>{name}</p>)}</div>}
        <div className={ui.actions}><button type="button" disabled={state.busy} onClick={() => { void action(false) }}>发现工具</button><button type="submit" className={ui.primary} disabled={state.busy || (original === undefined && preview === null)}>保存连接</button></div>
      </form>
    </div> : <div className={css.sourceForm}><p>接入兼容 DSH 的插件包，插件注册的工具将出现在工具目录中。</p>
      <label className={css.field}>插件包或路径<input value={spec} onChange={event => setSpec(event.target.value)} placeholder="npm 包名、Git 地址或本地插件路径" /></label>
      <button type="button" disabled={state.busy || spec.trim() === ''} onClick={() => { void store.installToolPlugin(spec).then(message => { if (message !== null) setNotice(message) }) }}>安装插件</button>
      {(state.toolSources?.plugins ?? []).map(plugin => <p key={plugin.name}>{plugin.name} · {plugin.enabled ? '已启用' : '未启用'}</p>)}
    </div>}
  </section></div>
}

/** @returns readable connection state. */
export function statusLabel(state: string): string {
  return ({ connected: '已连接', connecting: '连接中', reconnecting: '重新连接中', 'waiting-credentials': '等待填写凭据', failed: '连接失败', disabled: '未启用', closed: '已断开' } as Record<string, string>)[state] ?? state
}
