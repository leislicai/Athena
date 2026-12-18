import { brandString } from '@athena/platform/brand'
import type { RemoteResult } from '@athena/platform/typert-protocol'
import type { SessionId } from '@athena/platform/session/types'
import type {
  AthenaPersonalToolConfig, AthenaToolConnectionConfig, AthenaToolConnectionSaveRequest,
  AthenaToolConnectionProbeValue, AthenaSkillDetail, AthenaSkillSaveRequest,
  AthenaAssistantCategory, AthenaAssistantConfig, AthenaAssistantGetValue, AthenaAssistantState,
  AthenaAssistantSummary
} from '@athena/contracts'
import * as capabilities from './assistants/capabilities.ts'
import * as tools from './assistants/tools.ts'
import * as selection from './assistants/selection.ts'
import * as profiles from './assistants/profiles.ts'
import { type AssistantRemoteFace, type AssistantChoice, type AssistantState } from './assistants/contracts.ts'

export * from './assistants/contracts.ts'

/** State and actions shared by the assistants operations. */
export type AssistantStoreAccess = ReturnType<AssistantStore['createAccess']>


const INITIAL: AssistantState = {
  sessionId: null,
  capabilities: null,
  capabilitiesLoading: false,
  skillsLoading: false,
  toolsLoading: false,
  skillsError: false,
  toolsError: false,
  toolSources: null,
  toolSourcesLoading: false,
  toolSourceError: null,
  assistants: [],
  options: null,
  detail: null,
  taskSelections: {},
  executions: {},
  requestChoice: null,
  loading: false,
  busy: false,
  error: null,
  notice: null,
}

/** Read-through store for M4 assistant configuration and adoption facts. */
export class AssistantStore {
  private readonly access = this.createAccess()

  private createAccess() {
    const owner = this
    return {
      get detailAssistantId() { return owner.detailAssistantId },
      set detailAssistantId(value: AssistantStore['detailAssistantId']) { owner.detailAssistantId = value },
      get detailRequest() { return owner.detailRequest },
      set detailRequest(value: AssistantStore['detailRequest']) { owner.detailRequest = value },
      get disposed() { return owner.disposed },
      set disposed(value: AssistantStore['disposed']) { owner.disposed = value },
      get generation() { return owner.generation },
      set generation(value: AssistantStore['generation']) { owner.generation = value },
      isCurrent: owner.isCurrent.bind(owner),
      load: owner.load.bind(owner),
      loadCapabilities: owner.loadCapabilities.bind(owner),
      loadDetail: owner.loadDetail.bind(owner),
      loadExecution: owner.loadExecution.bind(owner),
      loadSkills: owner.loadSkills.bind(owner),
      loadTaskSelection: owner.loadTaskSelection.bind(owner),
      loadToolSources: owner.loadToolSources.bind(owner),
      loadTools: owner.loadTools.bind(owner),
      mutate: owner.mutate.bind(owner),
      patch: owner.patch.bind(owner),
      get pendingExecutions() { return owner.pendingExecutions },
      refreshToolChoices: owner.refreshToolChoices.bind(owner),
      get remote() { return owner.remote },
      get skillRead() { return owner.skillRead },
      set skillRead(value: AssistantStore['skillRead']) { owner.skillRead = value },
      sourceAction: owner.sourceAction.bind(owner),
      get state() { return owner.state },
      set state(value: AssistantStore['state']) { owner.state = value },
      get taskSelectionRequests() { return owner.taskSelectionRequests },
      get toolRead() { return owner.toolRead },
      set toolRead(value: AssistantStore['toolRead']) { owner.toolRead = value },
    }
  }

  private state: AssistantState = INITIAL
  private readonly listeners = new Set<() => void>()
  private skillRead = 0
  private toolRead = 0
  private generation = 0
  private disposed = false
  private detailRequest = 0
  private detailAssistantId: string | null = null
  private readonly taskSelectionRequests = new Map<string, number>()
  private readonly pendingExecutions = new Map<string, { refreshAfter: boolean; promise: Promise<void> }>()

  /** @param remote - generated Athena assistant Remote methods. */
  constructor(private readonly remote: AssistantRemoteFace) {}

  /** @returns current client state. */
  getSnapshot = (): AssistantState => this.state

  /** @param listener - change listener. @returns unsubscribe. */
  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  /** Ignore responses and release subscribers after the plugin scope closes. */
  dispose(): void {
    this.disposed = true
    this.generation += 1
    this.listeners.clear()
  }

  /** Read the directory immediately, with optional current-session capability choices. */
  async load(sessionId: string | null = this.state.sessionId): Promise<void> {
    if (this.disposed) return
    if (this.state.sessionId !== sessionId) {
      this.generation += 1
      this.detailRequest += 1
      this.detailAssistantId = null
      this.taskSelectionRequests.clear()
      this.patch({ sessionId, skillsLoading: false, toolsLoading: false, skillsError: false, toolsError: false,
        detail: null, taskSelections: {}, executions: {}, requestChoice: null, loading: false, error: null })
    }
    const generation = ++this.generation
    this.patch({ loading: true, error: null })
    const current = (): boolean => this.isCurrent(generation, sessionId)
    try {
      const reads = await Promise.allSettled([
        this.remote.assistantsList({ includeDisabled: true }).then(result => {
          if (!current()) return
          if (!result.ok) {
            this.patch({ error: 'load' })
            return
          }
          const items = result.value.items
          const selected = items.find(item => item.assistantId === this.state.requestChoice?.assistantId && item.state === 'active')
          this.patch({ assistants: items, requestChoice: selected === undefined ? null
            : { assistantId: selected.assistantId, versionId: selected.headVersionId } })
        }),
        this.remote.assistantOptionsGet(sessionId === null ? {} : { sessionId: brandString<SessionId>(sessionId) }).then(result => {
          if (!current()) return
          if (result.ok) this.patch({ options: result.value })
          else this.patch({ error: 'load' })
        }),
      ])
      if (!current()) return
      if (reads.some(result => result.status === 'rejected')) this.patch({ error: 'load' })
      if (this.detailAssistantId !== null) await this.loadDetail(this.detailAssistantId)
    } finally {
      if (current()) this.patch({ loading: false })
    }
  }

  /** @returns independently refreshed skill and tool directories. */
  loadCapabilities(): Promise<void> {
    return capabilities.loadCapabilities(this.access)
  }

  /** @returns skill directory while tool discovery proceeds independently. */
  loadSkills(): Promise<void> {
    return capabilities.loadSkills(this.access)
  }

  /** @returns tools from the registered sources. */
  loadTools(): Promise<void> {
    return capabilities.loadTools(this.access)
  }

  /** @returns saved connection and plugin sources. */
  loadToolSources(): Promise<void> {
    return tools.loadToolSources(this.access)
  }

  /** @param config - unsaved form. @returns discovered tool names for confirmation. */
  previewToolConnection(config: AthenaToolConnectionConfig): Promise<AthenaToolConnectionProbeValue | null> {
    return tools.previewToolConnection(this.access, config)
  }

  /** @param request - confirmed connection. @returns completion. */
  saveToolConnection(request: AthenaToolConnectionSaveRequest): Promise<boolean> {
    return tools.saveToolConnection(this.access, request)
  }

  /** @param name - service identity. @returns completion. */
  removeToolConnection(name: string): Promise<boolean> {
    return tools.removeToolConnection(this.access, name)
  }

  /** @param name - configured service. */
  reconnectToolSource(name: string): Promise<void> {
    return tools.reconnectToolSource(this.access, name)
  }

  /** @param spec - DSH tool bundle source. @returns installation message. */
  installToolPlugin(spec: string): Promise<string | null> {
    return tools.installToolPlugin(this.access, spec)
  }

  private refreshToolChoices(): Promise<void> {
    return tools.refreshToolChoices(this.access)
  }

  private sourceAction<T>(operation: () => Promise<RemoteResult<T>>): Promise<T | null> {
    return tools.sourceAction(this.access, operation)
  }

  /** @param config - personal tool name and usage notes. @returns saved. */
  savePersonalTool(config: AthenaPersonalToolConfig): Promise<boolean> {
    return tools.savePersonalTool(this.access, config)
  }

  /** @param toolName - personal entry to remove. @returns removed. */
  removePersonalTool(toolName: string): Promise<boolean> {
    return tools.removePersonalTool(this.access, toolName)
  }

  /** @param skillId - installed or local skill identity. @returns instruction text and history. */
  readSkill(skillId: string): Promise<AthenaSkillDetail | null> {
    return capabilities.readSkill(this.access, skillId)
  }

  /** @param request - instruction-only draft. @returns saved skill or an actionable page failure. */
  saveSkill(request: AthenaSkillSaveRequest): Promise<AthenaSkillDetail | null> {
    return capabilities.saveSkill(this.access, request)
  }

  /** @param skillId - skill removed from future selection. @returns completion. */
  deleteSkill(skillId: string): Promise<boolean> {
    return capabilities.deleteSkill(this.access, skillId)
  }

  /** @param assistant - assistant removed from the directory. @returns completion. */
  deleteAssistant(assistant: AthenaAssistantSummary): Promise<boolean> {
    return profiles.deleteAssistant(this.access, assistant)
  }

  /** @param kind - skill or tool. @param id - identity. @param enabled - availability. */
  setCapabilityEnabled(kind: 'skill' | 'tool', id: string, enabled: boolean): Promise<void> {
    return capabilities.setCapabilityEnabled(this.access, kind, id, enabled)
  }

  /** Read one Host-owned immutable assistant history. */
  loadDetail(assistantId: string): Promise<void> {
    return profiles.loadDetail(this.access, assistantId)
  }

  /** Create and read back an immutable first version. */
  create(config: AthenaAssistantConfig): Promise<boolean> {
    return profiles.create(this.access, config)
  }

  /** Save a new immutable version against the exact Host head. */
  save(detail: AthenaAssistantGetValue, config: AthenaAssistantConfig): Promise<boolean> {
    return profiles.save(this.access, detail, config)
  }

  /** Clone one exact immutable version into a new identity at v1. */
  clone(detail: AthenaAssistantGetValue, versionId: string): Promise<boolean> {
    return profiles.clone(this.access, detail, versionId)
  }

  /** Change an assistant's active state without changing versions. */
  setState(assistant: AthenaAssistantSummary, state: AthenaAssistantState): Promise<boolean> {
    return profiles.setState(this.access, assistant, state)
  }

  /** Set the explicit default using the revision read from the Host. */
  setDefault(category: AthenaAssistantCategory, assistantId: string, versionId: string): Promise<boolean> {
    return profiles.setDefault(this.access, category, assistantId, versionId)
  }

  /** Read task's next-execution selection and its current execution pin. */
  loadTaskSelection(taskId: string, options: { readonly forceExecutionRefresh?: boolean } = {}): Promise<void> {
    return selection.loadTaskSelection(this.access, taskId, options)
  }

  /** Set a task's next-execution choice with revision protection. */
  setTaskSelection(taskId: string, choice: AssistantChoice | null): Promise<boolean> {
    return selection.setTaskSelection(this.access, taskId, choice)
  }

  /** Read an execution's exact assistant adoption and route provenance. */
  loadExecution(executionId: string, forceRefresh = false): Promise<void> {
    return selection.loadExecution(this.access, executionId, forceRefresh)
  }

  /** Select a helper for the next unsent prompt; no host fact changes yet. */
  setRequestChoice(choice: AssistantChoice | null): void {
    return selection.setRequestChoice(this.access, choice)
  }

  /** Arm a version for the exact Session prompt request. */
  setRequestSelection(sessionId: string, requestId: string, choice: AssistantChoice): Promise<boolean> {
    return selection.setRequestSelection(this.access, sessionId, requestId, choice)
  }

  /** Clear an armed selection after a prompt could not be admitted. */
  clearRequestSelection(sessionId: string, requestId: string): Promise<void> {
    return selection.clearRequestSelection(this.access, sessionId, requestId)
  }

  private async mutate<T>(
    call: () => Promise<RemoteResult<T>>,
    notice: NonNullable<AssistantState['notice']>,
  ): Promise<T | null> {
    this.patch({ busy: true, error: null, notice: null })
    try {
      const result = await call()
      if (!result.ok) { this.patch({ error: 'action' }); return null }
      this.patch({ notice })
      return result.value
    } catch (error: unknown) {
      console.warn('[athena-client] assistant action failed', error)
      this.patch({ error: 'action' })
      return null
    } finally {
      this.patch({ busy: false })
    }
  }

  private isCurrent(generation: number, sessionId?: string | null): boolean {
    return !this.disposed && generation === this.generation && (sessionId === undefined || this.state.sessionId === sessionId)
  }

  private patch(patch: Partial<AssistantState>): void {
    if (this.disposed) return
    this.state = { ...this.state, ...patch }
    for (const listener of this.listeners) listener()
  }
}
