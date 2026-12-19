import type { RemoteResult } from '@athena/platform/typert-protocol'
import type { SessionId } from '@athena/platform/session/types'
import type {
  AthenaPersonalToolConfig, AthenaCapabilitiesValue, AthenaSkillsValue, AthenaToolsValue,
  AthenaToolConnectionConfig, AthenaToolConnectionSaveRequest, AthenaToolSourcesValue,
  AthenaToolConnectionRequest, AthenaToolConnectionProbeValue, AthenaToolPluginInstallRequest,
  AthenaSkillDeleteRequest, AthenaAssistantDeleteRequest, AthenaSkillDetail, AthenaSkillSaveRequest,
  AthenaCapabilityStateRequest, AthenaAssistantCategory, AthenaAssistantCloneRequest,
  AthenaAssistantCreateRequest, AthenaAssistantDefaultSetRequest, AthenaAssistantDefaultValue,
  AthenaAssistantGetValue, AthenaAssistantMutationValue, AthenaAssistantOptionsValue,
  AthenaAssistantRequestSelectionClearRequest, AthenaAssistantRequestSelectionClearValue,
  AthenaAssistantRequestSelectionSetRequest, AthenaAssistantRequestSelectionValue,
  AthenaAssistantStateSetRequest, AthenaAssistantStateSetValue, AthenaAssistantSummary,
  AthenaAssistantVersionSaveRequest, AthenaAssistantsListValue, AthenaExecutionAssistantGetRequest,
  AthenaExecutionAssistantGetValue, AthenaTaskAssistantSelectionGetRequest,
  AthenaTaskAssistantSelectionSetRequest, AthenaTaskAssistantSelectionValue
} from '@athena/contracts'

/** Generated assistant Remote methods consumed by the client. */
export interface AssistantRemoteFace {
  personalToolSave(request: AthenaPersonalToolConfig): Promise<RemoteResult<void>>
  personalToolRemove(request: { toolName: string }): Promise<RemoteResult<void>>
  skillsGet(request: { sessionId?: SessionId }): Promise<RemoteResult<AthenaSkillsValue>>
  toolsGet(request: { sessionId?: SessionId }): Promise<RemoteResult<AthenaToolsValue>>
  toolSourcesGet(): Promise<RemoteResult<AthenaToolSourcesValue>>
  toolConnectionPreview(request: AthenaToolConnectionConfig): Promise<RemoteResult<AthenaToolConnectionProbeValue>>
  toolConnectionSave(request: AthenaToolConnectionSaveRequest): Promise<RemoteResult<AthenaToolSourcesValue>>
  toolConnectionRemove(request: AthenaToolConnectionRequest): Promise<RemoteResult<AthenaToolSourcesValue>>
  toolConnectionReconnect(request: AthenaToolConnectionRequest): Promise<RemoteResult<AthenaToolSourcesValue>>
  toolPluginInstall(request: AthenaToolPluginInstallRequest): Promise<RemoteResult<{ readonly restartRequired: boolean; readonly message: string }>>
  capabilitiesGet(request: { sessionId?: SessionId }): Promise<RemoteResult<AthenaCapabilitiesValue>>
  skillGet(request: { sessionId?: SessionId; skillId: string }): Promise<RemoteResult<AthenaSkillDetail>>
  skillDelete(request: AthenaSkillDeleteRequest): Promise<RemoteResult<{ readonly deleted: boolean }>>
  assistantDelete(request: AthenaAssistantDeleteRequest): Promise<RemoteResult<{ readonly deleted: boolean }>>
  skillSave(request: AthenaSkillSaveRequest): Promise<RemoteResult<AthenaSkillDetail>>
  capabilityStateSet(request: AthenaCapabilityStateRequest): Promise<RemoteResult<{ readonly enabled: boolean }>>
  assistantOptionsGet(request: { sessionId?: SessionId }): Promise<RemoteResult<AthenaAssistantOptionsValue>>
  assistantsList(request: { category?: AthenaAssistantCategory; includeDisabled?: boolean }): Promise<RemoteResult<AthenaAssistantsListValue>>
  assistantGet(request: { assistantId: string }): Promise<RemoteResult<AthenaAssistantGetValue>>
  assistantCreate(request: AthenaAssistantCreateRequest): Promise<RemoteResult<AthenaAssistantMutationValue>>
  assistantVersionSave(request: AthenaAssistantVersionSaveRequest): Promise<RemoteResult<AthenaAssistantMutationValue>>
  assistantStateSet(request: AthenaAssistantStateSetRequest): Promise<RemoteResult<AthenaAssistantStateSetValue>>
  assistantClone(request: AthenaAssistantCloneRequest): Promise<RemoteResult<AthenaAssistantMutationValue>>
  assistantDefaultSet(request: AthenaAssistantDefaultSetRequest): Promise<RemoteResult<AthenaAssistantDefaultValue>>
  assistantRequestSelectionSet(request: AthenaAssistantRequestSelectionSetRequest): Promise<RemoteResult<AthenaAssistantRequestSelectionValue>>
  assistantRequestSelectionClear(request: AthenaAssistantRequestSelectionClearRequest): Promise<RemoteResult<AthenaAssistantRequestSelectionClearValue>>
  taskAssistantSelectionGet(request: AthenaTaskAssistantSelectionGetRequest): Promise<RemoteResult<AthenaTaskAssistantSelectionValue>>
  taskAssistantSelectionSet(request: AthenaTaskAssistantSelectionSetRequest): Promise<RemoteResult<AthenaTaskAssistantSelectionValue>>
  executionAssistantGet(request: AthenaExecutionAssistantGetRequest): Promise<RemoteResult<AthenaExecutionAssistantGetValue>>
}

/** Client-side selected helper applied to one upcoming prompt. */
export interface AssistantChoice {
  readonly assistantId: string
  readonly versionId: string
}

/** Host-backed assistant state plus the unsent prompt choice. */
export interface AssistantState {
  readonly sessionId: string | null
  readonly capabilities: AthenaCapabilitiesValue | null
  readonly capabilitiesLoading: boolean
  readonly skillsLoading: boolean
  readonly toolsLoading: boolean
  readonly skillsError: 'installed' | 'refresh' | null
  readonly toolsError: boolean
  readonly toolSources: AthenaToolSourcesValue | null
  readonly toolSourcesLoading: boolean
  readonly toolSourceError: string | null
  readonly assistants: readonly AthenaAssistantSummary[]
  readonly options: AthenaAssistantOptionsValue | null
  readonly detail: AthenaAssistantGetValue | null
  readonly taskSelections: Readonly<Record<string, AthenaTaskAssistantSelectionValue>>
  readonly executions: Readonly<Record<string, AthenaExecutionAssistantGetValue>>
  readonly requestChoice: AssistantChoice | null
  readonly loading: boolean
  readonly busy: boolean
  readonly error: 'load' | 'action' | null
  readonly notice: 'saved' | 'cloned' | 'changed' | null
}
