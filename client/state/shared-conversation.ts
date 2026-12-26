import { lazyComparisonMetrics } from './conversation/metrics.ts'
import { activeQuestionOf } from './conversation/active-question.ts'
import { submittedSourceOf } from './conversation/submitted-source.ts'
import { turnWorkOf } from './turn-work.ts'
import { brandString } from '@athena/platform/brand'
import { SessionSeq } from '@athena/platform/session/types'
import type { SessionId } from '@athena/platform/session/types'
import type { SessionBinding, SessionEventLikeEntry, SessionReference } from '@athena/platform/api-session-controller/client'
import type { RemoteResult } from '@athena/platform/typert-protocol'
import type {
  AthenaConversationValue, AthenaCurrentConversationRequest, AthenaResourceRef, AthenaSideChatChange,
  AthenaConversationSearchValue,
  AthenaSummaryReviewRequest, AthenaSummaryReviewValue, AthenaSideChatChangeValue
} from '@athena/contracts'
import type { ModelSelection, SessionSelectModelRequest, SessionOpenWorkspacePathRequest } from '@athena/platform/api-session-controller/types'
import { type SharedConversationServices, type ConversationState, type ConversationStore } from './conversation/contracts.ts'
import { LiveReply, messagesOf, streamingOf } from './conversation/messages.ts'
import { approvalIssueOf, activityOf, modelProjectionOf } from './conversation/projections.ts'
export * from './conversation/contracts.ts'
export { messagesOf, streamingOf, approvalIssueOf }

/** M0's one-time browser key; never written again. */
export const M0_SESSION_STORAGE_KEY = 'athena.m0.sessionId'

const INACTIVE_TURN = {
  running: false, activeTurnSeq: undefined, approvalIssue: undefined, streaming: [], thinking: false, deepSeekThinking: undefined,
} as const

const INITIAL_STATE: ConversationState = {
  phase: 'connecting',
  sessionId: null,
  messages: [],
  comparisonMetrics: undefined,
  activeQuestion: undefined, submittedSource: undefined,
  activity: null,
  ...INACTIVE_TURN,
  sending: false,
  error: null,
  draft: '',
  modelSelection: null,
  modelError: false,
}

/** Read M0's stored id once. */
function readMigrationId(): string | null {
  try {
    return globalThis.localStorage.getItem(M0_SESSION_STORAGE_KEY)
  } catch {
    return null
  }
}

/** Remove only M0's key, after the Host accepted it. */
function clearMigrationId(): void {
  try {
    globalThis.localStorage.removeItem(M0_SESSION_STORAGE_KEY)
  } catch {
    // Storage unavailable: the Host pointer already holds the identity.
  }
}

/** One continuous conversation over the Host-owned session. */
export class SharedConversation implements ConversationStore {
  private state: ConversationState = INITIAL_STATE
  private view: ConversationState = INITIAL_STATE
  private readonly listeners = new Set<() => void>()
  private reference: SessionReference | undefined
  private binding: SessionBinding | undefined
  private stopWindow: (() => void) | undefined
  private stopSession: (() => void) | undefined
  private stopModel: (() => void) | undefined
  private retryTimer: ReturnType<typeof setTimeout> | undefined
  private retryDelay = 500
  private opening = false
  private generation = 0
  private disposed = false

  /** @param services - official session service and the Athena Remote face. */
  constructor(private readonly services: SharedConversationServices) {}

  /** @returns the current state. */
  getSnapshot = (): ConversationState => this.state

  /** The shell only needs the start and end of each reply. Its live body reads getSnapshot directly. */
  getViewSnapshot = (): ConversationState => this.view

  /** @param listener - invalidation callback. @returns unsubscribe. */
  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  /**
   * Open or reconnect the Host's continuous session; retain the transcript
   * and unsent draft while the replacement event window opens.
   * @returns resolves after the attempt settles.
   */
  async open(): Promise<void> {
    if (this.opening || this.disposed) return
    this.opening = true
    this.clearRetry()
    try {
      this.release()
      this.patch({ phase: 'connecting', error: null, ...INACTIVE_TURN })
      const generation = this.generation
      await this.connect(generation)
      if (generation !== this.generation) this.release()
    } finally {
      this.opening = false
      if (this.state.sessionId === null && this.state.phase === 'connecting' && !this.disposed) void this.open()
    }
  }

  /** Select a companion's session without touching the workspace or its draft. */
  useSession(id: string | null, newDraft = false): void {
    if (this.disposed || this.state.sending) return
    if ((this.state.sideChatId ?? null) !== id) this.selectSideChat(id, newDraft)
    else if (this.state.phase !== 'draft' && (this.state.sessionId === null || this.state.phase === 'failed')) void this.open()
  }

  /** Change the retained DSH session without replacing the main session pointer. */
  selectSideChat(id: string | null, deferCreation = false): void {
    if (this.disposed || this.state.sending || (this.state.sideChatId ?? null) === id) return
    this.generation++
    this.clearRetry()
    this.release()
    this.patch({ ...INITIAL_STATE, sideChatId: id, draft: this.state.draft, turnWork: new Map() })
    if (deferCreation && id !== null) this.patch({ phase: 'draft' })
    else void this.open()
  }

  /** Wait for the actual session subscription before submitting from a shortcut. */
  whenReady(): Promise<boolean> {
    const generation = this.generation
    if (this.state.phase !== 'connecting') return Promise.resolve(this.state.phase === 'subscribed')
    return new Promise(resolve => {
      const unsubscribe = this.subscribe(() => {
        if (generation === this.generation && this.state.phase === 'connecting') return
        clearTimeout(timer)
        unsubscribe()
        resolve(generation === this.generation && this.state.phase === 'subscribed')
      })
      const timer = setTimeout(() => { unsubscribe(); resolve(false) }, 15000)
    })
  }

  private async connect(generation: number): Promise<void> {
    const side = this.state.sideChatId
    const migration = side != null ? null : readMigrationId()
    const request: AthenaCurrentConversationRequest = side != null ? { sideChatId: side } : migration === null
      ? {}
      : { resumeSessionId: brandString<SessionId>(migration) }
    let result: RemoteResult<AthenaConversationValue>
    try {
      result = await this.services.athena.currentConversation(request)
    } catch (error: unknown) {
      if (generation !== this.generation) return
      console.warn('[athena-client] currentConversation failed', error)
      this.connectionFailed('conversation')
      return
    }
    if (this.disposed || generation !== this.generation) return
    if (!result.ok) {
      console.warn('[athena-client] currentConversation rejected', result.error.code)
      this.connectionFailed('conversation')
      return
    }
    if (migration !== null) clearMigrationId()

    // The Host may return a session this page's Client catalog has not read yet
    // (cold start). Wait for the official catalog refresh before retaining it; a
    // failure here leaves the normal retain/error path unchanged.
    try {
      await this.services.sessions.refresh()
    } catch (error: unknown) {
      console.warn('[athena-client] session catalog refresh failed', error)
    }

    if (this.disposed) return
    if (generation !== this.generation) return
    const binding = await this.retain(result.value.sessionId)
    if (generation !== this.generation) return
    if (binding === undefined) {
      this.connectionFailed('conversation')
      return
    }
    if (this.disposed) {
      this.reference?.release()
      this.reference = undefined
      return
    }
    this.binding = binding
    const sessionId = String(binding.sessionId)
    if (this.state.sessionId !== sessionId) this.patch({ sessionId, ...(side == null ? { mainSessionId: sessionId } : {}),
      messages: [], activeQuestion: undefined, submittedSource: undefined, comparisonMetrics: undefined, activity: null, running: false,
      activeTurnSeq: undefined, turnWork: new Map(), modelSelection: null })
    this.attach(binding)
  }

  /**
   * Send one text prompt; requires the subscribed gate.
   * @param text - non-blank prompt text.
   * @param onAccepted - receives the identity of the accepted prompt for a scoped transcript.
   */
  async send(
    text: string, refs: readonly AthenaResourceRef[] = [],
    assistant?: { readonly assistantId: string; readonly versionId: string }, projectSourcePath?: string,
    onAccepted?: (requestId: string) => void,
    discussionTaskId?: string | null,
  ): Promise<boolean> {
    const submitted = performance.now()
    const trimmed = text.trim()
    if (!trimmed || this.disposed || this.state.sending) return false
    const side = this.state.sideChatId
    const expectedComparison = this.services.lab?.requiredMode(side)
    if (expectedComparison === false) return false
    const expectedQuestions = expectedComparison ? this.services.lab?.getSnapshot().value?.compareQuestions?.effective : undefined
    // An empty companion is local. Only the first real submission needs a host session.
    if (this.state.phase === 'draft') {
      this.patch({ sending: true, phase: 'connecting', error: null })
      void this.open()
      if (!await this.whenReady() || this.disposed) {
        this.patch({ sending: false, error: 'prompt' })
        return false
      }
    }
    const binding = this.binding
    if (binding === undefined || this.state.phase !== 'subscribed') return false
    this.patch({ sending: true, error: null })
    let armedRequestId: string | undefined
    let abandonSubmission: (() => void) | undefined
    try {
      const submission = binding.session.beginSubmission({ mode: 'queue', text: trimmed, attachments: [] })
      abandonSubmission = submission.abandon
      const requestId = submission.requestId
      if (projectSourcePath !== undefined) {
        const selected = await this.services.athena.projectRequestSelectionSet({
          sessionId: binding.sessionId, requestId, sourcePath: projectSourcePath,
        })
        if (!selected.ok) {
          submission.abandon()
          console.warn('[athena-client] project request selection rejected', selected.error.code)
          this.patch({ error: 'prompt' })
          return false
        }
      }
      if (assistant !== undefined) {
        armedRequestId = requestId
        const selected = await this.services.athena.assistantRequestSelectionSet({
          sessionId: binding.sessionId,
          requestId,
          assistantId: assistant.assistantId,
          versionId: assistant.versionId,
        })
        if (!selected.ok) {
          submission.abandon()
          try { await this.services.athena.assistantRequestSelectionClear({ sessionId: binding.sessionId, requestId }) }
          catch (clearError: unknown) { console.warn('[athena-client] assistant request selection cleanup failed', clearError) }
          console.warn('[athena-client] assistant request selection rejected', selected.error.code)
          this.patch({ error: 'prompt' })
          return false
        }
      }
      const result = await this.services.athena.librarySendWithResources({
          sessionId: binding.sessionId,
          requestId,
          mode: 'queue',
          text: trimmed,
          refs,
          ...(expectedComparison ? {expectedComparison} : {}),
          ...(expectedQuestions ? {expectedQuestions} : {}),
          ...(discussionTaskId === undefined ? {} : { discussionTaskId }),
          elapsedMs: Math.ceil(performance.now()-submitted),
          clientTimeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        })
      if (!result.ok) {
        submission.abandon()
        abandonSubmission = undefined
        if (assistant !== undefined) await this.services.athena.assistantRequestSelectionClear({ sessionId: binding.sessionId, requestId })
        console.warn('[athena-client] prompt rejected', result.error.code)
        if (expectedComparison) void this.services.lab?.load()
        this.patch({ error: 'prompt' })
        return false
      }
      abandonSubmission = undefined
      if (expectedComparison && side) this.services.lab?.releaseDraft(side)
      onAccepted?.(requestId)
      return true
    } catch (error: unknown) {
      abandonSubmission?.()
      if (assistant !== undefined && armedRequestId !== undefined) {
        try { await this.services.athena.assistantRequestSelectionClear({ sessionId: binding.sessionId, requestId: armedRequestId }) }
        catch (clearError: unknown) { console.warn('[athena-client] assistant request selection cleanup failed', clearError) }
      }
      console.warn('[athena-client] prompt failed', error)
      this.patch({ error: 'prompt' })
      return false
    } finally {
      this.patch({ sending: false })
    }
  }

  /**
   * Replace the unsent composer text.
   * @param text - current textarea value.
   */
  setDraft(text: string): void {
    if (this.state.draft === text) return
    this.patch({ draft: text })
  }

  /** Open or reveal a source file; immutable version blobs stay in the reader. */
  async openWorkspacePath(request: SessionOpenWorkspacePathRequest): Promise<boolean> {
    try {
      const result = await this.services.remoteSession.openWorkspacePath(request)
      if (!result.ok) {
        console.warn('[athena-client] openWorkspacePath rejected', result.error.code)
        return false
      }
      return true
    } catch (error: unknown) {
      console.warn('[athena-client] openWorkspacePath failed', error)
      return false
    }
  }

  /**
   * Record one model selection for this conversation; the durable projection
   * stays the display authority.
   * @param selection - provider, model, and optional reasoning effort.
   */
  async selectModel(selection: ModelSelection): Promise<void> {
    const binding = this.binding
    if (binding === undefined) return
    const request: SessionSelectModelRequest = {
      sessionId: binding.sessionId,
      provider: selection.provider,
      model: selection.model,
      ...selection.reasoningEffort === undefined ? {} : { reasoningEffort: selection.reasoningEffort },
    }
    this.patch({ modelError: false })
    try {
      const result = await this.services.remoteSession.selectModel(request)
      if (!result.ok) {
        console.warn('[athena-client] selectModel rejected', result.error.code)
        this.patch({ modelError: true })
      }
    } catch (error: unknown) {
      console.warn('[athena-client] selectModel failed', error)
      this.patch({ modelError: true })
    }
  }

  reviewSummary = async (request: AthenaSummaryReviewRequest): Promise<AthenaSummaryReviewValue> => {
    const face = this.services.athena
    if (!face.summaryReview || request.sideChatId !== this.state.sideChatId || request.sessionId !== this.state.sessionId) return {}
    const generation = this.generation
    const result = await face.summaryReview(request)
    if (generation !== this.generation) return {}
    if (!result.ok) throw new Error(result.error.code)
    return result.value
  }

  async changeSideChat(request: AthenaSideChatChange): Promise<AthenaSideChatChangeValue> {
    const result = await this.services.athena.sideChatChange(request)
    if (!result.ok) throw new Error(result.error.code)
    return result.value
  }

  /** Use the host's authorized search. Only IDs are needed for matching registered chats. */
  searchSessions = async (query: string, signal: AbortSignal): Promise<AthenaConversationSearchValue> => {
    const result = await this.services.athena.conversationSearch({ query, withCoverage: true }, signal)
    if (!result.ok) throw new Error(result.error.code)
    return result.value
  }

  /** A control rendered for a previous session must not stop its replacement. */
  async stop(expectedSessionId?: string): Promise<boolean> {
    const binding = this.binding
    if (binding === undefined || (expectedSessionId !== undefined && binding.sessionId !== expectedSessionId)) return false
    try {
      const result = await binding.session.cancel()
      if (!result.ok) console.warn('[athena-client] cancel rejected', result.error.code)
      return result.ok
    } catch (error: unknown) {
      console.warn('[athena-client] cancel failed', error)
      return false
    }
  }

  /**
   * Load the conversation through one durable sequence so an indexed historical
   * plan or result card can be shown.
   * @param seq - durable Session sequence reported by the work index.
   */
  async loadThrough(seq: number): Promise<void> {
    const binding = this.binding
    if (binding === undefined) return
    try {
      await binding.session.loadThrough(SessionSeq(seq))
    } catch (error: unknown) {
      console.warn('[athena-client] loadThrough failed', error)
    }
  }

  /** Release every subscription and the retained session. */
  async dispose(): Promise<void> {
    if (this.disposed) return
    this.disposed = true
    this.clearRetry()
    this.release()
    this.listeners.clear()
  }

  /** @param id - Host session identity to retain. */
  private async retain(id: SessionId): Promise<SessionBinding | undefined> {
    let reference: SessionReference | undefined
    try {
      reference = this.services.sessions.retain(id, { source: 'athenaConversation' })
      this.reference = reference
      return await reference.ready
    } catch (error: unknown) {
      reference?.release()
      if (this.reference === reference) this.reference = undefined
      console.warn('[athena-client] session open failed', error)
      return undefined
    }
  }

  /** Mirror the event window and running state. */
  private attach(binding: SessionBinding): void {
    const { eventSource, session } = binding
    const projection = session.projections.faceOf('modelSelection')
    // A newly retained, empty history must replace the last visible window too.
    let previous: readonly SessionEventLikeEntry[] | undefined
    let revision: number | undefined
    let live = new LiveReply([])
    let frame: number | undefined
    let deadline: ReturnType<typeof setTimeout> | undefined
    const cancelFrame = (): void => {
      if (frame !== undefined) cancelAnimationFrame(frame)
      frame = undefined
      clearTimeout(deadline)
      deadline = undefined
    }
    const paint = (): void => {
      cancelFrame()
      if (this.binding !== binding || this.disposed || live.attemptId === undefined) return
      const streaming = live.snapshot()
      const samePhase = live.thinking
        ? this.state.thinking && live.attemptId === this.state.deepSeekThinking?.attemptId
        : live.attemptId === this.state.streaming[0]?.attemptId
      if (samePhase) {
        // A growing panel or answer must not invalidate the whole workspace.
        this.state = live.thinking ? { ...this.state, deepSeekThinking: live.thinkingSnapshot() } : { ...this.state, streaming }
        this.notify()
      } else {
        this.patch({ streaming, thinking: live.thinking, deepSeekThinking: live.thinkingSnapshot(),
          running: true, activeTurnSeq: live.turnSeq })
      }
    }
    const publish = (): void => {
      if (this.disposed || this.binding !== binding) return
      const { openState, running: reportedRunning } = session.getSnapshot()
      if (openState !== 'open') { cancelFrame(); revision = undefined }
      if (openState === 'error') {
        this.connectionFailed('observe')
        return
      }
      if (openState !== 'open') {
        if (this.state.phase !== 'connecting') this.patch({ phase: 'connecting', ...INACTIVE_TURN })
        return
      }
      this.clearRetry()
      this.retryDelay = 500
      const window = eventSource.getSnapshot()
      // The session control and event feeds arrive independently. A live attempt
      // for this user turn remains authoritative until settled or withdrawn.
      const current = this.state.phase === 'subscribed'
        && this.state.running === (reportedRunning || live.attemptId !== undefined)
      // DSH notifies both the event feed and the session for the same chunk.
      if (current && revision !== undefined && revision === window.revision) return
      const contiguous = revision !== undefined && revision + 1 === window.revision
      revision = window.revision
      const delta = window.change
      if (current && contiguous && delta.kind === 'append' && delta.entries.every(row => row.type === 'transient')) {
        let changed = false
        for (const row of delta.entries) changed = live.append(row) || changed
        if (!changed) return
        // First thinking fragment and first answer both bypass batching.
        // Coalesce the much denser DeepSeek thinking feed independently.
        if (live.thinking) {
          if (!this.state.thinking || live.attemptId !== this.state.deepSeekThinking?.attemptId) paint()
          else deadline ??= setTimeout(paint, 60)
        } else if (live.attemptId !== this.state.streaming[0]?.attemptId || typeof requestAnimationFrame !== 'function') paint()
        else if (frame === undefined) {
          frame = requestAnimationFrame(paint)
          // Electron may suspend frames while the window is obscured. Flush only
          // deltas already received, and cancel both callbacks on settlement.
          deadline = setTimeout(paint, 50)
        }
        return
      }
      cancelFrame()
      const entries = window.entries
      const lastUsedProvider = window.hasMore ? modelProjectionOf(projection.getSnapshot())?.lastUsed?.provider : undefined
      live = new LiveReply(entries, lastUsedProvider)
      const running = reportedRunning || live.attemptId !== undefined
      const durable = entries.filter(entry => entry.type === 'event')
      const last = previous
      const sameEvents = last !== undefined && durable.length === last.length && durable.every((row, index) => row.event === last[index]?.event)
      previous = durable
      this.patch({
        phase: 'subscribed',
        error: this.state.error === 'prompt' ? 'prompt' : null,
        ...(sameEvents ? {} : { messages: messagesOf(durable),
          activeQuestion: activeQuestionOf(String(binding.sessionId), durable),
          submittedSource: submittedSourceOf(String(binding.sessionId), durable),
          comparisonMetrics: this.state.sideChatId ? lazyComparisonMetrics(durable) : undefined,
          messageTimes: new Map(durable.filter(row => row.event.type === 'user/message'
            || (row.event.type === 'agent/inbox/spliced' && row.event.data.inserted.some(item => item.source.kind === 'plugin:athena-side-summary' || item.source.kind === 'plugin:athena-schedule-notice'))).map(row => [String(row.event.seq), row.event.time])),
          activity: activityOf(durable), turnWork: turnWorkOf(durable) }),
        approvalIssue: running ? approvalIssueOf(durable) : undefined,
        streaming: running ? live.snapshot() : [],
        thinking: running && live.thinking,
        deepSeekThinking: running ? live.thinkingSnapshot() : undefined,
        running,
        activeTurnSeq: running ? live.turnSeq : undefined,
      })
    }
    const unsubscribe = eventSource.subscribe(publish)
    this.stopWindow = () => { cancelFrame(); unsubscribe() }
    this.stopSession = session.subscribe(publish)
    const publishModel = (): void => {
      if (this.disposed) return
      this.patch({ modelSelection: modelProjectionOf(projection.getSnapshot()) ?? null })
    }
    this.stopModel = projection.subscribe(publishModel)
    publish()
    publishModel()
  }

  private connectionFailed(error: 'conversation' | 'observe'): void {
    if (this.disposed || this.retryTimer !== undefined) return
    this.retryTimer = setTimeout(() => {
      this.retryTimer = undefined
      void this.open()
    }, this.retryDelay)
    this.retryDelay = Math.min(this.retryDelay * 2, 8000)
    this.patch({ phase: 'failed', error, ...INACTIVE_TURN })
  }

  private clearRetry(): void {
    clearTimeout(this.retryTimer)
    this.retryTimer = undefined
  }

  /** Release streams, subscriptions, and the retained session. */
  private release(): void {
    this.stopWindow?.()
    this.stopSession?.()
    this.stopModel?.()
    this.stopWindow = undefined
    this.stopSession = undefined
    this.stopModel = undefined
    this.reference?.release()
    this.reference = undefined
    this.binding = undefined
  }

  /** @param next - state fields to replace. */
  private patch(next: Partial<ConversationState>): void {
    this.state = { ...this.state, ...next }
    this.view = this.state
    this.notify()
  }

  /** Notify every subscriber. */
  private notify(): void {
    for (const listener of this.listeners) listener()
  }
}

declare module '@athena/platform/api-session-controller/client' {
  interface SessionReferenceSourceMap {
    /** The Athena root page's continuous conversation. */
    athenaConversation: unknown
  }
}
