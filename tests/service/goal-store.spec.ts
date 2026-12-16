import { afterEach, describe, expect, it } from 'vitest'
import type { DatabaseSync } from 'node:sqlite'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { openWorkDatabase } from '../../service/work/schema.ts'
import { WorkStore } from '../../service/work/store.ts'
import { GoalStore } from '../../service/goal/store.ts'

const sessionId = 'athena-test-session' as SessionId

describe('Athena goal persistence', () => {
  let db: DatabaseSync | undefined
  afterEach(() => { db?.close(); db = undefined })

  it('keeps content revision separate from task links and rejects conflicting links', async () => {
    db = await openWorkDatabase(':memory:')
    const work = new WorkStore(db)
    const goals = new GoalStore(db, work)
    const goal = goals.create({ title: 'Improve onboarding', expectedOutcome: 'Faster setup', completionCondition: 'New users finish setup' })
    const task = work.createTask({ title: 'Interview users', objective: 'Find setup friction', complex: true, sessionId })
    const linked = goals.linkTask(goal.goalId, task.task_id, sessionId)
    expect(linked.goal.revision).toBe(goal.revision)
    expect(linked.goal.progress.summary).toBe('已关联 1 项工作')
    expect(work.task(task.task_id)?.goal_id).toBe(goal.goalId)
    work.updateTask(task.task_id, { status: 'confirmed' })
    expect(goals.value(goals.get(goal.goalId)!).progress.summary).toBe('已关联 1 项工作，1 项已确认完成')
    const other = goals.create({ title: 'Reduce support load' })
    expect(() => goals.linkTask(other.goalId, task.task_id, sessionId)).toThrow(/another goal/)
    expect(goals.update({ goalId: goal.goalId, expectedRevision: goal.revision, title: 'Better onboarding' }).revision).toBe(2)
    expect(() => goals.update({ goalId: goal.goalId, expectedRevision: goal.revision, title: 'Stale edit' })).toThrow(/revision conflict/)
  })

  it('persists one complete suggestion batch, projects stale proposals, and accepts idempotently without starting work', async () => {
    db = await openWorkDatabase(':memory:')
    const work = new WorkStore(db)
    const goals = new GoalStore(db, work)
    const goal = goals.create({ title: 'Improve onboarding' })
    const generation = goals.startGeneration(goal.goalId, sessionId, 'request-1')
    expect(generation.status).toBe('generating')
    expect(work.events(0).at(-1)?.type).toBe('goal.suggestion_generation.started')
    expect(goals.completeGeneration(generation.generationId, [
      { complexity: 'complex', title: 'Map setup friction', objective: 'Interview new users and identify repeated blockers.' },
      { complexity: 'simple', title: 'Clarify first-run copy', objective: 'Rewrite confusing setup instructions.' },
    ])).toEqual({ saved: true, count: 2 })
    expect(goals.completeGeneration(generation.generationId, [])).toEqual({ saved: false, count: 2 })
    expect(goals.suggestions(goal.goalId).suggestions.map(item => item.complexity).sort()).toEqual(['complex', 'simple'])
    const updated = goals.update({ goalId: goal.goalId, expectedRevision: goal.revision, expectedOutcome: 'Complete setup confidently' })
    const stale = goals.suggestions(goal.goalId).suggestions[0]!
    expect(stale.status).toBe('stale')
    expect(() => goals.accept({ suggestionId: stale.suggestionId, expectedRevision: updated.revision, sessionId })).toThrow(/stale/)

    const freshGeneration = goals.startGeneration(goal.goalId, sessionId, 'request-2')
    goals.completeGeneration(freshGeneration.generationId, [
      { complexity: 'complex', title: 'Run setup study', objective: 'Evaluate an improved setup flow with new users.' },
    ])
    const fresh = goals.suggestions(goal.goalId).suggestions.find(item => item.generationId === freshGeneration.generationId)!
    const first = goals.accept({ suggestionId: fresh.suggestionId, expectedRevision: updated.revision, sessionId })
    const retry = goals.accept({ suggestionId: fresh.suggestionId, expectedRevision: 1, sessionId })
    expect(first.disposition).toBe('created')
    expect(first.task).toMatchObject({ status: 'awaiting_start', group: 'needs_you', nextText: '等待你开始', complexity: 'complex', goalId: goal.goalId })
    expect(first.task.executions).toEqual([])
    expect(first.task.plans).toEqual([])
    expect(retry.task.taskId).toBe(first.task.taskId)
    expect(retry.disposition).toBe('created')
    expect(goals.get(goal.goalId)?.revision).toBe(updated.revision)
    expect(work.events(0).map(event => event.type)).toContain('goal.suggestion.accepted')
  })

  it('links an existing same-session task without changing its work state and keeps achieved goals read-only', async () => {
    db = await openWorkDatabase(':memory:')
    const work = new WorkStore(db)
    const goals = new GoalStore(db, work)
    const goal = goals.create({ title: 'Improve reliability' })
    const generation = goals.startGeneration(goal.goalId, sessionId, 'request-link')
    goals.completeGeneration(generation.generationId, [{ complexity: 'simple', title: 'Review incidents', objective: 'Summarize repeated incidents.' }])
    const existing = work.createTask({ title: 'Existing work', objective: 'Collect incident history', complex: true, sessionId })
    const result = goals.accept({ suggestionId: goals.suggestions(goal.goalId).suggestions[0]!.suggestionId,
      expectedRevision: goal.revision, linkTaskId: existing.task_id, sessionId })
    expect(result.disposition).toBe('linked')
    expect(result.task.taskId).toBe(existing.task_id)
    expect(result.task.status).toBe('planning')
    expect(work.task(existing.task_id)?.goal_id).toBe(goal.goalId)
    const achieved = goals.confirmAchieved(goal.goalId, goal.revision, 'Outcome reviewed')
    expect(achieved).toMatchObject({ status: 'achieved', revision: goal.revision + 1, achievedNote: 'Outcome reviewed' })
    expect(goals.confirmAchieved(goal.goalId, goal.revision)).toEqual(achieved)
    expect(() => goals.update({ goalId: goal.goalId, expectedRevision: achieved.revision, title: 'Reopened' })).toThrow(/read-only/)
  })

  it('fails incomplete batches on recovery and projects only safe goal activity summaries', async () => {
    db = await openWorkDatabase(':memory:')
    const work = new WorkStore(db)
    const goals = new GoalStore(db, work)
    const goal = goals.create({ title: 'Improve reliability' })
    const generation = goals.startGeneration(goal.goalId, sessionId, 'request-pending')
    goals.recoverGenerations()
    expect(goals.suggestions(goal.goalId).generations[0]).toMatchObject({ generationId: generation.generationId, status: 'failed' })
    const activity = work.activityPage('before', work.lastSeq + 1, 20, true).items
    expect(activity.some(item => item.goalId === goal.goalId && item.summary === '目标工作建议生成失败')).toBe(true)
    expect(activity.some(item => JSON.stringify(item).includes('request-pending'))).toBe(false)
  })
})
