import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { DatabaseSync } from 'node:sqlite'
import { Context } from '@deepseek-ai/cordis'
import type { Session } from '@deepseek-ai/dsh-session'
import type { AthenaMemoryGetRequest, AthenaMemoryRow } from '../../contracts/types.ts'
import { GoalStore } from '../../service/goal/store.ts'
import { openWorkDatabase } from '../../service/work/schema.ts'
import { WorkRuntime } from '../../adapters/dsh/host/work/runtime.ts'
import { WorkStore } from '../../service/work/store.ts'

interface RegisteredTool {
  readonly name: string
  execute(
    args: Record<string, unknown>,
    exec: { callId: string; agent: { session: { id: string; header: { cwd: string; origin: string } } } },
  ): Promise<unknown>
}

// The out-of-tree memory plugin is JavaScript. Describe the exercised surface here.
interface MemoryFixture {
  close(): void
  get(request: AthenaMemoryGetRequest): Promise<{ item: AthenaMemoryRow }>
  attachUserRequestSequence(sessionId: string, requestId: string, seq: number): void
  setToolProvenanceResolver(resolve: (sessionId: string) => ReturnType<WorkRuntime['memoryProvenance']>): void
}
const plugin = new URL('../../../../../../plugins/memory/', import.meta.url).href
const { createMemoryService }: { createMemoryService: (options: { backend: object; databasePath: string }) => MemoryFixture } =
  await import(plugin + 'service.js')
const { registerAthenaMemoryTools }: { registerAthenaMemoryTools:
  (ctx: { tools: { register: (tool: RegisteredTool) => void } }, memory: MemoryFixture) => void } =
  await import(plugin + 'tools.js')

describe('Athena memory tool provenance', () => {
  let db: DatabaseSync
  let directory: string
  let work: WorkStore
  let memory: ReturnType<typeof createMemoryService>
  let runtime: WorkRuntime
  let ctx: Context

  beforeEach(async () => {
    directory = mkdtempSync(join(tmpdir(), 'athena-memory-tool-'))
    db = await openWorkDatabase(':memory:')
    work = new WorkStore(db)
    const goals = new GoalStore(db, work)
    const rows = new Map<string, Record<string, unknown>>()
    const backend = {
      async save(request: Record<string, unknown>) {
        const id = String(request.id)
        const row = { id, content: String(request.content), status: 'active', keywords: [request.category], source_session: request.session_id,
          created_at: new Date().toISOString(), updated_at: new Date().toISOString(), revision: 1 }
        rows.set(id, row)
        return row
      },
      list(state: string) { return [...rows.values()].filter(row => row.status === state) },
      async updateWithRevision() { return false },
      async updateStatus() { return false },
      async permanentlyDelete(id: string) { rows.delete(id) },
    }
    memory = createMemoryService({ backend, databasePath: join(directory, 'memory.sqlite') })
    ctx = new Context()
    await ctx.plugin(SystemPrompt)
    runtime = new WorkRuntime(ctx, work, goals, () => false, undefined, undefined,
      (sessionId, requestId, userSeq) => { memory.attachUserRequestSequence(sessionId, requestId, userSeq) },
      join(directory, 'workspaces'))
    memory.setToolProvenanceResolver((sessionId: string) => runtime.memoryProvenance(sessionId))
  })

  afterEach(() => {
    memory?.close()
    db?.close()
    if (directory !== undefined) rmSync(directory, { recursive: true, force: true })
  })

  it('persists real tool call, current request/task binding, and a late user sequence', async () => {
    const task = work.createTask({ title: 'Prepare report', objective: 'Capture sources', complex: false, sessionId: 'session-tool' })
    const binding = work.upsertBinding({ requestId: 'real-user-request', sessionId: task.session_id, taskId: task.task_id, origin: 'human' })
    runtime.remember(binding)
    const tools = new Map<string, RegisteredTool>()
    registerAthenaMemoryTools({ tools: { register: (tool: RegisteredTool) => tools.set(tool.name, tool) } }, memory)
    const exec = { callId: 'real-tool-call', agent: { session: { id: task.session_id, header: { cwd: directory, origin: 'user' } } } }

    const proposed = await tools.get('athena_memory_suggest')!.execute({ category: 'preference', content: 'Lead reports with conclusions.' }, exec) as { memoryRequestId: string; sourceToolCallId: string }
    expect(proposed.sourceToolCallId).toBe('real-tool-call')
    expect(await memory.get({ memoryRequestId: proposed.memoryRequestId })).toMatchObject({ item: {
      sourceUserRequestId: 'real-user-request', sourceToolCallId: 'real-tool-call', sourceTaskId: task.task_id, sourceTaskTitle: task.title,
    } })

    const explicit = await tools.get('athena_memory_remember_explicit')!.execute({ category: 'habit', content: 'Keep the review weekly.' }, { ...exec, callId: 'explicit-tool-call' }) as { memoryId: string }
    expect(await memory.get({ memoryId: explicit.memoryId })).toMatchObject({ item: {
      saveOrigin: 'explicit', sourceUserRequestId: 'real-user-request', sourceToolCallId: 'explicit-tool-call', sourceTaskId: task.task_id,
    } })

    const session = { id: task.session_id, header: { cwd: directory, origin: 'user' } }
    const dispose = runtime.install()
    try {
      const event = { type: 'user/message', seq: 44, data: { source: { kind: 'user', rpcId: 'real-user-request' } } }
      ctx.emit('session/event', session as unknown as Session, event as never)
    } finally { dispose() }
    expect(await memory.get({ memoryRequestId: proposed.memoryRequestId })).toMatchObject({ item: { sourceUserSeq: 44 } })
  })
})
