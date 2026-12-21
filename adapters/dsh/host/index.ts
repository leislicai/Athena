import type {} from '@deepseek-ai/dsh-workspace'
import { ConversationWork } from './work/conversation-work.ts'
import { resourceRef } from '../../../contracts/resource-reference.ts'
/**
 * Athena application API: the `athena` Remote namespace.
 *
 * `bootstrap` reads the Athena application identity. `currentConversation`
 * reads or creates the single continuous conversation and stores its pointer in
 * the Athena domain. `observe` turns real durable changes of one DSH session
 * into business frames for the Athena client. Every method is declared with
 * Typert decorators; the build emits the Host reflection and the Client
 * contribution, and the Typert loader registers them when this package mounts.
 * @module @deepseek-ai/dsh-athena-app-api
 */

import { mkdirSync } from 'node:fs'
import { existsSync, realpathSync, statSync } from 'node:fs'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { homedir } from 'node:os'
import { basename, dirname, isAbsolute, join, relative, sep, resolve } from 'node:path'
import { createHash, randomUUID } from 'node:crypto'
import { readFile, realpath as realpathAsync } from 'node:fs/promises'
import { Service, type Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import type {} from '@deepseek-ai/dsh-api-session-controller'
import { getDshRuntimeVersion } from '@deepseek-ai/dsh-app-boot'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { SessionPromptRequest, SessionPromptValue, SessionRequestId } from '@deepseek-ai/dsh-api-session-controller/types'
import type {} from '@deepseek-ai/dsh-session'
import type {} from '@deepseek-ai/dsh-session-persistence'
import type { Domain, KvTable } from '@deepseek-ai/dsh-storage-domain'
import { Remote, RemoteError, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import type {} from '@deepseek-ai/dsh-tools'
import type {} from '@deepseek-ai/dsh-llm'
import type {} from '@deepseek-ai/dsh-working-directory'
import type {} from '@deepseek-ai/dsh-agent'
import type {} from '@deepseek-ai/dsh-agent-preset-registry'
import { athenaDomainSpec, CONTINUOUS_SESSION_KEY, type ContinuousSessionRecord } from './domain.ts'
import { openWorkDatabase } from '../../../service/work/schema.ts'
import { artifactValue, WorkStore } from '../../../service/work/store.ts'
import { SchedulePlans } from '../../../service/work/schedule-plans.ts'
import { ScheduleManager } from './work/schedule-manager.ts'
import { deleteSideChat } from './work/side-chat.ts'
import { installScheduleDelivery } from './work/schedule-delivery.ts'
import { ScheduleNotices } from '../../../service/work/schedule-notices.ts'
import { summaryReview } from './translation/preview-api.ts'
import { DelegationRuntime } from './translation/delegation.ts'
import { installMainSummary } from './work/main-summary.ts'
import { chatExcerpts, searchChatHistory } from '../../../service/work/chat-search.ts'
import { WorkRuntime } from './work/runtime.ts'
import { installWorkTools } from './work/tools.ts'
import { GoalStore } from '../../../service/goal/store.ts'
import { GoalPlanning } from '../../../service/goal/planning.ts'
import { GoalRuntime } from './goal/runtime.ts'
import { installGoalTools } from './goal/tools.ts'
import { installConversationCreationTools } from './goal/conversation-tools.ts'
import { readLibraryPreview } from './library-preview.ts'
import { LibraryStore } from '../../../service/library/store.ts'
import { programDirectories } from '../../../service/library/relocate.ts'
import { AthenaWorkingDirectory, resolveWorkingDirectory } from '../../../service/working-directory.ts'
import { LibraryRuntime } from './library/runtime.ts'
import { extractDocument, DOCUMENT_EXTRACTOR_NAME, DOCUMENT_EXTRACTOR_VERSION } from '../../../service/library/extractor.ts'
import { ContextRuntime } from '../../../service/work/context.ts'
import { normalizeProjectScope } from '../../../service/work/project-path.ts'
import { BUILTIN_SKILLS } from '../../../service/assistant/builtins.ts'
import { AssistantStore } from '../../../service/assistant/store.ts'
import { ToolConnections } from './assistant/tool-connections.ts'
import type { AthenaSkillsValue, AthenaToolsValue, AthenaToolConnectionConfig, AthenaToolConnectionSaveRequest,
  AthenaToolSourcesValue, AthenaToolConnectionRequest, AthenaToolConnectionProbeValue, AthenaToolPluginInstallRequest } from '../../../contracts/types.ts'
import { PersonalIdentity } from '../../../service/assistant/identity.ts'
import { CapabilityStore } from '../../../service/assistant/capabilities.ts'
import type { AthenaCapabilitiesRequest, AthenaCapabilitiesValue, AthenaSkillGetRequest, AthenaSkillSaveRequest,
  AthenaSkillDetail, AthenaCapabilityStateRequest, AthenaSkillDeleteRequest, AthenaAssistantDeleteRequest } from '../../../contracts/types.ts'
import { AssistantRuntime } from './assistant/runtime.ts'
import { ModelConnections } from './model-connections/service.ts'
import type { AthenaModelConnectionCheckRequest, AthenaModelConnectionsValue,
  AthenaModelConnectionValue, AthenaModelConnectionsFrame } from '../../../contracts/types.ts'
import { assistantContextProjection } from './assistant/message.ts'
import type {
  AthenaBootstrapValue,
  AthenaConversationSearchRequest,
  AthenaConversationSearchValue,
  AthenaConversationValue,
  AthenaCurrentConversationRequest,
  AthenaEventFrame,
  AthenaEventKind,
  AthenaObserveRequest,
  AthenaPlanApproveRequest,
  AthenaPlanGetRequest,
  AthenaPlanReviseRequest,
  AthenaPlanValue,
  AthenaTaskCancelRequest,
  AthenaTaskConfirmRequest,
  AthenaTaskDetail,
  AthenaTaskGetRequest,
  AthenaTaskRequirementRequest,
  AthenaTaskSelectRequest,
  AthenaWorkActionResult,
  AthenaWorkConversationRequest,
  AthenaSideChatChange, AthenaSideChatChangeValue, AthenaSummaryReviewRequest, AthenaSummaryReviewValue,
  AthenaWorkConversationValue,
  AthenaWorkEventsRequest,
  AthenaWorkFocusValue,
  AthenaWorkStreamFrame,
  AthenaWorkTodayValue,
  AthenaTaskQueryRequest,
  AthenaTaskQueryValue,
  AthenaResultsSeenRequest,
  AthenaActivityListRequest,
  AthenaActivityListValue,
  AthenaTaskPinRequest,
  AthenaTaskPauseRequest,
  AthenaTaskResumeRequest,
  AthenaGoalAcceptResult,
  AthenaGoalAcceptSuggestionRequest,
  AthenaGoalConfirmAchievedRequest,
  AthenaGoalDeleteRequest,
  AthenaGoalCreateRequest,
  AthenaGoalListValue,
  AthenaGoalLinkTaskRequest,
  AthenaGoalLinkTaskValue,
  AthenaGoalSuggestWorkRequest,
  AthenaGoalSuggestWorkValue,
  AthenaGoalSuggestionsRequest,
  AthenaGoalSuggestionsValue,
  AthenaGoalUpdateRequest,
  AthenaGoalValue,
  AthenaLibraryBrowseEntry,
  AthenaLibraryFilePickImportRequest,
  AthenaLibraryFileValue,
  AthenaLibraryVersionValue,
  AthenaLibraryFileGetRequest,
  AthenaLibraryFileReadRequest,
  AthenaLibraryListRequest, AthenaLibraryOrganizeRequest,
  AthenaLibraryLinkAddRequest,
  AthenaLibraryLinkRemoveRequest,
  AthenaLibraryLinksListRequest,
  AthenaLibraryManagedBrowseRequest,
  AthenaLibraryPage,
  AthenaLibraryRefreshRequest,
  AthenaLibraryRootAttachRequest,
  AthenaLibraryRootBrowseRequest,
  AthenaLibraryRootDetachRequest, AthenaLibraryManagedEditRequest, AthenaLibraryRootUpdateRequest,
  AthenaLibraryRootRegisterFileRequest,
  AthenaLibraryRootsValue,
  AthenaWorkingDirectoryRelocateRequest,
  AthenaWorkingDirectoryRelocateValue,
  AthenaMessageResourcesGetRequest,
  AthenaMessageResourcesBatchGetRequest,
  AthenaResourceLinkValue,
  AthenaTaskInputsGetRequest,
  AthenaTaskInputsSetRequest,
  AthenaExecutionFileInputsGetRequest,
  AthenaExecutionFileInputsValue,
  AthenaLibrarySendWithResourcesRequest,
  AthenaAssistantOptionsRequest,
  AthenaAssistantOptionsValue,
  AthenaAssistantsListRequest,
  AthenaAssistantsListValue,
  AthenaAssistantGetRequest,
  AthenaAssistantGetValue,
  AthenaAssistantCreateRequest,
  AthenaAssistantVersionSaveRequest,
  AthenaAssistantMutationValue,
  AthenaAssistantStateSetRequest,
  AthenaAssistantStateSetValue,
  AthenaAssistantCloneRequest,
  AthenaAssistantDefaultSetRequest,
  AthenaAssistantDefaultValue,
  AthenaAssistantRequestSelectionSetRequest,
  AthenaAssistantRequestSelectionValue,
  AthenaAssistantRequestSelectionClearRequest,
  AthenaAssistantRequestSelectionClearValue,
  AthenaTaskAssistantSelectionSetRequest,
  AthenaTaskAssistantSelectionGetRequest,
  AthenaTaskAssistantSelectionValue,
  AthenaExecutionAssistantGetRequest,
  AthenaExecutionAssistantGetValue,
  AthenaProjectRequestSelectionSetRequest,
  AthenaProjectRequestSelectionValue,
  AthenaProjectExecutionGetRequest,
  AthenaProjectExecutionGetValue,
  AthenaProjectPlanScope,
} from '../../../contracts/types.ts'
import { PLUGIN_VERSION } from '../../../service/version.ts'
import { goalOverview, replaceGoalMaterials } from '../../../service/goal/workspace.ts'
import type * as M3B from '../../../contracts/types.ts'

declare module '@deepseek-ai/cordis' {
  interface Context {
    athenaOfficeRuntime: {
      ensure(): Promise<M3B.AthenaOfficeRuntimeValue>
    }
  }
}


/**
 * Durable session event types that carry a business fact, and the kind they
 * become. Every other event type is not reported: the Athena client reads
 * messages from the session service, not from this stream.
 */
const KIND_BY_EVENT_TYPE: Readonly<Record<string, AthenaEventKind | undefined>> = {
  'user/message': 'user-message',
  'assistant/message': 'assistant-message',
  'turn/start': 'turn-start',
  'turn/end': 'turn-end',
}

/** Athena app-api deployment settings. */
export interface Config {
  /** Absolute initial working directory for a data set that has not recorded one; omitted means `~/Documents/Athena`. */
  workingDirectory?: string
  /** Time limit for one short model connection probe. */
  connectionCheckTimeoutMs?: number
  /** Cooperative time budget for each text-only Lab child, including startup. */
  delegationTimeoutMs?: number
}

/**
 * Host service behind the generated `ctx.remote.athena` namespace.
 *
 * The service owns no global subscription: `observe` attaches one listener per
 * stream and detaches it when the consumer stops reading or aborts.
 */
export class AthenaAppApi extends TypertRemoteService {
  /**
   * Athena assistant operations also consume the registered skill, preset,
   * and live-agent services. Core and Web bundles provide these before Athena;
   * the `agents` → `agentPresets` dependency has no path back to Athena.
   */
  static inject = [
    'typert', 'systemPrompt', 'storageDomain', 'sessionController', 'sessionPersistence', 'sessions', 'tools', 'athenaMemory',
    'llm', 'workingDirectory', 'skills', 'agentPresets', 'agents', 'credentials', 'settings', 'mcpManager', 'pluginManager',
  ]

  static Config: z<Config> = z.object({
    delegationTimeoutMs: z.number().min(1000).max(120000).default(45000),
    connectionCheckTimeoutMs: z.number().min(1000).default(15000).description(
      'Time limit in milliseconds for one short model connection probe.'),
    workingDirectory: z.string().description('Absolute initial working directory for a data set that has not recorded one.'),
  })

  private modelConnections!: ModelConnections

  private pointer: KvTable<'current', ContinuousSessionRecord> | undefined
  private chain: Promise<unknown> = Promise.resolve()
  private store: WorkStore | undefined
  private runtime: WorkRuntime | undefined
  private goals: GoalStore | undefined
  private goalRuntime: GoalRuntime | undefined
  private goalPlanning!: GoalPlanning
  private library: LibraryStore | undefined
  private contextRuntime: import('../../../service/work/context.ts').ContextRuntime | undefined
  private identity!: PersonalIdentity
  private capabilityStore!: CapabilityStore
  private toolConnections!: ToolConnections
  private assistantStore: AssistantStore | undefined
  private assistantRuntime: AssistantRuntime | undefined
  private workingDirectory: AthenaWorkingDirectory | undefined
  private dshHome: string | undefined

  /** @returns the current experiment settings for this profile. */
  @Remote('labGet')
  labGet(): M3B.AthenaLabSettings { return this.work().translation.lab.view() }

  @Remote('questionPreferenceSet')
  questionPreferenceSet(request: M3B.AthenaQuestionUpdate): M3B.AthenaLabSettings {
    const store=this.work()
    return store.atomic(()=>{
      store.translation.lab.preferences.update(request)
      return store.translation.lab.view()
    })
  }

  /** @param request - the single switch the user changed. @returns settings after the change. */
  @Remote('labSet')
  labSet(request: M3B.AthenaLabUpdate): M3B.AthenaLabSettings {
    const store = this.work()
    return store.atomic(() => {
      store.translation.lab.set(request.key,request.enabled,request.scope)
      return store.translation.lab.view()
    })
  }

  /** Read the skill catalog, server tool profiles, and revisioned assistant defaults for one Session. */
  @Remote('assistantOptionsGet')
  assistantOptionsGet(request: AthenaAssistantOptionsRequest): Promise<AthenaAssistantOptionsValue> {
    return this.assistantRuntimeValue().options(request.sessionId, new AbortController().signal)
  }

  /** @param request - current session. @returns independent skills and atomic tools. */
  @Remote('capabilitiesGet')
  capabilitiesGet(request: AthenaCapabilitiesRequest): Promise<AthenaCapabilitiesValue> {
    return this.assistantRuntimeValue().capabilityCatalog(request.sessionId, new AbortController().signal)
  }

  /** @param request - selected session environment. @returns skills independently from tools. */
  @Remote('skillsGet')
  skillsGet(request: AthenaCapabilitiesRequest): Promise<AthenaSkillsValue> {
    return this.assistantRuntimeValue().skillsCatalog(request.sessionId, new AbortController().signal)
  }

  /** @param request - selected session environment. @returns tools independently from skills. */
  @Remote('toolsGet')
  toolsGet(request: AthenaCapabilitiesRequest): Promise<AthenaToolsValue> {
    return this.assistantRuntimeValue().toolsCatalog(request.sessionId)
  }

  /** @param request - personal presentation of a registered operation. */
  @Remote('personalToolSave')
  personalToolSave(request: import('../../../contracts/types.ts').AthenaPersonalToolConfig): void {
    if (this.assistantRuntimeValue().isSystemTool(request.toolName)) throw new Error('应用内部能力由 Athena 管理。')
    this.capabilityStore.savePersonalTool(request)
  }

  /** @param request - operation whose personal entry is removed. */
  @Remote('personalToolRemove')
  personalToolRemove(request: import('../../../contracts/types.ts').AthenaPersonalToolRemoveRequest): void {
    this.capabilityStore.removePersonalTool(request.toolName)
  }

  /** @returns managed MCP connections and installed tool plugins. */
  @Remote('toolSourcesGet')
  toolSourcesGet(): Promise<AthenaToolSourcesValue> { return this.toolConnections.list() }

  /** @param request - unsaved connection form. @returns discovered operations before saving. */
  @Remote('toolConnectionPreview')
  toolConnectionPreview(request: AthenaToolConnectionConfig): Promise<AthenaToolConnectionProbeValue> {
    return this.toolConnections.preview(request)
  }

  /** @param request - confirmed form. @returns saved sources. */
  @Remote('toolConnectionSave')
  toolConnectionSave(request: AthenaToolConnectionSaveRequest): Promise<AthenaToolSourcesValue> {
    return this.toolConnections.save(request)
  }

  /** @param request - source identity. @returns remaining sources. */
  @Remote('toolConnectionRemove')
  toolConnectionRemove(request: AthenaToolConnectionRequest): Promise<AthenaToolSourcesValue> {
    return this.toolConnections.remove(request.name, request.expectedRevision)
  }

  /** @param request - saved source. @returns connection status after reconnection. */
  @Remote('toolConnectionReconnect')
  toolConnectionReconnect(request: AthenaToolConnectionRequest): Promise<AthenaToolSourcesValue> {
    return this.toolConnections.reconnect(request.name)
  }

  /** @param request - DSH bundle spec. @returns installation message. */
  @Remote('toolPluginInstall')
  toolPluginInstall(request: AthenaToolPluginInstallRequest): Promise<{ readonly restartRequired: boolean; readonly message: string }> {
    return this.toolConnections.install(request.spec)
  }

  /** @param request - skill and session. @returns instructions and version history. */
  @Remote('skillGet')
  skillGet(request: AthenaSkillGetRequest): Promise<AthenaSkillDetail> {
    return this.assistantRuntimeValue().skillGet(request.sessionId, request.skillId)
  }

  /** @param request - instruction-only skill draft. @returns saved local skill. */
  @Remote('skillSave')
  skillSave(request: AthenaSkillSaveRequest): AthenaSkillDetail { return this.capabilityStore.save(request) }

  /** @param request - removed skill. @returns completion. */
  @Remote('skillDelete')
  skillDelete(request: AthenaSkillDeleteRequest): { readonly deleted: boolean } {
    this.capabilityStore.delete(request.skillId)
    return { deleted: true }
  }

  /** @param request - removed assistant and revision. @returns completion. */
  @Remote('assistantDelete')
  assistantDelete(request: AthenaAssistantDeleteRequest): { readonly deleted: boolean } {
    this.assistantStoreValue().delete(request.assistantId, request.expectedUpdatedAt)
    return { deleted: true }
  }

  /** @param request - capability state change. @returns committed availability. */
  @Remote('capabilityStateSet')
  capabilityStateSet(request: AthenaCapabilityStateRequest): { readonly enabled: boolean } {
    if (request.kind === 'tool' && this.assistantRuntimeValue().isSystemTool(request.id)) return { enabled: true }
    this.capabilityStore.setEnabled(request.kind, request.id, request.enabled)
    return { enabled: request.enabled }
  }

  /** List assistant identities and their current immutable heads. */
  @Remote('assistantsList')
  assistantsList(request: AthenaAssistantsListRequest): AthenaAssistantsListValue {
    return { items: this.assistantStoreValue().list(request.category, request.includeDisabled ?? false) }
  }

  /** Read one assistant and its exact version history. */
  @Remote('assistantGet')
  assistantGet(request: AthenaAssistantGetRequest): AthenaAssistantGetValue {
    return this.assistantStoreValue().get(request.assistantId)
  }

  /** Create a validated assistant as immutable version one. */
  @Remote('assistantCreate')
  async assistantCreate(request: AthenaAssistantCreateRequest): Promise<AthenaAssistantMutationValue> {
    const skills = await this.assistantRuntimeValue().validate(request.sessionId, request.config, new AbortController().signal)
    return this.assistantStoreValue().create(request.config, skills)
  }

  /** Save and validate a new immutable version against the expected head. */
  @Remote('assistantVersionSave')
  async assistantVersionSave(request: AthenaAssistantVersionSaveRequest): Promise<AthenaAssistantMutationValue> {
    const skills = await this.assistantRuntimeValue().validate(request.sessionId, request.config, new AbortController().signal)
    return this.assistantStoreValue().saveVersion(request.assistantId, request.expectedHeadVersionId, request.config, skills)
  }

  /** Change enabled state without changing existing versions. */
  @Remote('assistantStateSet')
  assistantStateSet(request: AthenaAssistantStateSetRequest): AthenaAssistantStateSetValue {
    return { assistant: this.assistantStoreValue().setState(request.assistantId, request.expectedUpdatedAt, request.state) }
  }

  /** Copy one exact source version into a new identity as version one. */
  @Remote('assistantClone')
  assistantClone(request: AthenaAssistantCloneRequest): AthenaAssistantMutationValue {
    return this.assistantStoreValue().clone(request.sourceAssistantId, request.sourceVersionId)
  }

  /** Select the immutable assistant version used for new requests in one category. */
  @Remote('assistantDefaultSet')
  assistantDefaultSet(request: AthenaAssistantDefaultSetRequest): AthenaAssistantDefaultValue {
    return this.assistantStoreValue().setDefault(request.category, request.assistantId, request.versionId, request.expectedDefaultRevision)
  }

  /** Arm a saved assistant version for the Session prompt identified by requestId. */
  @Remote('assistantRequestSelectionSet')
  assistantRequestSelectionSet(request: AthenaAssistantRequestSelectionSetRequest): AthenaAssistantRequestSelectionValue {
    this.assistantStoreValue().setRequestSelection(request.sessionId, request.requestId, request.assistantId, request.versionId)
    const selection = this.assistantStoreValue().requestSelection(request.sessionId, request.requestId)
    if (selection === undefined) throw new Error('athena-assistant: request selection was not saved')
    return { ...request, state: selection.state }
  }

  /** Clear a request selection that has not reached step setup. */
  @Remote('assistantRequestSelectionClear')
  assistantRequestSelectionClear(request: AthenaAssistantRequestSelectionClearRequest): AthenaAssistantRequestSelectionClearValue {
    return { cleared: this.assistantStoreValue().clearRequestSelection(request.sessionId, request.requestId) }
  }

  /** Set the assistant for a task's next execution. */
  @Remote('taskAssistantSelectionSet')
  taskAssistantSelectionSet(request: AthenaTaskAssistantSelectionSetRequest): AthenaTaskAssistantSelectionValue {
    return this.assistantRuntimeValue().setTaskSelection(
      request.taskId, request.expectedSelectionRevision, request.assistantId, request.versionId,
    )
  }

  /** Read a task's next assistant selection and current execution pin. */
  @Remote('taskAssistantSelectionGet')
  taskAssistantSelectionGet(request: AthenaTaskAssistantSelectionGetRequest): AthenaTaskAssistantSelectionValue {
    return this.assistantRuntimeValue().taskSelection(request.taskId)
  }

  /** Read the assistant version and actual route adopted by one execution. */
  @Remote('executionAssistantGet')
  executionAssistantGet(request: AthenaExecutionAssistantGetRequest): AthenaExecutionAssistantGetValue {
    return this.assistantRuntimeValue().execution(request.executionId)
  }

  /**
   * @param ctx - Host context owning the Remote binding, the pointer domain, and the session services.
   * @param config - deployment settings; `workingDirectory` seeds a data set that has not recorded one.
   */
  constructor(ctx: Context, private readonly config: Config) {
    super(ctx, 'athenaAppApi', { namespace: 'athena' })
  }

  /**
   * Open the Athena pointer domain once and release it with this plugin.
   *
   * The domain is opened here rather than lazily so a missing storage backend
   * fails the plugin at load instead of turning every call into "no session".
   */
  protected async [Service.init](): Promise<void> {
    this.modelConnections = new ModelConnections(this.ctx, this.config.connectionCheckTimeoutMs ?? 15000)
    const disposeAssistantProjection = this.ctx.sessions.registerMessageProjection(assistantContextProjection)
    this.ctx.effect(() => () => disposeAssistantProjection(), 'athena-app-api: assistant context projection')
    const domain: Domain<typeof athenaDomainSpec> = await this.ctx.storageDomain.open(athenaDomainSpec)
    this.ctx.effect(() => () => domain.close(), 'athena-app-api: close pointer domain')
    this.pointer = domain.table('continuous_session')
    const home = process.env.DSH_HOME ?? join(homedir(), '.dsh')
    this.dshHome = home
    const databasePath = join(home, 'storages', 'athena-work.sqlite')
    mkdirSync(dirname(databasePath), { recursive: true, mode: 0o700 })
    const db = await openWorkDatabase(databasePath)
    this.ctx.effect(() => () => { db.close() }, 'athena-app-api: close work database')
    const store = new WorkStore(db)
    store.recoverInterrupted()
    this.store = store
    const assistantStore = new AssistantStore(db, operation => store.atomic(operation))
    for (const skill of BUILTIN_SKILLS) this.ctx.skills.register({ name: skill.id, description: skill.description,
      content: skill.content, source: 'bundled', provider: 'Athena' })
    assistantStore.seedBuiltins()
    this.assistantStore = assistantStore
    const capabilities = new CapabilityStore(db, operation => store.atomic(operation))
    this.capabilityStore = capabilities
    this.toolConnections = new ToolConnections(this.ctx)
    this.identity = new PersonalIdentity(db)
    const assistantRuntime = new AssistantRuntime(this.ctx, assistantStore, store, capabilities,
      () => this.workingDirectory!.root(), () => this.identity.guidance())
    this.ctx.tools.guard(exec => exec.name === 'schedule_create' || exec.name === 'schedule_edit'
      ? '请通过 athena_schedule 管理定时任务，使用用户指定的资料和投递位置。' : undefined)
    this.ctx.tools.guard(exec => assistantRuntime.isSystemTool(exec.name) || capabilities.enabled('tool', exec.name)
      ? undefined : '该工具已在工具管理中停用')
    this.assistantRuntime = assistantRuntime
    const workingDirectory = new AthenaWorkingDirectory(resolveWorkingDirectory({
      recorded: LibraryStore.recordedManagedRoot(db), configured: this.config.workingDirectory ?? (process.env.ATHENA_PERSONAL_HOME === home ? process.env.ATHENA_DOCUMENTS_ROOT : undefined), home: homedir(),
    }))
    const library = new LibraryStore(db, workingDirectory, store)
    await library.recordManagedRoot()
    this.workingDirectory = workingDirectory
    library.setDocumentParserProvider(async () => ({
      name: DOCUMENT_EXTRACTOR_NAME,
      version: DOCUMENT_EXTRACTOR_VERSION,
      extract: async (path, mimeType, name) => extractDocument(path, mimeType, name, await this.ensureOfficeRuntime()),
    }))
    this.library = library
    const libraryRuntime = new LibraryRuntime(library)
    const currentMain = () => this.pointer?.get(CONTINUOUS_SESSION_KEY)?.sessionId
    const goals = new GoalStore(db, store, currentMain)
    goals.recoverGenerations()
    this.goals = goals
    const memory = this.memoryService()
    // oxlint-disable-next-line typescript/no-explicit-any -- The @athena/memory service is plain JavaScript without type declarations.
    memory.setEventSink((event: any) => store.atomic(() => store.append(event.type, {
      taskId: event.sourceTaskId,
      payload: {
        ...(event.memoryRequestId ? { memoryRequestId: event.memoryRequestId } : {}),
        ...(event.memoryId ? { memoryId: event.memoryId } : {}),
        ...(event.revision === undefined ? {} : { memoryRevision: event.revision }),
        ...(event.state ? { memoryState: event.state } : {}), ...(event.category ? { category: event.category } : {}),
        ...(event.saveOrigin ? { saveOrigin: event.saveOrigin } : {}),
        ...(event.sourceUserRequestId ? { sourceUserRequestId: event.sourceUserRequestId } : {}),
        ...(event.sourceToolCallId ? { sourceToolCallId: event.sourceToolCallId } : {}),
        ...(event.sourceSessionId ? { sourceSessionId: event.sourceSessionId } : {}),
        ...(event.sourceUserSeq === undefined ? {} : { sourceUserSeq: event.sourceUserSeq }),
        ...(event.sourceTaskTitle ? { sourceTaskTitle: event.sourceTaskTitle } : {}),
      },
    })))
    const contextRuntime = new ContextRuntime(this.ctx.llm, store, goals, library, memory,
      (executionId, sessionId, taskId, requestId) => {
        assistantRuntime.adoptExecution(executionId, sessionId, taskId, requestId)
        return assistantStore.executionAssistant(executionId)
      }, (sessionId, requestId) => assistantRuntime.bindingSnapshotForRequest(sessionId, requestId))
    this.contextRuntime = contextRuntime
    this.goalPlanning = new GoalPlanning(() => workingDirectory.root(), library, store)
    const goalRuntime = new GoalRuntime(this.ctx, goals, store, this.goalPlanning)
    this.goalRuntime = goalRuntime
    const disposeGoalRuntime = goalRuntime.install()
    installGoalTools(this.ctx, goalRuntime)
    const runtime = new WorkRuntime(this.ctx, store, goals, sessionId => goalRuntime.isGoalTurn(sessionId), libraryRuntime, contextRuntime,
      (sessionId, requestId, userSeq) => memory.attachUserRequestSequence(sessionId, requestId, userSeq),
      workingDirectory,
      (taskId, sessionId, requestId) => assistantStore.queueTaskSelectionFromRequest(taskId, sessionId, requestId))
    memory.setToolProvenanceResolver((sessionId: string) => runtime.memoryProvenance(sessionId))
    this.runtime = runtime
    this.scheduleManager = new ScheduleManager(this.ctx, new SchedulePlans(db, store), store, runtime, currentMain, library, () => this.ensureOfficeRuntime())
    this.scheduleManager.register()
    installScheduleDelivery(this.ctx, store, new ScheduleNotices(db), runtime, currentMain, this.scheduleManager)
    const disposeRuntime = runtime.install()
    const disposeAssistantSetup = this.ctx.on('agent/step-setup', async (payload, next) => {
      const upstream = await next()
      if (payload.agent.session.header.origin === 'subagent' || goalRuntime.isGoalTurn(payload.agent.session.id)) return upstream
      const assistant = await assistantRuntime.setup(payload, runtime.bindingForTurn(payload.agent.session.id, payload.turn))
      const { allowedToolNames: assistantAllowed, contextMessages: assistantContext, ...assistantOverrides } = assistant
      const upstreamAllowed = upstream.allowedToolNames
      const allowedToolNames = upstreamAllowed === undefined ? assistantAllowed
        : assistantAllowed === undefined ? upstreamAllowed
          : assistantAllowed.filter(name => upstreamAllowed.includes(name))
      return { ...upstream, ...assistantOverrides,
        contextMessages: [...(upstream.contextMessages ?? []), ...(assistantContext ?? [])],
        ...(allowedToolNames === undefined ? {} : { allowedToolNames }) }
    })
    const disposeAssistantRoutePin = this.ctx.on('session/event', (session, event) => {
      if (event.type !== 'request/header') return
      const binding = runtime.bindingOf(session.id)
      if (binding === undefined) return
      const config = event.data.header.config
      const route = { provider: config.provider, model: config.model,
        ...(config.reasoningEffort === undefined ? {} : { reasoningEffort: config.reasoningEffort }) }
      assistantRuntime.pinRequestRoute(session.id, binding.execution_id ?? undefined, binding.request_id, route)
      store.updateRequestSnapshotAssistantRoute(binding.request_id, route)
      if (binding.execution_id !== null) {
        const adoption = assistantStore.executionAssistant(binding.execution_id)
        if (adoption !== undefined) store.updateExecutionBaselineAssistant(binding.execution_id, adoption)
      }
    })
    new DelegationRuntime(this.ctx, store, runtime, currentMain, this.config.delegationTimeoutMs ?? 45000).install()
    installWorkTools(this.ctx, store, runtime, library, async () => (await this.ensureOfficeRuntime()).python.executable)
    installMainSummary(this.ctx, store, runtime, currentMain)
    installConversationCreationTools(this.ctx, goals, runtime)
    new ConversationWork(this.ctx, store, goals, library, runtime,
      (taskId, requestId, instruction, sessionId) => this.resumeWork(taskId, requestId, instruction, sessionId),
      (session, query, mainOnly, signal) => this.historyFor(session, query, mainOnly, signal)).install()
    const disposeProjectCommandCapture = this.ctx.on('tools/execute', async (exec, next) => {
      const result = await next()
      if (exec.name !== 'bash' || result.isError || exec.agent === undefined) return result
      const args = exec.arguments as { command?: unknown; run_in_background?: unknown }
      if (typeof args.command !== 'string' || args.run_in_background === true) return result
      const value = result.value as {
        cwd?: unknown
        exitCode?: unknown
        signal?: unknown
        timedOut?: unknown
        aborted?: unknown
        stdout?: { text?: unknown; truncated?: unknown }
        stderr?: { text?: unknown; truncated?: unknown }
      }
      if (typeof value.cwd !== 'string' || value.exitCode === undefined || value.stdout === undefined || value.stderr === undefined) return result
      const execution = runtime.executionOf(exec.agent.session.id)
      if (execution === undefined || store.projectBinding(execution.execution_id) === undefined) return result
      store.saveProjectCommand(execution.execution_id, String(exec.callId), args.command, {
        cwd: value.cwd, exitCode: value.exitCode, ...(value.signal === undefined ? {} : { signal: value.signal }),
        timedOut: value.timedOut === true, aborted: value.aborted === true,
        stdout: { text: typeof value.stdout.text === 'string' ? value.stdout.text : '', truncated: value.stdout.truncated === true },
        stderr: { text: typeof value.stderr.text === 'string' ? value.stderr.text : '', truncated: value.stderr.truncated === true },
      })
      return result
    })
    this.ctx.tools.guard((exec) => {
      if (exec.agent === undefined || exec.agent.session.header.origin === 'subagent') {
        return undefined
      }
      const name = exec.name
      const intentRefusal = runtime.guardIntent(exec.agent.session.id, name, exec.arguments)
      if (intentRefusal) return intentRefusal
      if (runtime.isScheduledTurn(exec.agent.session.id)) {
        return name === 'web_search' || name === 'web_fetch' ? undefined : '定时执行仅使用指定的资料；需要进一步操作时，请在结果中请求用户确认。'
      }
      if (goalRuntime.isGoalTurn(exec.agent.session.id)) {
        return name === 'athena_goal_suggestions' ? undefined : '当前回合用于提交目标工作建议，只能调用 athena_goal_suggestions。'
      }
      if (name === 'athena_goal_suggestions') return '只能在有效的目标建议生成回合中调用该工具。'
      const mutating = name === 'write' || name === 'edit' || name === 'apply_patch' || name === 'bash'
      if (!mutating && name !== 'athena_work_report' && name !== 'athena_step_update') return undefined
      const task = runtime.taskOf(exec.agent.session.id)
      if (task === undefined) return mutating ? '先调用 athena_work_start 登记当前工作。' : undefined
      if (task.status === 'cancelled' || task.status === 'confirmed') return '该工作已结束，不要再修改或报告。'
      if (mutating) {
        const workspace = store.taskWorkspacePath(task.task_id)
        if (workspace === undefined || store.taskWorkspaceState(task.task_id) !== 'ready') return '工作目录将在下一步接纳后创建；请等待下一步再修改文件或运行命令。'
        const current = this.ctx.workingDirectory.get(exec.agent.session)
        const expected = resolve(runtime.workspaceRootPath(), workspace)
        const execution = runtime.executionOf(exec.agent.session.id)
        const project = execution === undefined ? undefined : store.projectBinding(execution.execution_id)
        try {
          const actual = realpathSync(current)
          const taskRoot = realpathSync(expected)
          const projectRoot = project === undefined ? undefined : realpathSync(project.project_root)
          if (actual !== taskRoot && actual !== projectRoot) return '当前工作目录尚未切换到此任务或已确认的项目目录；请等待下一步接纳后再修改文件或运行命令。'
          if (actual === projectRoot && project === undefined) return '项目目录尚未由已确认计划授权写入。'
        } catch { return '当前任务目录不可用；请等待下一步恢复后再修改文件或运行命令。' }
      }
      const proposed = store.proposedPlan(task.task_id)
      if (proposed !== undefined) return `计划 v${String(proposed.version)} 等待用户确认，确认前不要继续修改。`
      if (task.complexity === 'complex' && store.approvedPlan(task.task_id) === undefined && (mutating || name === 'athena_work_report')) return '先提交计划并等待用户确认。'
      return undefined
    })
    this.ctx.effect(() => () => {
      disposeRuntime()
      disposeAssistantSetup()
      disposeAssistantRoutePin()
      disposeProjectCommandCapture()
      disposeGoalRuntime()
    }, 'athena-app-api: dispose work runtimes')
  }

  /**
   * Read the Athena application identity.
   * @returns fixed product identity, this package's version, and the running DSH runtime version.
   */
  @Remote('bootstrap')
  bootstrap(): AthenaBootstrapValue {
    return { app: 'athena', pluginVersion: PLUGIN_VERSION, dshVersion: getDshRuntimeVersion() }
  }

  /**
   * Read all Athena goals in stable update order.
   * @returns goals sorted by updatedAt and goalId descending.
   */
  @Remote('goalList')
  async goalList(): Promise<AthenaGoalListValue> {
    // Wait for any in-flight migration without creating a new session from a list read.
    await this.chain
    return { goals: this.goalStore().list() }
  }

  /**
   * Create one active long-term goal.
   * @param request - goal title and optional business-text outcome/condition.
   * @returns the persisted goal with revision and progress summary.
   */
  @Remote('goalCreate')
  goalCreate(request: AthenaGoalCreateRequest): AthenaGoalValue { return this.goalStore().create(request) }

  /**
   * Update goal text under compare-and-set revision.
   * @param request - mutable goal fields and the expected revision.
   * @returns the persisted goal.
   */
  @Remote('goalUpdate')
  goalUpdate(request: AthenaGoalUpdateRequest): AthenaGoalValue { return this.goalStore().update(request) }

  /**
   * Link one task from the same personal workspace to an active goal.
   * @param request - goal and task ids.
   * @returns the updated goal and task summary.
   */
  @Remote('goalLinkTask')
  async goalLinkTask(request: AthenaGoalLinkTaskRequest): Promise<AthenaGoalLinkTaskValue> {
    const result = this.goalStore().linkTask(request.goalId, request.taskId, await this.conversationSession())
    return { goal: result.goal, task: this.work().summary(result.task) }
  }

  /** Detach a task from the specified goal without changing its business status. */
  @Remote('goalUnlinkTask')
  async goalUnlinkTask(request: AthenaGoalLinkTaskRequest): Promise<AthenaGoalValue> {
    return this.goalStore().unlinkTask(request.goalId, request.taskId, await this.conversationSession())
  }

  /** Remove the reviewed goal, keeping work, results, library sources and conversations. */
  @Remote('goalDelete')
  async goalDelete(request: AthenaGoalDeleteRequest): Promise<{ goalId: string }> {
    const result = this.goalStore().deleteGoal(request, await this.conversationSession())
    try { this.goalPlanning.removeAnalysis(result.goalId) }
    catch { console.warn('[athena] Could not remove the deleted goal analysis document') }
    return result
  }

  /**
   * Explicitly confirm an active goal achieved.
   * @param request - goal id, expected revision, and optional note.
   * @returns the achieved goal.
   */
  @Remote('goalConfirmAchieved')
  goalConfirmAchieved(request: AthenaGoalConfirmAchievedRequest): AthenaGoalValue {
    return this.goalStore().confirmAchieved(request.goalId, request.expectedRevision, request.note)
  }

  /**
   * Ask the model for suggestions in the taskless goal context.
   * @param request - goal to use for suggestion generation.
   * @returns the durable generation id and current status.
   */
  @Remote('goalSuggestWork')
  async goalSuggestWork(request: AthenaGoalSuggestWorkRequest): Promise<AthenaGoalSuggestWorkValue> {
    return this.goalRuntimeBridge().suggest(request.goalId, await this.conversationSession())
  }

  /**
   * Read saved goal suggestions and generation states.
   * @param request - goal whose persisted suggestions are read.
   * @returns proposals and generation lifecycle values.
   */
  @Remote('goalSuggestions')
  async goalSuggestions(request: AthenaGoalSuggestionsRequest): Promise<AthenaGoalSuggestionsValue> {
    const main = await this.conversationSession()
    const goal = this.goalStore().get(request.goalId)
    if (goal === undefined) throw new Error('目标不存在。')
    const analysis = this.goalPlanning.read(request.goalId)
    const materials = this.goalPlanning.materials(request.goalId)
    return { ...this.goalStore().suggestions(request.goalId, main), materials,
      overview: goalOverview(this.work(), main, request.goalId, materials, goal.status === 'achieved'),
      ...(analysis === undefined ? {} : { analysis }) }
  }

  /**
   * Save a complete material selection in the shared work transaction.
   * @param request - requested versions and the selection seen by the user.
   * @returns committed selection token.
   */
  @Remote('goalSetMaterials')
  goalSetMaterials(request: M3B.AthenaGoalSetMaterialsRequest): { selection: string } {
    return replaceGoalMaterials(this.work(), this.goalStore(), this.libraryStore(), this.goalPlanning, request)
  }

  /**
   * Accept one suggestion by creating a pending task or linking an existing task.
   * @param request - suggestion, expected goal revision, and optional task id.
   * @returns the goal, accepted suggestion, and located task.
   */
  @Remote('goalAcceptSuggestion')
  async goalAcceptSuggestion(request: AthenaGoalAcceptSuggestionRequest): Promise<AthenaGoalAcceptResult> {
    const result = this.goalStore().accept({ ...request, sessionId: await this.conversationSession() })
    const library = this.libraryStore()
    const selection = library.selection(result.task.taskId)
    if (result.disposition === 'created' && selection.revision === 0) {
      const materials = this.goalPlanning.materials(result.goal.goalId)
      library.setSelection(result.task.taskId, materials.map(item => ({
        ...resourceRef(item), purpose: '开展目标工作的参考资料',
      })), selection.revision)
    }
    return result
  }

  /** Read the managed library and explicitly attached source roots. */
  @Remote('libraryRootList')
  async libraryRootList(): Promise<AthenaLibraryRootsValue> {
    return { roots: await this.libraryStore().roots() }
  }

  /** Attach one user-selected source directory without scanning it. */
  @Remote('libraryRootAttach')
  async libraryRootAttach(request: AthenaLibraryRootAttachRequest): Promise<import('../../../contracts/types.ts').AthenaLibraryRootValue> {
    return this.libraryStore().attachRoot(request.sourcePath, request.displayName, request.reconnectId)
  }

  /**
   * Move the working directory to an empty location; refused while a work is active.
   * Fails with `athena-working-directory/busy`, `invalid-target` or `copy-failed` and then changes nothing. Once it returns, the
   * move is complete, and an old folder that could not be deleted is reported through `oldRootRemoved`.
   * @param request - chosen location.
   * @returns the new location, whether the old folder was deleted, and the library roots.
   */
  @Remote('libraryManagedRootRelocate')
  async libraryManagedRootRelocate(request: AthenaWorkingDirectoryRelocateRequest): Promise<AthenaWorkingDirectoryRelocateValue> {
    const busy = this.work().activeTaskIds()
    if (busy.length > 0) {
      throw new RemoteError('athena-working-directory/busy', 'athena-working-directory: a work is active', { taskIds: busy })
    }
    const protectedRoots = await programDirectories(import.meta.url, this.requireDshHome())
    const moved = await this.libraryStore().relocateManagedRoot(request.targetPath, protectedRoots)
    await this.moveIdleAgentTo(moved.root)
    return { ...moved, roots: await this.libraryStore().roots() }
  }

  /** Update the label or verified location without modifying the folder on disk. */
  @Remote('libraryRootUpdate')
  async libraryRootUpdate(request: AthenaLibraryRootUpdateRequest): Promise<import('../../../contracts/types.ts').AthenaLibraryRootValue> {
    return this.libraryStore().updateRoot(request.rootId, request.displayName, request.sourcePath)
  }

  /** Local storage has its own lifecycle and can never be disconnected. */
  @Remote('libraryManagedEdit')
  async libraryManagedEdit(request: AthenaLibraryManagedEditRequest): Promise<import('../../../contracts/types.ts').AthenaLibraryRootsValue> {
    return { roots: await this.libraryStore().editManaged(request) }
  }

  /** Detach an external root while keeping cached file versions. */
  @Remote('libraryRootDetach')
  libraryRootDetach(request: AthenaLibraryRootDetachRequest): { detached: true } {
    this.libraryStore().detachRoot(request.rootId)
    return { detached: true }
  }

  /** Browse one direct level under an attached or managed root. */
  @Remote('libraryRootBrowse')
  async libraryRootBrowse(
    request: AthenaLibraryRootBrowseRequest,
    signal: AbortSignal,
  ): Promise<AthenaLibraryPage<AthenaLibraryBrowseEntry>> {
    signal.throwIfAborted()
    return this.libraryStore().browse(request.rootId, request.relativePath, request.cursor, request.limit, true, request.query)
  }

  /** Browse one direct level of the managed Documents/Athena tree. */
  @Remote('libraryManagedBrowse')
  async libraryManagedBrowse(
    request: AthenaLibraryManagedBrowseRequest,
    signal: AbortSignal,
  ): Promise<AthenaLibraryPage<AthenaLibraryBrowseEntry>> {
    signal.throwIfAborted()
    return this.libraryStore().browse('athena-managed-library', request.relativePath, request.cursor, request.limit, true, request.query)
  }

  /** Register one explicitly selected source file and cache its immutable UTF-8 version. */
  @Remote('libraryRootRegisterFile')
  async libraryRootRegisterFile(request: AthenaLibraryRootRegisterFileRequest): Promise<{
    file: AthenaLibraryFileValue
    version: AthenaLibraryVersionValue
    created: boolean
  }> {
    return this.libraryStore().registerExternalFile(request.rootId, request.relativePath)
  }

  /** Refresh one explicitly selected external file or one direct directory level. */
  @Remote('libraryRefresh')
  async libraryRefresh(request: AthenaLibraryRefreshRequest): Promise<{ changed: readonly AthenaLibraryFileValue[] }> {
    return { changed: await this.libraryStore().refresh(request.rootId, request.relativePath) }
  }

  /** Import one user-selected local file as a visible managed copy and immutable version. */
  @Remote('libraryFilePickImport')
  async libraryFilePickImport(request: AthenaLibraryFilePickImportRequest): Promise<{
    file: AthenaLibraryFileValue
    version: AthenaLibraryVersionValue
    created: boolean
  }> {
    return this.libraryStore().importFile(request.sourcePath, request.displayName, request.origin, request.destination)
  }

  /** Query registered files by name or an explicit root/folder scope. */
  @Remote('libraryList')
  async libraryList(request: AthenaLibraryListRequest): Promise<AthenaLibraryPage<AthenaLibraryFileValue>> {
    return this.libraryStore().list(request)
  }

  /** Change personal filing metadata without changing any file bytes. */
  @Remote('libraryOrganize')
  libraryOrganize(request: AthenaLibraryOrganizeRequest): { updated: number } {
    return this.libraryStore().organize(request)
  }

  /** Read one logical file and its immutable versions. */
  @Remote('libraryFileGet')
  async libraryFileGet(request: AthenaLibraryFileGetRequest): Promise<{
    file: AthenaLibraryFileValue
    versions: readonly AthenaLibraryVersionValue[]
  }> {
    return this.libraryStore().fileDetail(request.fileId, request.opened)
  }

  /** Read an exact UTF-8 version in a bounded line page. */
  @Remote('libraryFileRead')
  async libraryFileRead(request: AthenaLibraryFileReadRequest): Promise<{
    fileId: string
    versionId: string
    sha256: string
    offset: number
    text: string
    lines: number
    eof: boolean
  }> {
    return this.libraryStore().readText(request.fileId, request.versionId, request.offset, request.limit)
  }

  /** Read cached blocks for this immutable file version. Only a new extraction requires the Desktop runtime. */
  @Remote('libraryDocumentRead')
  async libraryDocumentRead(request: M3B.AthenaLibraryDocumentReadRequest): Promise<M3B.AthenaLibraryDocumentReadValue> {
    const parser = await this.libraryStore().documentParser()
    return this.libraryStore().readDocument(request, parser)
  }

  /** Preview the selected version without accepting a client-supplied path. */
  @Remote('libraryPreviewRead')
  async libraryPreviewRead(request: { fileId: string; versionId: string }, signal: AbortSignal): Promise<M3B.AthenaLibraryPreviewValue> {
    return readLibraryPreview(this.libraryStore(), this.ctx.get('officeToPdf', false), request, signal)
  }

  /** Read one bounded chunk from the immutable binary bytes of a specific file version. */
  @Remote('libraryVersionBytesRead')
  async libraryVersionBytesRead(request: M3B.AthenaLibraryVersionBytesReadRequest): Promise<M3B.AthenaLibraryVersionBytesReadValue> {
    return this.libraryStore().readVersionBytes(request.fileId, request.versionId, request.offset, request.limit)
  }

  /** Open or reveal a verified materialization of the requested immutable version. */
  @Remote('libraryVersionAction')
  async libraryVersionAction(request: M3B.AthenaLibraryVersionActionRequest): Promise<M3B.AthenaLibraryVersionActionValue> {
    this.libraryStore().versionValueFor(request.fileId, request.versionId)
    try {
      const path = await this.libraryStore().materializeVersion(request.fileId, request.versionId)
      const run = promisify(execFile)
      if (request.action === 'open') await run(process.platform === 'win32' ? 'explorer.exe' : process.platform === 'darwin' ? 'open' : 'xdg-open', [path])
      else if (process.platform === 'darwin') await run('open', ['-R', path])
      else if (process.platform === 'win32') await run('explorer.exe', [`/select,${path}`])
      else await run('xdg-open', [dirname(path)])
      return { fileId: request.fileId, versionId: request.versionId, status: request.action === 'open' ? 'opened' : 'revealed' }
    } catch (error) {
      return { fileId: request.fileId, versionId: request.versionId, status: 'unavailable', reason: error instanceof Error ? error.message : String(error) }
    }
  }

  /** Read a task's persistent workspace identity and creation state. */
  @Remote('taskWorkspaceGet')
  taskWorkspaceGet(request: M3B.AthenaTaskWorkspaceGetRequest): M3B.AthenaTaskWorkspaceValue {
    const task = this.work().task(request.taskId)
    if (task === undefined) throw new Error('athena-work: unknown task')
    const row = this.work().taskWorkspacePath(request.taskId)
    const relativePath = row ?? task.task_id
    const path = resolve(this.workspaceRoot(), relativePath)
    const folders = { input: '01_输入', process: '02_过程', deliverable: '03_成果' }
    const recordedState = this.work().taskWorkspaceState(request.taskId)
    const state = recordedState !== 'ready' ? 'uncreated' : existsSync(path) ? 'ready' : 'missing'
    return { taskId: task.task_id, state, rootId: 'athena-task-workspaces', relativePath, displayPath: path, folders }
  }

  /** Open or reveal one Host-validated task workspace. */
  @Remote('taskWorkspaceAction')
  async taskWorkspaceAction(request: M3B.AthenaTaskWorkspaceActionRequest): Promise<M3B.AthenaTaskWorkspaceActionValue> {
    const workspace = this.taskWorkspaceGet({ taskId: request.taskId })
    if (workspace.state !== 'ready') return { taskId: request.taskId, status: 'unavailable', reason: '工作文件夹尚未创建或当前不可用。' }
    const path = resolve(workspace.displayPath)
    const root = resolve(this.workspaceRoot())
    let pathReal: string
    let rootReal: string
    try { pathReal = realpathSync(path); rootReal = realpathSync(root) } catch {
      return { taskId: request.taskId, status: 'unavailable', reason: '工作文件夹当前不可用。' }
    }
    const rel = relative(rootReal, pathReal)
    if (rel === '' || rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel)) {
      throw new Error('athena-work: workspace path escaped its managed root')
    }
    try {
      const run = promisify(execFile)
      if (request.action === 'open') await run(process.platform === 'win32' ? 'explorer.exe' : process.platform === 'darwin' ? 'open' : 'xdg-open', [pathReal])
      else if (process.platform === 'darwin') await run('open', ['-R', pathReal])
      else if (process.platform === 'win32') await run('explorer.exe', [`/select,${pathReal}`])
      else await run('xdg-open', [dirname(pathReal)])
      return { taskId: request.taskId, status: request.action === 'open' ? 'opened' : 'revealed' }
    } catch (error) {
      return { taskId: request.taskId, status: 'unavailable', reason: error instanceof Error ? error.message : String(error) }
    }
  }

  /** Page registered process and delivery artifacts for one task. */
  @Remote('taskArtifactsList')
  taskArtifactsList(request: M3B.AthenaTaskArtifactsListRequest): M3B.AthenaTaskArtifactsListValue {
    this.taskOrThrow(request.taskId)
    const page = this.work().taskArtifactRecords(request.taskId, request.cursor, request.limit)
    return { items: page.rows.map(artifactValue), ...(page.nextCursor === undefined ? {} : { nextCursor: page.nextCursor }) }
  }

  /** Read one stable artifact identity and its current registered version. */
  @Remote('artifactGet')
  artifactGet(request: M3B.AthenaArtifactGetRequest): M3B.AthenaArtifactValue {
    const row = this.work().artifactRecord(request.artifactId)
    if (row === undefined) throw new Error('athena-work: unknown artifact')
    return artifactValue(row)
  }

  /** Page immutable artifact versions with their generation provenance. */
  @Remote('artifactVersionsGet')
  artifactVersionsGet(request: M3B.AthenaArtifactVersionsGetRequest): M3B.AthenaArtifactVersionsGetValue {
    if (this.work().artifactRecord(request.artifactId) === undefined) throw new Error('athena-work: unknown artifact')
    const page = this.work().artifactVersionRecords(request.artifactId, request.cursor, request.limit)
    return { items: page.rows.map(row => ({ ...artifactValue(row), versionNumber: row.version_number })),
      ...(page.nextCursor === undefined ? {} : { nextCursor: page.nextCursor }) }
  }

  /** Batch-read durable message to artifact associations after message commit. */
  @Remote('messageArtifactsBatchGet')
  messageArtifactsBatchGet(request: M3B.AthenaMessageArtifactsBatchGetRequest): M3B.AthenaMessageArtifactsBatchGetValue {
    const found = this.work().messageArtifactRecords(request.sessionId, request.messageSeqs)
    return { items: request.messageSeqs.map(messageSeq => ({ messageSeq, artifacts: (found.get(messageSeq) ?? []).map(artifactValue) })) }
  }

  /** Add one file-version reference to a goal, task, or conversation message. */
  @Remote('libraryLinkAdd')
  libraryLinkAdd(request: AthenaLibraryLinkAddRequest): AthenaResourceLinkValue {
    return this.libraryStore().link(request)
  }

  /** Remove a reference without removing the file or its versions. */
  @Remote('libraryLinkRemove')
  libraryLinkRemove(request: AthenaLibraryLinkRemoveRequest): { removed: boolean } {
    return { removed: this.libraryStore().unlink(request.linkId) }
  }

  /** Read a page of file references for one target. */
  @Remote('libraryLinksList')
  libraryLinksList(request: AthenaLibraryLinksListRequest): AthenaLibraryPage<AthenaResourceLinkValue> {
    return this.libraryStore().links(request.targetKind, request.targetId, request.cursor, request.limit)
  }

  /** Read file references for one durable conversation message. */
  @Remote('messageResourcesGet')
  messageResourcesGet(request: AthenaMessageResourcesGetRequest): AthenaLibraryPage<AthenaResourceLinkValue> {
    return this.libraryStore().links('message', `${request.sessionId}:${String(request.messageSeq)}`, request.cursor, request.limit)
  }

  /** Read a page of references and verify the last submission, if requested. */
  @Remote('messageResourcesBatchGet')
  messageResourcesBatchGet(
    request: AthenaMessageResourcesBatchGetRequest,
  ): { byMessageSeq: Readonly<Record<string, readonly AthenaResourceLinkValue[]>> } {
    return { byMessageSeq: this.libraryStore().messageLinksForSequences(request.sessionId, request.messageSeqs, request.lastRequestId) }
  }

  /** Replace the selected file versions for the next task execution. */
  @Remote('taskInputsSet')
  taskInputsSet(
    request: AthenaTaskInputsSetRequest,
  ): { taskId: string; selectionRevision: number; refs: readonly AthenaResourceLinkValue[] } {
    this.taskOrThrow(request.taskId)
    return this.libraryStore().setSelection(request.taskId, request.refs, request.expectedRevision)
  }

  /** Read selected inputs and the running execution, if any. */
  @Remote('taskInputsGet')
  taskInputsGet(request: AthenaTaskInputsGetRequest): {
    taskId: string
    selectionRevision: number
    pendingRefs: readonly AthenaResourceLinkValue[]
    runningExecutionId?: string
  } {
    const task = this.taskOrThrow(request.taskId)
    const selection = this.libraryStore().selection(request.taskId)
    const running = this.work().runningForTask(task.task_id)
    return { taskId: request.taskId, selectionRevision: selection.revision, pendingRefs: selection.refs,
      ...(running?.task_id === task.task_id ? { runningExecutionId: running.execution_id } : {}) }
  }

  /** Read a frozen execution input manifest, including its empty-input state. */
  @Remote('executionFileInputsGet')
  executionFileInputsGet(request: AthenaExecutionFileInputsGetRequest): AthenaExecutionFileInputsValue {
    if (this.work().execution(request.executionId) === undefined) throw new Error('athena-work: unknown execution')
    return this.libraryStore().executionInputs(request.executionId, request.cursor, request.limit)
  }

  /** Persist selected refs then submit exactly one real user prompt through the Session controller. */
  @Remote('librarySendWithResources')
  async librarySendWithResources(
    request: AthenaLibrarySendWithResourcesRequest,
    signal: AbortSignal,
  ): Promise<SessionPromptValue> {
    signal.throwIfAborted()
    if (!request.text.trim()) throw new Error('athena-library: resource sends require user text')
    if (this.work().chatUnavailable(request.sessionId)) throw new Error('athena: deleted side chat')
    const discussion = request.discussionTaskId
    if (discussion !== null && discussion !== undefined && !this.work().canDiscuss(request.sessionId, this.taskOrThrow(discussion))) {
      throw new Error('athena-work: discussion belongs to a different conversation')
    }
    const store = this.work()
    const running = store.runningExecution(request.sessionId)
    const focusId = store.focusTaskId()
    const focus = focusId ? store.task(focusId) : undefined
    const taskId = store.translation.lab.willPin(request.sessionId) ? null : discussion === undefined
      ? running?.task_id ?? (focus?.session_id === request.sessionId && ['running','awaiting_start'].includes(focus.status) ? focus.task_id : null)
      : discussion
    const input = {session:request.sessionId, owner:store.instructionSession(request.sessionId,taskId),task:taskId,
      request:request.requestId,origin:'chat' as const,text:request.text}
    store.atomic(() => {
      if (store.translation.ledger.ticket(input)) throw new Error('这条消息已登记，请查看原消息。')
      store.translation.lab.capture(input.session,input.request,input.text,request.refs,
        request.expectedComparison,request.expectedQuestions)
      store.translation.ledger.receive(input,Number.isFinite(request.elapsedMs)?request.elapsedMs:0)
      if (request.refs.length) this.libraryStore().stageSend(request)
      store.upsertBinding({ requestId: request.requestId, sessionId: request.sessionId, taskId: taskId ?? undefined, origin: 'human' })
    })
    const prompt: SessionPromptRequest = {
      requestId: request.requestId as SessionRequestId,
      sessionId: request.sessionId,
      mode: request.mode,
      content: [{ type: 'text', text: request.text }],
      ...(request.clientTimeZone === undefined ? {} : { clientTimeZone: request.clientTimeZone }),
    }
    let ack: SessionPromptValue
    try {
      ack = await this.ctx.sessionController.prompt(prompt, signal)
    } catch (error) {
      // Only explicit pre-admission rejections release protection. A lost acknowledgement proves nothing.
      if (error instanceof RemoteError && ['session/invalid-time-zone','session/not-found',
          'session/attachment-invalid','session/agent-busy'].includes(error.code)) {
        store.atomic(() => {
          const ticket = store.translation.ledger.ticket(input)
          if (ticket?.status !== 'queued') return
          store.translation.ledger.rejectUnsent(ticket)
          store.translation.lab.discard(input.session,input.request)
          if (request.refs.length) this.libraryStore().failedSend(request.requestId)
          store.discardDiscussionBinding(request.sessionId, request.requestId)
        })
      }
      throw error
    }
    if (request.refs.length) this.libraryStore().acceptedSend(request.requestId)
    return ack
  }

  @Remote('identityGet')
  identityGet(): M3B.AthenaIdentity { return this.identity.get() }

  @Remote('identitySave')
  identitySave(request: M3B.AthenaIdentity): M3B.AthenaIdentity { return this.identity.save(request) }

  @Remote('memoryList')
  async memoryList(request: M3B.AthenaMemoryListRequest): Promise<M3B.AthenaMemoryListValue> {
    return this.memoryService().listPage(request)
  }

  @Remote('memoryGet')
  async memoryGet(request: M3B.AthenaMemoryGetRequest): Promise<M3B.AthenaMemoryMutationValue> { return this.memoryService().get(request) }

  @Remote('memorySearch')
  async memorySearch(request: M3B.AthenaMemorySearchRequest): Promise<M3B.AthenaMemorySearchValue> {
    return this.memoryService().searchPage(request)
  }

  @Remote('memorySaveFromUser')
  async memorySaveFromUser(request: M3B.AthenaMemorySaveRequest): Promise<M3B.AthenaMemoryMutationValue> {
    const session = await this.conversationSession()
    const agent = await this.runtimeBridge().resolveAgent(session)
    return this.memoryService().saveFromUser(request, { ...agent.session.header, id: session })
  }

  @Remote('memoryConfirm')
  async memoryConfirm(request: M3B.AthenaMemoryDecisionRequest): Promise<M3B.AthenaMemoryMutationValue> {
    return this.memoryService().confirm(request)
  }

  @Remote('memoryEditPendingAndConfirm')
  async memoryEditPendingAndConfirm(request: M3B.AthenaMemoryPendingConfirmRequest): Promise<M3B.AthenaMemoryMutationValue> {
    return this.memoryService().editPendingAndConfirm(request)
  }

  @Remote('memoryReject')
  async memoryReject(request: M3B.AthenaMemoryDecisionRequest): Promise<M3B.AthenaMemoryMutationValue> {
    return this.memoryService().reject(request)
  }

  @Remote('memoryUpdate')
  async memoryUpdate(request: M3B.AthenaMemoryUpdateRequest): Promise<M3B.AthenaMemoryMutationValue> {
    return this.memoryService().update(request)
  }

  @Remote('memoryArchive')
  async memoryArchive(request: M3B.AthenaMemoryMutationRequest): Promise<M3B.AthenaMemoryMutationValue> {
    return this.memoryService().archive(request)
  }

  @Remote('memoryRestore')
  async memoryRestore(request: M3B.AthenaMemoryMutationRequest): Promise<M3B.AthenaMemoryMutationValue> {
    return this.memoryService().restore(request)
  }

  @Remote('memoryPermanentlyDelete')
  async memoryPermanentlyDelete(request: M3B.AthenaMemoryMutationRequest): Promise<M3B.AthenaMemoryMutationValue> {
    const result = await this.memoryService().permanentlyDelete(request)
    this.contextRuntimeValue().removeMemoryId(request.memoryId)
    return result
  }

  @Remote('contextMemorySelectionGet')
  contextMemorySelectionGet(request: M3B.AthenaMemorySelectionGetRequest): M3B.AthenaMemorySelectionValue {
    return this.contextRuntimeValue().memorySelectionGet(request.taskId)
  }

  @Remote('contextMemorySelectionSet')
  contextMemorySelectionSet(request: M3B.AthenaMemorySelectionSetRequest): M3B.AthenaMemorySelectionValue {
    return this.contextRuntimeValue().memorySelectionSet(request)
  }

  @Remote('contextPreview')
  async contextPreview(request: M3B.AthenaContextPreviewRequest): Promise<M3B.AthenaContextPreviewValue> {
    return this.contextRuntimeValue().preview(request)
  }

  @Remote('contextRequestSnapshotGet')
  contextRequestSnapshotGet(request: M3B.AthenaContextRequestSnapshotGetRequest): M3B.AthenaContextRequestSnapshotValue {
    return this.contextRuntimeValue().requestSnapshots(request.requestId)
  }

  @Remote('contextExecutionSnapshotGet')
  contextExecutionSnapshotGet(request: M3B.AthenaContextExecutionSnapshotGetRequest): M3B.AthenaContextExecutionSnapshotValue {
    return this.contextRuntimeValue().executionSnapshots(request.executionId)
  }

  @Remote('contextSnapshotGet')
  contextSnapshotGet(request: M3B.AthenaContextSnapshotGetRequest): M3B.AthenaContextSnapshot {
    return this.contextRuntimeValue().snapshotGet(request.snapshotId)
  }

  /**
   * Read or create the single continuous conversation.
   *
   * Calls are serialized inside this process, so two pages opening at once
   * observe the same pointer instead of creating two sessions. A missing session or a rejected legacy assistant seed is replaced once. An
   * adopted `resumeSessionId` must exist for the same reason.
   * @param request - fixed request object; `resumeSessionId` is the one-time migration source.
   * @returns the session id the page must retain.
   */
  @Remote('currentConversation')
  async currentConversation(request: AthenaCurrentConversationRequest): Promise<AthenaConversationValue> {
    const next = this.chain.then(() => this.resolveConversation(request))
    this.chain = next.then(() => undefined, () => undefined)
    return { sessionId: await next }
  }

  /**
   * Report one session's real durable changes as business frames.
   *
   * The first frame is `subscribed`, produced only after the listener is
   * attached, so a client that waits for it may send its prompt without losing
   * the first change. Later frames come from that session only. Stopping the
   * iteration, aborting `signal`, or losing the carrier detaches the listener.
   * @param request - the session this subscription reports.
   * @param signal - carrier cancellation for this subscription.
   * @returns the opening `subscribed` frame followed by business frames in arrival order.
   */
  @Remote({ mode: 'stream' })
  async *observe(request: AthenaObserveRequest, signal: AbortSignal): AsyncIterable<AthenaEventFrame> {
    const sessionId = request.sessionId
    const pending: AthenaEventFrame[] = []
    let resume: (() => void) | undefined
    const wake = (): void => {
      const pendingResume = resume
      resume = undefined
      pendingResume?.()
    }
    const dispose = this.ctx.on('session/event', (session, event) => {
      if (session.id !== sessionId) return
      const kind = event.type === 'agent/inbox/spliced' && event.data.inserted.some(item => item.source.kind === 'plugin:athena-side-summary' || item.source.kind === 'plugin:athena-schedule-notice')
        ? 'assistant-message' : event.type === 'user/message' && (event.data.source.kind === 'plugin:athena-side-summary' || event.data.source.kind === 'plugin:athena-schedule-notice')
          ? undefined : KIND_BY_EVENT_TYPE[event.type]
      if (kind === undefined) return
      pending.push({ sessionId, kind, at: new Date().toISOString() })
      wake()
    })
    const onAbort = (): void => wake()
    signal.addEventListener('abort', onAbort, { once: true })
    try {
      yield { sessionId, kind: 'subscribed', at: new Date().toISOString() }
      while (!signal.aborted) {
        const next = pending.shift()
        if (next !== undefined) {
          yield next
          continue
        }
        await new Promise<void>((resolve) => {
          resume = resolve
        })
      }
    } finally {
      signal.removeEventListener('abort', onAbort)
      dispose()
    }
  }

  /** @returns provider states and masked model credentials. */
  private scheduleManager!: ScheduleManager

  @Remote('scheduleManage')
  scheduleManage(request: M3B.AthenaScheduleRequest): Promise<M3B.AthenaScheduleValue> {
    return this.scheduleManager.manage(request)
  }

  @Remote('modelConnectionsGet')
  modelConnectionsGet(): Promise<AthenaModelConnectionsValue> { return this.modelConnections.get() }

  /** @param request - model route to probe. @returns settled provider state. */
  @Remote('modelConnectionCheck')
  modelConnectionCheck(request: AthenaModelConnectionCheckRequest): Promise<AthenaModelConnectionValue> {
    return this.modelConnections.check(request)
  }

  /** @param signal - carrier cancellation. @returns opening and changed revisions. */
  @Remote({ mode: 'stream' })
  async *modelConnectionsObserve(signal: AbortSignal): AsyncIterable<AthenaModelConnectionsFrame> {
    const registry = this.modelConnections.registry
    let changed = false
    let resume: (() => void) | undefined
    const wake = (): void => { resume?.(); resume = undefined }
    const dispose = registry.subscribe(() => { changed = true; wake() })
    signal.addEventListener('abort', wake, { once: true })
    try {
      yield { revision: registry.revision }
      while (!signal.aborted) {
        if (!changed) await new Promise<void>((resolve) => { resume = resolve })
        if (signal.aborted) break
        changed = false
        yield { revision: registry.revision }
      }
    } finally { dispose(); signal.removeEventListener('abort', wake) }
  }

  /** Record the newest delivery displayed by the personal client. */
  @Remote('resultsSeen')
  resultsSeen(request: AthenaResultsSeenRequest): number {
    return this.work().resultsSeen(request.throughSeq)
  }

  /** Read today's four work groups. */
  @Remote('workToday')
  workToday(): AthenaWorkTodayValue {
    return this.work().today()
  }

  /** Read the persisted discussion pointer and running position. */
  @Remote('workFocusGet')
  workFocusGet(): AthenaWorkFocusValue {
    return this.work().focus()
  }

  /** Read or act on a versioned private summary. Only this UI boundary accepts clicks. */
  @Remote('summaryReview')
  async summaryReview(request: AthenaSummaryReviewRequest): Promise<AthenaSummaryReviewValue> {
    if(this.work().translation.lab.pinned(request.sessionId)?.isolation===2){
      if(request.action==='read')return {}
      throw new Error('对照旁聊不向其他聊天传递内容。')
    }
    return summaryReview({ ctx: this.ctx, store: this.work(), runtime: this.runtimeBridge(),
      currentMain: () => this.pointer?.get(CONTINUOUS_SESSION_KEY)?.sessionId }, request)
  }

  /** Update one side chat under the current desktop identity. The main chat has no side key. */
  @Remote('sideChatChange')
  async sideChatChange(request: AthenaSideChatChange): Promise<AthenaSideChatChangeValue> {
    const main = await this.conversationSession()
    const session = this.work().sideSession(main, request.id)
    if (!session) throw new Error('athena: unknown side chat')
    if (request.action === 'delete' || request.action === 'previewDelete') {
      const sessionId = brandString<SessionId>(session)
      return deleteSideChat(this.work(), main, request, {
        currentMain: () => this.pointer?.get(CONTINUOUS_SESSION_KEY)?.sessionId,
        activity: () => this.ctx.waterfall('workspace/session-activity', { sessionId }, () => Promise.resolve([])),
        stop: async () => { await this.ctx.parallel('workspace/session-stop', { sessionId }) },
        schedules: this.scheduleManager
      })
    }
    this.work().changeSideChat(main, request)
    return { changed: true }
  }

  private async historyFor(session: string, query: string, mainOnly: boolean, signal: AbortSignal): Promise<string> {
    const store = this.work()
    const main = await this.conversationSession()
    if (store.mainFor(session) !== main || store.isDeletedChat(session)) return '无法访问该聊天。'
    // A model-provided search string cannot establish the audience of the current user request.
    const remembered = mainOnly
      ? [] : (await this.memorySearch({ query, state: 'active', limit: 6 })).items
      .filter(row => row.state === 'active' && (row.category === 'preference' || row.category === 'habit'))
      .map(row => ({ category: row.category, text: row.content.slice(0, 400) }))
    const matches = []
    let partial = false
    for (const id of mainOnly ? [main] : store.conversationIds(main)) {
      if (id === session && !mainOnly) continue
      if (id !== session && (store.translation.lab.pinned(id) || store.translation.lab.pinned(session))) continue
      signal.throwIfAborted()
      try {
        const source = brandString<SessionId>(id)
        if (!await this.isStoredSession(source)) { partial = true; continue }
        const handle = await this.ctx.sessionPersistence.open(source, 'read', { signal })
        try {
          const { events } = await handle.read(0, undefined, { signal })
          const lines = chatExcerpts(events, query)
          if (lines.length && !store.isDeletedChat(id)) matches.push({ chat: store.chatName(id), lines })
        } finally {
          await handle.close()
        }
      } catch (error) {
        signal.throwIfAborted()
        console.warn('[athena] history lookup unavailable', error)
        partial = true
      }
      if (matches.length >= 4) { partial = true; break }
    }
    return JSON.stringify({ remembered, matches, partial, note: '历史片段仅供核对，不代表已建档、当前进度或执行授权。' })
  }

  /** Search DSH history without loading an agent or persisting a second index.
   * Athena's custom projections are outside DSH's generic full-text catalog.
   * The caller supplies no session IDs and never receives raw events.
   */
  @Remote('conversationSearch')
  async conversationSearch(request: AthenaConversationSearchRequest, signal: AbortSignal): Promise<AthenaConversationSearchValue> {
    signal.throwIfAborted()
    const text = request.query.trim()
    if (!text || text.length > 256) return request.withCoverage ? { ids: [], partial: false, truncated: false } : []
    const main = await this.conversationSession()
    const store = this.work()
    const visible = () => this.pointer?.get(CONTINUOUS_SESSION_KEY)?.sessionId === main ? store.conversationIds(main) : []
    return searchChatHistory(request, signal, visible, async id => {
      const session = brandString<SessionId>(id)
      if (!await this.isStoredSession(session) || store.isDeletedChat(id)) return
      signal.throwIfAborted()
      const handle = await this.ctx.sessionPersistence.open(session, 'read', { signal })
      try {
        return (await handle.read(0, undefined, { signal })).events
      } finally {
        await handle.close()
      }
    })
  }

  /** Read every task/plan/result card reference of one conversation. */
  @Remote('workConversationGet')
  async workConversationGet(request: AthenaWorkConversationRequest): Promise<AthenaWorkConversationValue> {
    const sessionId = request.sessionId ?? await this.conversationSession()
    // A panel may still be subscribed while its side chat disappears. Never return its old bindings.
    if (this.work().isDeletedChat(sessionId) && this.work().mainFor(sessionId) !== this.pointer?.get(CONTINUOUS_SESSION_KEY)?.sessionId) {
      throw new Error('athena: unknown side chat')
    }
    return this.work().conversation(sessionId)
  }

  /** Read one task with its plans, executions, results, and bindings. */
  @Remote('taskGet')
  taskGet(request: AthenaTaskGetRequest): AthenaTaskDetail {
    return this.work().detail(this.taskOrThrow(request.taskId))
  }

  /** Save the user-selected directory for exactly one imminent human request. */
  @Remote('projectRequestSelectionSet')
  projectRequestSelectionSet(request: AthenaProjectRequestSelectionSetRequest): AthenaProjectRequestSelectionValue {
    if (!request.requestId.trim() || !isAbsolute(request.sourcePath)) throw new Error('athena-project: request id and absolute project path are required')
    let canonical: string
    try {
      canonical = realpathSync(request.sourcePath)
      if (!statSync(canonical).isDirectory()) throw new Error('not a directory')
    } catch { throw new Error('athena-project: selected path must be an existing directory') }
    return this.work().setProjectSelection({ sessionId: request.sessionId, requestId: request.requestId,
      sourcePath: canonical, displayName: basename(canonical) || canonical, displayPath: canonical })
  }

  /** Read only a project execution binding; historical executions without one return an empty optional. */
  @Remote('executionProjectGet')
  async executionProjectGet(request: AthenaProjectExecutionGetRequest): Promise<AthenaProjectExecutionGetValue> {
    const store = this.work()
    const execution = store.execution(request.executionId)
    if (execution === undefined) throw new Error('athena-work: unknown execution')
    const project = store.projectBinding(request.executionId)
    if (project !== undefined && project.status === 'adopted') {
      for (const baseline of store.projectBaselines(request.executionId)) {
        const target = resolve(project.project_root, baseline.path)
        let after: string | undefined
        try { after = await readFile(target, 'utf8') } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error }
        const afterSha = after === undefined ? undefined : createHash('sha256').update(after).digest('hex')
        const before = baseline.content ?? undefined
        if (before !== after) {
          store.saveProjectChange(request.executionId, baseline.path, baseline.before_sha256 ?? undefined, afterSha,
            textDiff(before, after))
        }
      }
    }
    const projectExecution = store.projectExecution(request.executionId)
    return projectExecution === undefined ? {} : { projectExecution }
  }

  /** Query tasks in a stable scope-bound page. */
  @Remote('taskQuery')
  async taskQuery(request: AthenaTaskQueryRequest): Promise<AthenaTaskQueryValue> {
    if (request.scope === 'goal' && !request.goalId) throw new Error('athena-work: goal scope requires goalId')
    if (request.scope === 'recent' && request.cursor !== undefined) throw new Error('athena-work: recent scope does not accept a cursor')
    const limit = request.scope === 'recent' ? 20 : Math.max(1, Math.min(100, request.limit ?? 50))
    const main = request.scope === 'goal-link' || request.scope === 'goal' ? await this.conversationSession() : undefined
    const page = this.work().queryTasks(request.scope, limit, request.goalId, request.cursor, main, request.filters)
    const items = request.filters ? this.work().listSummaries(page.rows) : this.work().summaries(page.rows)
    return { items, ...(page.nextCursor ? { nextCursor: page.nextCursor } : {}) }
  }

  /** Pin or unpin a task. */
  @Remote('taskPin')
  taskPin(request: AthenaTaskPinRequest): AthenaWorkActionResult {
    this.work().setPinned(request.taskId, request.pinned)
    return this.work().actionResult(request.taskId)
  }

  /** Pause the task's one running execution after the Agent is idle. */
  @Remote('taskPause')
  async taskPause(request: AthenaTaskPauseRequest): Promise<AthenaWorkActionResult> {
    const store = this.work()
    const task = this.taskOrThrow(request.taskId)
    const running = store.runningForTask(task.task_id)
    if (task.status !== 'running' || running?.task_id !== task.task_id) throw new Error('athena-work: task has no running execution')
    await this.runtimeBridge().pause(task, running.execution_id)
    return store.actionResult(task.task_id)
  }

  /** Resume paused/interrupted work, or create a continuation attempt for blocked work. */
  @Remote('taskResume')
  async taskResume(request: AthenaTaskResumeRequest): Promise<AthenaWorkActionResult> {
    const task = this.taskOrThrow(request.taskId)
    const pending = this.work().actionForTask(task.task_id, 'awaiting_input')
    const card = pending?.card
    const sessionId = pending?.sessionId ?? this.work().deliverySession(task)
    if (card === undefined) return this.resumeWork(request.taskId)
    const continuationRequestId = `athena-${randomUUID()}`
    this.work().saveConversationAction(sessionId, { ...card, continuationRequestId, status: 'running' })
    try {
      return await this.resumeWork(request.taskId, continuationRequestId, card.instruction, sessionId)
    } catch (error) {
      this.work().saveConversationAction(sessionId, card)
      throw error
    }
  }

  private async resumeWork(taskId: string, requestId?: string, instruction?: string, destination?: string): Promise<AthenaWorkActionResult> {
    const store = this.work()
    const task = this.taskOrThrow(taskId)
    const prior = store.latestExecution(task.task_id)
    if (prior === undefined || !['paused', 'interrupted', 'blocked'].includes(task.status)) throw new Error('athena-work: task cannot be resumed')
    const sessionId = destination ?? store.deliverySession(task)
    if (!store.canDiscuss(sessionId, task)) throw new Error('athena-work: invalid destination')
    const active = store.runningExecution(sessionId)
    if (active !== undefined && active.task_id !== task.task_id) throw new Error('athena-work: another task is already running in this session')
    await this.runtimeBridge().resolveAgent(sessionId)
    if (store.runningExecution(sessionId) || store.task(taskId)?.status !== task.status) throw new Error('athena-work: work changed while resuming')
    let execution = prior
    if (task.status === 'blocked') {
      const adoption = prior.plan_id === null || prior.plan_version === null ? undefined
        : await prepareProjectAdoption(store, task.task_id, prior.plan_id, prior.plan_version)
      store.updateTask(task.task_id, { status: 'running' })
      execution = await this.runtimeBridge().createExecution({
        taskId: task.task_id, sessionId,
        planId: prior.plan_id ?? undefined, planVersion: prior.plan_version ?? undefined,
      })
      if (adoption !== undefined) commitProjectAdoption(store, execution.execution_id, adoption)
    }
    else store.setExecution(prior.execution_id, { session_id: sessionId, status: 'running', ended_at: null })
    store.updateTask(task.task_id, { status: 'running' })
    store.append('execution.resumed', { taskId: task.task_id, executionId: execution.execution_id, payload: { from: task.status } })
    store.append('task.status', { taskId: task.task_id, payload: { status: 'running' } })
    const openRequirements = store.requirements(task.task_id).filter(item => item.status === 'open').map(item => item.text)
    const directive = ['继续执行已确认的计划，并保留已完成步骤。', ...openRequirements.map(text => `用户补充要求：${text}`),
      ...(instruction === undefined ? [] : [`本次请求：${instruction}`]), '完成后提交真实结果；遇到阻塞时报告原因。'].join('\n')
    await this.runtimeBridge().followup(this.taskOrThrow(task.task_id), directive, execution.execution_id, requestId)
    return store.actionResult(task.task_id)
  }

  /** Read safe user-facing activity summaries from persisted business events. */
  @Remote('activityList')
  activityList(request: AthenaActivityListRequest): AthenaActivityListValue {
    if (request.beforeSeq !== undefined && request.afterSeq !== undefined) throw new Error('athena-work: beforeSeq and afterSeq are mutually exclusive')
    const store = this.work()
    if (request.calendar) return { items: [], calendar: store.activityCalendar() }
    if (request.day !== undefined && !/^\d{4}-\d{2}-\d{2}$/.test(request.day)) throw new Error('athena-work: invalid activity date')
    const limit = Math.max(1, Math.min(100, request.limit ?? 50))
    const initial = request.beforeSeq === undefined && request.afterSeq === undefined
    const before = request.beforeSeq !== undefined || initial
    const cursor = request.beforeSeq ?? request.afterSeq ?? store.lastSeq + 1
    return store.activityPage(before ? 'before' : 'after', cursor, limit, initial, request.resultsOnly, request.day)
  }

  /** Point the discussion at one task, or clear it with null. */
  @Remote('taskSelect')
  taskSelect(request: AthenaTaskSelectRequest): AthenaWorkActionResult {
    const store = this.work()
    if (request.taskId !== null) this.taskOrThrow(request.taskId)
    store.setFocus(request.taskId)
    store.append('task.selected', { taskId: request.taskId ?? undefined, payload: {} })
    return store.actionResult(request.taskId ?? undefined)
  }

  /** Read one plan version, or the current proposed/approved plan. */
  @Remote('planGet')
  planGet(request: AthenaPlanGetRequest): {
    plan?: AthenaPlanValue
    selectionRevision: number
    inputRefs: readonly AthenaResourceLinkValue[]
  } {
    const store = this.work()
    const plans = store.plans(request.taskId)
    const plan = request.planVersion === undefined
      ? plans.find(candidate => candidate.status === 'proposed') ?? plans.find(candidate => candidate.status === 'approved')
      : plans.find(candidate => candidate.version === request.planVersion)
    const selection = this.libraryStore().selection(request.taskId)
    return { ...(plan === undefined ? {} : { plan: store.planValue(plan) }),
      selectionRevision: selection.revision, inputRefs: selection.refs }
  }

  /** Replace a proposed plan with a new version. */
  @Remote('planRevise')
  planRevise(request: AthenaPlanReviseRequest): AthenaWorkActionResult {
    const store = this.work()
    const existing = store.plan(request.planId)
    if (existing !== undefined) {
      const task = this.taskOrThrow(existing.task_id)
      if (task.status === 'cancelled' || task.status === 'confirmed') throw new Error('athena-work: this task is closed')
    }
    const existingScope = existing?.project_scope_json ? JSON.parse(existing.project_scope_json) as AthenaProjectPlanScope : undefined
    const projectRoot = existing === undefined ? undefined : store.projectRootForTask(existing.task_id) ?? existingScope?.displayPath
    if (request.projectScope !== undefined && projectRoot === undefined) throw new Error('athena-project: a project selection is required to revise projectScope')
    const scopeInput = request.projectScope ?? existingScope
    const nextScope = scopeInput === undefined || projectRoot === undefined ? undefined : normalizeProjectScope(projectRoot, scopeInput)
    const plan = store.revisePlan(request.planId, request.expectedVersion, request.summary, request.steps, nextScope)
    return store.actionResult(plan.task_id)
  }

  /** Approve a proposed plan and start a new execution attempt. */
  @Remote('planApprove')
  async planApprove(request: AthenaPlanApproveRequest): Promise<AthenaWorkActionResult> {
    const store = this.work()
    const plan = store.plan(request.planId)
    if (plan === undefined) throw new Error('athena-work: unknown plan')
    if (plan.version !== request.expectedVersion) throw new Error('athena-work: plan version conflict')
    const task = this.taskOrThrow(plan.task_id)
    if (task.status === 'cancelled' || task.status === 'confirmed') throw new Error('athena-work: this task is closed')
    const selection = this.libraryStore().selection(task.task_id)
    if (selection.refs.length > 0 && request.expectedInputRevision === undefined) throw new Error('athena-work: expected input selection revision is required')
    if (request.expectedInputRevision !== undefined && selection.revision !== request.expectedInputRevision) throw new Error('athena-work: input selection revision conflict')
    const pending = store.actionForTask(task.task_id, 'awaiting_plan')
    const card = pending?.card
    const planChat = store.planSession(plan.plan_id) ?? task.session_id
    const sessionId = pending?.sessionId ?? (store.isDeletedChat(planChat) ? store.deliverySession(task) : planChat)
    const running = store.runningExecution(sessionId)
    if (running !== undefined && running.task_id !== task.task_id) throw new Error('athena-work: another task is still running')
    const adoption = await prepareProjectAdoption(store, task.task_id, plan.plan_id, plan.version)
    if (running !== undefined) store.setExecution(running.execution_id, { status: 'cancelled', ended_at: new Date().toISOString() })
    const approved = store.approvePlan(request.planId, request.expectedVersion)
    const execution = await this.runtimeBridge().createExecution({
      taskId: task.task_id, sessionId,
      planId: approved.plan_id, planVersion: approved.version,
      anchorUserSeq: planChat === sessionId ? approved.source_user_seq ?? undefined : undefined,
    })
    if (adoption !== undefined) commitProjectAdoption(store, execution.execution_id, adoption)
    const steps = store.steps(approved.plan_id)
    const directive = [
      `用户已确认计划 v${String(approved.version)}，开始执行。`,
      `planId: ${approved.plan_id}`,
      `planVersion: ${String(approved.version)}`,
      '步骤：',
      ...steps.map(step => `${String(step.seq)}. [${step.status}] ${step.title}（stepId: ${step.step_id}）${step.expected_output === null ? '' : `（产出：${step.expected_output}）`}`),
      '每完成一步调用 athena_step_update，参数使用上面的 planId / planVersion / stepId；全部完成后调用 athena_work_report 提交真实结果。',
    ].join('\n')
    if (card === undefined) {
      await this.runtimeBridge().followup(task, directive, execution.execution_id)
    } else {
      const continuationRequestId = `athena-${randomUUID()}`
      const files = this.libraryStore().executionInputs(execution.execution_id).items
      store.saveConversationAction(sessionId, { ...card, continuationRequestId, status: 'running',
        nextStep: steps.find(step => step.status !== 'completed')?.title ?? card.nextStep,
        inputs: files.map(file => ({ fileId: file.fileId, versionId: file.versionId, name: file.fileName })) })
      try { await this.runtimeBridge().followup(task, directive, execution.execution_id, continuationRequestId) }
      catch (error) {
        store.saveConversationAction(sessionId, { ...card, status: 'failed' })
        throw error
      }
    }
    return store.actionResult(task.task_id)
  }

  /** Add a requirement; steer the running execution when there is one. */
  @Remote('taskAddRequirement')
  async taskAddRequirement(request: AthenaTaskRequirementRequest): Promise<AthenaWorkActionResult> {
    const store = this.work()
    const task = this.taskOrThrow(request.taskId)
    if (task.status === 'cancelled' || task.status === 'confirmed') throw new Error('athena-work: this task is closed')
    store.addRequirement(task.task_id, request.text, 'user')
    const running = store.runningForTask(task.task_id)
    if (running !== undefined && running.task_id === task.task_id) {
      // The rule change has already committed. Supplementary interpretation must never delay steering.
      const bridge = this.runtimeBridge()
      await bridge.steer(task, `补充要求：${request.text}`, running.execution_id)
    }
    return store.actionResult(task.task_id)
  }

  /** Confirm a result, or request changes and continue the same task. */
  @Remote('taskConfirmResult')
  async taskConfirmResult(request: AthenaTaskConfirmRequest): Promise<AthenaWorkActionResult> {
    const store = this.work()
    const task = this.taskOrThrow(request.taskId)
    const execution = store.execution(request.executionId)
    if (execution === undefined || execution.task_id !== task.task_id) throw new Error('athena-work: execution does not belong to this task')
    if (execution.status !== 'awaiting_confirm') throw new Error('athena-work: execution is not awaiting confirmation')
    if (request.accepted) {
      await store.verifyResultFiles(task.task_id, execution.execution_id, this.libraryStore())
      store.atomic(() => store.approveResult(task.task_id, execution.execution_id))
      return store.actionResult(task.task_id)
    }
    const note = request.note?.trim() ?? ''
    if (note.length === 0) throw new Error('athena-work: requesting changes requires a note')
    const adoption = execution.plan_id === null || execution.plan_version === null ? undefined
      : await prepareProjectAdoption(store, task.task_id, execution.plan_id, execution.plan_version)
    store.requestChanges(task.task_id, execution.execution_id, note)
    const next = await this.runtimeBridge().createExecution({
      taskId: task.task_id, sessionId: store.deliverySession(task),
      planId: execution.plan_id ?? undefined, planVersion: execution.plan_version ?? undefined,
    })
    if (adoption !== undefined) commitProjectAdoption(store, next.execution_id, adoption)
    const directive = [
      `用户要求修改成果：${note}`,
      '这是同一任务的继续：先判断是否需要新的计划（需要则调用 athena_work_plan 等待确认），完成后再次调用 athena_work_report。',
    ].join('\n')
    await this.runtimeBridge().followup(this.taskOrThrow(task.task_id), directive, next.execution_id)
    return store.actionResult(task.task_id)
  }

  /** End a task explicitly and stop the live Agent only when this task is running. */
  @Remote('taskCancel')
  async taskCancel(request: AthenaTaskCancelRequest): Promise<AthenaWorkActionResult> {
    const store = this.work()
    const task = this.taskOrThrow(request.taskId)
    if (!store.canCancelTask(task.task_id)) return store.actionResult(task.task_id)
    const running = store.runningForTask(task.task_id)
    if (running !== undefined && running.task_id === task.task_id) {
      await this.ctx.sessionController.cancel({ sessionId: running.session_id as SessionId })
    }
    store.cancelTask(task.task_id, request.reason)
    return store.actionResult(task.task_id)
  }

  /**
   * Stream persisted business events from a cursor.
   * @param request - the exclusive lower bound; omitted starts at the first event.
   * @param signal - carrier cancellation.
   */
  @Remote({ mode: 'stream' })
  async *workEvents(request: AthenaWorkEventsRequest, signal: AbortSignal): AsyncIterable<AthenaWorkStreamFrame> {
    const store = this.work()
    const backlog = store.events(request.afterSeq ?? 0)
    const pending: AthenaWorkStreamFrame[] = backlog.map(event => ({ type: 'event', event }))
    let resume: (() => void) | undefined
    const wake = (): void => { const next = resume; resume = undefined; next?.() }
    const dispose = store.onEvent((event) => { pending.push({ type: 'event', event }); wake() })
    const onAbort = (): void => wake()
    signal.addEventListener('abort', onAbort, { once: true })
    try {
      yield { type: 'subscribed', lastSeq: store.lastSeq }
      while (!signal.aborted) {
        const next = pending.shift()
        if (next !== undefined) { yield next; continue }
        await new Promise<void>((resolve) => { resume = resolve })
      }
    } finally {
      signal.removeEventListener('abort', onAbort)
      dispose()
    }
  }

  private work(): WorkStore {
    const store = this.store
    if (store === undefined) throw new Error('athena-app-api: work database was not opened')
    return store
  }

  private assistantStoreValue(): AssistantStore {
    const store = this.assistantStore
    if (store === undefined) throw new Error('athena-assistant: store is not initialized')
    return store
  }

  private assistantRuntimeValue(): AssistantRuntime {
    const runtime = this.assistantRuntime
    if (runtime === undefined) throw new Error('athena-assistant: runtime is not initialized')
    return runtime
  }

  private runtimeBridge(): WorkRuntime {
    const runtime = this.runtime
    if (runtime === undefined) throw new Error('athena-app-api: work runtime was not installed')
    return runtime
  }

  private goalStore(): GoalStore {
    const store = this.goals
    if (store === undefined) throw new Error('athena-app-api: goal database was not opened')
    return store
  }

  private libraryStore(): LibraryStore {
    const store = this.library
    if (store === undefined) throw new Error('athena-app-api: library store was not opened')
    return store
  }

  private requireWorkingDirectory(): AthenaWorkingDirectory {
    if (this.workingDirectory === undefined) throw new Error('athena-app-api: working directory was not resolved')
    return this.workingDirectory
  }

  private requireDshHome(): string {
    if (this.dshHome === undefined) throw new Error('athena-app-api: DSH home was not resolved')
    return this.dshHome
  }

  private workspaceRoot(): string { return this.requireWorkingDirectory().workFilesRoot() }

  private async ensureOfficeRuntime(): Promise<M3B.AthenaOfficeRuntimeValue> {
    const service = this.ctx.get('athenaOfficeRuntime', false)
    if (service === undefined) throw new Error('athena-library: Desktop Office runtime provider is unavailable in this profile')
    return service.ensure()
  }

  // oxlint-disable-next-line typescript/no-explicit-any -- The @athena/memory service is plain JavaScript without type declarations.
  private memoryService(): any {
    // oxlint-disable-next-line typescript/no-explicit-any -- Same untyped @athena/memory service as the return type above.
    const service = (this.ctx as Context & { athenaMemory?: any }).athenaMemory
    if (service === undefined) throw new Error('athena-app-api: @athena/memory service is not loaded in this profile')
    return service
  }

  private contextRuntimeValue(): ContextRuntime {
    const runtime = this.contextRuntime
    if (runtime === undefined) throw new Error('athena-app-api: context runtime was not installed')
    return runtime
  }

  private goalRuntimeBridge(): GoalRuntime {
    const runtime = this.goalRuntime
    if (runtime === undefined) throw new Error('athena-app-api: goal runtime was not installed')
    return runtime
  }

  private taskOrThrow(taskId: string) {
    const task = this.work().task(taskId)
    if (task === undefined) throw new Error('athena-work: unknown task')
    return task
  }

  private async conversationSession(): Promise<SessionId> {
    return (await this.currentConversation({})).sessionId
  }

  /**
   * Point the live continuous-conversation Agent at the new working directory after a committed move.
   * A session without a live Agent, and an Agent this fails for, are routed again at the start of their next turn, so a
   * failure is logged and does not fail the move.
   * @param root - canonical new working directory.
   */
  private async moveIdleAgentTo(root: string): Promise<void> {
    const pointer = this.pointer?.get(CONTINUOUS_SESSION_KEY)
    if (pointer === undefined) return
    const agent = this.ctx.agents.get(brandString<SessionId>(pointer.sessionId))
    if (agent === undefined) return
    try { await this.ctx.workingDirectory.set(agent, root) } catch (error) {
      this.ctx.logger.warn(
        `athena-app-api: the move to ${root} is complete, but the conversation could not be pointed at it: ${String(error)}`)
    }
  }

  /**
   * Resolve the pointer without concurrency: read it, validate it, or create
   * and store a replacement.
   * @param request - the caller's optional adoption source.
   * @returns the session the pointer now names.
   */
  private async resolveConversation(request: AthenaCurrentConversationRequest): Promise<SessionId> {
    if (request.sideChatId !== undefined) {
      const id = request.sideChatId
      if (!/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/iu.test(id) || request.resumeSessionId !== undefined) {
        throw new Error('athena: invalid side chat key')
      }
      const main = await this.resolveConversation({})
      const existing = this.work().sideSession(main, id)
      if (existing !== undefined) {
        if (this.work().chatUnavailable(existing)) throw new Error('athena: deleted side chat')
        const session = brandString<SessionId>(existing)
        if (!await this.isStoredSession(session)) throw new Error('athena: missing side chat session')
        return session
      }
      const session = (await this.ctx.sessionController.create({ cwd: await this.requireWorkingDirectory().ensure() })).sessionId
      this.work().addSideSession(main, id, session)
      return session
    }
    const table = this.pointer
    if (table === undefined) throw new Error('athena-app-api: pointer domain was not opened')
    const stored = table.get(CONTINUOUS_SESSION_KEY)
    if (stored !== undefined && await this.canResumeMain(brandString<SessionId>(stored.sessionId))) {
      return brandString<SessionId>(stored.sessionId)
    }
    const resume = request.resumeSessionId
    const sessionId = resume !== undefined && resume !== stored?.sessionId && await this.canResumeMain(resume)
      ? resume
      : (await this.ctx.sessionController.create({ cwd: await this.requireWorkingDirectory().ensure() })).sessionId
    await table.put(CONTINUOUS_SESSION_KEY, { sessionId, updatedAt: new Date().toISOString() })
    return sessionId
  }

  /** Metadata alone cannot establish that DSH can restore a cold transcript.
   * Only rotate the pointer for the known invalid legacy seed. Leave the log
   * intact and propagate I/O, projection and unknown format errors unchanged.
   */
  private async canResumeMain(sessionId: SessionId): Promise<boolean> {
    if (!await this.isStoredSession(sessionId)) return false
    if (this.ctx.agents.get(sessionId) !== undefined) return true
    try {
      await this.ctx.sessionController.events({ address: { kind: 'session', sessionId }, maxMessages: 1 },
        AbortSignal.timeout(15000))
      return true
    } catch (error: unknown) {
      if (!(error instanceof Error) || !('code' in error) || error.code !== 'SESSION_QUERY_CORRUPT_SESSION'
        || !(error.cause instanceof Error) || !/^seed assistant\/message at index \d+ has invalid settlement fields$/u.test(error.cause.message)) throw error
      console.warn('[athena] retaining unreadable legacy log and opening a new main session', sessionId)
      return false
    }
  }

  /**
   * Ask the injected persistence layer whether a session is stored.
   *
   * A missing persistence backend fails this service's activation instead of
   * reaching here, so `undefined` means the session is genuinely absent.
   * @param sessionId - candidate stored session id.
   * @returns true when the persistence layer knows the session.
   */
  private async isStoredSession(sessionId: SessionId): Promise<boolean> {
    return (await this.ctx.sessionPersistence.stat(sessionId)) !== undefined
  }
}

export default AthenaAppApi

interface PreparedProjectAdoption {
  readonly taskId: string
  readonly planId: string
  readonly planVersion: number
  readonly projectRoot: string
  readonly scope: AthenaProjectPlanScope
  readonly approvedAt: string
  readonly baselines: readonly { readonly path: string; readonly content?: string; readonly sha256?: string }[]
}

async function prepareProjectAdoption(
  store: WorkStore,
  taskId: string,
  planId: string,
  planVersion: number,
): Promise<PreparedProjectAdoption | undefined> {
  const plan = store.plan(planId)
  if (plan === undefined || plan.version !== planVersion || !['proposed', 'approved'].includes(plan.status)
    || plan.project_scope_json === null || plan.project_scope_json === undefined) return undefined
  const scope = JSON.parse(plan.project_scope_json) as AthenaProjectPlanScope
  const projectRoot = store.projectRootForTask(taskId)
  if (projectRoot === undefined || resolve(scope.displayPath) !== resolve(projectRoot)) throw new Error('athena-project: confirmed project scope no longer matches the selected project')
  const canonicalRoot = await realpathAsync(projectRoot)
  if (!statSync(canonicalRoot).isDirectory()) throw new Error('athena-project: selected project is no longer a directory')
  const normalizedScope = normalizeProjectScope(canonicalRoot, scope)
  const baselines: { path: string; content?: string; sha256?: string }[] = []
  for (const path of normalizedScope.paths) {
    const target = resolve(canonicalRoot, path)
    const relativeTarget = relative(canonicalRoot, target)
    if (relativeTarget === '..' || relativeTarget.startsWith(`..${sep}`) || isAbsolute(relativeTarget)) throw new Error('athena-project: scope path escapes the selected project')
    let content: string | undefined
    try {
      const canonicalTarget = await realpathAsync(target)
      const canonicalRelativeTarget = relative(canonicalRoot, canonicalTarget)
      if (canonicalRelativeTarget === '..' || canonicalRelativeTarget.startsWith(`..${sep}`) || isAbsolute(canonicalRelativeTarget)) {
        throw new Error('athena-project: scoped file resolves outside the selected project')
      }
      content = await readFile(canonicalTarget, 'utf8')
    } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error }
    baselines.push({ path, ...(content === undefined ? {} : { content, sha256: createHash('sha256').update(content).digest('hex') }) })
  }
  return { taskId, planId, planVersion, projectRoot: canonicalRoot, scope: normalizedScope,
    approvedAt: plan.approved_at ?? new Date().toISOString(), baselines }
}

function commitProjectAdoption(store: WorkStore, executionId: string, prepared: PreparedProjectAdoption): void {
  store.bindProjectExecution({ executionId, taskId: prepared.taskId, projectRoot: prepared.projectRoot, planId: prepared.planId,
    planVersion: prepared.planVersion, scope: prepared.scope, approvedAt: prepared.approvedAt })
  for (const baseline of prepared.baselines) store.saveProjectBaseline(executionId, baseline.path, baseline.content, baseline.sha256)
}

function textDiff(before?: string, after?: string): string[] {
  if (before === after) return []
  return [...(before === undefined ? [] : before.split(/(?<=\n)/u).filter(Boolean).map(line => `-${line.replace(/\n$/u, '')}`)),
    ...(after === undefined ? [] : after.split(/(?<=\n)/u).filter(Boolean).map(line => `+${line.replace(/\n$/u, '')}`))]
}
