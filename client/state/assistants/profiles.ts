import { brandString } from '@athena/platform/brand'
import type { SessionId } from '@athena/platform/session/types'
import type {
  AthenaAssistantCategory, AthenaAssistantConfig, AthenaAssistantGetValue, AthenaAssistantState,
  AthenaAssistantSummary
} from '@athena/contracts'
import type { AssistantStoreAccess } from '../assistants.ts'

type Access = Pick<AssistantStoreAccess, 'detailAssistantId' | 'detailRequest' | 'generation' | 'isCurrent' | 'load' | 'loadDetail' | 'mutate' | 'patch' | 'remote' | 'state'>

/** @param assistant - assistant removed from the directory. @returns completion. */
export async function deleteAssistant(ctx: Access, assistant: AthenaAssistantSummary): Promise<boolean> {
  const result = await ctx.mutate(() => ctx.remote.assistantDelete({ assistantId: assistant.assistantId,
    expectedUpdatedAt: assistant.updatedAt }), 'changed')
  if (result === null) return false
  if (ctx.detailAssistantId === assistant.assistantId) {
    ++ctx.detailRequest
    ctx.detailAssistantId = null
    ctx.patch({ detail: null })
  }
  ctx.patch({ requestChoice: ctx.state.requestChoice?.assistantId === assistant.assistantId ? null : ctx.state.requestChoice })
  await ctx.load()
  return true
}

/** Create and read back an immutable first version. */
export async function create(ctx: Access, config: AthenaAssistantConfig): Promise<boolean> {
  const sessionId = ctx.state.sessionId
  const result = await ctx.mutate(() => ctx.remote.assistantCreate({ ...(sessionId === null ? {} : { sessionId: brandString<SessionId>(sessionId) }), config }), 'saved')
  if (result === null) return false
  ctx.detailAssistantId = result.assistant.assistantId
  ctx.patch({ detail: { assistant: result.assistant, head: result.version, versions: [result.version] } })
  await ctx.load(sessionId)
  return true
}

/** Save a new immutable version against the exact Host head. */
export async function save(ctx: Access, detail: AthenaAssistantGetValue, config: AthenaAssistantConfig): Promise<boolean> {
  const sessionId = ctx.state.sessionId
  const result = await ctx.mutate(() => ctx.remote.assistantVersionSave({
    ...(sessionId === null ? {} : { sessionId: brandString<SessionId>(sessionId) }),
    assistantId: detail.assistant.assistantId,
    expectedHeadVersionId: detail.head.versionId,
    config,
  }), 'saved')
  if (result === null) {
    await ctx.loadDetail(detail.assistant.assistantId)
    ctx.patch({ error: 'action' })
    return false
  }
  ctx.detailAssistantId = detail.assistant.assistantId
  ctx.patch({ detail: { assistant: result.assistant, head: result.version, versions: [result.version, ...detail.versions] } })
  await ctx.load(sessionId)
  return true
}

/** Clone one exact immutable version into a new identity at v1. */
export async function clone(ctx: Access, detail: AthenaAssistantGetValue, versionId: string): Promise<boolean> {
  const result = await ctx.mutate(() => ctx.remote.assistantClone({ sourceAssistantId: detail.assistant.assistantId, sourceVersionId: versionId }), 'cloned')
  if (result === null) return false
  ctx.detailAssistantId = result.assistant.assistantId
  ctx.patch({ detail: { assistant: result.assistant, head: result.version, versions: [result.version] } })
  await ctx.load()
  return true
}

/** Change an assistant's active state without changing versions. */
export async function setState(ctx: Access, assistant: AthenaAssistantSummary, state: AthenaAssistantState): Promise<boolean> {
  const result = await ctx.mutate(() => ctx.remote.assistantStateSet({ assistantId: assistant.assistantId, expectedUpdatedAt: assistant.updatedAt, state }), 'changed')
  if (result === null) {
    await ctx.load()
    await ctx.loadDetail(assistant.assistantId)
    ctx.patch({ error: 'action' })
    return false
  }
  ctx.patch({
    assistants: ctx.state.assistants.map(item => item.assistantId === result.assistant.assistantId ? result.assistant : item),
    requestChoice: result.assistant.state === 'disabled' && ctx.state.requestChoice?.assistantId === result.assistant.assistantId ? null : ctx.state.requestChoice,
    detail: ctx.state.detail?.assistant.assistantId === result.assistant.assistantId
      ? { ...ctx.state.detail, assistant: result.assistant }
      : ctx.state.detail,
  })
  return true
}

/** Set the explicit default using the revision read from the Host. */
export async function setDefault(ctx: Access, category: AthenaAssistantCategory, assistantId: string, versionId: string): Promise<boolean> {
  const sessionId = ctx.state.sessionId
  const current = ctx.state.options?.defaults.find(item => item.category === category)
  const result = await ctx.mutate(() => ctx.remote.assistantDefaultSet({
    category, assistantId, versionId, expectedDefaultRevision: current?.defaultRevision ?? 0,
  }), 'changed')
  if (result === null) {
    await ctx.load(sessionId)
    ctx.patch({ error: 'action' })
    return false
  }
  await ctx.load(sessionId)
  return true
}

/** Read one Host-owned immutable assistant history. */
export async function loadDetail(ctx: Access, assistantId: string): Promise<void> {
  const generation = ctx.generation
  const detailRequest = ++ctx.detailRequest
  ctx.detailAssistantId = assistantId
  try {
    const result = await ctx.remote.assistantGet({ assistantId })
    if (!ctx.isCurrent(generation) || detailRequest !== ctx.detailRequest || assistantId !== ctx.detailAssistantId) return
    if (!result.ok) { ctx.patch({ error: 'load' }); return }
    ctx.patch({ detail: result.value, error: null })
  } catch (error: unknown) {
    console.warn('[athena-client] assistant detail failed', error)
    if (ctx.isCurrent(generation) && detailRequest === ctx.detailRequest && assistantId === ctx.detailAssistantId) ctx.patch({ error: 'load' })
  }
}
