import { existsSync, mkdtempSync, realpathSync } from 'node:fs'
import { rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import AthenaAppApi from '../../adapters/dsh/host/index.ts'
import { LibraryStore } from '../../service/library/store.ts'
import { WORK_FILES_DIR } from '../../service/working-directory.ts'
import { openWorkDatabase } from '../../service/work/schema.ts'
import { WorkStore } from '../../service/work/store.ts'

interface PointerRecord { sessionId: string; updatedAt: string }

describe('Athena app-api working directory at start', () => {
  let base: string
  let created: { cwd?: string }[]
  let pointer: Map<string, PointerRecord>
  let contexts: Context[]
  let live: Map<string, object>
  let repointed: { agent: object; path: string }[]
  let repointFails: boolean
  const readEvents = vi.fn()
  const stat = vi.fn()

  /** Mounts the plugin on a Context whose injected services are recording stubs; session creation is observable. */
  async function start(config: { workingDirectory?: string }): Promise<AthenaAppApi> {
    const ctx = new Context()
    contexts.push(ctx)
    const noop = (): (() => void) => () => undefined
    ctx.provide('typert' as never, {} as never)
    ctx.provide('systemPrompt' as never, { section: noop, getSectionOrder: () => 0 } as never)
    ctx.provide('userQuestions' as never, {} as never)
    ctx.provide('sessions' as never, { registerMessageProjection: noop } as never)
    ctx.provide('storageDomain' as never, {
      open: async () => ({
        close: async () => undefined,
        table: () => ({
          get: (key: string) => pointer.get(key),
          put: async (key: string, value: PointerRecord) => { pointer.set(key, value) },
        }),
      }),
    } as never)
    ctx.provide('sessionController' as never, {
      events: readEvents,
      create: async (request: { cwd?: string }) => { created.push(request); return { sessionId: `session-${String(created.length)}` } },
    } as never)
    ctx.provide('sessionPersistence' as never, { stat } as never)
    ctx.provide('tools' as never, { register: noop, guard: noop } as never)
    ctx.provide('athenaMemory' as never, {
      setEventSink: () => undefined, setToolProvenanceResolver: () => undefined, attachUserRequestSequence: () => undefined,
    } as never)
    ctx.provide('llm' as never, { listConfigurableProviders: () => [] } as never)
    ctx.provide('credentials' as never, {} as never)
    ctx.provide('settings' as never, { describe: () => [] } as never)
    ctx.provide('workingDirectory' as never, {
      set: async (agent: object, path: string) => {
        if (repointFails) throw new Error('agent was disposed')
        repointed.push({ agent, path })
      },
    } as never)
    ctx.provide('skills' as never, { register: noop } as never)
    ctx.provide('mcpManager' as never, { list: () => [], config: { servers: { get: () => ({}) } } } as never)
    ctx.provide('pluginManager' as never, { listBundles: async () => [] } as never)
    ctx.provide('agentPresets' as never, {} as never)
    ctx.provide('agents' as never, { get: (sessionId: string) => live.get(sessionId) } as never)
    await ctx.plugin(AthenaAppApi, config)
    return ctx.get('athenaAppApi') as AthenaAppApi
  }

  beforeEach(() => {
    base = realpathSync(mkdtempSync(join(tmpdir(), 'athena-boot-')))
    vi.stubEnv('DSH_HOME', join(base, 'dsh-home'))
    stat.mockReset()
    readEvents.mockReset()
    created = []
    pointer = new Map()
    contexts = []
    live = new Map()
    repointed = []
    repointFails = false
  })

  afterEach(async () => {
    for (const ctx of contexts) await ctx.fiber.dispose()
    vi.unstubAllEnvs()
    vi.restoreAllMocks()
    await rm(base, { recursive: true, force: true })
  })

  it('deletes a side chat through the host and lets an outdated quick panel refresh without reopening the transcript', async () => {
    const api = await start({ workingDirectory: join(base, 'work') })
    const main = await api.currentConversation({})
    stat.mockResolvedValue({})
    const id = 'f46ab2c1-90fd-433c-9737-ae5494f70419'
    const side = await api.currentConversation({ sideChatId: id })
    const db = await openWorkDatabase(join(base, 'dsh-home', 'storages', 'athena-work.sqlite'))
    let taskId: string
    try {
      const store = new WorkStore(db)
      store.nameSideChat(side.sessionId, '旁聊')
      taskId = store.createTask({ title: '报告', objective: '完成草稿', sessionId: side.sessionId, complex: false }).task_id
      const { execution_id } = store.startExecution({ taskId, sessionId: side.sessionId })
      store.finalizeResult(execution_id, { messageSeq: 8, report: { status: 'done', summary: '待验收' } })
    } finally { db.close() }
    expect(api.workToday().groups.needsYou).toHaveLength(1)
    const preview = await api.sideChatChange({ action: 'previewDelete', id })
    expect(preview.impact).toMatchObject({ pending: 1, reports: 1 })
    expect(await api.sideChatChange({ action: 'delete', id, revision: preview.impact!.revision })).toEqual({ changed: true })
    expect(api.workToday()).toMatchObject({ groups: { needsYou: [], active: [] }, unreadResultSeq: 0 })
    expect(await api.workConversationGet({ sessionId: side.sessionId })).toMatchObject({ tasks: [], results: [], bindings: [] })
    expect(api.taskGet({ taskId })).toMatchObject({ sourceDeleted: true, status: 'cancelled', results: [{ report: { summary: '待验收' } }] })
    await expect(api.currentConversation({ sideChatId: id })).rejects.toThrow()
    expect(await api.currentConversation({})).toEqual(main)
  })

  it('rotates a rejected legacy seed only once, even with concurrent opens and a stale resume id', async () => {
    const api = await start({ workingDirectory: join(base, 'work') })
    const { sessionId } = await api.currentConversation({})
    stat.mockResolvedValue({})
    readEvents.mockRejectedValueOnce(Object.assign(new Error('invalid seed', {
      cause: new Error('seed assistant/message at index 8 has invalid settlement fields'),
    }), { code: 'SESSION_QUERY_CORRUPT_SESSION' }))
    const open = () => api.currentConversation({ resumeSessionId: sessionId })
    expect(await Promise.all([open(), open()])).toEqual([{ sessionId: 'session-2' }, { sessionId: 'session-2' }])
    expect(created).toHaveLength(2)
    expect(readEvents).toHaveBeenCalledTimes(2)
  })

  it('keeps the main pointer on a transient failure or unrelated projection error', async () => {
    const api = await start({ workingDirectory: join(base, 'work') })
    const main = await api.currentConversation({})
    stat.mockResolvedValue({})
    for (const code of ['EIO', 'SESSION_QUERY_CORRUPT_SESSION']) {
      readEvents.mockRejectedValueOnce(Object.assign(new Error('read failed'), { code }))
      await expect(api.currentConversation({})).rejects.toThrow('read failed')
      expect(await api.currentConversation({})).toEqual(main)
    }
    expect(created).toHaveLength(1)
  })

  it('previews native bytes without Office and resolves the converter only when installed', async () => {
    const api = await start({ workingDirectory: join(base, 'preview') })
    const signal = new AbortController().signal
    const register = async (name: string, text: string) => {
      const sourcePath = join(base, name)
      await writeFile(sourcePath, text)
      const { file, version } = await api.libraryFilePickImport({ sourcePath })
      return { fileId: file.fileId, versionId: version.versionId }
    }
    const sheet = await register('data.csv', 'name,value')
    const original = await api.libraryPreviewRead(sheet, signal)
    expect(new TextDecoder().decode(original.data)).toBe('name,value')
    const doc = await register('test.docx', 'version-one')
    await expect(api.libraryPreviewRead(doc, signal)).rejects.toThrow('office conversion unavailable')
    const convert = vi.fn(async (request, upstream) => {
      const input = await request.source.read(upstream, request.source.bytes)
      expect(new TextDecoder().decode(input.bytes)).toBe('version-one')
      expect(input.version).toBe(request.source.version)
      return { pdf: Uint8Array.of(37, 80, 68, 70), missingFonts: ['Example'] }
    })
    contexts[0]!.provide('officeToPdf' as never, { convert } as never)
    await register('test.docx', 'version-two')
    expect(await api.libraryPreviewRead(doc, signal)).toEqual({ ...doc, data: Uint8Array.of(37, 80, 68, 70), missingFonts: ['Example'] })
    expect(convert).toHaveBeenCalledOnce()
  })

  it('reads an exact cached Word version without a Desktop runtime and never borrows it for a new version', async () => {
    const workingDirectory = join(base, 'cached')
    const api = await start({ workingDirectory })
    const db = await openWorkDatabase(join(base, 'dsh-home', 'storages', 'athena-work.sqlite'))
    try {
      const library = new LibraryStore(db, workingDirectory)
      const source = join(base, 'checklist.docx')
      await writeFile(source, 'first')
      const item = await library.importFile(source)
      const fileId = item.file.fileId
      const versionId = item.version.versionId
      await library.readDocument({ fileId, versionId }, {
        name: 'athena-office-pdf', version: '1',
        extract: async () => [{ kind: 'paragraph', text: 'Pinned text', location: { kind: 'docx-paragraph', paragraph: 0 } }],
      })
      const read = await api.libraryDocumentRead({ fileId, versionId })
      expect(read.blocks.map(block => block.text)).toEqual(['Pinned text'])
      await writeFile(source, 'second')
      const next = await library.importFile(source)
      const missing = await api.libraryDocumentRead({ fileId: next.file.fileId, versionId: next.version.versionId })
      expect(missing.readable).toBe(false)
      expect(missing.blocks).toEqual([])
      expect(missing.error?.message).toContain('runtime provider is unavailable')
    } finally { db.close() }
  })

  it('creates and records the configured location, then keeps work folders and new conversations in it', async () => {
    const workingDirectory = join(base, 'Athena 演示')
    const api = await start({ workingDirectory })
    expect(existsSync(workingDirectory)).toBe(true)
    const db = await openWorkDatabase(join(base, 'dsh-home', 'storages', 'athena-work.sqlite'))
    try {
      expect(LibraryStore.recordedManagedRoot(db)).toBe(workingDirectory)
      const task = new WorkStore(db).createTask({ title: 'Quarterly report', objective: 'Draft it', complex: false,
        sessionId: 'session-1' })
      expect(api.taskWorkspaceGet({ taskId: task.task_id }).displayPath).toBe(join(workingDirectory, WORK_FILES_DIR, task.task_id))
    } finally { db.close() }

    expect(await api.currentConversation({})).toEqual({ sessionId: 'session-1' })
    expect(created).toEqual([{ cwd: workingDirectory }])
  })

  it('keeps the recorded location when the config names another one', async () => {
    const recorded = join(base, 'recorded')
    await start({ workingDirectory: recorded })
    await contexts.pop()?.fiber.dispose()

    const other = join(base, 'other')
    const api = await start({ workingDirectory: other })
    expect(existsSync(other)).toBe(false)
    await api.currentConversation({})
    expect(created).toEqual([{ cwd: recorded }])
  })

  it('fails the plugin at load when the chosen location is relative, closing the work database it opened', async () => {
    const close = vi.spyOn(DatabaseSync.prototype, 'close')
    await expect(start({ workingDirectory: 'relative/Athena' })).rejects.toThrow(/absolute/)
    expect(close).toHaveBeenCalledTimes(1)
  })

  it('moves the working directory and points the live conversation at the new one', async () => {
    const api = await start({ workingDirectory: join(base, 'first') })
    await api.currentConversation({})
    const second = join(base, 'second 演示')
    const moved = await api.libraryManagedRootRelocate({ targetPath: second })
    expect(moved).toMatchObject({ root: second, oldRootRemoved: true })
    expect(moved.roots[0]).toMatchObject({ kind: 'managed', displayPath: second, status: 'online' })
    expect(existsSync(join(base, 'first'))).toBe(false)
    expect(repointed).toEqual([])

    const agent = {}
    live.set('session-1', agent)
    const third = join(base, 'third')
    expect((await api.libraryManagedRootRelocate({ targetPath: third })).root).toBe(third)
    expect(repointed).toEqual([{ agent, path: third }])
    await api.currentConversation({})
    expect(created.at(-1)).toEqual({ cwd: third })
  })

  it('keeps the new location after a restart, whatever the config names', async () => {
    const api = await start({ workingDirectory: join(base, 'first') })
    const target = join(base, 'second')
    await api.libraryManagedRootRelocate({ targetPath: target })
    await contexts.pop()?.fiber.dispose()

    const restarted = await start({ workingDirectory: join(base, 'configured') })
    await restarted.currentConversation({})
    expect(created.at(-1)).toEqual({ cwd: target })
    expect(existsSync(join(base, 'configured'))).toBe(false)
  })

  it('refuses to move while a work is active and changes nothing', async () => {
    const first = join(base, 'first')
    const api = await start({ workingDirectory: first })
    const db = await openWorkDatabase(join(base, 'dsh-home', 'storages', 'athena-work.sqlite'))
    let taskId: string
    try {
      taskId = new WorkStore(db)
        .createTask({ title: 'Quarterly report', objective: 'Draft it', complex: false, sessionId: 'session-1' }).task_id
    } finally { db.close() }
    await expect(api.libraryManagedRootRelocate({ targetPath: join(base, 'second') })).rejects.toMatchObject({
      code: 'athena-working-directory/busy', details: { taskIds: [taskId] },
    })
    expect(existsSync(join(base, 'second'))).toBe(false)
    expect(existsSync(first)).toBe(true)
  })

  it('refuses a location inside the data folder or the program folder', async () => {
    const api = await start({ workingDirectory: join(base, 'first') })
    const checkout = realpathSync(fileURLToPath(new URL('../../../../', import.meta.url)))
    for (const targetPath of [join(base, 'dsh-home', 'Athena'), join(checkout, 'athena-target')]) {
      await expect(api.libraryManagedRootRelocate({ targetPath })).rejects.toMatchObject({
        code: 'athena-working-directory/invalid-target', details: { path: targetPath, reason: 'program-directory' },
      })
      expect(existsSync(targetPath)).toBe(false)
    }
  })

  it('refuses to move a working directory that contains the data folder', async () => {
    // DSH_HOME is `<base>/dsh-home`, so a working directory at `base` contains it.
    const api = await start({ workingDirectory: base })
    const elsewhere = realpathSync(mkdtempSync(join(tmpdir(), 'athena-boot-target-')))
    try {
      const targetPath = join(elsewhere, 'Athena')
      await expect(api.libraryManagedRootRelocate({ targetPath })).rejects.toMatchObject({
        code: 'athena-working-directory/invalid-target', details: { path: base, reason: 'contains-program-directory' },
      })
      expect(existsSync(targetPath)).toBe(false)
      expect(existsSync(join(base, 'dsh-home', 'storages', 'athena-work.sqlite'))).toBe(true)
    } finally { await rm(elsewhere, { recursive: true, force: true }) }
  })

  it('reports a completed move when the live conversation cannot be pointed at it', async () => {
    const api = await start({ workingDirectory: join(base, 'first') })
    await api.currentConversation({})
    live.set('session-1', {})
    repointFails = true
    const target = join(base, 'second')
    expect(await api.libraryManagedRootRelocate({ targetPath: target })).toMatchObject({ root: target, oldRootRemoved: true })
    const warnings = contexts[0]!.logger.buffer.filter(message => message.type === 'warn').map(message => String(message.args[0]))
    expect(warnings).toEqual([expect.stringContaining('the move to ' + target + ' is complete')])
  })
})
