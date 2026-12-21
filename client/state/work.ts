import { brandString } from '@athena/platform/brand'
import type { SessionId } from '@athena/platform/session/types'
import type { RemoteStreamHandle } from '@athena/platform/typert-protocol'
import type {
  AthenaActivityItem, AthenaContextRequestSnapshotValue, AthenaPlanValue as PlanValue, AthenaTaskDetail as
  TaskDetail, AthenaWorkStreamFrame, AthenaWorkEventFrame, AthenaWorkEventType,
  AthenaMemorySelectionSetRequest, AthenaTaskWorkspaceActionRequest, AthenaArtifactVersionValue,
  AthenaMessageArtifactsBatchGetRequest, AthenaTaskQueryRequest, AthenaTaskQueryValue
} from '@athena/contracts'
import * as lists from './work/lists.ts'
import * as activity from './work/activity.ts'
import * as detail from './work/detail.ts'
import * as artifacts from './work/artifacts.ts'
import * as context from './work/context.ts'
import * as actions from './work/actions.ts'
import { readRemote } from './read-remote.ts'
import {
  type WorkGroups, type PlanRevisionStep, type WorkListScope, type WorkRemoteFace, type WorkState, type
  WorkStoreFace, type QuickWorkDetail
} from './work/contracts.ts'

export * from './work/contracts.ts'

/** State and actions shared by the work operations. */
export type WorkStoreAccess = ReturnType<WorkStore['createAccess']>


const EMPTY_GROUPS: WorkGroups = { needsYou: [], active: [], needsMaterials: [], needsResume: [] }

const INITIAL_STATE: WorkState = {
  today: null,
  todayError: false,
  focus: null,
  index: null,
  drawerTaskId: null,
  detail: null,
  workspace: null,
  workspaceLoading: false,
  artifacts: [],
  artifactCursor: undefined,
  artifactsLoading: false,
  relationArtifacts: [],
  relationArtifactsLoading: false,
  artifactVersionsById: {},
  messageArtifactsSessionId: null,
  messageArtifacts: {},
  projectExecutions: {},
  artifactRevision: 0,
  extractionRevision: 0,
  assistantAdoptionRevision: 0,
  extractionReadyEvent: null,
  recent: null,
  pinned: null,
  taskList: null,
  taskListScope: 'all',
  taskListCursor: undefined,
  taskListLoading: false,
  activities: null,
  activityBeforeSeq: undefined,
  activityAfterSeq: undefined,
  activityLoading: false,
  activityError: null,
  contextPreview: null,
  memorySelection: null,
  executionContext: null,
  contextLoading: false,
  contextBusy: false,
  contextError: false,
  selectedContextSnapshotId: null,
  requestContext: null,
  requestContextId: null,
  selectedRequestSnapshotId: null,
  requestContextLoading: false,
  requestContextError: false,
  busy: false,
  error: null,
}

/** Work store over the generated Remote surface. */
export class WorkStore implements WorkStoreFace {
  private readonly access = this.createAccess()

  private createAccess() {
    const owner = this
    return {
      actionFailed: owner.actionFailed.bind(owner),
      get activityRequestId() { return owner.activityRequestId },
      set activityRequestId(value: WorkStore['activityRequestId']) { owner.activityRequestId = value },
      get artifactRequestId() { return owner.artifactRequestId },
      set artifactRequestId(value: WorkStore['artifactRequestId']) { owner.artifactRequestId = value },
      closeDrawer: owner.closeDrawer.bind(owner),
      get contextRequestId() { return owner.contextRequestId },
      set contextRequestId(value: WorkStore['contextRequestId']) { owner.contextRequestId = value },
      get detailRequestId() { return owner.detailRequestId },
      set detailRequestId(value: WorkStore['detailRequestId']) { owner.detailRequestId = value },
      get disposed() { return owner.disposed },
      set disposed(value: WorkStore['disposed']) { owner.disposed = value },
      get drawerId() { return owner.drawerId },
      set drawerId(value: WorkStore['drawerId']) { owner.drawerId = value },
      loadContext: owner.loadContext.bind(owner),
      loadProjectExecution: owner.loadProjectExecution.bind(owner),
      loadTaskArtifacts: owner.loadTaskArtifacts.bind(owner),
      loadWorkspace: owner.loadWorkspace.bind(owner),
      get messageArtifactRequestId() { return owner.messageArtifactRequestId },
      set messageArtifactRequestId(value: WorkStore['messageArtifactRequestId']) { owner.messageArtifactRequestId = value },
      patch: owner.patch.bind(owner),
      readDetail: owner.readDetail.bind(owner),
      refresh: owner.refresh.bind(owner),
      get relationArtifactRequestId() { return owner.relationArtifactRequestId },
      set relationArtifactRequestId(value: WorkStore['relationArtifactRequestId']) { owner.relationArtifactRequestId = value },
      reloadDetail: owner.reloadDetail.bind(owner),
      get remote() { return owner.remote },
      get requestContextRequestId() { return owner.requestContextRequestId },
      set requestContextRequestId(value: WorkStore['requestContextRequestId']) { owner.requestContextRequestId = value },
      run: owner.run.bind(owner),
      get selectionId() { return owner.selectionId },
      set selectionId(value: WorkStore['selectionId']) { owner.selectionId = value },
      get state() { return owner.state },
      set state(value: WorkStore['state']) { owner.state = value },
      get taskListRequestId() { return owner.taskListRequestId },
      set taskListRequestId(value: WorkStore['taskListRequestId']) { owner.taskListRequestId = value },
      uniqueActivities: owner.uniqueActivities.bind(owner),
      get workspaceRequestId() { return owner.workspaceRequestId },
      set workspaceRequestId(value: WorkStore['workspaceRequestId']) { owner.workspaceRequestId = value },
    }
  }

  private state: WorkState = INITIAL_STATE
  private readonly listeners = new Set<() => void>()
  private eventsAbort: AbortController | undefined
  private eventsHandle: RemoteStreamHandle<AthenaWorkStreamFrame, never> | undefined
  private refreshQueued = false
  private projectReadbackTaskId: string | null = null
  private disposed = false
  private refreshId = 0
  // undefined before a view attaches, null after it explicitly detaches.
  private activeConversation: string | null | undefined

  /** Message sequence numbers start over in each DSH session. */
  selectConversation(session: string | null): void {
    if (session === this.activeConversation) return
    this.activeConversation = session
    this.refreshId++
    this.messageArtifactRequestId++
    this.patch({ index: null, messageArtifactsSessionId: session, messageArtifacts: {} })
    if (session !== null) void this.refresh()
  }

  /** Reuse the main work subscription without sharing session-local sequence numbers. */
  followSession(session: string | null, refresh = false): void {
    if (session !== this.activeConversation) {
      this.activeConversation = session
      this.messageArtifactRequestId++
      this.patch({ index: null, messageArtifactsSessionId: session, messageArtifacts: {} })
    } else if (!refresh) return
    const request = ++this.refreshId
    if (session === null) return
    void this.remote.workConversationGet({ sessionId: brandString<SessionId>(session) }).then(result => {
      if (!this.disposed && request === this.refreshId) {
        if (result.ok) this.patch({ index: result.value, error: null })
        else this.patch({ error: 'load' })
      }
    }).catch(() => {
      if (!this.disposed && request === this.refreshId) this.patch({ error: 'load' })
    })
  }
  private drawerId = 0
  private detailRequestId = 0
  private selectionId = 0
  private pendingActions = 0
  private taskListRequestId = 0
  private activityRequestId = 0
  private contextRequestId = 0
  private requestContextRequestId = 0
  private workspaceRequestId = 0
  private artifactRequestId = 0
  private messageArtifactRequestId = 0
  private relationArtifactRequestId = 0
  private memoryEventHandler: ((event: AthenaWorkEventFrame) => void) | undefined

  /** @param remote - generated Athena work surface. */
  constructor(private readonly remote: WorkRemoteFace) {}

  /** @returns the current work state. */
  getSnapshot = (): WorkState => this.state

  /** @param listener - invalidation callback. @returns unsubscribe. */
  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  /** Connect Host memory proposal invalidations to the MemoryStore readback. */
  setMemoryEventHandler(handler: (event: AthenaWorkEventFrame) => void): void {
    this.memoryEventHandler = handler
  }

  /** Read the initial state and subscribe to work events. */
  start(): void {
    void this.refresh()
    const abort = new AbortController()
    this.eventsAbort = abort
    const handle = this.remote.workEvents({}, abort.signal)
    this.eventsHandle = handle
    void (async () => {
      let subscribedSeq = 0
      try {
        for await (const frame of handle) {
          if (this.disposed) return
          if (frame.type === 'subscribed') {
            subscribedSeq = frame.lastSeq
            this.scheduleRefresh()
            continue
          }
          if (frame.type === 'event') {
            // Current-state reads include the subscription backlog already.
            if (frame.event.seq <= subscribedSeq) continue
            if (frame.event.type === 'memory/proposal' || frame.event.type === 'memory/changed') this.memoryEventHandler?.(frame.event)
            if (frame.event.type === 'artifact.registered' || frame.event.type === 'artifact.message-linked'
              || frame.event.type === 'workspace.ready' || frame.event.type === 'library.extraction.ready') {
              const id = frame.event.payload.artifactId
              const revision = this.state.artifactRevision + 1
              if (id && this.state.artifactVersionsById[id]) {
                const versions = { ...this.state.artifactVersionsById }
                delete versions[id]
                this.patch({ artifactRevision: revision, artifactVersionsById: versions })
              } else this.patch({ artifactRevision: revision })
            }
            if (frame.event.type === 'library.extraction.ready') {
              const { fileId, versionId, extractionId } = frame.event.payload
              if (fileId !== undefined && versionId !== undefined && extractionId !== undefined) {
                this.patch({ extractionRevision: this.state.extractionRevision + 1, extractionReadyEvent: { fileId, versionId, extractionId,
                  ...(frame.event.payload.extractionState === undefined
                    ? {} : { extractionState: frame.event.payload.extractionState }) } })
              }
            }
            if (ASSISTANT_ADOPTION_EVENTS.has(frame.event.type)) {
              this.patch({ assistantAdoptionRevision: this.state.assistantAdoptionRevision + 1 })
            }
            if (frame.event.type === 'context/snapshot-created'
              && frame.event.taskId === this.state.drawerTaskId && frame.event.executionId !== undefined) {
              const { taskId, executionId } = frame.event
              void this.refresh().then(() => {
                if (this.state.drawerTaskId === taskId && !this.disposed) return this.loadContext(taskId, executionId)
              })
            }
            if (frame.event.type === 'task.detail-changed' && frame.event.taskId === this.state.drawerTaskId) {
              this.projectReadbackTaskId = frame.event.taskId
            }
            this.scheduleRefresh()
          }
        }
      } catch (error: unknown) {
        if (this.disposed || abort.signal.aborted) return
        console.warn('[athena-client] work events failed', error)
      }
    })()
  }

  /** Release the event stream and its Host subscription. */
  dispose(): void {
    this.disposed = true
    this.workspaceRequestId += 1
    this.artifactRequestId += 1
    this.messageArtifactRequestId += 1
    this.eventsHandle?.dispose()
    this.eventsHandle = undefined
    this.eventsAbort?.abort()
    this.eventsAbort = undefined
    this.listeners.clear()
  }

  /** Re-read today, focus, the conversation index, and the open drawer detail. */
  async refresh(): Promise<void> {
    const requestId = ++this.refreshId
    const selection = this.selectionId
    const session = this.activeConversation
    // A readback must not turn an already committed decision into a failed action.
    const [today, focus, index, recent, pinned] = await Promise.all([
      readRemote(() => this.remote.workToday({})),
      readRemote(() => this.remote.workFocusGet({})),
      readRemote(() => this.remote.workConversationGet(session == null ? {} : { sessionId: brandString<SessionId>(session) })),
      readRemote(() => this.remote.taskQuery({ scope: 'recent' })),
      readRemote(() => this.remote.taskQuery({ scope: 'pinned' })),
    ])
    if (requestId !== this.refreshId || this.disposed) return
    if (!today.ok) console.warn('[athena-client] workToday rejected', today.error.code)
    if (!focus.ok) console.warn('[athena-client] workFocusGet rejected', focus.error.code)
    if (!index.ok) console.warn('[athena-client] workConversationGet rejected', index.error.code)
    if (!recent.ok) console.warn('[athena-client] taskQuery recent rejected', recent.error.code)
    if (!pinned.ok) console.warn('[athena-client] taskQuery pinned rejected', pinned.error.code)
    this.patch({
      error: !today.ok && !focus.ok && !index.ok && !recent.ok && !pinned.ok ? 'load' : null,
      todayError: !today.ok,
      ...today.ok ? { today: today.value.groups, unreadResultSeq: (today.value.unreadResultSeq ?? 0) > this.seenThrough ? today.value.unreadResultSeq ?? 0 : 0 } : {},
      ...focus.ok && selection === this.selectionId ? { focus: focus.value } : {},
      ...index.ok && (session === undefined || session === index.value.sessionId)
        ? { index: index.value, sideChats: index.value.sideChats ?? [] } : {},
      ...recent.ok ? { recent: recent.value.items } : {},
      ...pinned.ok ? { pinned: pinned.value.items } : {},
    })
    await this.reloadDetail()
    if (requestId !== this.refreshId || this.disposed) return
    if (this.state.drawerTaskId !== null) {
      await Promise.all([
        this.loadContext(this.state.drawerTaskId),
        this.loadWorkspace(this.state.drawerTaskId),
        this.loadTaskArtifacts(this.state.drawerTaskId),
      ])
    }
    if (this.state.requestContextId !== null) await this.loadRequestContext(this.state.requestContextId)
    if (this.state.taskList !== null) await this.loadTaskList(this.state.taskListScope)
    if (this.state.activities !== null && this.state.activityAfterSeq !== undefined) await this.loadNewActivity()
  }

  /** The work page owns its cursor. Never replace the library's relation list with filtered rows. */
  readonly queryWork = async (request: AthenaTaskQueryRequest): Promise<AthenaTaskQueryValue> => {
    const result = await this.remote.taskQuery(request)
    if (!result.ok) throw new Error(result.error.code)
    return result.value
  }

  /** Read or refresh one all/pinned work list from the Host. */
  loadTaskList(scope: WorkListScope, append = false): Promise<void> {
    return lists.loadTaskList(this.access, scope, append)
  }

  private seenThrough = 0
  readonly resultsSeen = async (seq: number) => {
    if (!this.remote.resultsSeen || seq <= this.seenThrough) return
    const seen = this.remote.resultsSeen.bind(this.remote)
    const result = await readRemote(() => seen({ throughSeq: seq }))
    if (!result.ok || this.disposed) return
    this.seenThrough = Math.max(this.seenThrough, result.value)
    if ((this.state.unreadResultSeq ?? 0) <= this.seenThrough) this.patch({ unreadResultSeq: 0 })
  }

  /** Calendar navigation reads a separate slice without replacing the live feed. */
  readonly readActivityArchive = async (request: {calendar: true} | {day: string; beforeSeq?: number}) => {
    const result = await this.remote.activityList({ ...request, limit: 100 })
    if (!result.ok) throw new Error(result.error.code)
    return result.value
  }

  /** Results own their cursor. Never advance the timeline while browsing deliveries. */
  readonly readResults = async (beforeSeq?: number) => {
    const result = await this.remote.activityList({
      resultsOnly: true, limit: 20, ...(beforeSeq === undefined ? {} : { beforeSeq }),
    })
    if (!result.ok) throw new Error(result.error.code)
    return result.value
  }

  /** Read the latest activity page or an older page. */
  loadActivity(older = false): Promise<void> {
    return activity.loadActivity(this.access, older)
  }

  /** Fetch new activity after the stored high-water mark without moving the history cursor. */
  loadNewActivity(): Promise<void> {
    return activity.loadNewActivity(this.access)
  }

  /**
   * Open one task in the drawer and make it the discussion work.
   * @param taskId - task to inspect.
   * @param select - whether opening the drawer also switches the discussion.
   */
  openTask(taskId: string, select = true): Promise<void> {
    return detail.openTask(this.access, taskId, select)
  }

  /** Read project scope, actual diffs and command results for one execution. */
  loadProjectExecution(executionId: string): Promise<void> {
    return detail.loadProjectExecution(this.access, executionId)
  }

  /** Set or clear the current discussion without opening the drawer. */
  selectDiscussionTask(taskId: string | null): Promise<boolean> {
    return detail.selectDiscussionTask(this.access, taskId)
  }

  /** Close the drawer without changing the discussion pointer. */
  closeDrawer(): void {
    return detail.closeDrawer(this.access)
  }

  /** Read the persisted per-task workspace projection. */
  loadWorkspace(taskId = this.state.drawerTaskId): Promise<void> {
    return detail.loadWorkspace(this.access, taskId)
  }

  /** Open or reveal the task directory through the Host validated action. */
  workspaceAction(taskId: string, action: AthenaTaskWorkspaceActionRequest['action']): Promise<boolean> {
    return detail.workspaceAction(this.access, taskId, action)
  }

  /** Read the Host artifact page for the open task. */
  loadTaskArtifacts(taskId = this.state.drawerTaskId, cursor?: string): Promise<void> {
    return artifacts.loadTaskArtifacts(this.access, taskId, cursor)
  }

  /** Read artifact projections for the tasks linked to a Library work/goal target. */
  loadRelationArtifacts(taskIds: readonly string[]): Promise<void> {
    return artifacts.loadRelationArtifacts(this.access, taskIds)
  }

  /** Read all historical artifact versions from the generated paged Remote. */
  loadArtifactVersions(artifactId: string): Promise<readonly AthenaArtifactVersionValue[]> {
    return artifacts.loadArtifactVersions(this.access, artifactId)
  }

  /** Batch-read artifact associations for durable assistant message sequences. */
  loadMessageArtifacts(request: AthenaMessageArtifactsBatchGetRequest): Promise<void> {
    if (this.disposed || (this.activeConversation !== undefined && request.sessionId !== this.activeConversation)) return Promise.resolve()
    return artifacts.loadMessageArtifacts(this.access, request)
  }

  /** Read next-use context, memory selection, and immutable execution snapshots. */
  loadContext(taskId = this.state.drawerTaskId, executionId = this.state.detail?.execution?.executionId): Promise<void> {
    return context.loadContext(this.access, taskId, executionId)
  }

  /** Persist future memory selection with Host revision protection and read back. */
  setMemorySelection(mode: AthenaMemorySelectionSetRequest['mode'], memoryIds: readonly string[], excludedMemoryIds: readonly string[]): Promise<void> {
    return context.setMemorySelection(this.access, mode, memoryIds, excludedMemoryIds)
  }

  /** Select one immutable request snapshot to inspect. */
  selectContextSnapshot(snapshotId: string | null): void {
    return context.selectContextSnapshot(this.access, snapshotId)
  }

  /** @param requestId - submitted conversation request. @returns the saved model inputs. */
  readRequestContext(requestId: string): Promise<AthenaContextRequestSnapshotValue | null> {
    return context.readRequestContext(this.access, requestId)
  }

  /** Read actual model-step snapshots for one real user RPC identity. */
  loadRequestContext(requestId: string): Promise<void> {
    return context.loadRequestContext(this.access, requestId)
  }

  /** Select one immutable snapshot in this request's processing history. */
  selectRequestSnapshot(snapshotId: string | null): void {
    return context.selectRequestSnapshot(this.access, snapshotId)
  }

  /** Close the read-only context view without changing the selected task. */
  closeRequestContext(): void {
    return context.closeRequestContext(this.access)
  }

  /**
   * Exit the current discussion (no new chat) and clear the drawer.
   * @returns resolves after the Host accepted.
   */
  clearDiscussion(): Promise<boolean> {
    return detail.clearDiscussion(this.access)
  }

  /**
   * Read one task detail without changing the discussion pointer.
   * @param taskId - task to read.
   * @returns the detail when available.
   */
  readDetail(taskId: string): Promise<TaskDetail | undefined> {
    return detail.readDetail(this.access, taskId)
  }

  /** @param taskId - Work to preview. @returns Work and its related materials without changing the discussion pointer. */
  readQuickDetail(taskId: string): Promise<QuickWorkDetail | undefined> {
    return detail.readQuickDetail(this.access, taskId)
  }

  /**
   * Read one plan version for the drawer's history view.
   * @param taskId - owning task.
   * @param planVersion - exact version.
   * @returns the plan when available.
   */
  readPlan(taskId: string, planVersion: number): Promise<PlanValue | undefined> {
    return detail.readPlan(this.access, taskId, planVersion)
  }

  /**
   * Confirm a proposed plan.
   * @param plan - proposed plan.
   */
  approvePlan(plan: PlanValue): Promise<void> {
    return actions.approvePlan(this.access, plan)
  }

  /**
   * Submit a revised proposed plan.
   * @param plan - current proposed plan.
   * @param steps - revised step list.
   * @param summary - optional new summary.
   */
  revisePlan(plan: PlanValue, steps: readonly PlanRevisionStep[], summary?: string): Promise<void> {
    return actions.revisePlan(this.access, plan, steps, summary)
  }

  /**
   * Accept or send back a result of one execution.
   * @param taskId - owning task.
   * @param executionId - execution whose result is reviewed.
   * @param accepted - confirm or request changes.
   * @param note - change request text.
   */
  confirmResult(taskId: string, executionId: string, accepted: boolean, note?: string): Promise<void> {
    return actions.confirmResult(this.access, taskId, executionId, accepted, note)
  }

  /**
   * End a task explicitly.
   * @param taskId - task to end.
   * @param reason - optional note.
   */
  cancelTask(taskId: string, reason?: string): Promise<void> {
    return actions.cancelTask(this.access, taskId, reason)
  }

  /** Pause the current execution for one task. */
  pauseTask(taskId: string): Promise<void> {
    return actions.pauseTask(this.access, taskId)
  }

  /** Resume paused, interrupted, or blocked work using the Host's task semantics. */
  resumeTask(taskId: string): Promise<void> {
    return actions.resumeTask(this.access, taskId)
  }

  /** Add a requirement once; the Host steers only when the task is running. */
  addRequirement(taskId: string, text: string): Promise<boolean> {
    return actions.addRequirement(this.access, taskId, text)
  }

  /** Set pin state and refresh every list using that task. */
  setPinned(taskId: string, pinned: boolean): Promise<void> {
    return actions.setPinned(this.access, taskId, pinned)
  }

  /** Re-read the open drawer detail, if any. */
  private reloadDetail(): Promise<void> {
    return detail.reloadDetail(this.access)
  }

  /** @param items - activity rows to merge. @returns sequence-deduplicated ascending rows. */
  private uniqueActivities(items: readonly AthenaActivityItem[]): AthenaActivityItem[] {
    return activity.uniqueActivities(this.access, items)
  }

  /** @param code - Remote error code. @returns false after recording the failure. */
  private actionFailed(code: string): false {
    console.warn('[athena-client] work action rejected', code)
    this.patch({ error: 'action' })
    return false
  }

  /** @param operation - one action; busy flag and failure surface are shared. */
  private async run(operation: () => Promise<boolean>): Promise<boolean> {
    if (this.disposed) return false
    this.pendingActions += 1
    this.patch({ busy: true, error: null })
    let succeeded = false
    try {
      const ok = await operation()
      if (!ok) this.patch({ error: 'action' })
      succeeded = ok
    } catch (error: unknown) {
      console.warn('[athena-client] work action failed', error)
      this.patch({ error: 'action' })
    } finally {
      this.pendingActions -= 1
      if (!this.disposed) this.patch({ busy: this.pendingActions > 0 })
    }
    return succeeded
  }

  /** Coalesce event bursts into one re-read. */
  private scheduleRefresh(): void {
    if (this.disposed || this.refreshQueued) return
    this.refreshQueued = true
    queueMicrotask(() => {
      this.refreshQueued = false
      if (!this.disposed) {
        const projectTaskId = this.projectReadbackTaskId
        this.projectReadbackTaskId = null
        void this.refresh().then(() => {
          if (projectTaskId === null || this.state.drawerTaskId !== projectTaskId) return
          for (const execution of this.state.detail?.executions ?? []) void this.loadProjectExecution(execution.executionId)
        })
      }
    })
  }

  /** @param next - state fields to replace. */
  private patch(next: Partial<WorkState>): void {
    this.state = { ...this.state, ...next }
    for (const listener of this.listeners) listener()
  }
}

const ASSISTANT_ADOPTION_EVENTS: ReadonlySet<AthenaWorkEventType> = new Set([
  'plan.approved', 'execution.started', 'execution.progress', 'execution.reported',
  'execution.interrupted', 'execution.paused', 'execution.resumed', 'step.updated',
  'task.detail-changed', 'context/snapshot-created',
])

/** Stable empty groups for first render. */
export const NO_WORK_GROUPS: WorkGroups = EMPTY_GROUPS
