import type { ComparisonMetrics } from './metrics.ts'
import type { AgentBatch } from '../../../contracts/delegation.ts'
import type { activeQuestionOf } from './active-question.ts'
import type { submittedSourceOf } from './submitted-source.ts'
import type { QuestionDecision } from '../../../contracts/clarification.ts'
import { type TurnWork } from '../turn-work.ts'
import type { ISessions } from '@athena/platform/api-session-controller/client'
import type { RemoteResult } from '@athena/platform/typert-protocol'
import type {
  AthenaArtifactValue, AthenaConversationValue, AthenaCurrentConversationRequest,
  AthenaConversationSearchRequest, AthenaConversationSearchValue,
  AthenaLibrarySendWithResourcesRequest, AthenaAssistantRequestSelectionSetRequest,
  AthenaAssistantRequestSelectionValue, AthenaAssistantRequestSelectionClearRequest,
  AthenaAssistantRequestSelectionClearValue, AthenaProjectRequestSelectionSetRequest,
  AthenaSummaryReviewRequest, AthenaSummaryReviewValue, AthenaSideChatChange, AthenaSideChatChangeValue, AthenaProjectRequestSelectionValue
} from '@athena/contracts'
import type { ModelSelectionProjection } from '@athena/platform/agent/types'
import type {
  ModelCatalog, SessionPromptValue, SessionSelectModelRequest, SessionSelectModelValue,
  SessionOpenWorkspacePathRequest, SessionOpenWorkspacePathValue
} from '@athena/platform/api-session-controller/types'

/** Generated Athena Remote face consumed here. */
export interface AthenaConversationFace {
  summaryReview?(request: AthenaSummaryReviewRequest): Promise<RemoteResult<AthenaSummaryReviewValue>>
  sideChatChange(request: AthenaSideChatChange): Promise<RemoteResult<AthenaSideChatChangeValue>>
  conversationSearch(request: AthenaConversationSearchRequest, signal: AbortSignal): Promise<RemoteResult<AthenaConversationSearchValue>>
  /** Read or create the single continuous session on the Host. */
  currentConversation(request: AthenaCurrentConversationRequest): Promise<RemoteResult<AthenaConversationValue>>
  /** Submit text plus separately persisted file references as one real prompt. */
  librarySendWithResources(request: AthenaLibrarySendWithResourcesRequest, signal?: AbortSignal): Promise<RemoteResult<SessionPromptValue>>
  assistantRequestSelectionSet(
    request: AthenaAssistantRequestSelectionSetRequest,
  ): Promise<RemoteResult<AthenaAssistantRequestSelectionValue>>
  assistantRequestSelectionClear(
    request: AthenaAssistantRequestSelectionClearRequest,
  ): Promise<RemoteResult<AthenaAssistantRequestSelectionClearValue>>
  projectRequestSelectionSet(request: AthenaProjectRequestSelectionSetRequest): Promise<RemoteResult<AthenaProjectRequestSelectionValue>>
}

/** Official session namespace slice used for model settings. */
export interface SessionRemoteFace {
  /** Host-generation model catalog. */
  modelCatalog(): Promise<RemoteResult<ModelCatalog>>
  /** Record the selection for this conversation. */
  selectModel(request: SessionSelectModelRequest): Promise<RemoteResult<SessionSelectModelValue>>
  /** Open or reveal a user-authorized library source on the serving desktop. */
  openWorkspacePath(request: SessionOpenWorkspacePathRequest): Promise<RemoteResult<SessionOpenWorkspacePathValue>>
}

/** Services the conversation reads. */
export interface SharedConversationServices {
  /** Keep a prepared first comparison isolated across both workspace panes. */
  readonly lab?: Pick<import('../lab.ts').LabStore, 'requiredMode' | 'releaseDraft' | 'load' | 'getSnapshot'>
  /** Official Client session service. */
  readonly sessions: ISessions
  /** Generated Athena Remote face. */
  readonly athena: AthenaConversationFace
  /** Official `remote.session` namespace. */
  readonly remoteSession: SessionRemoteFace
}

/** Localized failure keys rendered by the page. */
export type ConversationErrorKey = 'conversation' | 'prompt' | 'observe'

/** One transcript row. */
export interface ConversationMessage {
  readonly id: string
  readonly role: 'user' | 'assistant' | 'tool' | 'reply-failed'
  readonly text: string
  /** A separate disclosure, never part of the answer used by copy, quote or search. */
  readonly deepSeekThinking?: DeepSeekThinking
  /** Optional display preference for a prose reply, never part of the source. */
  readonly paragraphCount?: number
  readonly toolCallId?: string
  readonly delegation?: AgentBatch | 'pending' | 'cancelled' | 'unconfirmed'
  readonly decision?: QuestionDecision
  readonly labPlan?: {action:'direct'|'assume'|'ask';detail?:string}
  readonly labReader?: 'applied' | 'skipped' | 'timeout' | 'failed' | 'invalid' | 'oversized'
  readonly labReview?: {outcome:string;detail?:string}
  /** Exact client prompt identity echoed by this real user/message event. */
  readonly requestId?: string
  /** Durable start sequence of the turn containing this row. */
  readonly turnSeq?: number
  /** An assistant message accompanying an action, not a final reply. */
  readonly intermediate?: true
  readonly settled?: true
  readonly supplemental?: true
  readonly clarificationOptions?: readonly string[]
  readonly scheduleNotice?: true
  readonly scheduleFile?: import('@athena/contracts').AthenaScheduleFile
  readonly scheduleCards?: readonly {id:string; title:string; scheduledAt:string; timing:string; destination:string}[]
  /** Delivered summary cards are pinned independently of tool and report rows. */
  readonly summaryFiles?: readonly AthenaArtifactValue[]
  readonly stopped?: true
}

/** Latest business activity. */
export interface ConversationActivity {
  readonly at: string
  readonly kind: string
}

/** Text accumulated for one in-flight assistant attempt. */
export interface StreamingText {
  readonly attemptId: string
  readonly text: string
}

/** Native DeepSeek thinking output. Only the open panel reads the text. */
export interface DeepSeekThinking {
  readonly read: () => string
  readonly startedAt?: number | undefined
  readonly endedAt?: number | undefined
}

/** Panel-visible conversation state. */
export interface ConversationState {
  /** `subscribed` once the official Session event window is open. */
  readonly phase: 'draft' | 'connecting' | 'subscribed' | 'failed'
  readonly sessionId: string | null
  readonly mainSessionId?: string
  readonly sideChatId?: string | null
  readonly messages: readonly ConversationMessage[]
  readonly comparisonMetrics?: ((seq: number) => ComparisonMetrics | undefined) | undefined
  readonly activeQuestion?: ReturnType<typeof activeQuestionOf>
  readonly submittedSource?: ReturnType<typeof submittedSourceOf> | undefined
  readonly messageTimes?: ReadonlyMap<string, number>
  readonly activity: ConversationActivity | null
  readonly approvalIssue?: { readonly tool: string; readonly reason: string; readonly unavailable: boolean } | undefined
  readonly running: boolean
  readonly activeTurnSeq?: number | undefined
  readonly turnWork?: ReadonlyMap<number, TurnWork>
  readonly sending: boolean
  readonly error: ConversationErrorKey | null
  /** Unsent composer text; owned here so view switches keep it. */
  readonly draft: string
  /** In-flight assistant attempts, ordered by first appearance. */
  readonly streaming: readonly StreamingText[]
  /** Other providers expose activity only. */
  readonly thinking?: boolean
  readonly deepSeekThinking?: (DeepSeekThinking & { readonly attemptId: string }) | undefined
  /** Client projection: last used and next selection. */
  readonly modelSelection: ModelSelectionProjection | null
  /** Last selection attempt failed. */
  readonly modelError: boolean
}

/** Readable store face for the shell. */
export interface ConversationStore {
  /** @returns the current state. */
  getSnapshot(): ConversationState
  /** Stable between text updates when a dedicated reply subscriber is available. */
  getViewSnapshot?(): ConversationState
  /** @param listener - invalidation callback. @returns unsubscribe. */
  subscribe(listener: () => void): () => void
}
