import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { LlmRuntime } from '@deepseek-ai/dsh-llm'
import type { ModelSelection } from '@deepseek-ai/dsh-agent'
import { ContextRuntime } from '../../service/work/context.ts'
import { GoalStore } from '../../service/goal/store.ts'
import { LibraryStore } from '../../service/library/store.ts'
import { openWorkDatabase, SCHEMA_VERSION } from '../../service/work/schema.ts'
import { WorkStore } from '../../service/work/store.ts'

describe('summary policy migration', () => {
  let directory: string | undefined

  afterEach(() => {
    if (directory !== undefined) rmSync(directory, { recursive: true, force: true })
  })

  it('opens an existing v25 chat tree, then preserves names, archive state and work over a restart', async () => {
    directory = mkdtempSync(join(tmpdir(), 'athena-personal-tree-'))
    const path = join(directory, 'work.sqlite')
    let db = await openWorkDatabase(path)
    try {
      const previous = new WorkStore(db)
      previous.addSideSession('main', 'side', 'old-side')
      previous.nameSideChat('old-side', '首次拜访')
      const task = previous.createTask({ title: '莲湖清单', objective: '回访', sessionId: 'old-side', complex: true })
      db.exec('DROP TABLE athena_side_state; DROP TABLE athena_plan_chats; UPDATE schema_meta SET version=25')
      db.close()
      db = await openWorkDatabase(path)
      const store = new WorkStore(db)
      expect(store.personalTasks('main')[0]?.task_id).toBe(task.task_id)
      store.changeSideChat('main', { id: 'side', action: 'rename', title: '莲湖跟进' })
      store.changeSideChat('main', { id: 'side', action: 'archive' })
      db.close()
      db = await openWorkDatabase(path)
      expect(new WorkStore(db).conversation('main').sideChats?.[0]).toMatchObject({
        id: 'side', title: '莲湖跟进', archived: true, tasks: [{ taskId: task.task_id }],
      })
    } finally { db.close() }
  })

  it('invalidates a v7 current summary once and regenerates it on the original task', async () => {
    directory = mkdtempSync(join(tmpdir(), 'athena-summary-migration-'))
    const databasePath = join(directory, 'work.sqlite')
    let db = await openWorkDatabase(databasePath)
    let store = new WorkStore(db)
    let goals = new GoalStore(db, store)
    let library = new LibraryStore(db, join(directory, 'managed'), store)
    const goal = goals.create({ title: 'Complete acceptance review', expectedOutcome: 'Approved record', completionCondition: 'All steps reviewed' })
    const task = store.createTask({ title: 'Review B4 recovery', objective: 'Record the recovery result', complex: true, goalId: goal.goalId, sessionId: 'session-summary-migration' })
    store.addRequirement(task.task_id, 'Keep the original execution evidence.', 'user')
    const plan = store.createPlan(task.task_id, 'Resume then record.', [{ stepId: 'resume', title: 'Resume the existing execution' }])
    store.approvePlan(plan.plan_id, plan.version)
    store.updateStep(plan.plan_id, plan.version, 'resume', 'in_progress')
    const current = store.task(task.task_id)!
    expect(store.setSummary(task.task_id, current.detail_revision, 'Old summary falsely describes next inputs.', '2026-11-12T00:00:00.000Z')).toBe(true)
    const oldDetailRevision = current.detail_revision
    db.prepare('UPDATE schema_meta SET version=7').run()
    db.close()

    db = await openWorkDatabase(databasePath)
    store = new WorkStore(db)
    goals = new GoalStore(db, store)
    library = new LibraryStore(db, join(directory, 'managed'), store)
    const migrated = store.task(task.task_id)!
    expect((db.prepare('SELECT version FROM schema_meta').get() as { version: number }).version).toBe(SCHEMA_VERSION)
    expect(migrated.summary_status).toBe('stale')
    expect(migrated.summary_text).toBe('Old summary falsely describes next inputs.')
    expect(migrated.detail_revision).toBe(oldDetailRevision)

    const generated = 'Fresh task facts after migration.'
    let capturedInput = ''
    const llm = {
      async prepareCall() {
        return {
          config: { provider: 'mock', model: 'mock' },
          async *stream(options: { messages: readonly { content: readonly { type: string; text?: string }[] }[] }) {
            capturedInput = options.messages[0]?.content.map(block => block.type === 'text' ? block.text ?? '' : '').join('') ?? ''
            yield { type: 'block-start', index: 0, blockType: 'text' }
            yield { type: 'text-delta', index: 0, text: generated }
            yield { type: 'block-end', index: 0, block: { type: 'text', text: generated } }
            yield { type: 'finish', reason: { kind: 'stop' } }
          },
        }
      },
    } as unknown as LlmRuntime
    const memory = { contextRows: () => [], availableRows: () => [], listPage: async () => ({ items: [] }), get: async () => ({}) }
    const runtime = new ContextRuntime(llm, store, goals, library, memory)
    const ensure = (runtime as unknown as { ensureOverview(taskId: string, route: Readonly<ModelSelection>, signal: AbortSignal): Promise<{ summaryText: string }> }).ensureOverview.bind(runtime)
    const result = await ensure(task.task_id, { provider: 'mock', model: 'mock' } as ModelSelection, new AbortController().signal)
    expect(capturedInput).toContain('Review B4 recovery')
    expect(capturedInput).toContain('Resume the existing execution')
    expect(capturedInput).not.toContain('Old summary falsely')
    expect(capturedInput).not.toContain('fileId')
    expect(capturedInput).not.toContain('memoryId')
    expect(result.summaryText).toBe(generated)
    expect(store.task(task.task_id)?.summary_status).toBe('current')
    expect(store.task(task.task_id)?.summary_source_revision).toBe(oldDetailRevision)

    db.close()
    db = await openWorkDatabase(databasePath)
    store = new WorkStore(db)
    expect(store.task(task.task_id)?.summary_status).toBe('current')
    expect(store.task(task.task_id)?.summary_text).toBe(generated)
    db.close()
  })
})
