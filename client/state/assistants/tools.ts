import type { RemoteResult } from '@athena/platform/typert-protocol'
import type {
  AthenaPersonalToolConfig, AthenaToolConnectionConfig, AthenaToolConnectionSaveRequest,
  AthenaToolConnectionProbeValue
} from '@athena/contracts'
import type { AssistantStoreAccess } from '../assistants.ts'

type Access = Pick<AssistantStoreAccess, 'disposed' | 'load' | 'loadToolSources' | 'loadTools' | 'patch' | 'refreshToolChoices' | 'remote' | 'sourceAction' | 'state'>

/** @returns saved connection and plugin sources. */
export async function loadToolSources(ctx: Access): Promise<void> {
  ctx.patch({ toolSourcesLoading: true, toolSourceError: null })
  try {
    const result = await ctx.remote.toolSourcesGet()
    if (result.ok) ctx.patch({ toolSources: result.value })
    else ctx.patch({ toolSourceError: result.error.message })
  } catch (_error) { ctx.patch({ toolSourceError: '连接来源读取失败，请刷新。' }) }
  finally { ctx.patch({ toolSourcesLoading: false }) }
}

/** @param config - unsaved form. @returns discovered tool names for confirmation. */
export async function previewToolConnection(ctx: Access, config: AthenaToolConnectionConfig): Promise<AthenaToolConnectionProbeValue | null> {
  return ctx.sourceAction(() => ctx.remote.toolConnectionPreview(config))
}

/** @param request - confirmed connection. @returns completion. */
export async function saveToolConnection(ctx: Access, request: AthenaToolConnectionSaveRequest): Promise<boolean> {
  const result = await ctx.sourceAction(() => ctx.remote.toolConnectionSave(request))
  if (result === null) return false
  ctx.patch({ toolSources: result })
  await ctx.refreshToolChoices()
  return true
}

/** @param name - service identity. @returns completion. */
export async function removeToolConnection(ctx: Access, name: string): Promise<boolean> {
  const revision = ctx.state.toolSources?.revision
  const result = await ctx.sourceAction(() => ctx.remote.toolConnectionRemove({ name,
    ...revision === undefined ? {} : { expectedRevision: revision } }))
  if (result === null) return false
  ctx.patch({ toolSources: result })
  await ctx.refreshToolChoices()
  return true
}

/** @param name - configured service. */
export async function reconnectToolSource(ctx: Access, name: string): Promise<void> {
  const result = await ctx.sourceAction(() => ctx.remote.toolConnectionReconnect({ name }))
  if (result !== null) { ctx.patch({ toolSources: result }); await ctx.refreshToolChoices() }
}

/** @param spec - DSH tool bundle source. @returns installation message. */
export async function installToolPlugin(ctx: Access, spec: string): Promise<string | null> {
  const result = await ctx.sourceAction(() => ctx.remote.toolPluginInstall({ spec }))
  if (result === null) return null
  await ctx.loadToolSources()
  await ctx.refreshToolChoices()
  return result.message
}

/** refreshToolChoices */
export async function refreshToolChoices(ctx: Access): Promise<void> {
  await ctx.loadTools()
  await ctx.load()
}

/** sourceAction */
export async function sourceAction<T>(ctx: Access, operation: () => Promise<RemoteResult<T>>): Promise<T | null> {
  if (ctx.state.busy || ctx.disposed) return null
  ctx.patch({ busy: true, toolSourceError: null })
  try {
    const result = await operation()
    if (!result.ok) { ctx.patch({ toolSourceError: result.error.message }); return null }
    return result.value
  } catch (_error) { ctx.patch({ toolSourceError: '操作未完成，请重试。' }); return null }
  finally { ctx.patch({ busy: false }) }
}

/** @param config - personal tool name and usage notes. @returns saved. */
export async function savePersonalTool(ctx: Access, config: AthenaPersonalToolConfig): Promise<boolean> {
  const result = await ctx.sourceAction(() => ctx.remote.personalToolSave(config))
  if (result === null) return false
  await ctx.refreshToolChoices()
  return true
}

/** @param toolName - personal entry to remove. @returns removed. */
export async function removePersonalTool(ctx: Access, toolName: string): Promise<boolean> {
  const result = await ctx.sourceAction(() => ctx.remote.personalToolRemove({ toolName }))
  if (result === null) return false
  await ctx.refreshToolChoices()
  return true
}
