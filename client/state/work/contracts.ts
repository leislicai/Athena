import type { RemoteResult, RemoteStreamHandle } from '@athena/platform/typert-protocol'
import type {
  AthenaResultsSeenRequest, AthenaActivityItem, AthenaActivityListRequest, AthenaActivityListValue,
  AthenaContextExecutionSnapshotValue, AthenaContextPreviewValue, AthenaContextPreviewRequest,
  AthenaContextRequestSnapshotGetRequest, AthenaContextRequestSnapshotValue, AthenaMemorySelectionValue,
  AthenaPlanApproveRequest, AthenaPlanGetRequest, AthenaPlanReviseRequest, AthenaPlanValue as PlanValue,
  AthenaTaskCancelRequest, AthenaTaskConfirmRequest, AthenaTaskDetail as TaskDetail, AthenaTaskGetRequest,
  AthenaTaskPauseRequest, AthenaTaskPinRequest, AthenaTaskQueryRequest, AthenaTaskQueryValue,
  AthenaTaskRequirementRequest, AthenaTaskResumeRequest, AthenaTaskSummary, AthenaTaskSelectRequest,
  AthenaWorkActionResult as WorkActionResult, AthenaWorkConversationRequest, AthenaWorkConversationValue as
  WorkConversationValue, AthenaWorkEventsRequest, AthenaWorkFocusValue as WorkFocusValue,
  AthenaWorkReadRequest, AthenaWorkStreamFrame, AthenaWorkTodayValue,
  AthenaContextExecutionSnapshotGetRequest, AthenaMemorySelectionGetRequest,
  AthenaMemorySelectionSetRequest, AthenaTaskWorkspaceValue, AthenaTaskWorkspaceActionRequest,
  AthenaArtifactValue, AthenaArtifactVersionValue, AthenaTaskArtifactsListRequest,
  AthenaArtifactGetRequest, AthenaArtifactVersionsGetRequest, AthenaMessageArtifactsBatchGetRequest,
  AthenaExtractionState, AthenaProjectExecutionGetRequest, AthenaProjectExecutionValue
} from '@athena/contracts'

/** Four fixed today groups returned by the Host. */
export type WorkGroups = AthenaWorkTodayValue['groups']

/** One step the plan editor submits back. */
export type PlanRevisionStep = AthenaPlanReviseRequest['steps'][number]
/** Task list scopes exposed by M2B. */
export type WorkListScope = Extract<AthenaTaskQueryRequest['scope'], 'all' | 'pinned'>

/** Generated work surface consumed by this store. */
export interface WorkRemoteFace {
  resultsSeen?(request: AthenaResultsSeenRequest): Promise<RemoteResult<number>>
  workToday(request: AthenaWorkReadRequest): Promise<RemoteResult<AthenaWorkTodayValue>>
  workFocusGet(request: AthenaWorkReadRequest): Promise<RemoteResult<WorkFocusValue>>
  workConversationGet(request: AthenaWorkConversationRequest): Promise<RemoteResult<WorkConversationValue>>
  taskGet(request: AthenaTaskGetRequest): Promise<RemoteResult<TaskDetail>>
  taskSelect(request: AthenaTaskSelectRequest): Promise<RemoteResult<WorkActionResult>>
  planGet(request: AthenaPlanGetRequest): Promise<RemoteResult<{ plan?: PlanValue; selectionRevision?: number; inputRefs?: PlanValue['inputRefs'] }>>
  planRevise(request: AthenaPlanReviseRequest): Promise<RemoteResult<WorkActionResult>>
  planApprove(request: AthenaPlanApproveRequest): Promise<RemoteResult<WorkActionResult>>
  taskConfirmResult(request: AthenaTaskConfirmRequest): Promise<RemoteResult<WorkActionResult>>
  taskCancel(request: AthenaTaskCancelRequest): Promise<RemoteResult<WorkActionResult>>
  taskPause(request: AthenaTaskPauseRequest): Promise<RemoteResult<WorkActionResult>>
  taskResume(request: AthenaTaskResumeRequest): Promise<RemoteResult<WorkActionResult>>
  taskAddRequirement(request: AthenaTaskRequirementRequest): Promise<RemoteResult<WorkActionResult>>
  taskPin(request: AthenaTaskPinRequest): Promise<RemoteResult<WorkActionResult>>
  taskQuery(request: AthenaTaskQueryRequest): Promise<RemoteResult<AthenaTaskQueryValue>>
  activityList(request: AthenaActivityListRequest): Promise<RemoteResult<AthenaActivityListValue>>
  contextPreview(request: AthenaContextPreviewRequest): Promise<RemoteResult<AthenaContextPreviewValue>>
  contextMemorySelectionGet(request: AthenaMemorySelectionGetRequest): Promise<RemoteResult<AthenaMemorySelectionValue>>
  contextMemorySelectionSet(request: AthenaMemorySelectionSetRequest): Promise<RemoteResult<AthenaMemorySelectionValue>>
  contextExecutionSnapshotGet(request: AthenaContextExecutionSnapshotGetRequest): Promise<RemoteResult<AthenaContextExecutionSnapshotValue>>
  contextRequestSnapshotGet(request: AthenaContextRequestSnapshotGetRequest): Promise<RemoteResult<AthenaContextRequestSnapshotValue>>
  taskWorkspaceGet(request: { taskId: string }): Promise<RemoteResult<AthenaTaskWorkspaceValue>>
  taskWorkspaceAction(request: AthenaTaskWorkspaceActionRequest): Promise<RemoteResult<{
    taskId: string
    status: 'opened' | 'revealed' | 'unavailable'
    reason?: string
  }>>
  taskArtifactsList(request: AthenaTaskArtifactsListRequest): Promise<RemoteResult<{
    items: readonly AthenaArtifactValue[]
    nextCursor?: string
  }>>
  artifactGet(request: AthenaArtifactGetRequest): Promise<RemoteResult<AthenaArtifactValue>>
  artifactVersionsGet(request: AthenaArtifactVersionsGetRequest): Promise<RemoteResult<{
    items: readonly AthenaArtifactVersionValue[]
    nextCursor?: string
  }>>
  messageArtifactsBatchGet(request: AthenaMessageArtifactsBatchGetRequest): Promise<RemoteResult<{
    items: readonly { messageSeq: number; artifacts: readonly AthenaArtifactValue[] }[]
  }>>
  executionProjectGet(request: AthenaProjectExecutionGetRequest): Promise<RemoteResult<{ projectExecution?: AthenaProjectExecutionValue }>>
  /** Work event stream; frames only invalidate reads. */
  workEvents(request: AthenaWorkEventsRequest, signal?: AbortSignal): RemoteStreamHandle<AthenaWorkStreamFrame, never>
}

/** Localized failure keys. */
export type WorkErrorKey = 'load' | 'action' | 'review'

/** Panel-visible work state. */
export interface WorkState {
  readonly unreadResultSeq?: number
  readonly today: WorkGroups | null
  readonly todayError: boolean
  readonly focus: WorkFocusValue | null
  readonly index: WorkConversationValue | null
  readonly sideChats?: WorkConversationValue['sideChats']
  readonly drawerTaskId: string | null
  readonly detail: TaskDetail | null
  readonly workspace: AthenaTaskWorkspaceValue | null
  readonly workspaceLoading: boolean
  readonly artifacts: readonly AthenaArtifactValue[]
  readonly artifactCursor: string | undefined
  readonly artifactsLoading: boolean
  readonly relationArtifacts: readonly AthenaArtifactValue[]
  readonly relationArtifactsLoading: boolean
  readonly artifactVersionsById: Readonly<Record<string, readonly AthenaArtifactVersionValue[]>>
  /** Sequence numbers in messageArtifacts are local to this session. */
  readonly messageArtifactsSessionId: string | null
  readonly messageArtifacts: Readonly<Record<string, readonly AthenaArtifactValue[]>>
  readonly projectExecutions: Readonly<Record<string, AthenaProjectExecutionValue | null>>
  readonly artifactRevision: number
  readonly extractionRevision: number
  /** Work-event invalidation for current execution assistant adoption facts. */
  readonly assistantAdoptionRevision: number
  readonly extractionReadyEvent: {
    readonly fileId: string
    readonly versionId: string
    readonly extractionId: string
    readonly extractionState?: AthenaExtractionState
  } | null
  readonly recent: readonly AthenaTaskSummary[] | null
  readonly pinned: readonly AthenaTaskSummary[] | null
  readonly taskList: readonly AthenaTaskSummary[] | null
  readonly taskListScope: WorkListScope
  readonly taskListCursor: string | undefined
  readonly taskListLoading: boolean
  readonly activities: readonly AthenaActivityItem[] | null
  readonly activityBeforeSeq: number | undefined
  readonly activityAfterSeq: number | undefined
  readonly activityLoading: boolean
  readonly activityError: 'latest' | 'older' | null
  readonly contextPreview: AthenaContextPreviewValue | null
  readonly memorySelection: AthenaMemorySelectionValue | null
  readonly executionContext: AthenaContextExecutionSnapshotValue | null
  readonly contextLoading: boolean
  readonly contextBusy: boolean
  readonly contextError: boolean
  readonly selectedContextSnapshotId: string | null
  readonly requestContext: AthenaContextRequestSnapshotValue | null
  readonly requestContextId: string | null
  readonly selectedRequestSnapshotId: string | null
  readonly requestContextLoading: boolean
  readonly requestContextError: boolean
  readonly busy: boolean
  readonly error: WorkErrorKey | null
}

/** Readable face for the frame and pages. */
export interface WorkStoreFace {
  getSnapshot(): WorkState
  subscribe(listener: () => void): () => void
}

/** Read-only information shown before entering a work discussion. */
export interface QuickWorkDetail {
  readonly task: TaskDetail
  readonly context: AthenaContextPreviewValue | null
  readonly artifacts: readonly AthenaArtifactValue[] | null
}
