/** SQLite persistence for Athena goals and model-originated suggestions. */

import { decideSuggestion, eligibleWork, goalCandidates, normalizeWork } from './matching.ts'
import { needsOwner } from './action.ts'
import { personalWorkScope } from '../work/list-query.ts'
import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import type { SessionId } from '@athena/platform/session/types'
import type {
  AthenaGoalAcceptResult,
  AthenaGoalDeleteRequest,
  AthenaGoalAcceptSuggestionRequest,
  AthenaGoalSuggestionGenerationValue,
  AthenaGoalSuggestionValue,
  AthenaGoalValue,
  AthenaTaskStatus,
} from '../../contracts/types.ts'
import type { TaskRow, WorkStore } from '../work/store.ts'

/** Persisted goal row. */
export interface GoalRow {
  goal_id: string
  title: string
  expected_outcome: string | null
  completion_condition: string | null
  status: 'active' | 'achieved'
  revision: number
  created_at: string
  updated_at: string
  achieved_at: string | null
  achieved_note: string | null
}

/** Persisted suggestion-generation row. */
export interface GenerationRow {
  generation_id: string
  goal_id: string
  goal_revision: number
  session_id: string
  request_id: string
  status: 'generating' | 'ready' | 'failed'
  started_at: string
  completed_at: string | null
  error_summary: string | null
}

/** Persisted model suggestion row. */
export interface SuggestionRow {
  suggestion_id: string
  goal_id: string
  generation_id: string
  goal_revision: number
  complexity: 'simple' | 'complex'
  title: string
  objective: string
  rationale: string | null
  status: 'proposed' | 'accepted'
  source: 'model'
  created_at: string
  accepted_at: string | null
  task_id: string | null
  disposition: AthenaGoalAcceptResult['disposition'] | null
  match_task_id: string | null
  match_kind: 'same' | 'supplement' | null
}

/** One suggestion submitted by the generation tool. */
export interface GoalSuggestionInput {
  complexity: 'simple' | 'complex'
  title: string
  objective: string
  rationale?: string
  matchTaskId?: string
  matchKind?: 'same' | 'supplement'
}

const now = (): string => new Date().toISOString()

type Counts = { total: number; pending: number; byStatus: Partial<Record<AthenaTaskStatus, number>> }
const emptyCounts = (): Counts => ({ total: 0, pending: 0, byStatus: {} })

/** Goal repository sharing the work store's transaction and event sequence. */
export class GoalStore {
  /**
   * @param db - SQLite database initialized by `openWorkDatabase`.
   * @param work - work repository sharing the database and event log.
   * @param currentMain - the host's live pointer. An unresolved pointer never grants unscoped access.
   */
  constructor(private readonly db: DatabaseSync, private readonly work: WorkStore,
    private readonly currentMain?: () => string | undefined) {}

  /** Read goals in the stable client order. @returns goal values ordered by update time and id. */
  list(): AthenaGoalValue[] {
    const rows = this.db.prepare('SELECT * FROM goals ORDER BY updated_at DESC, goal_id DESC').all() as unknown as GoalRow[]
    if (!rows.length) return []
    const counts = this.counts()
    return rows.map(row => this.project(row, counts.get(row.goal_id)))
  }

  /** Read one goal row. @param goalId - goal to read. @returns the persisted row, if present. */
  get(goalId: string): GoalRow | undefined {
    return this.db.prepare('SELECT * FROM goals WHERE goal_id = ?').get(goalId) as GoalRow | undefined
  }

  /** Create a goal with revision one. @param input - title and optional business-text fields. @returns the persisted goal. */
  create(input: { title: string; expectedOutcome?: string; completionCondition?: string }): AthenaGoalValue {
    const title = input.title.trim()
    if (!title) throw new Error('athena-goal: title is required')
    return this.work.atomic(() => {
      const at = now()
      const goalId = randomUUID()
      this.db.prepare(`INSERT INTO goals(goal_id, title, expected_outcome, completion_condition, status, revision, created_at, updated_at)
        VALUES (?, ?, ?, ?, 'active', 1, ?, ?)`).run(goalId, title, input.expectedOutcome?.trim() || null,
        input.completionCondition?.trim() || null, at, at)
      this.work.append('goal.created', { goalId, payload: { title, summary: '已创建长期目标' } })
      return this.value(this.get(goalId)!)
    })
  }

  /** Save an unstarted conversation task, resolving an optional goal by its exact title. */
  createConversationTask(input: {
    title: string
    objective: string
    complex: boolean
    goalTitle?: string
    sessionId: SessionId
    originUserSeq: number
    requestId?: string
  }): { task: TaskRow; goalTitle?: string } {
    const title = input.title.trim()
    const objective = input.objective.trim()
    if (!title || !objective) throw new Error('请先明确任务名称和要交付的结果。')
    return this.work.atomic(() => {
      let goal: GoalRow | undefined
      if (input.goalTitle !== undefined) {
        const matches = this.db.prepare("SELECT * FROM goals WHERE status = 'active' AND title = ? LIMIT 2")
          .all(input.goalTitle.trim()) as unknown as GoalRow[]
        if (matches.length === 0) throw new Error('没有找到这个进行中的长期目标，请向用户确认目标名称。')
        if (matches.length > 1) throw new Error('有多个同名的长期目标，请让用户在目标与计划中选择。')
        goal = matches[0]
      }
      const task = this.work.createTask({ title, objective, complex: input.complex, goalId: goal?.goal_id,
        sessionId: input.sessionId, originUserSeq: input.originUserSeq, awaitingStart: true })
      if (input.requestId !== undefined) this.work.discussTask(input.sessionId, input.requestId, task)
      if (goal === undefined) return { task }
      this.db.prepare('UPDATE goals SET updated_at = ? WHERE goal_id = ?').run(now(), goal.goal_id)
      this.work.append('goal.task_linked', { goalId: goal.goal_id, taskId: task.task_id, payload: { summary: '已关联一项工作' } })
      return { task, goalTitle: goal.title }
    })
  }

  /** Update goal text only when its expected content revision still matches. @param input - changed text and expected revision. @returns the persisted goal. */
  update(input: {
    goalId: string
    expectedRevision: number
    title?: string
    expectedOutcome?: string | null
    completionCondition?: string | null
  }): AthenaGoalValue {
    return this.work.atomic(() => {
      const goal = this.require(input.goalId)
      this.expectRevision(goal, input.expectedRevision)
      this.requireActive(goal)
      const title = input.title === undefined ? goal.title : input.title.trim()
      if (!title) throw new Error('athena-goal: title is required')
      const expectedOutcome = input.expectedOutcome === undefined ? goal.expected_outcome : input.expectedOutcome?.trim() || null
      const completionCondition = input.completionCondition === undefined ? goal.completion_condition : input.completionCondition?.trim() || null
      if (title === goal.title && expectedOutcome === goal.expected_outcome && completionCondition === goal.completion_condition) return this.value(goal)
      const at = now()
      this.db.prepare(`UPDATE goals SET title = ?, expected_outcome = ?, completion_condition = ?, revision = revision + 1, updated_at = ?
        WHERE goal_id = ? AND revision = ?`).run(title, expectedOutcome, completionCondition, at, input.goalId, input.expectedRevision)
      this.bumpLinkedTaskDetails(input.goalId)
      this.work.append('goal.updated', { goalId: input.goalId, payload: { title, status: 'active', summary: '已更新长期目标' } })
      return this.value(this.get(input.goalId)!)
    })
  }

  /** Link a task in the same personal workspace to an active goal without changing task work state. @param goalId - active goal. @param taskId - task to link. @param sessionId - Athena's current continuous session. @returns the goal and linked task row. */
  linkTask(goalId: string, taskId: string, sessionId: SessionId): { goal: AthenaGoalValue; task: TaskRow } {
    return this.work.atomic(() => {
      const goal = this.require(goalId)
      this.requireActive(goal)
      const task = this.work.task(taskId)
      if (task === undefined) throw new Error('athena-goal: unknown task')
      if (!this.work.canDiscuss(sessionId, task)) throw new Error('athena-goal: task belongs to another session')
      if (task.goal_id !== null && task.goal_id !== goalId) throw new Error('athena-goal: task is linked to another goal')
      if (task.goal_id === goalId) return { goal: this.value(goal), task }
      const at = now()
      this.work.updateTask(taskId, { goal_id: goalId })
      this.db.prepare('UPDATE goals SET updated_at = ? WHERE goal_id = ?').run(at, goalId)
      this.work.append('goal.task_linked', { goalId, taskId, payload: { summary: '已关联一项工作' } })
      return { goal: this.value(this.get(goalId)!), task: this.work.task(taskId)! }
    })
  }

  /** Detach only the requested relationship, never the task's current owner by mistake. */
  unlinkTask(goalId: string, taskId: string, sessionId: SessionId): AthenaGoalValue {
    return this.work.atomic(() => {
      const goal = this.require(goalId)
      this.requireActive(goal)
      const task = this.work.task(taskId)
      if (!task || task.goal_id !== goalId || !this.work.canDiscuss(sessionId, task)) {
        throw new Error('athena-goal: task link changed or unavailable')
      }
      this.work.updateTask(taskId, { goal_id: null })
      this.db.prepare('UPDATE goals SET updated_at = ? WHERE goal_id = ?').run(now(), goalId)
      this.work.append('goal.task_unlinked', { goalId, taskId, payload: { summary: '已解除工作关联' } })
      return this.value(this.require(goalId))
    })
  }

  /** Delete goal-owned data in one transaction. Do not cancel, delete or move any work or files. */
  deleteGoal(input: AthenaGoalDeleteRequest, sessionId: SessionId): { goalId: string } {
    const { goalId, expectedRevision, expectedLinkedTaskCount } = input
    return this.work.atomic(() => {
      const goal = this.require(goalId)
      this.expectRevision(goal, expectedRevision)
      if (this.db.prepare("SELECT 1 FROM athena_goal_suggestion_generations WHERE goal_id=? AND status='generating'").get(goalId)) {
        throw new Error('athena-goal: analysis in progress')
      }
      const tasks = this.db.prepare('SELECT * FROM tasks WHERE goal_id=?').all(goalId) as unknown as TaskRow[]
      if (tasks.length !== expectedLinkedTaskCount || tasks.some(task => !this.work.canDiscuss(sessionId, task))) {
        throw new Error('athena-goal: linked work changed or unavailable')
      }
      for (const task of tasks) this.work.updateTask(task.task_id, { goal_id: null })
      this.db.prepare("DELETE FROM resource_links WHERE target_kind='goal' AND target_id=?").run(goalId)
      this.db.prepare('DELETE FROM athena_goal_suggestions WHERE goal_id=?').run(goalId)
      this.db.prepare('DELETE FROM athena_goal_suggestion_generations WHERE goal_id=?').run(goalId)
      this.db.prepare('DELETE FROM goals WHERE goal_id=?').run(goalId)
      this.work.append('goal.deleted', { goalId, payload: { title: goal.title, summary: '已删除目标，关联工作已保留' } })
      return { goalId }
    })
  }

  /** Explicitly mark an active goal achieved. @param goalId - goal to confirm. @param expectedRevision - current goal revision. @param note - optional confirmation note. @returns the achieved goal. */
  confirmAchieved(goalId: string, expectedRevision: number, note?: string): AthenaGoalValue {
    return this.work.atomic(() => {
      const goal = this.require(goalId)
      if (goal.status === 'achieved') return this.value(goal)
      this.expectRevision(goal, expectedRevision)
      const at = now()
      this.db.prepare(`UPDATE goals SET status = 'achieved', revision = revision + 1, updated_at = ?, achieved_at = ?, achieved_note = ?
        WHERE goal_id = ? AND revision = ? AND status = 'active'`).run(at, at, note?.trim() || null, goalId, expectedRevision)
      this.bumpLinkedTaskDetails(goalId)
      this.work.append('goal.achieved', { goalId, payload: { status: 'achieved', summary: '已确认长期目标达成' } })
      return this.value(this.get(goalId)!)
    })
  }

  /** Read suggestions, projecting prior-revision proposals as stale. @param goalId - goal to read. @returns saved suggestions and generation batches. */
  suggestions(goalId: string, sessionId?: string): { suggestions: AthenaGoalSuggestionValue[]; generations: AthenaGoalSuggestionGenerationValue[] } {
    const goal = this.require(goalId)
    const suggestions = this.db.prepare('SELECT * FROM athena_goal_suggestions WHERE goal_id = ? ORDER BY created_at DESC, suggestion_id DESC')
      .all(goalId) as unknown as SuggestionRow[]
    const generations = this.db.prepare('SELECT * FROM athena_goal_suggestion_generations WHERE goal_id = ? ORDER BY started_at DESC, generation_id DESC')
      .all(goalId) as unknown as GenerationRow[]
    const owner = sessionId ?? generations[0]?.session_id
    const root = owner && this.work.mainFor(owner)
    const visible = generations.filter(g => g.session_id === owner || this.work.mainFor(g.session_id) === root)
    const batches = new Set(visible.map(g => g.generation_id))
    const pool = batches.size && owner && goal.status === 'active' ? goalCandidates(this.work, owner, goalId) : []
    return {
      suggestions: suggestions.filter(row => batches.has(row.generation_id)).map(row => {
        const value = this.suggestionValue(row, goal.revision)
        return value.status === 'proposed' && goal.status === 'active'
          ? { ...value, decision: decideSuggestion(row, pool) } : value
      }),
      generations: visible.map(row => this.generationValue(row)),
    }
  }

  /** Start a durable generation for the current goal revision and session. @param goalId - goal to use. @param sessionId - continuous conversation session. @param requestId - unique plugin-message id. @returns the generation lifecycle value. */
  startGeneration(goalId: string, sessionId: SessionId, requestId: string): AthenaGoalSuggestionGenerationValue {
    return this.work.atomic(() => {
      const goal = this.require(goalId)
      this.requireActive(goal)
      const running = this.db.prepare(`SELECT generation_id FROM athena_goal_suggestion_generations
        WHERE session_id = ? AND status = 'generating' LIMIT 1`).get(sessionId)
      if (running !== undefined) throw new Error('athena-goal: another suggestion generation is running')
      const generationId = randomUUID()
      const at = now()
      this.db.prepare(`INSERT INTO athena_goal_suggestion_generations(generation_id, goal_id, goal_revision, session_id, request_id, status, started_at)
        VALUES (?, ?, ?, ?, ?, 'generating', ?)`).run(generationId, goalId, goal.revision, sessionId, requestId, at)
      this.work.append('goal.suggestion_generation.started', { goalId, payload: { status: 'generating', summary: '开始生成工作建议' } })
      return this.generationValue(this.generation(generationId)!)
    })
  }

  /** Read one generation row. @param generationId - generation to read. @returns the persisted row, if present. */
  generation(generationId: string): GenerationRow | undefined {
    return this.db.prepare('SELECT * FROM athena_goal_suggestion_generations WHERE generation_id = ?').get(generationId) as GenerationRow | undefined
  }

  /** Find a generation associated with one live session turn. @param sessionId - session that owns the generation. @param requestId - durable plugin-message id. @returns the matching generation, if present. */
  generationForRequest(sessionId: string, requestId: string): GenerationRow | undefined {
    return this.db.prepare('SELECT * FROM athena_goal_suggestion_generations WHERE session_id = ? AND request_id = ?')
      .get(sessionId, requestId) as GenerationRow | undefined
  }

  /** Find the current generating batch for a session. @param sessionId - session to inspect. @returns the active generation, if present. */
  activeGeneration(sessionId: string): GenerationRow | undefined {
    return this.db.prepare(`SELECT * FROM athena_goal_suggestion_generations WHERE session_id = ? AND status = 'generating'
      ORDER BY started_at DESC LIMIT 1`).get(sessionId) as GenerationRow | undefined
  }

  /** Commit one complete model batch; retries of an already ready batch do not duplicate proposals. @param generationId - active generation. @param suggestions - complete array, which may be empty. @returns whether the batch was first saved and its persisted count. */
  completeGeneration(generationId: string, suggestions: readonly GoalSuggestionInput[]): { saved: boolean; count: number } {
    return this.work.atomic(() => {
      const generation = this.generation(generationId)
      if (generation === undefined) throw new Error('athena-goal: unknown suggestion generation')
      if (generation.status === 'ready') {
        const count = (this.db.prepare('SELECT COUNT(*) AS count FROM athena_goal_suggestions WHERE generation_id = ?').get(generationId) as { count: number }).count
        return { saved: false, count }
      }
      if (generation.status !== 'generating') throw new Error('athena-goal: suggestion generation is not active')
      const goal = this.require(generation.goal_id)
      for (const suggestion of suggestions) {
        const title = suggestion.title.trim()
        const objective = suggestion.objective.trim()
        if (!title || !objective) throw new Error('athena-goal: suggestion title and objective are required')
        // Model references are hints, restricted to visible work already provided for this goal.
        const match = suggestion.matchTaskId && this.work.task(suggestion.matchTaskId)
        const kind = match && match.goal_id === goal.goal_id && eligibleWork(match, goal.goal_id)
          && this.work.canDiscuss(generation.session_id, match)
          && (suggestion.matchKind === 'same' || suggestion.matchKind === 'supplement') ? suggestion.matchKind : null
        const suggestionId = randomUUID()
        this.db.prepare(`INSERT INTO athena_goal_suggestions(suggestion_id, goal_id, generation_id, goal_revision, complexity,
          title, objective, rationale, status, source, created_at, match_task_id, match_kind)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'proposed', 'model', ?, ?, ?)`)
          .run(suggestionId, goal.goal_id, generationId, generation.goal_revision, suggestion.complexity, title, objective,
            suggestion.rationale?.trim() || null, now(), kind ? suggestion.matchTaskId ?? null : null, kind)
      }
      const at = now()
      this.db.prepare(`UPDATE athena_goal_suggestion_generations SET status = 'ready', completed_at = ?, error_summary = NULL
        WHERE generation_id = ? AND status = 'generating'`).run(at, generationId)
      this.work.append('goal.suggestion_generation.ready', { goalId: generation.goal_id, payload: { status: 'ready', summary: '工作建议已生成' } })
      return { saved: true, count: suggestions.length }
    })
  }

  /** Mark an uncompleted batch failed and publish a safe summary. @param generationId - batch to fail. @param errorSummary - safe user-facing error summary. */
  failGeneration(generationId: string, errorSummary: string): void {
    this.work.atomic(() => {
      const generation = this.generation(generationId)
      if (generation === undefined || generation.status !== 'generating') return
      const summary = errorSummary.slice(0, 180)
      const at = now()
      this.db.prepare(`UPDATE athena_goal_suggestion_generations SET status = 'failed', completed_at = ?, error_summary = ?
        WHERE generation_id = ? AND status = 'generating'`).run(at, summary, generationId)
      this.work.append('goal.suggestion_generation.failed', { goalId: generation.goal_id, payload: { status: 'failed', summary: '工作建议生成失败' } })
    })
  }

  /** Fail batches left active by a Host restart. */
  recoverGenerations(): void {
    const rows = this.db.prepare('SELECT generation_id FROM athena_goal_suggestion_generations WHERE status = \'generating\'')
      .all() as { generation_id: string }[]
    for (const row of rows) this.failGeneration(row.generation_id, 'Host restarted before suggestion generation completed')
  }

  /** Revalidate the preview and apply a single user acceptance atomically, without starting work. */
  accept(input: AthenaGoalAcceptSuggestionRequest & { sessionId: SessionId }): AthenaGoalAcceptResult {
    return this.work.atomic(() => {
      const suggestion = this.suggestion(input.suggestionId)
      if (suggestion === undefined) throw new Error('athena-goal: unknown suggestion')
      const goal = this.require(suggestion.goal_id)
      if (suggestion.status === 'accepted' && suggestion.task_id !== null) {
        const task = this.work.task(suggestion.task_id)
        if (!task || task.goal_id !== goal.goal_id || !this.work.canDiscuss(input.sessionId, task)) throw new Error('athena-goal: accepted task is missing or detached')
        return {
          goal: this.value(goal), suggestion: this.suggestionValue(suggestion, goal.revision),
          task: this.work.detail(task), disposition: suggestion.disposition ?? 'linked',
        }
      }
      this.requireActive(goal)
      this.expectRevision(goal, input.expectedRevision)
      if (suggestion.goal_revision !== goal.revision) throw new Error('athena-goal: suggestion is stale; generate new suggestions')
      const generation = this.generation(suggestion.generation_id)
      if (!generation || this.work.mainFor(generation.session_id) !== this.work.mainFor(input.sessionId)
        || this.work.isDeletedChat(input.sessionId)) throw new Error('athena-goal: another session')
      if (input.forceCreate && input.linkTaskId !== undefined) throw new Error('athena-goal: conflicting choices')
      const decision = decideSuggestion(suggestion, goalCandidates(this.work, input.sessionId, goal.goal_id))
      if (input.decisionToken !== undefined && input.decisionToken !== decision.token) {
        throw new Error('athena-goal: work changed, review the suggestion again')
      }
      const automatic = !input.forceCreate && input.linkTaskId === undefined
      if (automatic && decision.kind === 'choose') throw new Error('athena-goal: clarify the target work first')
      const targetId = automatic ? decision.candidates[0]?.taskId : input.linkTaskId
      const at = now()
      let task: TaskRow
      let disposition: AthenaGoalAcceptResult['disposition']
      if (targetId !== undefined) {
        const existing = this.work.task(targetId)
        if (!existing || !eligibleWork(existing, goal.goal_id) || !this.work.canDiscuss(input.sessionId, existing)) {
          throw new Error('athena-goal: work is no longer available')
        }
        if (existing.goal_id === null) {
          this.work.updateTask(existing.task_id, { goal_id: goal.goal_id })
          this.work.append('goal.task_linked', { goalId: goal.goal_id, taskId: targetId, payload: { summary: '已关联一项工作' } })
        }
        disposition = 'linked'
        if (automatic && decision.kind === 'supplement') {
          const duplicate = this.work.requirements(targetId).some(r => normalizeWork(r.text) === normalizeWork(suggestion.objective))
          if (!duplicate) this.work.addRequirement(targetId, suggestion.objective, 'user')
          disposition = 'supplemented'
        }
        task = this.work.task(targetId)!
      } else {
        task = this.work.createTask({ title: suggestion.title, objective: suggestion.objective,
          complex: suggestion.complexity === 'complex', goalId: goal.goal_id, sessionId: input.sessionId, awaitingStart: true })
        disposition = 'created'
        this.work.append('goal.task_linked', { goalId: goal.goal_id, taskId: task.task_id, payload: { summary: '建议已创建工作并关联目标' } })
      }
      this.db.prepare(`UPDATE athena_goal_suggestions SET status = 'accepted', accepted_at = ?, task_id = ?, disposition = ?
        WHERE suggestion_id = ? AND status = 'proposed'`).run(at, task.task_id, disposition, suggestion.suggestion_id)
      this.db.prepare('UPDATE goals SET updated_at = ? WHERE goal_id = ?').run(at, goal.goal_id)
      this.work.append('goal.suggestion.accepted', { goalId: goal.goal_id, taskId: task.task_id, payload: { summary: '已接受一项工作建议' } })
      const resultGoal = this.require(goal.goal_id)
      const resultSuggestion = this.suggestion(suggestion.suggestion_id)!
      return {
        goal: this.value(resultGoal),
        suggestion: this.suggestionValue(resultSuggestion, resultGoal.revision),
        task: this.work.detail(this.work.task(task.task_id)!), disposition,
      }
    })
  }

  /** Build current goal DTO and task-status progress counts. @param row - goal row to project. @returns current goal fields and linked-work counts. */
  value(row: GoalRow): AthenaGoalValue {
    return this.project(row, this.counts(row.goal_id).get(row.goal_id))
  }

  /** Count the entire visible scope once, independently of the linked-work page size. */
  private counts(goalId?: string) {
    const counts = new Map<string, Counts>()
    const main = this.currentMain?.()
    if (this.currentMain && !main) return counts
    const rows = this.db.prepare(`SELECT t.goal_id, t.status, count(*) AS n FROM tasks t
      WHERE t.goal_id IS NOT NULL ${goalId !== undefined ? 'AND t.goal_id=?' : ''}
      ${main ? 'AND ' + personalWorkScope : ''} GROUP BY t.goal_id, t.status`)
      .all(...(goalId !== undefined ? [goalId] : []), ...(main ? [main, main] : [])) as unknown as
      { goal_id: string; status: AthenaTaskStatus; n: number }[]
    for (const row of rows) {
      const count = counts.get(row.goal_id) ?? emptyCounts()
      count.total += row.n
      if (needsOwner(row.status)) count.pending += row.n
      count.byStatus[row.status] = row.n
      counts.set(row.goal_id, count)
    }
    return counts
  }

  private project(row: GoalRow, counts = emptyCounts()): AthenaGoalValue {
    const confirmedCount = counts.byStatus.confirmed ?? 0
    return {
      goalId: row.goal_id, title: row.title,
      ...(row.expected_outcome === null ? {} : { expectedOutcome: row.expected_outcome }),
      ...(row.completion_condition === null ? {} : { completionCondition: row.completion_condition }),
      status: row.status, revision: row.revision, createdAt: row.created_at, updatedAt: row.updated_at,
      ...(row.achieved_at === null ? {} : { achievedAt: row.achieved_at }),
      ...(row.achieved_note === null ? {} : { achievedNote: row.achieved_note }),
      progress: { linkedTaskCount: counts.total, countsByStatus: counts.byStatus,
        pendingCount: row.status === 'achieved' ? 0 : counts.pending,
        summary: counts.total === 0 ? '尚未关联工作' : `已关联 ${String(counts.total)} 项工作${confirmedCount === 0 ? '' : `，${String(confirmedCount)} 项已确认完成`}` },
    }
  }

  private suggestion(suggestionId: string): SuggestionRow | undefined {
    return this.db.prepare('SELECT * FROM athena_goal_suggestions WHERE suggestion_id = ?').get(suggestionId) as SuggestionRow | undefined
  }

  private suggestionValue(row: SuggestionRow, goalRevision: number): AthenaGoalSuggestionValue {
    return {
      suggestionId: row.suggestion_id, goalId: row.goal_id, generationId: row.generation_id,
      goalRevision: row.goal_revision, complexity: row.complexity, title: row.title, objective: row.objective,
      ...(row.rationale === null ? {} : { rationale: row.rationale }),
      status: row.status === 'accepted' ? 'accepted' : row.goal_revision === goalRevision ? 'proposed' : 'stale',
      source: row.source, createdAt: row.created_at,
      ...(row.disposition && { disposition: row.disposition }),
      ...(row.accepted_at === null ? {} : { acceptedAt: row.accepted_at }),
      ...(row.task_id === null ? {} : { taskId: row.task_id }),
    }
  }

  private generationValue(row: GenerationRow): AthenaGoalSuggestionGenerationValue {
    return {
      generationId: row.generation_id, goalId: row.goal_id, goalRevision: row.goal_revision,
      sessionId: row.session_id as SessionId, requestId: row.request_id, status: row.status,
      startedAt: row.started_at, ...(row.completed_at === null ? {} : { completedAt: row.completed_at }),
      ...(row.error_summary === null ? {} : { errorSummary: row.error_summary }),
    }
  }

  private bumpLinkedTaskDetails(goalId: string): void {
    const tasks = this.db.prepare('SELECT task_id FROM tasks WHERE goal_id = ?').all(goalId) as { task_id: string }[]
    for (const task of tasks) this.work.bumpDetailRevision(task.task_id)
  }

  private require(goalId: string): GoalRow {
    const goal = this.get(goalId)
    if (goal === undefined) throw new Error('athena-goal: unknown goal')
    return goal
  }

  private requireActive(goal: GoalRow): void {
    if (goal.status !== 'active') throw new Error('athena-goal: achieved goals are read-only')
  }

  private expectRevision(goal: GoalRow, expectedRevision: number): void {
    if (goal.revision !== expectedRevision) throw new Error('athena-goal: goal revision conflict')
  }
}
