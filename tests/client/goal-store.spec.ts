import { describe, expect, it, vi } from 'vitest'
import { SessionId } from '@deepseek-ai/dsh-session/types'
import type { RemoteResult, RemoteStreamHandle } from '@deepseek-ai/dsh-typert-protocol'
import type {
  AthenaGoalAcceptResult,
  AthenaGoalListValue,
  AthenaGoalSuggestionValue,
  AthenaGoalSuggestionsValue,
  AthenaGoalValue,
  AthenaTaskDetail,
  AthenaTaskQueryRequest,
  AthenaTaskQueryValue,
  AthenaTaskSummary,
  AthenaWorkEventType,
  AthenaWorkStreamFrame,
} from '@athena/contracts'
import { GoalStore, type GoalRemoteFace } from '../../client/state/goals.ts'

function ok<T>(value: T): RemoteResult<T> { return { ok: true, value } }

const goal: AthenaGoalValue = {
  goalId: 'goal-a', title: 'Ship the product', expectedOutcome: 'A working release',
  completionCondition: 'The release is verified', status: 'active', revision: 1,
  createdAt: '2026-11-11T00:00:00.000Z', updatedAt: '2026-11-11T00:00:00.000Z',
  progress: { linkedTaskCount: 0, countsByStatus: {}, summary: 'No linked work yet.' },
}

const suggestion: AthenaGoalSuggestionValue = {
  suggestionId: 'suggestion-a', goalId: goal.goalId, generationId: 'generation-a',
  goalRevision: 1, complexity: 'complex', title: 'Prepare launch checklist',
  objective: 'Prepare and verify the launch checklist.', status: 'proposed', source: 'model',
  createdAt: '2026-11-11T00:01:00.000Z',
}

function task(taskId: string, status: AthenaTaskSummary['status'] = 'awaiting_start'): AthenaTaskSummary {
  const needsYou = status === 'awaiting_start' || status === 'plan_pending' || status === 'awaiting_confirm'
  return {
    taskId, pinned: false, title: 'Prepare launch checklist', status, ...(needsYou ? { group: 'needs_you' as const } : {}),
    complexity: 'complex', goalId: goal.goalId, stepCounts: { total: 0, done: 0 }, resultCount: 0,
    nextText: status === 'awaiting_start' ? '等待你开始' : status === 'plan_pending' ? '等待确认计划' : '正在处理',
    detailRevision: 1, summaryText: '', summarySourceRevision: 1, summaryStatus: 'current',
    ...(status === 'plan_pending' ? { pendingKind: 'plan' as const } : {}),
    lastActivityAt: '2026-11-11T00:01:00.000Z', updatedAt: '2026-11-11T00:01:00.000Z',
  }
}

function detail(): AthenaTaskDetail {
  return { ...task('task-a'), objective: suggestion.objective, requirements: [], plans: [], executions: [], results: [], bindings: [] }
}

function eventStream(eventType: AthenaWorkEventType | null, onYield: () => void): RemoteStreamHandle<AthenaWorkStreamFrame, never> {
  return {
    async *[Symbol.asyncIterator]() {
      if (eventType === null) return
      onYield()
      yield { type: 'event', event: { seq: 1, type: eventType, at: '2026-11-11T00:02:00.000Z', goalId: goal.goalId, taskId: 'task-a', payload: {} } }
    },
    send: () => {}, end: () => {}, dispose: () => {},
  }
}

function remoteFace(eventType: AthenaWorkEventType | null = null) {
  let accepted = false
  let changedTaskStatus: AthenaTaskSummary['status'] | null = null
  const taskRequests: AthenaTaskQueryRequest[] = []
  const suggestionData = (): AthenaGoalSuggestionsValue => ({
    overview: { selection: 'initial', acceptedFiles: [] },
    suggestions: accepted ? [{ ...suggestion, status: 'accepted', taskId: 'task-a' }] : [suggestion],
    generations: [{ generationId: 'generation-a', goalId: goal.goalId, goalRevision: 1, sessionId: SessionId('session-a'), requestId: 'request-a', status: 'generating', startedAt: '2026-11-11T00:01:00.000Z' }],
  })
  const response: GoalRemoteFace = {
    goalList: vi.fn(async () => ok<AthenaGoalListValue>({ goals: [
      changedTaskStatus !== null ? {
        ...goal,
        progress: {
          linkedTaskCount: 1,
          countsByStatus: { [changedTaskStatus]: 1 },
          summary: changedTaskStatus === 'confirmed' ? 'One work item completed.' : 'One work item needs plan approval.',
        },
      } : goal,
    ] })),
    goalCreate: async () => ok(goal),
    goalUpdate: async () => ok(goal),
    goalDelete: async request => ok({ goalId: request.goalId }),
    goalUnlinkTask: async () => ok(goal),
    goalLinkTask: async () => { throw new Error('unexpected goalLinkTask') },
    goalConfirmAchieved: async () => ok(goal),
    goalSuggestWork: vi.fn(async () => ok({ generationId: 'generation-b', status: 'generating' as const })),
    goalSetMaterials: async () => ok({ selection: 'new' }),
    goalSuggestions: async () => ok(suggestionData()),
    goalAcceptSuggestion: vi.fn(async (): Promise<RemoteResult<AthenaGoalAcceptResult>> => {
      accepted = true
      return ok({ goal, suggestion: { ...suggestion, status: 'accepted', taskId: 'task-a' }, task: detail(), disposition: 'created' })
    }),
    taskQuery: async (request) => {
      taskRequests.push(request)
      if (request.scope === 'goal' && changedTaskStatus !== null) return ok<AthenaTaskQueryValue>({ items: [task('task-a', changedTaskStatus)] })
      const item = task('task-a')
      return ok<AthenaTaskQueryValue>({ items: request.scope === 'goal' && accepted ? [item] : [] })
    },
    workEvents: () => eventStream(eventType, () => {
      if (eventType === 'task.confirmed') changedTaskStatus = 'confirmed'
      if (eventType === 'plan.proposed' || eventType === 'plan.revised') changedTaskStatus = 'plan_pending'
    }),
  }
  return { response, taskRequests }
}

describe('Athena M2C goal state', () => {
  it('reads persisted generation state and accepts a suggestion without starting work', async () => {
    const { response, taskRequests } = remoteFace()
    const store = new GoalStore(response)
    await store.refresh()

    expect(store.getSnapshot().goals?.[0]?.progress.summary).toBe('No linked work yet.')
    expect(store.getSnapshot().generations[0]?.status).toBe('generating')
    expect(taskRequests.map(request => request.scope)).toEqual(['goal', 'goal-link'])

    const taskId = await store.accept({ suggestionId: suggestion.suggestionId, expectedRevision: goal.revision })

    expect(taskId).toBe('task-a')
    expect(response.goalAcceptSuggestion).toHaveBeenCalledWith({ suggestionId: suggestion.suggestionId, expectedRevision: 1 })
    expect(response.goalSuggestWork).not.toHaveBeenCalled()
    expect(store.getSnapshot().suggestions[0]?.status).toBe('accepted')
    expect(store.getSnapshot().linkedTasks[0]?.status).toBe('awaiting_start')
    store.dispose()
  })

  it.each([
    ['task.confirmed', 'confirmed', 'One work item completed.'],
    ['plan.proposed', 'plan_pending', 'One work item needs plan approval.'],
  ] as const)('refreshes goal progress after %s while the goal stays active', async (eventType, taskStatus, progressSummary) => {
    const { response, taskRequests } = remoteFace(eventType)
    const store = new GoalStore(response)
    store.start()
    await new Promise(resolve => setTimeout(resolve, 0))

    expect(response.goalList).toHaveBeenCalledTimes(2)
    expect(taskRequests.filter(request => request.scope === 'goal')).toHaveLength(2)
    expect(store.getSnapshot().goals?.[0]?.status).toBe('active')
    expect(store.getSnapshot().goals?.[0]?.progress.summary).toBe(progressSummary)
    expect(store.getSnapshot().linkedTasks[0]?.status).toBe(taskStatus)
    store.dispose()
  })

  it('discards a linked-task page that returns after selecting another goal', async () => {
    const { response } = remoteFace()
    let releasePreviousPage: ((value: RemoteResult<AthenaTaskQueryValue>) => void) | undefined
    response.taskQuery = async (request) => {
      if (request.scope !== 'goal') return ok({ items: [] })
      if (request.goalId === 'goal-a' && request.cursor === undefined) return ok({ items: [task('old-first')], nextCursor: 'old-cursor' })
      if (request.goalId === 'goal-a') return new Promise((resolve) => { releasePreviousPage = resolve })
      return ok({ items: [{ ...task('new-goal-task'), goalId: 'goal-b' }] })
    }
    const store = new GoalStore(response)
    await store.refresh()
    const oldPage = store.loadMoreLinkedTasks()
    await store.selectGoal('goal-b')
    releasePreviousPage?.(ok({ items: [task('stale-old-task')], nextCursor: undefined }))
    await oldPage

    expect(store.getSnapshot().selectedGoalId).toBe('goal-b')
    expect(store.getSnapshot().linkedTasks.map(item => item.taskId)).toEqual(['new-goal-task'])
    store.dispose()
  })
})

it.each(['tasks', 'suggestions'])('keeps the other goal section readable when %s rejects at the transport', async failed => {
  const { response } = remoteFace()
  const offline = async (): Promise<never> => { throw new Error('private transport details') }
  response.taskQuery = failed === 'tasks' ? offline : async () => ok({ items: [task('available')] })
  if (failed === 'suggestions') response.goalSuggestions = offline
  const store = new GoalStore(response)
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
  try {
    await store.refresh()
    const state = store.getSnapshot()
    expect(state).toMatchObject({ loading: false, error: true })
    if (failed === 'tasks') expect(state.overview?.selection).toBe('initial')
    else expect(state.linkedTasks.map(item => item.taskId)).toEqual(['available'])
    expect(JSON.stringify(warn.mock.calls)).not.toContain('private transport details')
  } finally { warn.mockRestore(); store.dispose() }
})

it('keeps the visible linked pages after a refresh, ignores a cursor loop and retries from the first page', async () => {
  const { response } = remoteFace()
  const pages: (string | undefined)[] = []
  let loop = false
  let replaced = false
  response.taskQuery = async request => {
    if (request.scope !== 'goal') return ok({ items: [] })
    pages.push(request.cursor)
    if (!request.cursor) return ok({ items: [task(replaced ? 'new' : 'first')], nextCursor: 'after-first' })
    return ok({ items: [task('second')], ...(loop ? { nextCursor: 'after-first' } : {}) })
  }
  const store = new GoalStore(response)
  const ids = () => store.getSnapshot().linkedTasks.map(item => item.taskId)
  await store.refresh()
  await store.loadMoreLinkedTasks()
  expect(ids()).toEqual(['first', 'second'])
  loop = true
  replaced = true
  await store.refresh()
  expect(store.getSnapshot().error).toBe(true)
  expect(ids()).toEqual(['first', 'second'])
  loop = false
  await store.refresh()
  expect(store.getSnapshot().error).toBe(false)
  expect(ids()).toEqual(['new', 'second'])
  expect(pages).toEqual([undefined, 'after-first', undefined, 'after-first', undefined, 'after-first'])
  store.dispose()
})

it('does not append old link candidates to a new goal', async () => {
  const { response } = remoteFace()
  let release!: (value: RemoteResult<AthenaTaskQueryValue>) => void
  response.taskQuery = async request => {
    if (request.scope !== 'goal-link') return ok({ items: [] })
    if (request.cursor) return new Promise(resolve => { release = resolve })
    return ok({ items: [task(request.goalId!)], nextCursor: 'next' })
  }
  const store = new GoalStore(response)
  await store.selectGoal('goal-a')
  const previous = store.loadTaskChoices(true)
  await store.selectGoal('goal-b')
  release(ok({ items: [task('late')] }))
  await previous
  expect(store.getSnapshot().taskChoices.map(item => item.taskId)).toEqual(['goal-b'])
  store.dispose()
})

it('ignores a material save result after switching goals and rejects stale editor submissions', async () => {
  const { response } = remoteFace()
  let release!: () => void
  const write = vi.fn<typeof response.goalSetMaterials>(() => new Promise(resolve => {
    release = () => resolve(ok({ selection: 'updated' }))
  }))
  response.goalSetMaterials = write
  const store = new GoalStore(response)
  await store.selectGoal('goal-a')
  const request = { goalId: 'goal-a', expectedSelection: 'initial', files: [] }
  const saving = store.saveMaterials(request)
  await store.selectGoal('goal-b')
  release()
  expect(await saving).toBe(false)
  expect(await store.saveMaterials(request)).toBe(false)
  expect(write).toHaveBeenCalledOnce()
  expect(store.getSnapshot().selectedGoalId).toBe('goal-b')
  store.dispose()
})

it('does not query the new candidate scope on an older host', async () => {
  const { response, taskRequests } = remoteFace()
  response.goalSuggestions = async () => ok({ suggestions: [], generations: [] })
  const store = new GoalStore(response)
  await store.refresh()
  expect(taskRequests.map(request => request.scope)).toEqual(['goal'])
  expect(store.getSnapshot().overview).toBeUndefined()
  expect(store.getSnapshot().taskChoices).toEqual([])
  store.dispose()
})

it('selects the next active goal and clears the old selection and analysis after the last deletion', async () => {
  const { response } = remoteFace()
  const store = new GoalStore(response)
  await store.refresh()
  const next = { ...goal, goalId: 'other' }
  response.goalList = async () => ok({ goals: [next] })
  const request = { goalId: goal.goalId, expectedRevision: 1, expectedLinkedTaskCount: 0 }
  expect(await store.deleteGoal(request)).toBe(true)
  expect(store.getSnapshot().selectedGoalId).toBe('other')
  expect(await store.deleteGoal(request)).toBe(false)
  response.goalList = async () => ok({ goals: [] })
  expect(await store.deleteGoal({ ...request, goalId: 'other' })).toBe(true)
  expect(store.getSnapshot()).toMatchObject({ goals: [], selectedGoalId: null, linkedTasks: [], suggestions: [], generations: [],
    overview: undefined, materials: [], taskChoices: [], loading: false, busy: false })
})
