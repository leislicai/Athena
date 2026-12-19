/** Assistant version validation, step binding, and tool admission. */

import type {} from '@deepseek-ai/dsh-mcp-manager'
import type { Fiber } from '@deepseek-ai/cordis'
import { createHash } from 'node:crypto'
import type { Context } from '@deepseek-ai/cordis'
import type { ModelSelection } from '@deepseek-ai/dsh-agent'
import type { AgentStepSetupInput, AgentStepSetupResult } from '@deepseek-ai/dsh-agent'
import type { ReasoningEffortId } from '@deepseek-ai/dsh-llm/brand'
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import type { SessionId, SessionSeq } from '@deepseek-ai/dsh-session/types'
import { brandString } from '@deepseek-ai/dsh-brand'
import { scopeOf } from '@deepseek-ai/dsh-scope'
import { delegationTool } from '../../../../contracts/delegation.ts'
import { isModelInvocable } from '@deepseek-ai/dsh-skill'
import type {} from '@deepseek-ai/dsh-agent-preset-registry'
import type { AthenaAssistantConfig, AthenaAssistantOptionsValue,
  AthenaExecutionAssistantGetValue, AthenaTaskAssistantSelectionValue } from '../../../../contracts/types.ts'
import type { AthenaAssistantRequestBindingSnapshot } from '../../../../contracts/types.ts'
import type { BindingRow, WorkStore } from '../../../../service/work/store.ts'
import { isWorkSource } from '../work/message.ts'
import { isTemporaryContextEvent } from './message.ts'
import { routeCategory } from '../../../../service/assistant/routing.ts'
import { identityGuidance as defaultIdentityGuidance } from '../../../../service/assistant/identity.ts'
import { BUILTIN_SKILLS } from '../../../../service/assistant/builtins.ts'
import { CapabilityStore } from '../../../../service/assistant/capabilities.ts'
import type { AthenaCapabilitiesValue, AthenaSkillDetail, AthenaSkillsValue, AthenaToolsValue } from '../../../../contracts/types.ts'
import { AssistantStore, type AssistantSkillSnapshot, type ResolvedAssistantBinding } from '../../../../service/assistant/store.ts'

interface ToolProfile { readonly key: string; readonly name: string; readonly description: string; readonly capabilities: readonly string[]; readonly tools: readonly string[] }
const GENERAL_CAPABILITY_TOOLS = ['read', 'glob', 'grep', 'bash', 'write', 'edit', 'apply_patch', 'read_image',
  'load_workspace_dependencies', 'athena_schedule', 'athena_memory_suggest', 'athena_memory_remember_explicit'] as const
const TOOL_PROFILES: readonly ToolProfile[] = [
  { key: 'general', name: '日常工作', description: '管理任务、阅读资料并处理工作文件', capabilities: ['任务管理', '计划与进度', '资料读取', '办公文件处理', '个人记忆'], tools: [...GENERAL_CAPABILITY_TOOLS] },
  { key: 'requirements-analysis', name: '需求分析', description: '按需求分析流程阅读资料、形成阶段材料和成果', capabilities: ['任务管理', '计划与进度', '资料读取', '办公文件处理', '个人记忆', '阶段过程材料', '成果登记'], tools: [...GENERAL_CAPABILITY_TOOLS] },
]
const digest = (value: string): string => createHash('sha256').update(value).digest('hex')

/** Host-owned assistant behavior for one exact Athena Session. */
export class AssistantRuntime {
  constructor(
    private readonly ctx: Context, private readonly assistants: AssistantStore, private readonly work: WorkStore,
    private readonly capabilities?: CapabilityStore,
    private readonly directoryRoot: () => string = () => ctx.workingDirectory.defaultDirectory,
    private readonly identityGuidance: () => string = defaultIdentityGuidance,
  ) {}

  /** Read session-scoped skill options, tool profiles, and category defaults. */
  async options(sessionId: SessionId | undefined, signal: AbortSignal): Promise<AthenaAssistantOptionsValue> {
    const catalog = await this.capabilityCatalog(sessionId, signal)
    return { skills: catalog.skills.map(skill => ({ name: skill.skillId,
      displayName: skill.name, description: skill.description, modelInvocable: skill.enabled && skill.modelInvocable !== false })),
    tools: catalog.tools.filter(tool => tool.available !== false).map(tool => ({ ...tool,
      ...(tool.personal === undefined ? {} : { displayName: tool.personal.name, description: tool.personal.description }) })),
    toolProfiles: TOOL_PROFILES.map(({ key, name, description, capabilities, tools }) => ({ key, name, description, capabilities, toolNames: tools })),
    defaults: this.assistants.defaults().map(item => ({ ...item })) }
  }

  /** @param sessionId - optional current session. @returns configured skills and tools. */
  async capabilityCatalog(sessionId: SessionId | undefined, signal: AbortSignal): Promise<AthenaCapabilitiesValue> {
    const [skills, tools] = await Promise.all([this.skillsCatalog(sessionId, signal), this.toolsCatalog(sessionId)])
    return { skills: skills.skills, tools: tools.tools }
  }

  /** @param sessionId - optional current session. @param signal - cancellation. @returns all configured instructions. */
  async skillsCatalog(sessionId: SessionId | undefined, signal: AbortSignal): Promise<AthenaSkillsValue> {
    const personal = this.capabilities?.list() ?? []
    try {
      const view = await this.directoryView(sessionId)
      try {
        const snapshot = await this.ctx.skills.snapshot({ cwd: view.cwd, scope: view.scope, signal })
        const installed = snapshot.skills.filter(skill => !this.capabilities?.deleted(skill.name)
          && !personal.some(item => item.skillId === skill.name)).map(skill => ({
          skillId: skill.name, name: BUILTIN_SKILLS.find(item => item.id === skill.name)?.name ?? skill.name, description: skill.description, source: 'installed' as const,
          provider: skill.provider, ...skill.path === undefined ? {} : { path: skill.path },
          modelInvocable: isModelInvocable(skill), enabled: this.capabilities?.enabled('skill', skill.name) ?? true,
        }))
        return { skills: [...personal, ...installed], complete: snapshot.complete }
      } finally { await view.close() }
    } catch (error) {
      this.ctx.logger.warn('Athena skill directory could not be read', error)
      return { skills: personal, complete: false, error: '技能来源读取失败，请刷新重试。' }
    }
  }

  /** @param sessionId - optional current session. @returns scoped registered operations and their sources. */
  async toolsCatalog(sessionId?: SessionId): Promise<AthenaToolsValue> {
    const view = await this.directoryView(sessionId)
    try {
      // Lab owns this conditional entry. It cannot be enabled as a custom assistant capability.
      const active = this.ctx.tools.definitions(view.scope).filter(tool => tool.name !== delegationTool).map(tool => ({
        name: tool.name, description: tool.description,
        inputSchema: JSON.stringify(tool.parameters, null, 2), outputSchema: JSON.stringify(tool.output.schema, null, 2),
        enabled: this.isSystemTool(tool.name) || (this.capabilities?.enabled('tool', tool.name) ?? true),
        system: this.isSystemTool(tool.name), available: true, ...this.toolSource(tool.name, view.scope),
      }))
      this.capabilities?.rememberTools(active)
      const sources = new Set(this.ctx.mcpManager.list().filter(server => server.configured).map(server => server.name))
      const cached = (this.capabilities?.rememberedTools() ?? []).filter(tool => sources.has(tool.sourceId ?? '')
        && !active.some(current => current.name === tool.name)).map(tool => ({ ...tool, available: false,
          enabled: this.capabilities?.enabled('tool', tool.name) ?? true }))
      const personal = this.capabilities?.personalTools()
      return { tools: [...active, ...cached].map(tool => {
        const config = personal?.get(tool.name)
        return config === undefined ? tool : { ...tool, personal: config }
      }) }
    } finally { await view.close() }
  }

  private toolSource(name: string, scope: NonNullable<ReturnType<typeof scopeOf>>) {
    if (name.startsWith('mcp__')) {
      const server = name.split('__')[1] ?? name
      return { source: 'mcp' as const, sourceId: server, sourceLabel: server }
    }
    let owner: Fiber | undefined = this.ctx.tools.owner(name, scope)
    let moduleName: string | undefined
    while (owner !== undefined) {
      moduleName = owner.entry?.options.name
      if (moduleName !== undefined) break
      const parent: Fiber = owner.parent.fiber
      if (parent === owner) break
      owner = parent
    }
    const builtin = moduleName?.startsWith('@deepseek-ai/dsh-') === true && !name.startsWith('athena_')
    return { source: builtin ? 'builtin' as const : 'plugin' as const,
      sourceId: moduleName ?? 'registered-plugin', sourceLabel: name.startsWith('athena_') ? 'Athena' : moduleName ?? '已安装插件' }
  }

  private async directoryView(sessionId?: SessionId) {
    const session = sessionId === undefined ? undefined : this.ctx.sessions.get(sessionId)
    const preset = session === undefined ? undefined : this.ctx.agentPresets.presetForSession(session) ?? undefined
    const lease = await this.ctx.agentPresets.acquireScope(preset)
    return { cwd: session === undefined ? this.directoryRoot() : this.ctx.workingDirectory.get(session),
      scope: lease.key, close: () => lease[Symbol.asyncDispose]() }
  }

  /** @param sessionId - skill environment. @param skillId - skill identity. @returns instruction text and history. */
  async skillGet(sessionId: SessionId | undefined, skillId: string): Promise<AthenaSkillDetail> {
    if (this.capabilities?.has(skillId)) return this.capabilities.get(skillId)
    const signal = new AbortController().signal
    const view = await this.directoryView(sessionId)
    try {
      const skill = await this.ctx.skills.get(skillId, { cwd: view.cwd, signal, scope: view.scope })
      if (skill === undefined) throw new Error('athena-skill: skill is unavailable')
      return { skill: { skillId, name: BUILTIN_SKILLS.find(item => item.id === skillId)?.name ?? skill.name, description: skill.description, source: 'installed',
        provider: skill.provider, modelInvocable: isModelInvocable(skill),
        ...skill.path === undefined ? {} : { path: skill.path },
        enabled: this.capabilities?.enabled('skill', skillId) ?? true }, content: skill.content, versions: [] }
    } finally { await view.close() }
  }

  /** @param name - registered operation. @returns whether Athena uses it to maintain work progress. */
  isSystemTool(name: string): boolean { return name.startsWith('athena_') }

  /** Validate a new configuration against this Session's current model and skill catalogs. */
  async validate(sessionId: SessionId | undefined, config: AthenaAssistantConfig, signal: AbortSignal): Promise<AssistantSkillSnapshot[]> {
    validateConfig(config)
    if (config.toolNames === undefined && !TOOL_PROFILES.some(profile => profile.key === config.toolProfileKey)) throw new Error('athena-assistant: unknown tool profile')
    if (config.modelSelection !== undefined) await this.validateModelSelection(config.modelSelection, signal)
    const view = await this.directoryView(sessionId)
    try {
      const snapshot = await this.ctx.skills.snapshot({ cwd: view.cwd, signal, scope: view.scope })
      if (!snapshot.complete) throw new Error('athena-assistant: Session skill catalog is incomplete')
      const definitions = new Map(snapshot.skills.map(skill => [skill.name, skill]))
      if (config.toolNames !== undefined) {
        const available = new Set(this.ctx.tools.definitions(view.scope).map(tool => tool.name))
        for (const name of config.toolNames) {
          if (!available.has(name)) throw new Error(`athena-assistant: tool is unavailable: ${name}`)
        }
      }
      const snapshots: AssistantSkillSnapshot[] = []
      for (const name of config.skillNames) {
        if (this.capabilities?.enabled('skill', name) === false) throw new Error('athena-skill: selected skill is disabled')
        if (this.capabilities?.has(name)) {
          const skill = this.capabilities.get(name)
          snapshots.push({ name: skill.skill.name, skillId: name, provider: 'athena', content: skill.content, contentSha256: digest(skill.content) })
          continue
        }
        const summary = definitions.get(name)
        if (summary === undefined || !isModelInvocable(summary)) throw new Error(`athena-assistant: selected skill is unavailable for model use: ${name}`)
        const definition = await this.ctx.skills.get(name, { cwd: view.cwd, signal, scope: view.scope })
        if (definition === undefined || !isModelInvocable(definition)) throw new Error(`athena-assistant: selected skill could not be loaded: ${name}`)
        snapshots.push({ name, provider: definition.provider, content: definition.content, contentSha256: digest(definition.content) })
      }
      return snapshots
    } finally { await view.close() }
  }

  /** Resolve the request's immutable assistant version before the Agent resolves tools. */
  async setup(input: AgentStepSetupInput, carried?: BindingRow): Promise<AgentStepSetupResult> {
    const sessionId = input.agent.session.id
    const human = [...input.messages].reverse().find(message => message.source?.kind === 'user' && 'rpcId' in message.source
      && typeof message.source.rpcId === 'string')
    const source = [...input.messages].reverse().map(message => message.source).find(isWorkSource)
    const requestId = human?.source !== undefined && 'rpcId' in human.source && typeof human.source.rpcId === 'string'
      ? human.source.rpcId : source?.requestId ?? carried?.request_id ?? `athena-turn-${sessionId}-${String(input.turn)}`
    const priorBinding = this.work.binding(requestId) ?? carried
    const running = this.work.runningExecution(sessionId)
    const focusId = this.work.focusTaskId()
    const focus = focusId === undefined ? undefined : this.work.task(focusId)
    const taskId = source?.taskId ?? (priorBinding === undefined
      ? running?.task_id ?? (focus?.session_id === sessionId ? focus.task_id : undefined)
      : priorBinding.task_id ?? undefined)
    const executionId = source?.executionId ?? priorBinding?.execution_id ?? (running?.task_id === taskId ? running?.execution_id : undefined)
    await this.replaceEarlierContext(input.agent.session, requestId, executionId)
    if (executionId !== undefined && this.assistants.executionPin(executionId) === undefined) return {}
    const prompt = human?.content.flatMap(part => part.type === 'text' ? [part.text] : []).join(' ') ?? ''
    const selected = this.selectionFor(taskId, executionId, sessionId, prompt)
    const appliedRoute = executionId === undefined ? undefined : this.assistants.executionPin(executionId)?.applied_route_json
    const binding = this.assistants.resolveRequest({ sessionId, requestId, ...(taskId === undefined ? {} : { taskId }), ...(executionId === undefined ? {} : { currentExecutionId: executionId }),
      selectedAssistantId: selected.assistantId, selectedVersionId: selected.versionId, selectionSource: selected.source,
      modelCandidate: appliedRoute === null || appliedRoute === undefined ? input.modelSelection : restoreModelSelection(JSON.parse(appliedRoute) as ResolvedAssistantBinding['modelSelection']) })
    const modelSelection = restoreModelSelection(binding.modelSelection)
    const version = this.assistants.version(binding.versionId)
    const selectedTools = new Set(binding.toolNames ?? this.allowedTools(binding.toolProfileKey))
    const notes = [...(this.capabilities?.personalTools().values() ?? [])].filter(tool => selectedTools.has(tool.toolName))
    const context = assistantContext(version, binding, requestId, notes.map(tool => `${tool.name}（${tool.toolName}）：${tool.description}`), this.identityGuidance())
    const visible = new Set(this.ctx.tools.definitions(scopeOf(input.agent.ctx)).map(tool => tool.name))
    return { modelSelection, contextMessages: [context], allowedToolNames: [...new Set([...visible].filter(name => this.isSystemTool(name)).concat(binding.toolNames ?? this.allowedTools(binding.toolProfileKey)))]
      .filter(name => visible.has(name) && (this.isSystemTool(name) || (this.capabilities?.enabled('tool', name) ?? true))) }
  }

  /** Resolve the next assistant for a task without changing the running execution. */
  setTaskSelection(taskId: string, expectedRevision: number, assistantId: string | null, versionId: string | null): AthenaTaskAssistantSelectionValue {
    const revision = this.assistants.setTaskSelection(taskId, expectedRevision, assistantId, versionId)
    return this.taskSelection(taskId, revision)
  }

  /** Read next selection and the exact currently running execution pin. */
  taskSelection(taskId: string, revision = this.assistants.taskSelection(taskId).revision): AthenaTaskAssistantSelectionValue {
    const selected = this.assistants.taskSelection(taskId)
    const task = this.work.task(taskId)
    if (task === undefined) throw new Error('athena-assistant: unknown task')
    const running = this.work.runningForTask(taskId)
    const current = running?.task_id === taskId ? this.assistants.executionAssistant(running.execution_id) : undefined
    return { taskId, ...(selected.assistantId === undefined ? {} : { assistantId: selected.assistantId }),
      ...(selected.versionId === undefined ? {} : { versionId: selected.versionId }), selectionRevision: revision,
      appliesTo: 'next-execution', ...(current === undefined ? {} : { currentExecution: current }) }
  }

  /** Read exact adopted version or preserve the historical not-recorded result. */
  execution(executionId: string): AthenaExecutionAssistantGetValue {
    const adoption = this.assistants.executionAssistant(executionId)
    if (adoption === undefined) return { adoptionStatus: 'not-recorded' }
    const assistant = this.assistants.get(adoption.assistantId).versions.find(version => version.versionId === adoption.versionId)
    if (assistant === undefined) throw new Error('athena-assistant: adopted assistant version is missing')
    return { assistant, adoption, adoptionStatus: 'adopted' }
  }

  /** Pin the exact route seen in a committed request/header. */
  pinRequestRoute(sessionId: string, executionId: string | undefined, requestId: string, route: ModelSelection): void {
    if (executionId !== undefined) this.assistants.pinAppliedRoute(executionId, route)
    const row = this.assistants.requestSelection(sessionId, requestId)
    if (row?.state === 'resolved') {
      this.assistants.updateRequestRoute(sessionId, requestId, route)
    }
  }

  /** Adopt the already-resolved request binding for an execution being created. */
  adoptExecution(executionId: string, sessionId: string, taskId: string, requestId?: string): void {
    const selection = requestId === undefined ? undefined : this.assistants.requestSelection(sessionId, requestId)
    if (selection?.state === 'resolved') this.assistants.adoptExecutionInTransaction(executionId, sessionId, requestId!)
    else this.assistants.adoptExecutionForTaskInTransaction(executionId, taskId)
  }

  /** Read the immutable binding resolved for one request. */
  bindingForRequest(sessionId: string, requestId: string): ResolvedAssistantBinding | undefined {
    return this.assistants.resolvedRequest(sessionId, requestId)
  }

  /** Snapshot exact request-visible assistant metadata alongside M3 context. */
  bindingSnapshotForRequest(sessionId: string, requestId: string): AthenaAssistantRequestBindingSnapshot | undefined {
    const binding = this.bindingForRequest(sessionId, requestId)
    if (binding === undefined) return undefined
    return { assistantId: binding.assistantId, versionId: binding.versionId, methodSnapshotId: binding.methodSnapshotId,
      modelSelection: restoreModelSelection(binding.modelSelection), toolProfileKey: binding.toolProfileKey,
      toolProfileVersion: binding.toolProfileVersion,
      ...(binding.toolNames === undefined ? {} : { toolNames: binding.toolNames }),
      skills: binding.skills.map(({ name, provider, contentSha256 }) => ({ name, provider, contentSha256 })) }
  }

  private selectionFor(taskId: string | undefined, executionId: string | undefined, sessionId: string, prompt: string): { assistantId: string; versionId: string; source: string } {
    if (executionId !== undefined) {
      const pin = this.assistants.executionPin(executionId)
      if (pin !== undefined) return { assistantId: pin.assistant_id, versionId: pin.version_id, source: 'execution-pin' }
    }
    if (taskId !== undefined) {
      const next = this.assistants.taskSelection(taskId)
      if (next.assistantId !== undefined && next.versionId !== undefined) return { assistantId: next.assistantId, versionId: next.versionId, source: 'task-next' }
    }
    const defaults = this.assistants.defaults()
    const category = routeCategory(prompt)
    const specialist = defaults.find(value => value.category === category && category !== 'general')
    if (specialist && this.assistants.list(category).some(a => a.assistantId === specialist.assistantId)) {
      return { assistantId: specialist.assistantId, versionId: specialist.versionId, source: 'category-default' }
    }
    const general = defaults.find(value => value.category === 'general')
    if (general === undefined) throw new Error(`athena-assistant: general default unavailable for session ${sessionId}`)
    return { assistantId: general.assistantId, versionId: general.versionId, source: 'general-default' }
  }

  private allowedTools(profileKey: string): readonly string[] {
    const profile = TOOL_PROFILES.find(value => value.key === profileKey)
    if (profile === undefined) throw new Error('athena-assistant: published tool profile is unavailable')
    return [...new Set(profile.tools)]
  }

  private async validateModelSelection(selection: NonNullable<AthenaAssistantConfig['modelSelection']>, signal: AbortSignal): Promise<void> {
    signal.throwIfAborted()
    const catalog = await this.ctx.sessionController.modelCatalog()
    signal.throwIfAborted()
    const provider = catalog.groups.find(group => group.id === selection.provider)
    const model = provider?.models.find(value => value.id === selection.model)
    if (model === undefined) throw new Error('athena-assistant: selected model is not routable in the Session model catalog')
    if (selection.reasoningEffort !== undefined && !model.reasoning?.efforts.some(value => value.id === selection.reasoningEffort)) {
      throw new Error('athena-assistant: selected reasoning effort is not available for the model')
    }
  }

  private async replaceEarlierContext(session: import('@deepseek-ai/dsh-session').Session, requestId: string, executionId?: string): Promise<void> {
    const events = new Map(session.snapshotEvents().map(event => [event.seq, event]))
    const targets: SessionSeq[] = session.surface.nodes.filter((seq) => {
      const event = events.get(seq)
      if (event === undefined || !isTemporaryContextEvent(event)) return false
      const source = event.data.source
      if (source?.kind === 'plugin:athena-assistant' || source?.kind === 'plugin:athena-context') return true
      if (source?.kind === 'plugin:athena-work') return source.requestId !== requestId
      if (source?.kind === 'plugin:athena-library') return source.requestId !== requestId && (executionId === undefined || source.executionId !== executionId)
      return false
    })
    if (targets.length > 0) session.append('athena-assistant/context-replaced', { seqs: targets })
  }
}

function validateConfig(config: AthenaAssistantConfig): void {
  for (const [key, value] of [['name', config.name], ['description', config.description], ['role', config.role],
    ['instructions', config.instructions], ['toolProfileKey', config.toolProfileKey]] as const) {
    if (value.trim() === '') throw new Error(`athena-assistant: ${key} must not be empty`)
  }
  if (new Set(config.skillNames).size !== config.skillNames.length) throw new Error('athena-assistant: skill names must be unique')
  if (new Set(config.methodSteps.map(step => step.stepId)).size !== config.methodSteps.length) throw new Error('athena-assistant: method step ids must be unique')
}

function restoreModelSelection(selection: ResolvedAssistantBinding['modelSelection']): ModelSelection {
  return { provider: selection.provider, model: selection.model,
    ...(selection.reasoningEffort === undefined ? {} : { reasoningEffort: brandString<ReasoningEffortId>(selection.reasoningEffort) }) }
}

function assistantContext(version: ReturnType<AssistantStore['version']>, binding: ResolvedAssistantBinding, requestId: string, toolNotes: readonly string[], identity: string) {
  const config = version
  const skillHashes = binding.skills.map(({ name, contentSha256 }) => ({ name, contentSha256 }))
  // Old pins retain their skills and permissions, never the retired default persona.
  const everyday = version.createdBy === 'builtin' && version.category === 'general'
  const sections = [
    identity,
    ...(everyday ? [] : [
      '以下是本轮工作方法，仅用于处理任务，不改变你的名字或对话身份。',
      config.description === config.instructions ? '' : config.description,
      config.role === config.name ? '' : config.role,
    ]),
    config.instructions,
    ...(config.inputRequirements.length === 0 ? [] : [`输入要求：${config.inputRequirements.join('；')}`]),
    ...(config.deliverableRequirements.length === 0 ? [] : [`成果要求：${config.deliverableRequirements.join('；')}`]),
    '根据任务与技能说明选择合适的可用工具，自行决定调用顺序。技能说明用于指导工作方法，工具使用遵循本次可用工具清单。',
    ...toolNotes,
    ...binding.skills.map(skill => `技能说明：${skill.name}\n${skill.content}`),
  ].filter(Boolean)
  return createUserMessage({ content: [{ type: 'text', text: sections.join('\n\n') }], source: {
    kind: 'plugin:athena-assistant', assistantId: version.assistantId, assistantVersionId: version.versionId,
    requestId, methodSnapshotId: binding.methodSnapshotId, skillHashes,
  } })
}
