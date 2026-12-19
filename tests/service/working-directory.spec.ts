import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import { existsSync, mkdirSync, mkdtempSync, realpathSync, symlinkSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { GoalStore } from '../../service/goal/store.ts'
import { LibraryStore } from '../../service/library/store.ts'
import { AthenaWorkingDirectory, resolveWorkingDirectory, WORK_FILES_DIR } from '../../service/working-directory.ts'
import { openWorkDatabase } from '../../service/work/schema.ts'
import { WorkRuntime } from '../../adapters/dsh/host/work/runtime.ts'
import { WorkStore, type TaskRow } from '../../service/work/store.ts'

describe('Athena working directory', () => {
  let directory: string
  let db: DatabaseSync
  beforeEach(async () => {
    directory = realpathSync(mkdtempSync(join(tmpdir(), 'athena-wd-')))
    db = await openWorkDatabase(join(directory, 'work.sqlite'))
  })
  afterEach(async () => { db.close(); await rm(directory, { recursive: true, force: true }) })

  it('prefers the recorded location over the configured one and the default', () => {
    expect(resolveWorkingDirectory({ recorded: '/data/a', configured: '/configured', home: '/home/u' })).toBe('/data/a')
    expect(resolveWorkingDirectory({ recorded: undefined, configured: '/configured', home: '/home/u' })).toBe('/configured')
    expect(resolveWorkingDirectory({ recorded: undefined, configured: undefined, home: '/home/u' })).toBe('/home/u/Documents/Athena')
  })

  it('refuses a relative location', () => {
    expect(() => resolveWorkingDirectory({ recorded: 'relative', configured: undefined, home: '/home/u' })).toThrow(/absolute/)
    expect(() => resolveWorkingDirectory({ recorded: undefined, configured: 'relative', home: '/home/u' })).toThrow(/absolute/)
  })

  it('records the location on first start and reads it back', async () => {
    expect(LibraryStore.recordedManagedRoot(db)).toBeUndefined()
    const root = join(directory, 'Athena 演示')
    const library = new LibraryStore(db, new AthenaWorkingDirectory(root))
    await library.recordManagedRoot()
    expect(LibraryStore.recordedManagedRoot(db)).toBe(root)
    expect(realpathSync(root)).toBe(root)
  })

  it('exposes the work files folder under the root', () => {
    const wd = new AthenaWorkingDirectory('/data/a')
    expect(wd.workFilesRoot()).toBe('/data/a/03_工作文件')
    wd.moveTo('/data/b')
    expect(wd.root()).toBe('/data/b')
  })

  it('creates a missing working directory and returns its canonical path', async () => {
    const real = join(directory, 'real')
    mkdirSync(real)
    symlinkSync(real, join(directory, 'link'))
    expect(await new AthenaWorkingDirectory(join(directory, 'link')).ensure()).toBe(real)
    const missing = join(directory, 'nested', 'Athena')
    expect(await new AthenaWorkingDirectory(missing).ensure()).toBe(missing)
    expect(existsSync(missing)).toBe(true)
  })

  it('lists only the works whose folder may be in use', () => {
    const work = new WorkStore(db)
    const create = (title: string, status: TaskRow['status']): string => {
      const task = work.createTask({ title, objective: title, complex: false, sessionId: 'session-active' })
      work.updateTask(task.task_id, { status })
      return task.task_id
    }
    const running = create('running', 'running')
    const planning = create('planning', 'planning')
    const pending = create('plan pending', 'plan_pending')
    create('paused', 'paused')
    create('awaiting start', 'awaiting_start')
    create('confirmed', 'confirmed')
    expect(work.activeTaskIds().sort()).toEqual([running, planning, pending].sort())
  })

  it('runs an agent with no active work in the working directory and sends it back when the work ends', async () => {
    const root = join(directory, 'Athena')
    const placed: string[] = []
    const context = new Context()
    await context.plugin(SystemPrompt)
    context.provide('workingDirectory' as never, { set: async (_agent: Agent, cwd: string) => { placed.push(cwd) } } as never)
    const work = new WorkStore(db)
    const runtime = new WorkRuntime(context, work, new GoalStore(db, work), undefined, undefined, undefined, undefined,
      new AthenaWorkingDirectory(root))
    const dispose = runtime.install()
    try {
      const sessionId = 'session-idle' as SessionId
      const session = { id: sessionId, header: { origin: 'user', cwd: join(directory, 'source-repo') } } as never
      const agent = { session } as never
      let seq = 0
      const turn = async (text: string): Promise<void> => {
        seq += 1
        const human = createUserMessage({ source: { kind: 'user', rpcId: `request-${String(seq)}` }, content: [{ type: 'text', text }] })
        context.emit('session/event', session, { type: 'user/message', seq, data: { source: human.source } } as never)
        await context.waterfall('agent/pre-step',
          { agent, messages: [human], turn: seq, step: 0, signal: new AbortController().signal } as never,
          async () => ({ kind: 'enter' as const, messages: [human] }))
      }

      await turn('hello')
      expect(placed).toEqual([root])

      const task = work.createTask({ title: 'Quarterly report', objective: 'Draft it', complex: false, sessionId })
      const execution = work.startExecution({ taskId: task.task_id, sessionId })
      // A selected work can own this request. A new topic must remain unbound,
      // even if the same session still has a running execution.
      work.setFocus(task.task_id)
      await turn('start the report')
      const taskFolder = join(root, WORK_FILES_DIR, work.taskWorkspacePath(task.task_id) ?? '')
      expect(placed).toEqual([root, taskFolder])
      expect(existsSync(taskFolder)).toBe(true)

      work.upsertBinding({ sessionId, requestId: 'request-3', origin: 'human' })
      await turn('start another topic')
      expect(placed.at(-1)).toBe(root)
      expect(work.binding('request-3')?.task_id).toBeNull()
      work.setExecution(execution.execution_id, { status: 'confirmed' })
      work.updateTask(task.task_id, { status: 'confirmed' })
      await turn('thanks')
      expect(placed).toEqual([root, taskFolder, root, root])
    } finally { dispose() }
  })
})
