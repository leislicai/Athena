import { brandString } from '@athena/platform/brand'
import type { SessionId } from '@athena/platform/session/types'
import type { AthenaSkillDetail, AthenaSkillSaveRequest } from '@athena/contracts'
import type { AssistantStoreAccess } from '../assistants.ts'

type Access = Pick<AssistantStoreAccess, 'disposed' | 'generation' | 'isCurrent' | 'load' | 'loadCapabilities' | 'loadSkills' | 'loadTools' | 'mutate' | 'patch' | 'remote' | 'skillRead' | 'state' | 'toolRead'>

/** @returns independently refreshed skill and tool directories. */
export async function loadCapabilities(ctx: Access): Promise<void> {
  await Promise.all([ctx.loadSkills(), ctx.loadTools()])
}

/** @returns skill directory while tool discovery proceeds independently. */
export async function loadSkills(ctx: Access): Promise<void> {
  const sessionId = ctx.state.sessionId
  if (ctx.disposed) return
  const read = ++ctx.skillRead
  ctx.patch({ skillsLoading: true, skillsError: null })
  try {
    const result = await ctx.remote.skillsGet(sessionId === null ? {} : { sessionId: brandString<SessionId>(sessionId) })
    if (ctx.disposed || ctx.state.sessionId !== sessionId || read !== ctx.skillRead) return
    if (!result.ok) { ctx.patch({ skillsError: 'refresh' }); return }
    ctx.patch({ capabilities: { tools: ctx.state.capabilities?.tools ?? [], skills: result.value.skills },
      // The host reads personal skills first. Only the installed directory can return a partial snapshot.
      skillsError: !result.value.complete || result.value.error !== undefined ? 'installed' : null })
  } catch (_error) {
    if (ctx.state.sessionId === sessionId && read === ctx.skillRead) ctx.patch({ skillsError: 'refresh' })
  } finally {
    if (ctx.state.sessionId === sessionId && read === ctx.skillRead) ctx.patch({ skillsLoading: false })
  }
}

/** @returns tools from the registered sources. */
export async function loadTools(ctx: Access): Promise<void> {
  const sessionId = ctx.state.sessionId
  if (ctx.disposed) return
  const read = ++ctx.toolRead
  ctx.patch({ toolsLoading: true, toolsError: false })
  try {
    const result = await ctx.remote.toolsGet(sessionId === null ? {} : { sessionId: brandString<SessionId>(sessionId) })
    if (ctx.disposed || ctx.state.sessionId !== sessionId || read !== ctx.toolRead) return
    if (!result.ok) { ctx.patch({ toolsError: true }); return }
    ctx.patch({ capabilities: { skills: ctx.state.capabilities?.skills ?? [], tools: result.value.tools },
      ...ctx.state.options === null ? {} : { options: { ...ctx.state.options, tools: result.value.tools.filter(tool => tool.available !== false).map(tool => ({ ...tool, ...(tool.personal === undefined ? {} : { displayName: tool.personal.name, description: tool.personal.description }) })) } } })
  } catch (_error) {
    if (ctx.state.sessionId === sessionId && read === ctx.toolRead) ctx.patch({ toolsError: true })
  } finally {
    if (ctx.state.sessionId === sessionId && read === ctx.toolRead) ctx.patch({ toolsLoading: false })
  }
}

/** @param skillId - installed or local skill identity. @returns instruction text and history. */
export async function readSkill(ctx: Access, skillId: string): Promise<AthenaSkillDetail | null> {
  const sessionId = ctx.state.sessionId
  const generation = ctx.generation
  try {
    const result = await ctx.remote.skillGet({ ...(sessionId === null ? {} : { sessionId: brandString<SessionId>(sessionId) }), skillId })
    if (!ctx.isCurrent(generation) || ctx.state.sessionId !== sessionId) return null
    if (!result.ok) { ctx.patch({ error: 'load' }); return null }
    return result.value
  } catch (_error) { ctx.patch({ error: 'load' }); return null }
}

/** @param request - instruction-only draft. @returns saved skill or an actionable page failure. */
export async function saveSkill(ctx: Access, request: AthenaSkillSaveRequest): Promise<AthenaSkillDetail | null> {
  const result = await ctx.mutate(() => ctx.remote.skillSave(request), 'saved')
  if (result === null) return null
  await ctx.loadCapabilities()
  await ctx.load()
  return result
}

/** @param skillId - skill removed from future selection. @returns completion. */
export async function deleteSkill(ctx: Access, skillId: string): Promise<boolean> {
  const result = await ctx.mutate(() => ctx.remote.skillDelete({ skillId }), 'changed')
  if (result === null) return false
  await ctx.loadCapabilities()
  await ctx.load()
  return true
}

/** @param kind - skill or tool. @param id - identity. @param enabled - availability. */
export async function setCapabilityEnabled(ctx: Access, kind: 'skill' | 'tool', id: string, enabled: boolean): Promise<void> {
  const result = await ctx.mutate(() => ctx.remote.capabilityStateSet({ kind, id, enabled }), 'changed')
  if (result === null) return
  await ctx.loadCapabilities()
  await ctx.load()
}
