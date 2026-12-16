/** Reuse DSH settings, MCP discovery and plugin installation for tool sources. */
import { randomUUID } from 'node:crypto'
import type { Context } from '@deepseek-ai/cordis'
import { credentialRef } from '@deepseek-ai/dsh-credentials'
import { Config as McpConfig, probeServer } from '@deepseek-ai/dsh-mcp-client'
import type {} from '@deepseek-ai/dsh-mcp-manager'
import type {} from '@deepseek-ai/dsh-plugin-manager'
import type {
  AthenaToolConnectionConfig, AthenaToolConnectionSaveRequest, AthenaToolSourcesValue,
  AthenaToolConnectionProbeValue,
} from '../../../../contracts/types.ts'

/** Owns configuration operations while DSH owns the connections and execution. */
export class ToolConnections {
  constructor(private readonly ctx: Context) {}

  /** @returns managed sources and their current status. */
  async list(): Promise<AthenaToolSourcesValue> {
    const descriptor = this.descriptor()
    const configured = this.ctx.mcpManager.config.servers.get()
    const bundles = await this.ctx.pluginManager.listBundles()
    return {
      revision: descriptor.revision,
      connections: this.ctx.mcpManager.list().filter(server => server.configured).map(server => {
        const entry = configured[server.name]
        return { name: server.name, state: server.status.state,
          ...'lastError' in server.status ? { message: server.status.lastError } : {},
          ...entry === undefined ? {} : { config: { name: server.name, transport: entry.transport,
            command: entry.command, args: [...entry.args], cwd: entry.cwd, url: entry.url,
            env: { ...entry.env }, headers: { ...entry.headers }, enabled: entry.enabled } },
        }
      }),
      plugins: bundles.filter(bundle => bundle.installed && !bundle.name.startsWith('@deepseek-ai/dsh-')
        && !bundle.name.includes('athena')).map(bundle => ({ name: bundle.name, enabled: bundle.enabled, installed: bundle.installed })),
    }
  }

  /** @param draft - connection form. @returns discovered operation names. */
  async preview(draft: AthenaToolConnectionConfig): Promise<AthenaToolConnectionProbeValue> {
    const prepared = await this.prepare(draft)
    try {
      const config = McpConfig({ ...prepared.config, serverName: draft.name, expandTemplates: true })
      const result = await probeServer(this.ctx, config)
      if (!result.ok) return { connected: false, toolNames: [], message: '连接失败，请检查服务地址或启动配置。' }
      if (!result.closeConfirmed || result.cleanupError !== undefined) return { connected: false, toolNames: [], message: '连接已响应，连接释放未完成，请稍后重试。' }
      return { connected: true, toolNames: result.toolNames }
    } finally { await this.removeCredentials(prepared.refs) }
  }

  /** @param request - complete connection form. @returns saved configuration sources. */
  async save(request: AthenaToolConnectionSaveRequest): Promise<AthenaToolSourcesValue> {
    const descriptor = this.descriptor()
    const entries = this.ctx.mcpManager.config.servers.get()
    if (request.originalName !== undefined && request.originalName !== request.config.name) {
      throw new Error('编辑连接时请保留服务标识，或新建一个连接。')
    }
    if (request.originalName === undefined && entries[request.config.name] !== undefined) throw new Error('服务标识已存在。')
    const prepared = await this.prepare(request.config)
    try {
      const previous = entries[request.config.name]
      await this.ctx.settings.mutate(descriptor.ns, [{ op: 'set', path: ['servers', request.config.name],
        value: { ...previous, ...prepared.config } }], request.expectedRevision ?? descriptor.revision)
    } catch (error) {
      await this.removeCredentials(prepared.refs)
      throw error
    }
    return this.list()
  }

  /** @param name - configured service. @param revision - editor revision. @returns updated sources. */
  async remove(name: string, revision?: number): Promise<AthenaToolSourcesValue> {
    const descriptor = this.descriptor()
    await this.ctx.settings.mutate(descriptor.ns, [{ op: 'unset', path: ['servers', name] }], revision ?? descriptor.revision)
    return this.list()
  }

  /** @param name - saved service. @returns settled reconnection. */
  async reconnect(name: string): Promise<AthenaToolSourcesValue> {
    await this.ctx.mcpManager.restart(name)
    return this.list()
  }

  /** @param spec - npm package, Git source, or local DSH bundle path. @returns installation outcome. */
  async install(spec: string): Promise<{ readonly restartRequired: boolean; readonly message: string }> {
    if (spec.trim() === '') throw new Error('请填写插件包或本地路径。')
    const result = await this.ctx.pluginManager.installBundle(spec.trim(), { enabled: true })
    if (result.application === 'failed' || result.application === 'cancelled' || result.application === 'overridden') {
      throw new Error(result.error?.diagnostic ?? '插件安装未完成，请检查插件地址。')
    }
    return { restartRequired: result.application === 'restart-required', message: result.application === 'restart-required'
      ? '插件已安装，重启 Athena 后加载工具。' : '插件已接入，工具目录已更新。' }
  }

  private descriptor() {
    const descriptor = this.ctx.settings.describe().find(item => item.ns === 'mcp-manager')
    if (descriptor === undefined) throw new Error('MCP 连接配置尚未就绪。')
    return descriptor
  }

  private async prepare(draft: AthenaToolConnectionConfig) {
    if (!/^[A-Za-z0-9_-]{1,32}$/.test(draft.name)) throw new Error('服务标识请使用字母、数字、短横线或下划线，最多32位。')
    if (draft.transport === 'stdio' && draft.command.trim() === '') throw new Error('请填写启动程序。')
    if (draft.transport === 'streamable-http' && !/^https?:\/\/[^\s]+$/.test(draft.url)) throw new Error('请填写有效的服务地址。')
    const refs: string[] = []
    const prefix = `ATHENA_MCP_${randomUUID().replaceAll('-', '_')}`
    const convert = async (values: Readonly<Record<string, string>>, kind: string): Promise<Record<string, string>> => {
      const result: Record<string, string> = {}
      for (const [key, value] of Object.entries(values)) {
        if (value === '' || value.includes('${credential:')) { result[key] = value; continue }
        const ref = `${prefix}_${kind}_${refs.length}`
        await this.ctx.credentials.set(credentialRef(ref), value)
        refs.push(ref)
        result[key] = '${credential:' + ref + '}'
      }
      return result
    }
    try {
      const env = await convert(draft.env, 'ENV')
      const headers = await convert(draft.headers, 'HEADER')
      const { name: _name, ...config } = draft
      return { config: { ...config, args: [...draft.args], env, headers }, refs }
    } catch (error) {
      await this.removeCredentials(refs)
      throw error
    }
  }

  private async removeCredentials(refs: readonly string[]): Promise<void> {
    await Promise.all(refs.map(ref => this.ctx.credentials.unset(credentialRef(ref))))
  }
}
