/** Host-owned long-term goals and suggestion state. */

import type { RemoteResult, RemoteStreamHandle } from '@athena/platform/typert-protocol'
import { readRemote } from './read-remote.ts'
import { readTaskPages } from './work/pages.ts'
import type {
  AthenaGoalAnalysis,
  AthenaGoalSetMaterialsRequest,
  AthenaGoalOverview,
  AthenaResourceLinkValue,
  AthenaGoalAcceptSuggestionRequest,
  AthenaGoalAcceptResult,
  AthenaGoalConfirmAchievedRequest,
  AthenaGoalDeleteRequest,
  AthenaGoalCreateRequest,
  AthenaGoalListValue,
  AthenaGoalLinkTaskRequest,
  AthenaGoalLinkTaskValue,
  AthenaGoalSuggestionGenerationValue,
  AthenaGoalSuggestionsRequest,
  AthenaGoalSuggestionsValue,
  AthenaGoalSuggestWorkRequest,
  AthenaGoalSuggestWorkValue,
  AthenaGoalUpdateRequest,
  AthenaGoalValue,
  AthenaWorkEventType,
  AthenaTaskQueryRequest,
  AthenaTaskQueryValue,
  AthenaTaskSummary,
  AthenaWorkEventsRequest,
  AthenaWorkStreamFrame,
} from '@athena/contracts'

/** Generated Goal Remote methods consumed by this store. */
export interface GoalRemoteFace {
  goalList(): Promise<RemoteResult<AthenaGoalListValue>>
  goalCreate(request: AthenaGoalCreateRequest): Promise<RemoteResult<AthenaGoalValue>>
  goalUpdate(request: AthenaGoalUpdateRequest): Promise<RemoteResult<AthenaGoalValue>>
  goalDelete(request: AthenaGoalDeleteRequest): Promise<RemoteResult<{ goalId: string }>>
  goalUnlinkTask(request: AthenaGoalLinkTaskRequest): Promise<RemoteResult<AthenaGoalValue>>
  goalLinkTask(request: AthenaGoalLinkTaskRequest): Promise<RemoteResult<AthenaGoalLinkTaskValue>>
  goalConfirmAchieved(request: AthenaGoalConfirmAchievedRequest): Promise<RemoteResult<AthenaGoalValue>>
  goalSuggestWork(request: AthenaGoalSuggestWorkRequest): Promise<RemoteResult<AthenaGoalSuggestWorkValue>>
  goalSetMaterials(request: AthenaGoalSetMaterialsRequest): Promise<RemoteResult<{ selection: string }>>
  goalSuggestions(request: AthenaGoalSuggestionsRequest): Promise<RemoteResult<AthenaGoalSuggestionsValue>>
  goalAcceptSuggestion(request: AthenaGoalAcceptSuggestionRequest): Promise<RemoteResult<AthenaGoalAcceptResult>>
  taskQuery(request: AthenaTaskQueryRequest): Promise<RemoteResult<AthenaTaskQueryValue>>
  workEvents(request: AthenaWorkEventsRequest, signal?: AbortSignal): RemoteStreamHandle<AthenaWorkStreamFrame, never>
}

/** Observable state for the goals page. */
export interface GoalState {
  readonly overview: AthenaGoalOverview | undefined
  readonly analysis: AthenaGoalAnalysis | undefined
  readonly materials: readonly AthenaResourceLinkValue[]
  readonly goals: readonly AthenaGoalValue[] | null
  readonly selectedGoalId: string | null
  readonly linkedTasks: readonly AthenaTaskSummary[]
  readonly linkedTaskCursor: string | undefined
  readonly taskChoices: readonly AthenaTaskSummary[]
  readonly taskChoicesCursor: string | undefined
  readonly suggestions: AthenaGoalSuggestionsValue['suggestions']
  readonly generations: readonly AthenaGoalSuggestionGenerationValue[]
  readonly loading: boolean
  readonly busy: boolean
  readonly error: boolean
}

/** Readable store surface used by the root view. */
export interface GoalStoreFace {
  getSnapshot(): GoalState
  subscribe(listener: () => void): () => void
}

const INITIAL_STATE: GoalState = {
  overview: undefined,
  analysis: undefined,
  materials: [],
  goals: null,
  selectedGoalId: null,
  linkedTasks: [],
  linkedTaskCursor: undefined,
  taskChoices: [],
  taskChoicesCursor: undefined,
  suggestions: [],
  generations: [],
  loading: false,
  busy: false,
  error: false,
}

/** Work events that can change linked-task status summaries. */
const GOAL_PROGRESS_INVALIDATION_EVENTS: ReadonlySet<AthenaWorkEventType> = new Set([
  'task.status',
  'plan.proposed',
  'plan.revised',
  'task.awaiting_confirm',
  'task.confirmed',
  'task.changes_requested',
  'task.cancelled',
  'execution.interrupted',
])

/** Host-backed goal reads, mutations, and lifecycle invalidation. */
export class GoalStore implements GoalStoreFace {
  private state: GoalState = INITIAL_STATE
  private readonly listeners = new Set<() => void>()
  private eventsHandle: RemoteStreamHandle<AthenaWorkStreamFrame, never> | undefined
  private eventsAbort: AbortController | undefined
  private refreshQueued = false
  private disposed = false
  private taskRequestId = 0
  private detailRequest = 0
  private listRequest = 0
  private linkedPositions: ReadonlySet<string> = new Set()
  private pendingPage: number | undefined

  /** @param remote - generated Athena Remote methods. */
  constructor(private readonly remote: GoalRemoteFace) {}

  /** @returns current state. */
  getSnapshot = (): GoalState => this.state

  /** @param listener - state-change callback. @returns unsubscribe. */
  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  /** Read goals and suggestions and watch goal events. */
  start(): void {
    void this.refresh()
    const abort = new AbortController()
    this.eventsAbort = abort
    const handle = this.remote.workEvents({}, abort.signal)
    this.eventsHandle = handle
    void (async () => {
      try {
        for await (const frame of handle) {
          if (this.disposed) return
          if (frame.type === 'event' && (frame.event.type.startsWith('goal.') || GOAL_PROGRESS_INVALIDATION_EVENTS.has(frame.event.type))) this.scheduleRefresh()
        }
      } catch (error: unknown) {
        if (this.disposed || abort.signal.aborted) return
        console.warn('[athena-client] goal events failed', error)
      }
    })()
  }

  /** Stop the event stream and clear subscribers. */
  dispose(): void {
    this.disposed = true
    this.eventsHandle?.dispose()
    this.eventsHandle = undefined
    this.eventsAbort?.abort()
    this.eventsAbort = undefined
    this.listeners.clear()
  }

  /** Re-read goals and the selected goal's linked tasks and suggestions. */
  async refresh(): Promise<void> {
    const read = ++this.listRequest
    this.patch({ loading: true, error: false })
    try {
      const result = await readRemote(() => this.remote.goalList())
      if (this.disposed || read !== this.listRequest) return
      if (!result.ok) {
        console.warn('[athena-client] goalList rejected', result.error.code)
        this.patch({ error: true, loading: false })
        return
      }
      const goals = result.value.goals
      const selectedGoalId = goals.find(goal => goal.goalId === this.state.selectedGoalId)?.goalId
        ?? goals.find(goal => goal.status === 'active')?.goalId ?? goals[0]?.goalId ?? null
      if (selectedGoalId !== this.state.selectedGoalId) {
        ++this.taskRequestId
        ++this.detailRequest
        this.patch({ ...INITIAL_STATE, goals, selectedGoalId, busy: this.state.busy, loading: selectedGoalId !== null })
      } else this.patch({ goals, error: false, loading: selectedGoalId !== null })
      if (selectedGoalId !== null) await this.refreshSelected(selectedGoalId)
    } catch (error: unknown) {
      if (this.disposed || read !== this.listRequest) return
      console.warn('[athena-client] goalList failed', error)
      this.patch({ error: true, loading: false })
    }
  }

  /** Select a goal and load its work and saved suggestions. */
  async selectGoal(goalId: string): Promise<void> {
    ++this.taskRequestId
    if (this.state.selectedGoalId !== goalId) {
      this.patch({ selectedGoalId: goalId, overview: undefined, taskChoices: [], taskChoicesCursor: undefined, analysis: undefined,
        materials: [], linkedTasks: [], linkedTaskCursor: undefined, suggestions: [], generations: [], loading: true, error: false })
    }
    await this.refreshSelected(goalId)
  }

  private linkedPage(goalId: string, read: number, append: boolean) {
    return readTaskPages({ scope: 'goal', goalId }, async request => {
      const result = await readRemote(() => this.remote.taskQuery(request))
      return result.ok ? result.value : null
    }, { rows: this.state.linkedTasks, cursor: this.state.linkedTaskCursor }, this.linkedPositions, append,
    () => !this.disposed && read === this.detailRequest && this.state.selectedGoalId === goalId)
  }

  /** Load another page of work already linked to the selected goal. */
  async loadMoreLinkedTasks(): Promise<void> {
    const goalId = this.state.selectedGoalId
    const read = this.detailRequest
    if (goalId === null || this.state.linkedTaskCursor === undefined || this.state.loading || this.pendingPage === read) return
    this.pendingPage = read
    try {
      const result = await this.linkedPage(goalId, read, true)
      if (this.disposed || read !== this.detailRequest || this.state.selectedGoalId !== goalId) return
      if (!result) { this.patch({ error: true }); return }
      this.linkedPositions = result.visited
      this.patch({ linkedTasks: result.rows, linkedTaskCursor: result.cursor })
    } finally {
      if (this.pendingPage === read) this.pendingPage = undefined
    }
  }

  /** Load one page of existing work choices for linking. */
  async loadTaskChoices(append = false): Promise<void> {
    const cursor = append ? this.state.taskChoicesCursor : undefined
    if (append && cursor === undefined) return
    const goalId = this.state.selectedGoalId
    if (!goalId) return
    const requestId = ++this.taskRequestId
    try {
      const result = await readRemote(() => this.remote.taskQuery({ scope: 'goal-link', goalId, ...(cursor === undefined ? {} : { cursor }) }))
      if (this.disposed || requestId !== this.taskRequestId) return
      if (!result.ok) {
        console.warn('[athena-client] taskQuery for goal link rejected', result.error.code)
        this.patch({ error: true })
        return
      }
      this.patch({ taskChoices: append ? this.mergeTasks(this.state.taskChoices, result.value.items) : result.value.items, taskChoicesCursor: result.value.nextCursor })
    } catch (error: unknown) {
      if (this.disposed || requestId !== this.taskRequestId) return
      console.warn('[athena-client] taskQuery for goal link failed', error)
      this.patch({ error: true })
    }
  }

  /** Create a goal and select the Host-created record. */
  async createGoal(request: AthenaGoalCreateRequest): Promise<void> {
    await this.mutate(async () => {
      const result = await this.remote.goalCreate(request)
      if (!result.ok) return this.reject('goalCreate', result.error.code)
      await this.refresh()
      await this.selectGoal(result.value.goalId)
      return true
    })
  }

  /** Update goal content using the Host revision. */
  async updateGoal(request: AthenaGoalUpdateRequest): Promise<void> {
    await this.mutate(async () => {
      const result = await this.remote.goalUpdate(request)
      if (!result.ok) return this.reject('goalUpdate', result.error.code)
      await this.refresh()
      return true
    })
  }

  /** Link an existing task without changing the task's state. */
  async linkTask(request: AthenaGoalLinkTaskRequest): Promise<void> {
    await this.mutate(async () => {
      const result = await this.remote.goalLinkTask(request)
      if (!result.ok) return this.reject('goalLinkTask', result.error.code)
      await this.refresh()
      return true
    })
  }

  /** A goal may disappear via another window while the confirmation is open. */
  async deleteGoal(request: AthenaGoalDeleteRequest): Promise<boolean> {
    if (request.goalId !== this.state.selectedGoalId) return false
    let deleted = false
    await this.mutate(async () => {
      const result = await this.remote.goalDelete(request)
      deleted = result.ok && result.value.goalId === request.goalId
      if (deleted) {
        ++this.listRequest
        const goals = this.state.goals?.filter(g => g.goalId !== request.goalId) ?? []
        if (this.state.selectedGoalId === request.goalId) {
          ++this.taskRequestId
          ++this.detailRequest
          this.patch({ ...INITIAL_STATE, busy: true, goals, loading: true })
        } else this.patch({ goals })
      }
      await this.refresh()
      return deleted
    })
    return deleted
  }

  /** Leave detached work available in the global work list. */
  async unlinkTask(request: AthenaGoalLinkTaskRequest): Promise<boolean> {
    if (request.goalId !== this.state.selectedGoalId) return false
    let unlinked = false
    await this.mutate(async () => {
      const result = await this.remote.goalUnlinkTask(request)
      unlinked = result.ok
      await this.refresh()
      return unlinked
    })
    return unlinked
  }

  /** Start suggestion generation in the shared taskless goal context. */
  async suggest(goalId: string): Promise<void> {
    await this.mutate(async () => {
      const result = await this.remote.goalSuggestWork({ goalId })
      if (!result.ok) return this.reject('goalSuggestWork', result.error.code)
      await this.refreshSelected(goalId)
      return true
    })
  }

  /** Explicitly accept one suggestion as new or linked work. */
  async accept(request: AthenaGoalAcceptSuggestionRequest): Promise<string | null> {
    let taskId: string | null = null
    await this.mutate(async () => {
      const result = await this.remote.goalAcceptSuggestion(request)
      if (!result.ok) {
        await this.refresh()
        return this.reject('goalAcceptSuggestion', result.error.code)
      }
      taskId = result.value.task.taskId
      await this.refresh()
      return true
    })
    return taskId
  }

  /** Confirm achievement explicitly; task completion never calls this. */
  async confirmAchieved(request: AthenaGoalConfirmAchievedRequest): Promise<void> {
    await this.mutate(async () => {
      const result = await this.remote.goalConfirmAchieved(request)
      if (!result.ok) return this.reject('goalConfirmAchieved', result.error.code)
      await this.refresh()
      return true
    })
  }

  /**
   * Commit once using the identity captured when the editor opened.
   * @param request - requested versions and previous token.
   * @returns whether the editor may close.
   */
  async saveMaterials(request: AthenaGoalSetMaterialsRequest): Promise<boolean> {
    let saved = false
    if (request.goalId !== this.state.selectedGoalId) return false
    await this.mutate(async () => {
      const result = await this.remote.goalSetMaterials(request)
      if (request.goalId !== this.state.selectedGoalId) return true
      await this.refreshSelected(request.goalId)
      saved = result.ok
      return result.ok
    })
    return saved
  }

  private async refreshSelected(goalId: string): Promise<void> {
    if (this.state.selectedGoalId !== goalId || this.disposed) return
    const read = ++this.detailRequest
    if (!this.state.loading) this.patch({ loading: true })
    try {
      const [tasks, saved] = await Promise.all([
        this.linkedPage(goalId, read, false),
        readRemote(() => this.remote.goalSuggestions({ goalId })),
      ])
      if (this.disposed || read !== this.detailRequest || this.state.selectedGoalId !== goalId) return
      if (tasks) this.linkedPositions = tasks.visited
      if (!saved.ok) console.warn('[athena-client] goalSuggestions rejected', saved.error.code)
      this.patch({
        ...(tasks ? { linkedTasks: tasks.rows, linkedTaskCursor: tasks.cursor } : {}),
        ...(saved.ok ? { overview: saved.value.overview, suggestions: saved.value.suggestions, generations: saved.value.generations, analysis: saved.value.analysis, materials: saved.value.materials ?? [] } : {}),
        loading: false,
        error: !tasks || !saved.ok,
      })
      if (saved.ok && saved.value.overview) await this.loadTaskChoices()
      else {
        ++this.taskRequestId
        this.patch({ taskChoices: [], taskChoicesCursor: undefined })
      }
    } catch (error: unknown) {
      if (this.disposed || read !== this.detailRequest || this.state.selectedGoalId !== goalId) return
      console.warn('[athena-client] selected goal refresh failed', error)
      this.patch({ loading: false, error: true })
    }
  }

  private async mutate(action: () => Promise<boolean>): Promise<void> {
    if (this.state.busy || this.disposed) return
    this.patch({ busy: true, error: false })
    try {
      if (!await action()) this.patch({ error: true })
    } catch (error: unknown) {
      console.warn('[athena-client] goal action failed', error)
      this.patch({ error: true })
    } finally {
      if (!this.disposed) this.patch({ busy: false })
    }
  }

  private reject(action: string, code: string): false {
    console.warn(`[athena-client] ${action} rejected`, code)
    return false
  }

  private mergeTasks(current: readonly AthenaTaskSummary[], next: readonly AthenaTaskSummary[]): AthenaTaskSummary[] {
    const seen = new Set(current.map(task => task.taskId))
    return [...current, ...next.filter(task => !seen.has(task.taskId))]
  }

  private patch(patch: Partial<GoalState>): void {
    if (this.disposed) return
    this.state = { ...this.state, ...patch }
    for (const listener of this.listeners) listener()
  }

  private scheduleRefresh(): void {
    if (this.disposed || this.refreshQueued) return
    this.refreshQueued = true
    queueMicrotask(() => {
      this.refreshQueued = false
      void this.refresh()
    })
  }
}
