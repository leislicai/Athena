/**
 * Athena application API wire types.
 *
 * These declarations are the single home of the `athena` Remote namespace's
 * request and result values. The Typert generator emits the strict descriptors
 * and the Client contribution from them; the Athena client imports the
 * generated declarations instead of restating these types.
 * @module @deepseek-ai/dsh-athena-app-api/types
 */

import type { SessionId } from '@athena/platform/session/types'
import type { ModelSelection } from '@athena/platform/api-session-controller/types'

export interface AthenaQuestionPreference {
  readonly mode: 'auto' | 'fewer' | 'balanced' | 'more'
  readonly effective: 'fewer' | 'balanced' | 'more'
  readonly votes: readonly {
    readonly sessionId: string
    readonly requestId: string
    readonly value: 'missed' | 'right' | 'excess'
  }[]
}

export interface AthenaQuestionUpdate {
  readonly action: 'set' | 'forget' | 'rate'
  readonly mode?: 'auto' | 'fewer' | 'balanced' | 'more'
  readonly requestId?: string
  readonly sessionId?: string
  readonly value?: 'missed' | 'right' | 'excess' | 'undo'
}

export type AthenaLabMode = 'smart' | 'native' | 'custom'
export type AthenaComparisonChoice = 'follow' | 'fewer' | 'balanced' | 'more'
export type AthenaQuestionPolicy = 'model' | 'fewer' | 'balanced' | 'more'
export interface AthenaLabFeatures {
  readonly guide: boolean
  readonly audit: boolean
  readonly agents: boolean
}
export interface AthenaLabSettings extends AthenaLabFeatures {
  readonly mode: AthenaLabMode
  readonly compareMode: AthenaLabMode
  readonly compare: boolean
  /** Absent when off. The model decides on its own if guidance is disabled. */
  readonly compareQuestions?: { readonly choice: AthenaComparisonChoice; readonly effective: AthenaQuestionPolicy }
  readonly preference?: AthenaQuestionPreference
}

export interface AthenaLabUpdate {
  readonly scope?: 'comparison'
  readonly key: AthenaLabMode | keyof AthenaLabFeatures | 'compare' | 'reset' | AthenaComparisonChoice
  readonly enabled: boolean
}

declare module '@athena/platform/llm' {
  interface MessageSourceMap {
    'plugin:athena-schedule-context': { readonly kind: 'plugin:athena-schedule-context' }
    'plugin:athena-schedule-notice': {
      readonly file?: AthenaScheduleFile
      readonly kind: 'plugin:athena-schedule-notice'
      readonly deliveryId: string
    }
    'plugin:athena-side-summary': {
      readonly kind: 'plugin:athena-side-summary'
      readonly side: string
      readonly requestId: string
      readonly files: readonly AthenaArtifactValue[]
    }
  }
}

/** Athena application identity read once by the client after mounting the namespace. */
export interface AthenaBootstrapValue {
  /** Fixed product identity so a client can reject a foreign namespace. */
  readonly app: 'athena'
  /** Version of this Host package. */
  readonly pluginVersion: string
  /** Running DSH runtime version, as the profile compatibility check sees it. */
  readonly dshVersion: string
}

/** The host owns the searchable session set. Old callers receive the original array. */
export interface AthenaConversationSearchRequest {
  readonly query: string
  readonly withCoverage?: boolean
}
export type AthenaConversationSearchValue = string[] | {
  readonly ids: readonly string[]
  readonly partial: boolean
  readonly truncated: boolean
}

/** Subscription target: the one DSH session whose durable events become business frames. */
export interface AthenaObserveRequest {
  /** Session whose real changes this stream reports; other sessions are ignored. */
  readonly sessionId: SessionId
}

/**
 * Business event kind.
 *
 * `subscribed` is the per-stream opening frame: it confirms this subscription
 * exists and is not a Host-startup notification. Every other kind maps one
 * durable session event of {@link AthenaObserveRequest.sessionId} to a business
 * fact.
 */
export type AthenaEventKind =
  | 'subscribed'
  | 'user-message'
  | 'assistant-message'
  | 'turn-start'
  | 'turn-end'

/** One business event frame. */
export interface AthenaEventFrame {
  /** Session this frame describes; always the requested session. */
  readonly sessionId: SessionId
  /** Business fact carried by this frame. */
  readonly kind: AthenaEventKind
  /** ISO 8601 instant at which the Host produced the frame. */
  readonly at: string
}

/**
 * Input of `athena.currentConversation`.
 *
 * The request object is always passed, also when empty: the client calls
 * `currentConversation({})`. `resumeSessionId` exists only for the one-time
 * migration from a client-side stored id.
 */
export interface AthenaCurrentConversationRequest {
  /** Existing session the caller wants adopted instead of creating a new one. */
  readonly resumeSessionId?: SessionId
  /** Stable Athena side chat key. It cannot select an arbitrary DSH session. */
  readonly sideChatId?: string
}

/** The single continuous conversation the Athena page shows. */
export interface AthenaConversationValue {
  /** Session id the page retains; created on first call and stable afterwards. */
  readonly sessionId: SessionId
}

// ---------------------------------------------------------------------------
// M2C goal contract
// ---------------------------------------------------------------------------

/** Lifecycle of one long-term goal. Achieved goals are read-only. */
export type AthenaGoalStatus = 'active' | 'achieved'

/** User-facing goal plus an informational summary of linked work. */
export interface AthenaGoalValue {
  readonly goalId: string
  readonly title: string
  readonly expectedOutcome?: string
  readonly completionCondition?: string
  readonly status: AthenaGoalStatus
  /** Increments only when goal text or achieved status changes. */
  readonly revision: number
  readonly createdAt: string
  readonly updatedAt: string
  readonly achievedAt?: string
  readonly achievedNote?: string
  readonly progress: {
    readonly linkedTaskCount: number
    readonly pendingCount?: number
    readonly countsByStatus: Partial<Record<AthenaTaskStatus, number>>
    readonly summary: string
  }
}

/** Service recommendation, scoped to the current personal workspace. */
export interface AthenaGoalDecision {
  readonly kind: 'create' | 'link' | 'reuse' | 'supplement' | 'choose'
  readonly reason: 'noMatch' | 'sameOutcome' | 'sameScope' | 'extraScope' | 'ambiguous' | 'checkScope'
  readonly token: string
  readonly candidates: readonly {
    readonly taskId: string
    readonly title: string
    readonly objective: string
    readonly status: AthenaTaskStatus
    readonly updatedAt: string
  }[]
}

/** User-visible proposal created by the goal suggestion tool. */
export interface AthenaGoalSuggestionValue {
  readonly suggestionId: string
  readonly goalId: string
  readonly generationId: string
  readonly goalRevision: number
  readonly complexity: 'simple' | 'complex'
  readonly title: string
  readonly objective: string
  readonly rationale?: string
  readonly disposition?: 'created' | 'linked' | 'supplemented'
  readonly decision?: AthenaGoalDecision
  /** `stale` is projected when goalRevision no longer matches the goal. */
  readonly status: 'proposed' | 'stale' | 'accepted'
  readonly source: 'model'
  readonly createdAt: string
  readonly acceptedAt?: string
  readonly taskId?: string
}

/** Durable lifecycle of one model suggestion request. */
export interface AthenaGoalSuggestionGenerationValue {
  readonly generationId: string
  readonly goalId: string
  readonly goalRevision: number
  readonly sessionId: SessionId
  readonly requestId: string
  readonly status: 'generating' | 'ready' | 'failed'
  readonly startedAt: string
  readonly completedAt?: string
  readonly errorSummary?: string
}

/** Goal list is sorted by updatedAt and then goalId, both descending. */
export interface AthenaGoalListValue { readonly goals: readonly AthenaGoalValue[] }
/** Create one active goal with optional business-text outcome and completion condition. */
export interface AthenaGoalCreateRequest {
  readonly title: string
  readonly expectedOutcome?: string
  readonly completionCondition?: string
}
/** Update goal text with compare-and-set revision. */
export interface AthenaGoalUpdateRequest {
  readonly goalId: string
  readonly expectedRevision: number
  readonly title?: string
  readonly expectedOutcome?: string | null
  readonly completionCondition?: string | null
}
/** Delete only the goal the user reviewed, retaining all work and original files. */
export interface AthenaGoalDeleteRequest {
  readonly goalId: string
  readonly expectedRevision: number
  readonly expectedLinkedTaskCount: number
}
/** Link one task to one goal; a task cannot move between goals. */
export interface AthenaGoalLinkTaskRequest { readonly goalId: string; readonly taskId: string }
/** Result of linking a task, including the updated goal summary. */
export interface AthenaGoalLinkTaskValue { readonly goal: AthenaGoalValue; readonly task: AthenaTaskSummary }
/** Explicitly confirm that an active goal is achieved. */
export interface AthenaGoalConfirmAchievedRequest {
  readonly goalId: string
  readonly expectedRevision: number
  readonly note?: string
}
/** Start one persisted suggestion generation for the current continuous session. */
export interface AthenaGoalSuggestWorkRequest { readonly goalId: string }
/** Accepted suggestion generation; completion is read through goalSuggestions/workEvents. */
export interface AthenaGoalSuggestWorkValue { readonly generationId: string; readonly status: 'generating' }
/** Read saved suggestions and generation status for one goal. */
export interface AthenaGoalSuggestionsRequest { readonly goalId: string }
/** Persisted suggestions and their generation batches. */
/** Business analysis persisted in the goal planning document. */
export type AthenaGoalAnalysisView =
  | { readonly kind: 'checklist'; readonly items: readonly { readonly label: string; readonly state: 'met' | 'missing' | 'unknown' }[] }
  | { readonly kind: 'stages'; readonly stages: readonly string[]; readonly current: string }
  | { readonly kind: 'comparison'; readonly columns: readonly string[]; readonly rows: readonly { readonly name: string; readonly cells: readonly string[] }[] }
  | { readonly kind: 'trend'; readonly metric: string; readonly unit: string; readonly points: readonly { readonly date: string; readonly value: number }[] }

export interface AthenaGoalConcern {
  readonly title: string
  readonly detail: string
  readonly state: 'risk' | 'dependency' | 'overdue'
}
export interface AthenaGoalAnalysisInput {
  readonly summary: string
  readonly gaps: string
  readonly changes: string
  readonly view?: AthenaGoalAnalysisView
  readonly concerns?: readonly AthenaGoalConcern[]
}
export interface AthenaGoalAnalysis extends AthenaGoalAnalysisInput {
  readonly generationId: string
  readonly analyzedAt: string
  readonly sources: readonly { readonly fileId: string; readonly versionId: string; readonly name: string }[]
}
/** Replace a goal's material selection against an exact snapshot of its links. */
export interface AthenaGoalSetMaterialsRequest {
  readonly goalId: string
  readonly expectedSelection: string
  readonly files: readonly { readonly fileId: string; readonly versionId: string }[]
}

export type AthenaGoalAction = 'attention' | 'review' | 'start' | 'progress' | 'empty' | 'achieved'

/** Goal facts independent of the active pane and the currently loaded work page. */
export interface AthenaGoalOverview {
  readonly action?: AthenaGoalAction
  readonly blockedTasks?: readonly AthenaTaskSummary[]
  readonly nextTask?: AthenaTaskSummary
  readonly acceptedFiles: readonly AthenaArtifactValue[]
  readonly selection: string
}

export interface AthenaGoalSuggestionsValue {
  readonly overview?: AthenaGoalOverview
  readonly analysis?: AthenaGoalAnalysis
  readonly materials?: readonly AthenaResourceLinkValue[]
  readonly suggestions: readonly AthenaGoalSuggestionValue[]
  readonly generations: readonly AthenaGoalSuggestionGenerationValue[]
}
/** Result of a suggestion being explicitly accepted. */
export interface AthenaGoalAcceptResult {
  readonly goal: AthenaGoalValue
  readonly suggestion: AthenaGoalSuggestionValue
  readonly task: AthenaTaskDetail
  readonly disposition: 'created' | 'linked' | 'supplemented'
}
/** Accept a suggestion, optionally linking an existing same-session task. */
export interface AthenaGoalAcceptSuggestionRequest {
  readonly suggestionId: string
  readonly expectedRevision: number
  readonly linkTaskId?: string
  readonly forceCreate?: boolean
  readonly decisionToken?: string
}


// ---------------------------------------------------------------------------
// M2A work contract
// ---------------------------------------------------------------------------

/** Lifecycle of one business task. */
export type AthenaTaskStatus = 'awaiting_start' | 'planning' | 'plan_pending' | 'running' | 'paused'
  | 'blocked' | 'interrupted' | 'awaiting_confirm' | 'confirmed' | 'cancelled'

/** Today's four work groups; completed tasks carry no group. */
export type AthenaWorkGroup = 'needs_you' | 'active' | 'needs_materials' | 'needs_resume'

/** One plan step status. */
export type AthenaStepStatus = 'pending' | 'in_progress' | 'completed' | 'blocked'

/** One execution attempt status. */
export type AthenaExecutionStatus = 'running' | 'paused' | 'blocked' | 'interrupted'
  | 'awaiting_confirm' | 'confirmed' | 'changes_requested' | 'cancelled'

/** Model-submitted work report. */
export interface AthenaWorkReport {
  readonly status: 'done' | 'blocked'
  readonly summary: string
  readonly outputs?: readonly string[]
  /** Stable artifact identities actually registered during this execution. */
  readonly artifactIds?: readonly string[]
  /** Exact versions pinned to this finalized report. */
  readonly artifactVersions?: readonly { readonly artifactId: string; readonly versionId: string }[]
  /** Present on `blocked`; decides the waiting group. */
  readonly reasonKind?: 'materials' | 'decision'
}

/** Reference to the real final reply that carries one execution's result. */
export interface AthenaResultRef {
  readonly executionId: string
  readonly messageSeq: number
  /** UI message identity: always String(messageSeq), matching M1 session message ids. */
  readonly messageId: string
  /** Model assistant message identity, kept separately from the UI identity. */
  readonly assistantMessageId?: string
  readonly turnSeq?: number
  readonly report: AthenaWorkReport
  readonly accepted?: boolean
  readonly at: string
}

/** One plan step as the client renders it. */
export interface AthenaPlanStepValue {
  readonly stepId: string
  readonly seq: number
  readonly title: string
  readonly detail?: string
  readonly expectedOutput?: string
  readonly status: AthenaStepStatus
}

/** One immutable plan version. */
export interface AthenaPlanValue {
  readonly planId: string
  readonly taskId: string
  readonly version: number
  readonly status: 'proposed' | 'approved' | 'superseded'
  readonly summary: string
  readonly steps: readonly AthenaPlanStepValue[]
  readonly sourceUserSeq?: number
  /** Selection revision shown with this plan confirmation; absent means no selected files. */
  readonly inputSelectionRevision?: number
  /** User-visible file refs currently selected for the next execution. */
  readonly inputRefs?: readonly AthenaResourceLinkValue[]
  readonly projectScope?: AthenaProjectPlanScope
  readonly createdAt: string
  readonly approvedAt?: string
}

export interface AthenaProjectPlanScope {
  readonly displayPath: string
  readonly summary: string
  readonly paths: readonly string[]
  readonly actions: readonly string[]
  /** Planned commands for display only; execution records capture actual bash input. */
  readonly commands: readonly string[]
}
export interface AthenaProjectRequestSelectionSetRequest {
  readonly sessionId: SessionId
  readonly requestId: string
  readonly sourcePath: string
}
export interface AthenaProjectRequestSelectionValue {
  readonly sessionId: SessionId
  readonly requestId: string
  readonly displayName: string
  readonly displayPath: string
  readonly selectionRevision: number
}
export interface AthenaProjectExecutionGetRequest { readonly executionId: string }
export interface AthenaProjectExecutionValue {
  readonly taskId: string
  readonly executionId: string
  readonly project: {
    readonly displayPath: string
    readonly planId: string
    readonly planVersion: number
    readonly scope: AthenaProjectPlanScope
    readonly approvedAt: string
  }
  readonly changes: readonly {
    readonly path: string
    readonly beforeSha256?: string
    readonly afterSha256?: string
    readonly diff: readonly string[]
  }[]
  readonly commands: readonly {
    readonly toolCallId: string
    readonly command: string
    readonly cwd: string
    readonly exitCode: number | null
    readonly signal?: string | null
    readonly timedOut: boolean
    readonly aborted: boolean
    readonly stdout: { readonly text: string; readonly truncated: boolean }
    readonly stderr: { readonly text: string; readonly truncated: boolean }
  }[]
}
export interface AthenaProjectExecutionGetValue { readonly projectExecution?: AthenaProjectExecutionValue }

export type * from '../team/port.ts'

/** One execution attempt of a task. */
export interface AthenaExecutionValue {
  readonly executionId: string
  readonly taskId: string
  readonly sessionId: string
  readonly planId?: string
  readonly planVersion?: number
  readonly status: AthenaExecutionStatus
  readonly anchorUserSeq?: number
  readonly anchorTurnSeq?: number
  readonly lastSeq?: number
  readonly startedAt: string
  readonly endedAt?: string
  readonly report?: AthenaWorkReport
  readonly resultRef?: AthenaResultRef
}

/** Role presets available only in the demonstration. */
/** Task row for lists and the focus snapshot. */
export interface AthenaTaskSummary {
  readonly taskId: string
  /** Historical source is gone. Never resolve its message numbers in another chat. */
  readonly sourceDeleted?: boolean
  /** A surviving side chat that has independently taken on this work. */
  readonly continuationSideId?: string
  readonly pinned: boolean
  readonly title: string
  readonly status: AthenaTaskStatus
  /** Omitted for completed/cancelled tasks, which are not part of today's work. */
  readonly group?: AthenaWorkGroup
  readonly complexity: 'simple' | 'complex'
  readonly goalId?: string
  readonly planVersion?: number
  readonly pendingPlanVersion?: number
  readonly stepCounts: { readonly total: number; readonly done: number }
  readonly resultCount: number
  /** Labels and version-pinned links for the work list only. No file contents or original paths. */
  readonly deliveryFiles?: readonly AthenaWorkFile[]
  readonly activeStepTitle?: string
  readonly blocker?: string
  readonly goalTitle?: string
  readonly nextText: string
  readonly pendingKind?: 'plan' | 'result'
  readonly originUserSeq?: number
  readonly lastActivityAt: string
  readonly updatedAt: string
  readonly detailRevision: number
  readonly summaryText: string
  readonly summarySourceRevision: number
  readonly summaryGeneratedAt?: string
  readonly summaryStatus: 'current' | 'stale' | 'updating' | 'unavailable'
}

/** Work page filters apply before pagination. Omitted fields leave library queries unchanged. */
export interface AthenaTaskFilters {
  readonly status?: AthenaTaskStatus
  readonly hasFiles?: boolean
  readonly history?: boolean
  readonly relation?: 'linked' | 'independent'
  readonly search?: string
}

/** Scope-aware paged task query. */
export interface AthenaTaskQueryRequest {
  readonly scope: 'recent' | 'all' | 'pinned' | 'goal' | 'goal-link'
  readonly filters?: AthenaTaskFilters
  readonly goalId?: string
  readonly limit?: number
  readonly cursor?: string
}
export interface AthenaTaskQueryValue { readonly items: readonly AthenaTaskSummary[]; readonly nextCursor?: string }
/** User-facing activity generated from a persisted business event. */
export type AthenaActivityType = 'task.started' | 'plan.proposed' | 'plan.revised' | 'plan.approved'
  | 'execution.started' | 'execution.paused' | 'execution.resumed' | 'execution.interrupted'
  | 'step.updated' | 'requirement.added' | 'requirement.met' | 'execution.reported'
  | 'task.awaiting_confirm' | 'task.confirmed' | 'task.changes_requested' | 'task.cancelled'
  | 'task.pinned' | 'task.unpinned'
  | 'goal.created' | 'goal.updated' | 'goal.task_linked' | 'goal.task_unlinked' | 'goal.deleted' | 'goal.achieved'
  | 'goal.suggestion_generation.started' | 'goal.suggestion_generation.ready' | 'goal.suggestion_generation.failed' | 'goal.suggestion.accepted'
export interface AthenaResultFile {
  readonly fileId: string
  readonly versionId: string
  readonly name: string
}
export interface AthenaWorkFile extends AthenaResultFile {
  readonly versionNumber: number
}
export interface AthenaResultsSeenRequest { readonly throughSeq: number }

export interface AthenaActivityItem {
  readonly files?: readonly AthenaResultFile[]
  readonly seq: number
  readonly at: string
  readonly type: AthenaActivityType
  readonly taskTitle?: string
  readonly taskId?: string
  readonly goalId?: string
  readonly executionId?: string
  readonly planId?: string
  readonly summary: string
}
export interface AthenaActivityDay {
  readonly day: string
  readonly works: number
  readonly events: number
}
export interface AthenaActivityListRequest {
  /** Separate local-calendar reads never advance either global feed cursor. */
  readonly calendar?: boolean
  readonly day?: string
  readonly beforeSeq?: number
  readonly afterSeq?: number
  readonly limit?: number
  /** Apply the delivery filter before paging. Omission retains the full timeline. */
  readonly resultsOnly?: boolean
}
export interface AthenaActivityListValue {
  readonly calendar?: readonly AthenaActivityDay[]
  readonly items: readonly AthenaActivityItem[]
  readonly nextBeforeSeq?: number
  readonly nextAfterSeq?: number
}
export interface AthenaTaskPinRequest { readonly taskId: string; readonly pinned: boolean }
export interface AthenaTaskPauseRequest { readonly taskId: string }
export interface AthenaTaskResumeRequest { readonly taskId: string }

// ---------------------------------------------------------------------------
// M3A library, references, and immutable execution inputs
// ---------------------------------------------------------------------------

/** One explicitly attached source directory. */
export interface AthenaLibraryRootValue {
  readonly sidebarHidden?: boolean
  readonly customLabel?: boolean
  readonly lastCheckedAt?: string
  readonly unavailableReason?: 'permission' | 'missing' | 'redirected'
  readonly savedFiles?: number
  readonly savedBytes?: number
  readonly totalVersionBytes?: number
  readonly rootId: string
  readonly kind: 'managed' | 'external'
  readonly displayName: string
  readonly displayPath: string
  readonly status: 'online' | 'offline'
  readonly attachedAt: string
}

/** One immutable byte version of a library file. */
export interface AthenaLibraryVersionValue {
  readonly versionId: string
  readonly versionNumber: number
  readonly sha256: string
  readonly bytes: number
  readonly mimeType: string
  readonly createdAt: string
  readonly sourceModifiedAt?: string
  readonly contentKind?: 'utf8' | 'binary'
  /** Parser support is independent of whether derived text has been cached. */
  readonly supported?: boolean
  readonly extractionState?: AthenaExtractionState
  readonly extractionId?: string
  readonly readable: boolean
}

/** One logical file entity in the library. */
export interface AthenaLibraryFileValue {
  readonly fileId: string
  readonly name: string
  readonly kind: 'text' | 'office' | 'image' | 'unsupported'
  readonly supported?: boolean
  readonly sourceKind: 'imported' | 'external'
  readonly currentVersionId: string
  readonly currentVersionNumber: number
  /** User-visible current location, never the hidden immutable blob path. */
  readonly displayPath: string
  /** Original imported source path; the original file is never replaced. */
  readonly sourcePath?: string
  readonly rootId?: string
  readonly relativePath?: string
  /** Availability of the original source path; cached versions remain readable while missing. */
  readonly sourceStatus: 'online' | 'missing'
  readonly pinnedAt?: string
  readonly removedAt?: string
  readonly sourceChange?: 'changed' | 'missing'
  readonly origin?: 'imported' | 'external' | 'work' | 'schedule' | 'chat'
  readonly workId?: string
  readonly workTitle?: string
  readonly workStatus?: string
  readonly createdAt?: string
  readonly bytes?: number
  /** Latest explicit open, durable message reference or frozen execution use. */
  readonly lastUsedAt?: string
  readonly updatedAt: string
}

/** One direct child of an explicitly attached root. */
export interface AthenaLibraryBrowseEntry {
  readonly name: string
  readonly kind: 'directory' | 'file' | 'unsupported'
  readonly relativePath: string
}

/** One bounded page of records. */
export interface AthenaLibraryPage<T> {
  readonly items: readonly T[]
  readonly nextCursor?: string
}

/** A file version explicitly chosen for one business use. */
export interface AthenaResourceRef {
  readonly fileId: string
  readonly versionId: string
  readonly purpose: string
  readonly excerpt?: string
  /** Pins an Office citation to one immutable parser result. */
  readonly sourceExtractionId?: string
  readonly blockIds?: readonly string[]
  readonly location?: AthenaDocumentLocation
  readonly excerptSha256?: string
}

/** A target that may cite one file version. */
export type AthenaResourceTarget = 'goal' | 'task' | 'message'

/** One logical reference, with display labels projected by the Host. */
export interface AthenaResourceLinkValue {
  readonly linkId: string
  /** Set on a transcript lookup only when the link exactly matches this submitted attachment. */
  readonly submittedRequestId?: string
  /** Zero-based position in the original request, never the order of editable links. */
  readonly submission?: { readonly index: number; readonly count: number }
  readonly fileId: string
  readonly fileName: string
  readonly versionId: string
  readonly versionNumber: number
  readonly targetKind: AthenaResourceTarget
  readonly targetId: string
  readonly purpose: string
  readonly excerpt?: string
  readonly sourceExtractionId?: string
  readonly blockIds?: readonly string[]
  readonly location?: AthenaDocumentLocation
  readonly excerptSha256?: string
  readonly createdAt: string
}

/** One selected text file frozen into an execution manifest. */
export interface AthenaExecutionFileInputValue {
  readonly executionId: string
  readonly fileId: string
  readonly fileName: string
  readonly versionId: string
  readonly versionNumber: number
  readonly sha256: string
  readonly purpose: string
  /** Exact selected text carried from this resource reference, when one was selected. */
  readonly excerpt?: string
  readonly sourceExtractionId?: string
  readonly blockIds?: readonly string[]
  readonly location?: AthenaDocumentLocation
  readonly excerptSha256?: string
  readonly sourceRequestId?: string
}

/** Read attached roots. */
export interface AthenaLibraryRootsValue { readonly roots: readonly AthenaLibraryRootValue[] }
/** Attach one picker-selected root. */
export interface AthenaLibraryRootAttachRequest { readonly reconnectId?: string; readonly sourcePath: string; readonly displayName?: string }
/** Change an external folder label and optionally verify a replacement chosen by the user. */
export interface AthenaLibraryRootUpdateRequest { readonly rootId: string; readonly displayName: string; readonly sourcePath?: string }
export interface AthenaLibraryManagedEditRequest {
  readonly action: 'label' | 'reset' | 'hide' | 'show' | 'create' | 'rename' | 'deleteEmpty' | 'moveFile'
  readonly relativePath?: string
  readonly name?: string
  readonly fileId?: string
}
/** Detach an attached root without removing its files or cached versions. */
export interface AthenaLibraryRootDetachRequest { readonly rootId: string }
/** Browse one direct directory level within an attached root. */
export interface AthenaLibraryRootBrowseRequest {
  readonly query?: string
  readonly rootId: string
  readonly relativePath?: string
  readonly cursor?: string
  readonly limit?: number
}
/** Register one file selected from an attached root and cache its immutable version. */
export interface AthenaLibraryRootRegisterFileRequest { readonly rootId: string; readonly relativePath: string }
/** Browse one direct level in the managed Documents/Athena tree. */
export interface AthenaLibraryManagedBrowseRequest {
  readonly query?: string
  readonly relativePath?: string
  readonly cursor?: string
  readonly limit?: number
}
/** Request to move the working directory to an empty location chosen in Settings. */
export interface AthenaWorkingDirectoryRelocateRequest {
  /** Absolute path of the new location: a missing folder is created, an existing folder must be empty. */
  readonly targetPath: string
}

/** A completed working directory move. */
export interface AthenaWorkingDirectoryRelocateValue {
  /** Canonical new location. */
  readonly root: string
  /** False when the old folder could not be deleted and still holds a copy. */
  readonly oldRootRemoved: boolean
  /** Library roots after the move. */
  readonly roots: readonly AthenaLibraryRootValue[]
}

/** Why a move of the working directory is refused: the chosen location cannot hold it, or the current folder cannot be moved. */
export type RelocationRefusal =
  /** The chosen path is not absolute. */
  | 'not-absolute'
  /** The chosen path is a file, or its parent is not an existing folder. */
  | 'not-directory'
  /** The chosen folder already holds files. */
  | 'not-empty'
  /** The chosen folder is inside the current working directory or contains it. */
  | 'nested'
  /** The chosen folder is inside the data folder or the program folder. */
  | 'program-directory'
  /** The current working directory contains the data folder or the program folder, so a move would copy and then delete them. */
  | 'contains-program-directory'
  /** The current working directory is missing, so there is nothing to move. */
  | 'source-missing'

declare module '@athena/platform/typert-protocol' {
  interface RemoteErrorDetailsMap {
    /** Requested provider is absent from the configurable directory. */
    'athena/model-provider': { readonly provider: string }
    /**
     * The chosen location cannot hold the working directory, or the current folder is missing or contains Athena's program or
     * internal data. `path` is the chosen location, or the current folder for `source-missing` and `contains-program-directory`;
     * nothing changed.
     */
    'athena-working-directory/invalid-target': { readonly path: string; readonly reason: RelocationRefusal }
    /**
     * A work is running, planning or waiting for plan approval (including one that started during the copy), a document is
     * being read, or another move is running; nothing changed. `taskIds` names the active works and is empty for the other causes.
     */
    'athena-working-directory/busy': { readonly taskIds: readonly string[] }
    /** Copying or verifying failed; the new location was cleaned and nothing changed. */
    'athena-working-directory/copy-failed': { readonly path: string }
  }
}

/** Explicitly refresh one file or one direct directory level. */
export interface AthenaLibraryRefreshRequest { readonly rootId: string; readonly relativePath?: string }
/** Import one picker-selected file into Athena's managed library. */
export interface AthenaLibraryFilePickImportRequest { readonly destination?: string; readonly origin?: 'chat'; readonly sourcePath: string; readonly displayName?: string }
/** Search registered file names and filter one attached root or relative directory. */
export interface AthenaLibraryListRequest {
  readonly view?: 'all' | 'recent' | 'pinned' | 'results' | 'removed'
  readonly sort?: 'updated' | 'created' | 'name' | 'used'
  readonly origin?: 'imported' | 'external' | 'work' | 'schedule' | 'chat'
  readonly format?: 'document' | 'sheet' | 'slides' | 'pdf' | 'image' | 'text' | 'other'
  readonly query?: string
  readonly rootId?: string
  readonly relativePath?: string
  readonly sourceKind?: 'imported' | 'external'
  readonly cursor?: string
  readonly limit?: number
}
/** Read one file entity and its immutable version history. */
export interface AthenaLibraryFileGetRequest { readonly fileId: string; readonly opened?: boolean }
/** An explicit change to personal organization. Never modifies a file or its references. */
export interface AthenaLibraryOrganizeRequest {
  readonly fileIds: readonly string[]
  readonly action: 'pin' | 'unpin' | 'remove' | 'restore'
}
/** Read one exact UTF-8 file version in bounded line pages. */
export interface AthenaLibraryFileReadRequest {
  readonly fileId: string
  readonly versionId: string
  readonly offset?: number
  readonly limit?: number
}

// M3C Office/PDF extraction and binary version contracts.
export type AthenaExtractionState = 'not_extracted' | 'extracting' | 'ready' | 'partial' | 'no_text' | 'failed' | 'unsupported'
export type AthenaDocumentLocation =
  | { readonly kind: 'pdf-page'; readonly page: number }
  | { readonly kind: 'docx-paragraph'; readonly paragraph: number }
  | { readonly kind: 'docx-table-cell'; readonly table: number; readonly row: number; readonly cell: number }
  | { readonly kind: 'xlsx-range'; readonly sheet: string; readonly range: string; readonly formulaPolicy: 'formula-and-cached-value' }
  | { readonly kind: 'pptx-shape'; readonly slide: number; readonly shapeId: number; readonly shapeName?: string; readonly paragraph?: number; readonly cell?: { readonly row: number; readonly column: number } }
export interface AthenaDocumentBlockValue {
  readonly blockId: string
  readonly ordinal: number
  readonly kind: 'page' | 'paragraph' | 'table' | 'cell' | 'slide' | 'shape' | 'text'
  readonly text: string
  readonly location: AthenaDocumentLocation
}
export interface AthenaLibraryDocumentReadRequest {
  readonly fileId: string
  readonly versionId: string
  readonly extractionId?: string
  readonly cursor?: string
  readonly limit?: number
}
export interface AthenaLibraryDocumentReadValue {
  readonly fileId: string
  readonly versionId: string
  readonly extractionId?: string
  readonly extractorName?: string
  readonly extractorVersion?: string
  readonly extractionState: AthenaExtractionState
  readonly readable: boolean
  readonly blocks: readonly AthenaDocumentBlockValue[]
  readonly nextCursor?: string
  readonly error?: { readonly code: string; readonly message: string }
}
/** Native multipart body, never persisted in chat state. */
export interface AthenaLibraryPreviewValue {
  readonly fileId: string
  readonly versionId: string
  readonly data: Uint8Array
  readonly missingFonts: readonly string[]
}
export interface AthenaLibraryVersionBytesReadRequest {
  readonly fileId: string
  readonly versionId: string
  readonly offset: number
  readonly limit?: number
}
export interface AthenaLibraryVersionBytesReadValue {
  readonly fileId: string
  readonly versionId: string
  readonly sha256: string
  readonly mimeType: string
  readonly offset: number
  readonly nextOffset?: number
  readonly eof: boolean
  readonly bytesBase64: string
}
export interface AthenaLibraryVersionActionRequest {
  readonly fileId: string
  readonly versionId: string
  readonly action: 'open' | 'reveal'
}
export interface AthenaLibraryVersionActionValue {
  readonly fileId: string
  readonly versionId: string
  readonly status: 'opened' | 'revealed' | 'unavailable'
  readonly reason?: string
}

export interface AthenaTaskWorkspaceValue {
  readonly taskId: string
  readonly state: 'uncreated' | 'ready' | 'missing' | 'unavailable'
  readonly rootId: string
  readonly relativePath: string
  readonly displayPath: string
  readonly folders: { readonly input: string; readonly process: string; readonly deliverable: string }
}
export interface AthenaTaskWorkspaceGetRequest { readonly taskId: string }
export interface AthenaTaskWorkspaceActionRequest { readonly taskId: string; readonly action: 'open' | 'reveal' }
export interface AthenaTaskWorkspaceActionValue { readonly taskId: string; readonly status: 'opened' | 'revealed' | 'unavailable'; readonly reason?: string }

export type AthenaArtifactKind = 'process' | 'deliverable'
export interface AthenaArtifactValue {
  readonly artifactId: string
  readonly kind: AthenaArtifactKind
  readonly fileId: string
  readonly versionId: string
  readonly versionNumber: number
  readonly name: string
  readonly mimeType: string
  readonly sha256: string
  readonly taskId: string
  readonly planId?: string
  readonly planVersion?: number
  readonly stepId?: string
  readonly executionId: string
  readonly requestId?: string
  readonly requestSeries?: number
  readonly requestSnapshotId?: string
  readonly baselineId?: string
  readonly toolCallId?: string
  readonly messageSeq?: number
  readonly createdAt: string
  readonly description: string
}
export interface AthenaArtifactVersionValue {
  readonly artifactId: string
  readonly kind: AthenaArtifactKind
  readonly description: string
  readonly fileId: string
  readonly versionId: string
  readonly versionNumber: number
  readonly sha256: string
  readonly mimeType: string
  readonly createdAt: string
  readonly taskId: string
  readonly executionId: string
  readonly planId?: string
  readonly planVersion?: number
  readonly stepId?: string
  readonly requestId?: string
  readonly requestSeries?: number
  readonly requestSnapshotId?: string
  readonly baselineId?: string
  readonly toolCallId?: string
  readonly messageSeq?: number
}
export interface AthenaTaskArtifactsListRequest { readonly taskId: string; readonly cursor?: string; readonly limit?: number }
export interface AthenaTaskArtifactsListValue { readonly items: readonly AthenaArtifactValue[]; readonly nextCursor?: string }
export interface AthenaArtifactGetRequest { readonly artifactId: string }
export interface AthenaArtifactVersionsGetRequest { readonly artifactId: string; readonly cursor?: string; readonly limit?: number }
export interface AthenaArtifactVersionsGetValue { readonly items: readonly AthenaArtifactVersionValue[]; readonly nextCursor?: string }
export interface AthenaMessageArtifactsBatchGetRequest { readonly sessionId: SessionId; readonly messageSeqs: readonly number[] }
/** Each result is the immutable artifact version linked to that message at commit time, not latest-by-artifactId. */
export interface AthenaMessageArtifactsBatchGetValue {
  readonly items: readonly { readonly messageSeq: number; readonly artifacts: readonly AthenaArtifactValue[] }[]
}
export interface AthenaArtifactRegisterRequest {
  readonly relativePath: string
  readonly kind: AthenaArtifactKind
  readonly description: string
  readonly stepId?: string
}
export interface AthenaArtifactRegisterValue {
  readonly artifactId: string
  readonly fileId: string
  readonly versionId: string
  readonly versionNumber: number
  readonly sha256: string
  readonly mimeType: string
  readonly executionId: string
  readonly planId?: string
  readonly planVersion?: number
  readonly stepId?: string
  readonly requestSnapshotId?: string
  readonly workspaceRelativePath: string
}

/** Resolved paths from the one Desktop-owned Office primary-runtime provider. */
export interface AthenaOfficeRuntimeValue {
  readonly sourceRoot: string
  readonly installRoot: string
  readonly payloadDigest: string
  readonly python: { readonly executable: string; readonly packages: string; readonly distributions: Readonly<Record<string, string>> }
  readonly node?: { readonly executable: string; readonly packages: string }
  readonly libreOfficeCli: string
}
/** Add one many-to-many reference to a file version. */
export interface AthenaLibraryLinkAddRequest extends AthenaResourceRef {
  readonly targetKind: AthenaResourceTarget
  readonly targetId: string
}
/** Remove a reference without deleting the file. */
export interface AthenaLibraryLinkRemoveRequest { readonly linkId: string }
/** Page references for one target. */
export interface AthenaLibraryLinksListRequest {
  readonly targetKind: AthenaResourceTarget
  readonly targetId: string
  readonly cursor?: string
  readonly limit?: number
}
/** Read the source references of one persisted conversation message. */
export interface AthenaMessageResourcesGetRequest extends AthenaLibraryLinksListRequest {
  readonly sessionId: SessionId
  readonly messageSeq: number
}
/** Read refs for multiple persisted messages without one Remote per message. */
export interface AthenaMessageResourcesBatchGetRequest {
  readonly sessionId: SessionId
  readonly messageSeqs: readonly number[]
  /** Verify original attachments only for this view's last real user message. */
  readonly lastRequestId?: string
}
/** Replace the file versions selected for the next execution of one task. */
export interface AthenaTaskInputsSetRequest {
  readonly taskId: string
  readonly expectedRevision: number
  readonly refs: readonly AthenaResourceRef[]
}
/** Read the current task selection and running execution identity. */
export interface AthenaTaskInputsGetRequest { readonly taskId: string }
/** Read the immutable file inputs of one execution manifest. */
export interface AthenaExecutionFileInputsGetRequest {
  readonly executionId: string
  readonly cursor?: string
  readonly limit?: number
}
/** Frozen execution inputs, or an explicit unrecorded legacy execution. */
export interface AthenaExecutionFileInputsValue {
  readonly executionId: string
  readonly frozen: boolean
  readonly selectionRevision?: number
  readonly items: readonly AthenaExecutionFileInputValue[]
  readonly nextCursor?: string
}
/** Send user text and separately persisted file references in one session prompt. */
export interface AthenaLibrarySendWithResourcesRequest {
  /** Require this mode in an empty, isolated comparison. Never select or enable it. */
  readonly expectedComparison?: AthenaLabMode
  /** Only valid with expectedComparison. Check the resolved policy before accepting. */
  readonly expectedQuestions?: AthenaQuestionPolicy
  /** Duration only, never compare wall clocks across processes. */
  readonly elapsedMs?: number
  readonly sessionId: SessionId
  readonly requestId: string
  readonly mode: 'queue' | 'steer'
  readonly text: string
  readonly refs: readonly AthenaResourceRef[]
  readonly clientTimeZone?: string
  /** Work being discussed when the user sent the message; null means no work. */
  readonly discussionTaskId?: string | null
}

/** Full task detail including history. */
export interface AthenaTaskDetail extends AthenaTaskSummary {
  /** Current requirements from this task's conversation. No authority is implied. */
  readonly currentInstructions?: readonly {
    readonly key: string
    readonly quote: string
    readonly previous?: string
    readonly userSeq?: number
  }[]
  readonly objective: string
  readonly requirements: readonly {
    readonly requirementId: string
    readonly text: string
    readonly status: 'open' | 'met'
    readonly source: 'user' | 'result-review'
  }[]
  readonly plan?: AthenaPlanValue
  readonly plans: readonly AthenaPlanValue[]
  readonly execution?: AthenaExecutionValue
  readonly executions: readonly AthenaExecutionValue[]
  readonly results: readonly AthenaResultRef[]
  readonly bindings: readonly {
    readonly requestId: string
    readonly userSeq?: number
    readonly turnSeq?: number
    readonly origin: 'human' | 'plugin-continuation'
  }[]
}

/** Discussion pointer and running position of the one visible conversation. */
export interface AthenaWorkFocusValue {
  readonly selectedTaskId?: string
  readonly selectedTask?: AthenaTaskSummary
  readonly runningTaskId?: string
  readonly currentExecutionId?: string
}

/** Uniform result of every work action. */
export interface AthenaWorkActionResult {
  readonly focus: AthenaWorkFocusValue
  readonly task?: AthenaTaskDetail
  readonly eventSeq?: number
}

/** One instruction to advance a specific work item from a conversation message. */
export interface AthenaConversationWorkAction {
  readonly actionId: string
  readonly sourceRequestId: string
  readonly continuationRequestId?: string
  readonly taskId: string
  readonly status: 'queued' | 'running' | 'awaiting_plan' | 'awaiting_input' | 'awaiting_result' | 'done' | 'failed'
  readonly title: string
  readonly objective: string
  readonly goalTitle?: string
  readonly nextStep: string
  readonly expectedOutput?: string
  readonly instruction?: string
  readonly inputs: readonly { readonly fileId: string; readonly versionId: string; readonly name: string }[]
  readonly resultSummary?: string
  readonly outcomes?: readonly { readonly fileId: string; readonly versionId: string; readonly name: string }[]
}

/** Counts are computed by the host, and bound to the exact scope reviewed by the user. */
export interface AthenaSideDeleteImpact {
  readonly revision: string
  readonly active: number
  readonly pending: number
  readonly shared: number
  readonly files: number
  readonly reports: number
  readonly processing: boolean
  readonly pauseSchedules: number
  readonly keepSchedules: number
}

export interface AthenaSideChatChangeValue {
  readonly changed: boolean
  readonly impact?: AthenaSideDeleteImpact
  readonly reason?: 'changed' | 'busy' | 'stop_failed'
}

export type AthenaSideChatChange = {
  readonly id: string
  readonly action: 'rename' | 'archive' | 'restore' | 'previewDelete' | 'delete'
  readonly title?: string
  readonly revision?: string
}

export interface AthenaSideChat {
  readonly labGroup?: string
  readonly labInput?: string
  /** Full local comparison key and the exact first request. The short label is display-only. */
  readonly labCheck?: { readonly digest: string; readonly requestId: string; readonly guide: boolean }
  readonly labCount?: number
  readonly labStyle?: 'balanced' | 'more' | 'fewer'
  readonly labLegacy?: boolean
  readonly archived?: boolean
  readonly id: string
  readonly sessionId: string
  readonly title: string
  readonly updatedAt: string
  readonly tasks: readonly AthenaTaskSummary[]
}

export interface AthenaWorkConversationValue {
  readonly sideChats?: readonly AthenaSideChat[]
  readonly sessionId: string
  readonly tasks: readonly AthenaTaskSummary[]
  readonly actions?: readonly AthenaConversationWorkAction[]
  /** Work resolved for the latest human message, in request order. */
  readonly discussionTaskIds?: readonly string[]
  readonly bindings: readonly {
    readonly requestId: string
    readonly taskId: string
    readonly executionId?: string
    readonly userSeq?: number
    readonly userMessageId?: string
    readonly turnSeq?: number
    readonly origin: 'human' | 'plugin-continuation'
  }[]
  readonly plans: readonly {
    readonly taskId: string
    readonly planId: string
    readonly version: number
    readonly status: 'proposed' | 'approved' | 'superseded'
    readonly sourceUserSeq?: number
    readonly sourceMessageId?: string
  }[]
  readonly results: readonly {
    readonly taskId: string
    readonly executionId: string
    readonly messageSeq: number
    readonly messageId: string
    readonly accepted?: boolean
    readonly status: AthenaExecutionStatus
  }[]
}

/** Business event types emitted by M2A. */
export type AthenaWorkEventType =
  | 'task.started' | 'task.status' | 'task.selected' | 'conversation.work_action' | 'conversation.topic_changed' | 'demo.role_changed'
  | 'plan.proposed' | 'plan.revised' | 'plan.approved'
  | 'execution.started' | 'execution.progress' | 'execution.reported'
  | 'execution.interrupted' | 'step.updated' | 'requirement.added' | 'requirement.met'
  | 'task.awaiting_confirm' | 'task.confirmed' | 'task.changes_requested'
  | 'task.cancelled' | 'execution.paused' | 'execution.resumed' | 'task.pinned' | 'task.unpinned'
  | 'goal.created' | 'goal.updated' | 'goal.task_linked' | 'goal.task_unlinked' | 'goal.deleted' | 'goal.achieved'
  | 'goal.suggestion_generation.started' | 'goal.suggestion_generation.ready' | 'goal.suggestion_generation.failed' | 'goal.suggestion.accepted'
  | 'task.detail-changed' | 'task.summary-status' | 'memory/proposal' | 'memory/changed' | 'context/snapshot-created'
  | 'workspace.ready' | 'artifact.registered' | 'artifact.message-linked' | 'library.extraction.ready'

/** Concrete payload fields carried by one business event. */
export interface AthenaWorkEventPayload {
  readonly title?: string | undefined
  readonly status?: string | undefined
  readonly version?: number | undefined
  readonly planVersion?: number | undefined
  readonly from?: number | string | undefined
  readonly stepCount?: number | undefined
  readonly stepId?: string | undefined
  readonly toolName?: string | undefined
  readonly seq?: number | undefined
  readonly requirementId?: string | undefined
  readonly source?: 'user' | 'result-review' | undefined
  readonly messageSeq?: number | undefined
  readonly reasonKind?: 'materials' | 'decision' | undefined
  readonly note?: string | undefined
  readonly reason?: string | undefined
  readonly nextText?: string | undefined
  readonly text?: string | undefined
  readonly pinned?: boolean | undefined
  readonly summary?: string | undefined
  readonly detailRevision?: number | undefined
  readonly sourceRevision?: number | undefined
  readonly generatedAt?: string | undefined
  readonly errorCode?: string | undefined
  readonly memoryRequestId?: string | undefined
  readonly memoryId?: string | undefined
  readonly memoryRevision?: number | undefined
  readonly memoryState?: string | undefined
  readonly category?: string | undefined
  readonly saveOrigin?: string | undefined
  readonly sourceUserRequestId?: string | undefined
  readonly sourceToolCallId?: string | undefined
  readonly sourceSessionId?: string | undefined
  readonly sourceUserSeq?: number | undefined
  readonly sourceTaskId?: string | undefined
  readonly sourceTaskTitle?: string | undefined
  readonly snapshotId?: string | undefined
  readonly requestSeries?: number | undefined
  readonly requestId?: string | undefined
  readonly fileId?: string | undefined
  readonly versionId?: string | undefined
  readonly artifactId?: string | undefined
  readonly artifactKind?: 'process' | 'deliverable' | undefined
  readonly description?: string | undefined
  readonly toolCallId?: string | undefined
  readonly workspacePath?: string | undefined
  readonly extractionId?: string | undefined
  readonly extractionState?: AthenaExtractionState | undefined
}

/** One persisted business event. */
export interface AthenaWorkEventFrame {
  readonly seq: number
  readonly type: AthenaWorkEventType
  readonly at: string
  readonly taskId?: string
  readonly goalId?: string
  readonly planId?: string
  readonly executionId?: string
  readonly payload: AthenaWorkEventPayload
}

/** Stream frame: the opening control frame or one persisted business event. */
export type AthenaWorkStreamFrame =
  | { readonly type: 'subscribed'; readonly lastSeq: number }
  | { readonly type: 'event'; readonly event: AthenaWorkEventFrame }

/** Today's four groups. */
export interface AthenaWorkTodayValue {
  readonly unreadResultSeq?: number
  readonly groups: {
    readonly needsYou: readonly AthenaTaskSummary[]
    readonly active: readonly AthenaTaskSummary[]
    readonly needsMaterials: readonly AthenaTaskSummary[]
    readonly needsResume: readonly AthenaTaskSummary[]
  }
}

/** Empty request for whole-work reads. */
export interface AthenaWorkReadRequest {}

/** Read one task. */
export interface AthenaTaskGetRequest { readonly taskId: string }

/** Point the discussion at a task, or clear it with null. */
export interface AthenaTaskSelectRequest { readonly taskId: string | null }

/** Read one plan version or the current one. */
export interface AthenaPlanGetRequest {
  readonly taskId: string
  readonly planVersion?: number
}

/** Replace a proposed plan's content with a new version. */
export interface AthenaPlanReviseRequest {
  readonly planId: string
  readonly expectedVersion: number
  readonly summary?: string
  readonly projectScope?: AthenaProjectPlanScope
  readonly steps: readonly {
    readonly stepId?: string
    readonly title: string
    readonly detail?: string
    readonly expectedOutput?: string
  }[]
}

/** Approve a proposed plan and start execution. */
export interface AthenaPlanApproveRequest {
  readonly planId: string
  readonly expectedVersion: number
  /** Required when a non-empty input selection was shown for confirmation. */
  readonly expectedInputRevision?: number
}

/** Add a requirement; steers a running execution. */
export interface AthenaTaskRequirementRequest {
  readonly taskId: string
  readonly text: string
}

// ---------------------------------------------------------------------------
// M3B memory and context contract
// ---------------------------------------------------------------------------

export type AthenaMemoryCategory = 'preference' | 'habit'
/** Earlier categories can still appear in historical context snapshots. */
export type AthenaMemoryRowCategory = AthenaMemoryCategory | 'role' | 'goal' | 'other'
export type AthenaMemoryState = 'active' | 'pending' | 'archived'
export type AthenaMemoryMutationState = AthenaMemoryState | 'rejected' | 'deleted'
export type AthenaMemorySaveOrigin = 'explicit' | 'automatic' | 'confirmed' | 'legacy'
export interface AthenaMemoryRow {
  readonly memoryRequestId?: string
  readonly memoryId?: string
  readonly category: AthenaMemoryRowCategory
  readonly content: string
  readonly state: AthenaMemoryState
  readonly saveOrigin: AthenaMemorySaveOrigin
  readonly sourceUserRequestId?: string
  readonly sourceToolCallId?: string
  readonly sourceUserSeq?: number
  readonly sourceTaskId?: string
  readonly sourceTaskTitle?: string
  readonly sourceSessionId: string
  readonly createdAt: string
  readonly updatedAt: string
  readonly revision: number
}
export interface AthenaMemoryListRequest {
  readonly state: AthenaMemoryState
  readonly query?: string
  readonly category?: AthenaMemoryRowCategory
  readonly cursor?: string
  readonly limit?: number
}
export interface AthenaMemoryListValue {
  readonly items: readonly AthenaMemoryRow[]
  readonly nextCursor?: string
  readonly counts: { readonly active: number; readonly pending: number; readonly archived: number }
}
export interface AthenaMemoryGetRequest { readonly memoryRequestId?: string; readonly memoryId?: string }
export interface AthenaMemorySaveRequest {
  readonly content: string
  readonly category?: AthenaMemoryCategory
  readonly sourceTaskId?: string
}
export interface AthenaMemoryDecisionRequest { readonly memoryRequestId: string; readonly expectedRevision: number }
export interface AthenaMemoryPendingConfirmRequest extends AthenaMemoryDecisionRequest { readonly content: string }
export interface AthenaMemoryUpdateRequest { readonly memoryId: string; readonly content: string; readonly expectedRevision: number }
export interface AthenaMemoryMutationRequest { readonly memoryId: string; readonly expectedRevision: number }
export interface AthenaMemorySearchRequest {
  readonly query: string
  readonly state?: AthenaMemoryState
  readonly category?: AthenaMemoryRowCategory
  readonly limit?: number
}
export interface AthenaMemorySearchValue { readonly items: readonly AthenaMemoryRow[] }
export interface AthenaMemoryMutationValue {
  readonly item?: AthenaMemoryRow
  readonly memoryRequestId?: string
  readonly memoryId?: string
  readonly state: AthenaMemoryMutationState
  readonly revision: number
}

export interface AthenaMemorySelectionGetRequest { readonly taskId: string }
export interface AthenaMemorySelectionSetRequest { readonly taskId: string; readonly expectedDetailRevision: number; readonly expectedSelectionRevision: number; readonly mode: 'automatic' | 'custom'; readonly memoryIds: readonly string[]; readonly excludedMemoryIds: readonly string[] }
export interface AthenaMemorySelectionValue { readonly taskId: string; readonly detailRevision: number; readonly selectionRevision: number; readonly mode: 'automatic' | 'custom'; readonly memoryIds: readonly string[]; readonly excludedMemoryIds: readonly string[]; readonly effective: readonly AthenaMemoryRow[]; readonly available: readonly AthenaMemoryRow[] }

export interface AthenaContextPreviewRequest { readonly taskId?: string; readonly requestId?: string }
export interface AthenaContextPreviewValue {
  readonly taskId?: string
  readonly requestId?: string
  readonly detailRevision?: number
  readonly summary?: { readonly text: string; readonly sourceRevision: number; readonly generatedAt?: string; readonly status: 'current' | 'stale' | 'updating' | 'unavailable' }
  readonly effective: {
    readonly goal?: {
      readonly goalId: string
      readonly revision: number
      readonly title: string
      readonly expectedOutcome?: string
      readonly completionCondition?: string
    }
    readonly requirements: readonly { readonly requirementId: string; readonly text: string; readonly status: 'open' | 'met'; readonly source: 'user' | 'result-review' }[]
    readonly plan?: {
      readonly planId: string
      readonly version: number
      readonly summary: string
      readonly steps: readonly { readonly stepId: string; readonly title: string; readonly status: AthenaStepStatus }[]
    }
    readonly libraryRefs: readonly AthenaResourceLinkValue[]
    readonly memoryRefs: readonly AthenaMemoryRow[]
  }
  readonly nextSelection?: { readonly fileSelectionRevision: number; readonly fileRefs: readonly AthenaResourceLinkValue[]; readonly memorySelectionRevision: number; readonly memoryMode: 'automatic' | 'custom'; readonly memoryIds: readonly string[]; readonly excludedMemoryIds: readonly string[]; readonly effectiveMemoryRefs: readonly AthenaMemoryRow[] }
}

export interface AthenaContextEffectiveFacts {
  readonly title?: string
  readonly objective?: string
  readonly goal?: {
    readonly goalId: string
    readonly revision: number
    readonly title: string
    readonly expectedOutcome?: string
    readonly completionCondition?: string
  }
  readonly requirements: readonly { readonly requirementId: string; readonly text: string; readonly status: 'open' | 'met'; readonly source: 'user' | 'result-review' }[]
  readonly plan?: {
    readonly planId: string
    readonly version: number
    readonly summary: string
    readonly steps: readonly {
      readonly stepId: string
      readonly title: string
      readonly status: AthenaStepStatus
      readonly note?: string
    }[]
  }
  readonly summaryText?: string
}
export interface AthenaExecutionContextBaseline {
  readonly executionId: string
  readonly taskId: string
  readonly snapshotId: string
  readonly createdAt: string
  readonly taskDetailRevision: number
  readonly goalRevision?: number
  readonly planId?: string
  readonly planVersion?: number
  readonly summarySourceRevision?: number
  readonly assistant?: AthenaExecutionAssistant
  readonly fileSelectionRevision: number
  readonly memorySelectionRevision: number
  readonly files: readonly {
    readonly fileId: string
    readonly versionId: string
    readonly sha256: string
    readonly name: string
    readonly versionNumber: number
    readonly purpose: string
    readonly excerpt?: string
    readonly content: string
    readonly sourceExtractionId?: string
    readonly extractorName?: string
    readonly extractorVersion?: string
    readonly blockIds?: readonly string[]
    readonly locations?: readonly AthenaDocumentLocation[]
    readonly excerptSha256?: string
  }[]
  readonly memories: readonly AthenaMemoryRow[]
  readonly effectiveText: string
  readonly effective: AthenaContextEffectiveFacts
  readonly summaryText?: string
  readonly requirements: readonly { readonly requirementId: string; readonly text: string; readonly status: 'open' | 'met'; readonly source: 'user' | 'result-review' }[]
  readonly planSteps: readonly { readonly stepId: string; readonly title: string; readonly status: AthenaStepStatus }[]
}
export interface AthenaContextSnapshot {
  readonly snapshotId: string
  readonly sessionId: SessionId
  readonly requestId: string
  readonly requestSeries: number
  readonly turn: number
  readonly step: number
  readonly taskId?: string
  readonly executionId?: string
  readonly createdAt: string
  readonly taskDetailRevision?: number
  readonly goalRevision?: number
  readonly planId?: string
  readonly planVersion?: number
  readonly summarySourceRevision?: number
  readonly fileSelectionRevision: number
  readonly memorySelectionRevision: number
  readonly assistant?: AthenaAssistantRequestBindingSnapshot
  readonly files: readonly AthenaExecutionContextBaseline['files'][number][]
  readonly memories: readonly AthenaMemoryRow[]
  readonly contextText: string
  readonly summaryText?: string
  readonly effective: AthenaContextEffectiveFacts
  readonly requirements: readonly { readonly requirementId: string; readonly text: string; readonly status: 'open' | 'met'; readonly source: 'user' | 'result-review' }[]
  readonly planSteps: readonly { readonly stepId: string; readonly title: string; readonly status: AthenaStepStatus }[]
}
export interface AthenaContextSnapshotGetRequest { readonly snapshotId: string }
export interface AthenaContextRequestSnapshotGetRequest { readonly requestId: string }
export interface AthenaContextExecutionSnapshotGetRequest { readonly executionId: string }
export interface AthenaContextRequestSnapshotValue {
  readonly latest?: AthenaContextSnapshot
  readonly snapshots: readonly AthenaContextSnapshot[]
}
export interface AthenaContextExecutionSnapshotValue {
  readonly baseline?: AthenaExecutionContextBaseline
  readonly latestRequest?: AthenaContextSnapshot
  readonly requests: readonly AthenaContextSnapshot[]
}

// ---------------------------------------------------------------------------
// M4A assistant configuration and execution adoption
// ---------------------------------------------------------------------------

export type AthenaAssistantCategory = 'general' | 'requirements-analysis' | 'customer-visit' | 'prototype-design' | 'code-development'
export type AthenaAssistantState = 'active' | 'disabled'

export interface AthenaAssistantMethodStep {
  readonly stepId: string
  readonly title: string
  readonly instruction: string
  readonly requiredInputs?: readonly string[]
  readonly expectedOutputs?: readonly string[]
}

export interface AthenaAssistantConfig {
  readonly category: AthenaAssistantCategory
  readonly name: string
  readonly description: string
  readonly role: string
  readonly instructions: string
  readonly methodSteps: readonly AthenaAssistantMethodStep[]
  readonly inputRequirements: readonly string[]
  readonly deliverableRequirements: readonly string[]
  readonly skillNames: readonly string[]
  readonly modelSelection?: ModelSelection
  readonly toolProfileKey: string
  /** Explicit atomic tools; omission reads the legacy profile. */
  readonly toolNames?: readonly string[]
}

export interface AthenaAssistantSummary {
  readonly origin?: 'default' | 'personal'
  readonly assistantId: string
  readonly category: AthenaAssistantCategory
  readonly name: string
  readonly state: AthenaAssistantState
  readonly headVersionId: string
  readonly headVersion: number
  readonly createdAt: string
  readonly updatedAt: string
}

export interface AthenaAssistantSkillSnapshot {
  readonly name: string
  readonly provider: string
  readonly contentSha256: string
}

/** Exact assistant method, route, profile, and pinned skill identities resolved for one request. */
export interface AthenaAssistantRequestBindingSnapshot {
  readonly assistantId: string
  readonly versionId: string
  readonly methodSnapshotId: string
  readonly modelSelection: ModelSelection
  readonly toolProfileKey: string
  readonly toolProfileVersion: string
  readonly toolNames?: readonly string[]
  readonly skills: readonly AthenaAssistantSkillSnapshot[]
}

export interface AthenaAssistantVersion extends AthenaAssistantConfig {
  readonly assistantId: string
  readonly versionId: string
  readonly version: number
  readonly createdAt: string
  readonly createdBy: 'user' | 'builtin'
  readonly toolProfileVersion: string
  readonly skillSnapshots: readonly AthenaAssistantSkillSnapshot[]
}

export interface AthenaExecutionAssistant {
  readonly executionId: string
  readonly assistantId: string
  readonly versionId: string
  readonly version: number
  readonly adoptionStatus: 'adopted' | 'not-recorded'
  readonly methodSnapshotId?: string
  readonly toolProfileKey?: string
  readonly toolNames?: readonly string[]
  readonly toolProfileVersion?: string
  readonly configuredModel?: { readonly label: string; readonly reasoningLabel?: string }
  readonly appliedModel?: { readonly label: string; readonly reasoningLabel?: string }
  readonly appliedSkills?: readonly AthenaAssistantSkillSnapshot[]
  readonly selectedAt?: string
}

export interface AthenaAssistantOptionsRequest { readonly sessionId?: SessionId }
export interface AthenaAssistantOptionsValue {
  readonly skills: readonly {
    readonly name: string
    readonly description: string
    readonly whenToUse?: string
    readonly modelInvocable: boolean
    readonly displayName?: string
  }[]
  readonly tools?: readonly AthenaAtomicTool[]
  readonly toolProfiles: readonly {
    readonly key: string
    readonly name: string
    readonly description: string
    readonly capabilities: readonly string[]
    readonly toolNames?: readonly string[]
  }[]
  readonly defaults: readonly {
    readonly category: AthenaAssistantCategory
    readonly assistantId: string
    readonly versionId: string
    readonly defaultRevision: number
  }[]
}

export interface AthenaAssistantsListRequest { readonly category?: AthenaAssistantCategory; readonly includeDisabled?: boolean }
export interface AthenaAssistantsListValue { readonly items: readonly AthenaAssistantSummary[] }
export interface AthenaAssistantGetRequest { readonly assistantId: string }
export interface AthenaAssistantGetValue {
  readonly assistant: AthenaAssistantSummary
  readonly head: AthenaAssistantVersion
  readonly versions: readonly AthenaAssistantVersion[]
}
export interface AthenaAssistantCreateRequest { readonly sessionId?: SessionId; readonly config: AthenaAssistantConfig }
export interface AthenaAssistantVersionSaveRequest {
  readonly sessionId?: SessionId
  readonly assistantId: string
  readonly expectedHeadVersionId: string
  readonly config: AthenaAssistantConfig
}
export interface AthenaAssistantMutationValue { readonly assistant: AthenaAssistantSummary; readonly version: AthenaAssistantVersion }
export interface AthenaAssistantStateSetRequest {
  readonly assistantId: string
  readonly expectedUpdatedAt: string
  readonly state: AthenaAssistantState
}
export interface AthenaAssistantStateSetValue { readonly assistant: AthenaAssistantSummary }
export interface AthenaAssistantCloneRequest { readonly sourceAssistantId: string; readonly sourceVersionId: string }
export interface AthenaAssistantDefaultSetRequest {
  readonly category: AthenaAssistantCategory
  readonly assistantId: string
  readonly versionId: string
  readonly expectedDefaultRevision: number
}
export interface AthenaAssistantDefaultValue {
  readonly category: AthenaAssistantCategory
  readonly assistantId: string
  readonly versionId: string
  readonly defaultRevision: number
}

export interface AthenaAssistantRequestSelectionSetRequest {
  readonly sessionId: SessionId
  readonly requestId: string
  readonly assistantId: string
  readonly versionId: string
}
export interface AthenaAssistantRequestSelectionValue { readonly sessionId: SessionId; readonly requestId: string; readonly assistantId: string; readonly versionId: string; readonly state: 'armed' | 'resolved' }
export interface AthenaAssistantRequestSelectionClearRequest { readonly sessionId: SessionId; readonly requestId: string }
export interface AthenaAssistantRequestSelectionClearValue { readonly cleared: boolean }
export interface AthenaTaskAssistantSelectionSetRequest {
  readonly taskId: string
  readonly expectedSelectionRevision: number
  /** Both null restores automatic routing without resetting the revision. */
  readonly assistantId: string | null
  readonly versionId: string | null
}
export interface AthenaTaskAssistantSelectionGetRequest { readonly taskId: string }
export interface AthenaTaskAssistantSelectionValue {
  readonly taskId: string
  readonly assistantId?: string
  readonly versionId?: string
  readonly selectionRevision: number
  readonly appliesTo: 'next-execution'
  readonly currentExecution?: AthenaExecutionAssistant
}
export interface AthenaExecutionAssistantGetRequest { readonly executionId: string }
export interface AthenaExecutionAssistantGetValue {
  readonly assistant?: AthenaAssistantVersion
  readonly adoption?: AthenaExecutionAssistant
  readonly adoptionStatus: 'adopted' | 'not-recorded'
}

/** Confirm or reject an execution result; rejection continues the same task. */
export interface AthenaTaskConfirmRequest {
  readonly taskId: string
  readonly executionId: string
  readonly accepted: boolean
  readonly note?: string
}

/** End a task explicitly. */
export interface AthenaTaskCancelRequest {
  readonly taskId: string
  readonly reason?: string
}

/** Read the conversation card index. */
export interface AthenaWorkConversationRequest {
  readonly sessionId?: SessionId
}

/** Read business events from a cursor. */
export interface AthenaWorkEventsRequest {
  readonly afterSeq?: number
}

/** Why a model provider cannot serve requests. */
export type AthenaModelConnectionReason =
  | 'missing-key' | 'invalid-key' | 'quota' | 'rate-limited' | 'unreachable' | 'unavailable' | 'not-found' | 'service-error'

/** Last known state of one provider route in this Host run. */
export interface AthenaModelConnectionStatus {
  readonly state: 'unchecked' | 'checking' | 'available' | 'failed'
  readonly reason?: AthenaModelConnectionReason
  readonly checkedAt?: string
  readonly via?: 'check' | 'request'
}

/** Masked API key preview; source names are defined by the credential provider. */
export interface AthenaModelKeyPreview {
  readonly ref: string
  readonly masked: string
  readonly source: import('@athena/platform/credentials').ResolvedCredential['source']
  readonly writable: boolean
}

/** One provider's key preview and status. */
export interface AthenaModelConnectionValue {
  readonly provider: string
  readonly key?: AthenaModelKeyPreview
  readonly status: AthenaModelConnectionStatus
}

/** Every configurable provider's key preview and status. */
export interface AthenaModelConnectionsValue {
  readonly revision: number
  readonly providers: readonly AthenaModelConnectionValue[]
}

/** Check one provider, using its first listed model when omitted. */
export interface AthenaModelConnectionCheckRequest {
  readonly provider: string
  readonly model?: string
}

/** Notification to refresh model connections. */
export interface AthenaModelConnectionsFrame { readonly revision: number }

declare module '@athena/platform/llm/types' {
  interface LlmRequestPurposeMap { 'athena-connection-check': true }
}

/** One independently selectable operation from the current DSH environment. */
export interface AthenaAtomicTool {
  readonly personal?: AthenaPersonalToolConfig
  readonly displayName?: string
  readonly name: string
  readonly description: string
  readonly inputSchema: string
  readonly outputSchema: string
  readonly enabled: boolean
  readonly system: boolean
  readonly available?: boolean
  readonly source?: 'builtin' | 'mcp' | 'plugin'
  readonly sourceId?: string
  readonly sourceLabel?: string
}

/** One instruction-only skill, supplied by DSH or authored in Athena. */
export interface AthenaSkillSummary {
  readonly skillId: string
  readonly name: string
  readonly description: string
  readonly source: 'personal' | 'installed'
  readonly provider?: string
  readonly path?: string
  readonly modelInvocable?: boolean
  readonly enabled: boolean
  readonly version?: number
}

/** Instruction text for one saved skill version. */
export interface AthenaSkillVersion {
  readonly version: number
  readonly content: string
  readonly name: string
  readonly description: string
  readonly createdAt: string
}

/** Skill content and its local version history. */
export interface AthenaSkillDetail {
  readonly skill: AthenaSkillSummary
  readonly content: string
  readonly versions: readonly AthenaSkillVersion[]
}

/** Skill and tool management directory for one session environment. */
export interface AthenaCapabilitiesValue {
  readonly skills: readonly AthenaSkillSummary[]
  readonly tools: readonly AthenaAtomicTool[]
}

/** Optional session selection. Omission reads the default configured preset. */
export interface AthenaCapabilitiesRequest { readonly sessionId?: SessionId }

/** Read installed or personally authored instructions. */
export interface AthenaSkillGetRequest extends AthenaCapabilitiesRequest { readonly skillId: string }

/** Create a skill or append an instruction-only version. */
export interface AthenaSkillSaveRequest {
  readonly skillId?: string
  readonly expectedVersion?: number
  readonly name: string
  readonly description: string
  readonly content: string
}

/** Change availability without attaching skills to tools. */
export interface AthenaCapabilityStateRequest {
  readonly kind: 'skill' | 'tool'
  readonly id: string
  readonly enabled: boolean
}

/** Remove a skill from the available directory. */
export interface AthenaSkillDeleteRequest { readonly skillId: string }
/** Remove an assistant while retaining versions already used by work. */
export interface AthenaAssistantDeleteRequest { readonly assistantId: string; readonly expectedUpdatedAt: string }

/** Skill directory read independently from tool discovery. */
export interface AthenaSkillsValue {
  readonly skills: readonly AthenaSkillSummary[]
  readonly complete: boolean
  readonly error?: string
}
/** Tool directory read independently from skill discovery. */
export interface AthenaToolsValue { readonly tools: readonly AthenaAtomicTool[] }

/** User-maintained MCP connection. Credentials are stored as references. */
export interface AthenaToolConnectionConfig {
  readonly name: string
  readonly transport: 'stdio' | 'streamable-http'
  readonly url: string
  readonly command: string
  readonly args: readonly string[]
  readonly cwd: string
  readonly env: Readonly<Record<string, string>>
  readonly headers: Readonly<Record<string, string>>
  readonly enabled: boolean
}
/** Connection metadata and saved editable settings. */
export interface AthenaToolConnection {
  readonly name: string
  readonly state: string
  readonly message?: string
  readonly config?: AthenaToolConnectionConfig
}
/** MCP connections and profile plugins. */
export interface AthenaToolSourcesValue {
  readonly revision: number
  readonly connections: readonly AthenaToolConnection[]
  readonly plugins: readonly { readonly name: string; readonly enabled: boolean; readonly installed: boolean }[]
}
/** Save a connection at the settings revision most recently read by the editor. */
export interface AthenaToolConnectionSaveRequest {
  readonly config: AthenaToolConnectionConfig
  readonly originalName?: string
  readonly expectedRevision?: number
}
/** Connection identity for reconnecting, inspecting and removing. */
export interface AthenaToolConnectionRequest { readonly name: string; readonly expectedRevision?: number }
/** Discover tools from a saved connection before enabling it. */
export interface AthenaToolConnectionProbeValue {
  readonly connected: boolean
  readonly toolNames: readonly string[]
  readonly message?: string
}
/** Install a DSH bundle that provides tools. */
export interface AthenaToolPluginInstallRequest { readonly spec: string }

/** Personal presentation and usage notes for an existing atomic operation. */
export interface AthenaPersonalToolConfig { readonly toolName: string; readonly name: string; readonly description: string }
export interface AthenaPersonalToolRemoveRequest { readonly toolName: string }

/** A schedule's execution scope and user-visible delivery are independent. */
export interface AthenaScheduleRequest {
  readonly action: 'list' | 'create' | 'update' | 'pause' | 'resume' | 'delete' | 'run' | 'history'
  readonly id?: string
  readonly updatedAt?: string
  readonly title?: string
  readonly prompt?: string
  readonly afterSeconds?: number
  readonly at?: string
  readonly daily?: string
  readonly rrule?: string
  readonly mode?: 'reminder' | 'report' | 'monitor' | 'work'
  readonly destination?: 'main' | 'origin' | 'silent'
  readonly format?: 'text' | 'md' | 'docx' | 'xlsx'
  readonly scope?: 'independent' | 'work' | 'chat' | 'goal' | 'task' | 'file'
  readonly reference?: string
}
export interface AthenaScheduleFile {
  readonly name: string
  readonly fileId: string
  readonly versionId: string
}
export interface AthenaScheduleItem {
  readonly id: string
  readonly title: string
  readonly prompt: string
  readonly status: string
  readonly scheduledAt: string
  readonly updatedAt?: string
  readonly timing: string
  readonly rule?: string
  readonly mode: string
  readonly format: string
  readonly destination: string
  readonly scope: string
  readonly reference?: string
  readonly origin: string
}
export interface AthenaScheduleRun {
  readonly id: string
  readonly time: string
  readonly status: string
  readonly body: string
  readonly file?: AthenaScheduleFile
}
export interface AthenaScheduleValue {
  readonly items: readonly AthenaScheduleItem[]
  readonly runs: readonly AthenaScheduleRun[]
}

/** One personal presentation per Athena data set. Empty avatar means the built-in mark. */
export interface AthenaIdentity {
  readonly name: string
  readonly avatar: string
  readonly style: string
  readonly revision: number
}

/** Preview commands are UI-only. The model has no access to the revision token. */
export interface AthenaSummaryReviewRequest {
  sideChatId: string
  sessionId: string
  action: 'read' | 'save' | 'send' | 'cancel' | 'check'
  id?: string
  revision?: number
  token?: string
  body?: string
  versionIds?: string[]
}
export interface AthenaSummaryReviewValue {
  preview?: {
    id: string
    revision: number
    token: string
    body: string
    versionIds: string[]
    files: { id: string; name: string; version: number }[]
    textOnly: boolean
    expires: number
    status: 'draft' | 'cancelled' | 'pending' | 'unknown' | 'delivered'
    stopRequested: boolean
  }
}
