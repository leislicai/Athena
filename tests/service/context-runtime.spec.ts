import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createHash } from 'node:crypto'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { DatabaseSync } from 'node:sqlite'
import { createUserMessage, type LlmRuntime } from '@deepseek-ai/dsh-llm'
import { GoalStore } from '../../service/goal/store.ts'
import { LibraryStore } from '../../service/library/store.ts'
import { ContextRuntime } from '../../service/work/context.ts'
import type { AthenaMemoryRow } from '../../contracts/types.ts'
import { openWorkDatabase } from '../../service/work/schema.ts'
import { WorkStore, type TaskRow } from '../../service/work/store.ts'

describe('Athena execution and request context snapshots', () => {
  let db: DatabaseSync
  let directory: string
  let work: WorkStore
  let library: LibraryStore
  let goals: GoalStore
  let context: ContextRuntime
  let markCalls: number
  let automaticMemories: AthenaMemoryRow[]

  beforeEach(async () => {
    directory = mkdtempSync(join(tmpdir(), 'athena-context-runtime-'))
    db = await openWorkDatabase(':memory:')
    work = new WorkStore(db)
    library = new LibraryStore(db, join(directory, 'managed'), work)
    goals = new GoalStore(db, work)
    const memoryRow = { memoryId: 'memory-a', category: 'preference', content: 'Prefer concise reports.', state: 'active', saveOrigin: 'explicit', sourceSessionId: 'session-context', createdAt: '2026-11-12T00:00:00.000Z', updatedAt: '2026-11-12T00:00:00.000Z', revision: 2 } as const
    const unselectedMemory = { ...memoryRow, memoryId: 'memory-b', content: 'Keep project notes.' } as const
    markCalls = 0
    automaticMemories = [memoryRow]
    const memory = { contextRows: () => automaticMemories, availableRows: () => [...automaticMemories, unselectedMemory], markContextRows: () => { markCalls += 1 }, listPage: async () => ({ items: [] }), get: async () => ({}) }
    const llm = { prepareCall: async () => { throw new Error('unexpected summary generation in this test') } } as unknown as LlmRuntime
    context = new ContextRuntime(llm, work, goals, library, memory)
  })

  afterEach(() => {
    db?.close()
    if (directory !== undefined) rmSync(directory, { recursive: true, force: true })
  })

  it('keeps a transactionally frozen execution baseline and records each model request series with its own effective facts', async () => {
    const goal = goals.create({ title: 'Ship a reliable report', expectedOutcome: 'Readers can use it', completionCondition: 'The sample passes review' })
    const task = work.createTask({ title: 'Prepare report', objective: 'Summarize the source', complex: true, goalId: goal.goalId, sessionId: 'session-context' })
    work.addRequirement(task.task_id, 'Include the latest figures.', 'user')
    const plan = work.createPlan(task.task_id, 'Review then write.', [{ title: 'Review source', stepId: 'review' }])
    work.approvePlan(plan.plan_id, plan.version)
    work.updateStep(plan.plan_id, plan.version, 'review', 'completed', 'Checked figures.')

    const source = join(directory, 'source.md')
    writeFileSync(source, 'source version one')
    const file = await library.importFile(source)
    library.setSelection(task.task_id, [{ fileId: file.file.fileId, versionId: file.version.versionId, purpose: 'source' }], 0)
    const taskAfterSetup = work.task(task.task_id)!
    expect(work.setSummary(task.task_id, taskAfterSetup.detail_revision, 'Current progress summary.', '2026-11-12T00:00:00.000Z')).toBe(true)

    const execution = await context.createExecution({ taskId: task.task_id, sessionId: task.session_id, planId: plan.plan_id, planVersion: plan.version })
    const baseline = work.executionBaseline(execution.execution_id)!
    expect(baseline.effective).toMatchObject({ title: 'Prepare report', objective: 'Summarize the source',
      goal: { goalId: goal.goalId, title: goal.title, expectedOutcome: goal.expectedOutcome, completionCondition: goal.completionCondition },
      requirements: [{ text: 'Include the latest figures.', status: 'open' }],
      plan: { planId: plan.plan_id, version: plan.version, steps: [{ stepId: 'review', status: 'completed' }] },
      summaryText: 'Current progress summary.' })
    expect(baseline.memories).toEqual([expect.objectContaining({ memoryId: 'memory-a', revision: 2 })])
    expect(baseline.files).toEqual([expect.objectContaining({ fileId: file.file.fileId, versionId: file.version.versionId, content: 'source version one' })])

    writeFileSync(source, 'source version two')
    const nextFileVersion = await library.importFile(source)
    library.setSelection(task.task_id, [{ fileId: nextFileVersion.file.fileId, versionId: nextFileVersion.version.versionId, purpose: 'updated source' }], 1)
    expect(work.executionBaseline(execution.execution_id)?.files[0]?.content).toBe('source version one')

    const latestTask = work.task(task.task_id)!
    expect(work.setSummary(task.task_id, latestTask.detail_revision, 'Updated progress summary.', '2026-11-12T00:01:00.000Z')).toBe(true)
    const binding = work.upsertBinding({ requestId: 'request-context', sessionId: task.session_id, taskId: task.task_id,
      executionId: execution.execution_id, origin: 'human' })
    const initial = { kind: 'enter' as const, messages: [createUserMessage({ source: { kind: 'user', rpcId: 'request-context' }, content: [{ type: 'text', text: 'Continue.' }] })] }
    const first = await context.augmentContext(binding, initial, { modelSelection: { provider: 'test', model: 'test' } as never,
      signal: new AbortController().signal, turn: 1, step: 0 })
    const second = await context.augmentContext(binding, first, { modelSelection: { provider: 'test', model: 'test' } as never,
      signal: new AbortController().signal, turn: 1, step: 1 })
    const laterBinding = work.upsertBinding({ requestId: 'request-context-later', sessionId: task.session_id, taskId: task.task_id,
      executionId: execution.execution_id, origin: 'human' })
    await context.augmentContext(laterBinding, { kind: 'enter', messages: [createUserMessage({ source: { kind: 'user', rpcId: 'request-context-later' },
      content: [{ type: 'text', text: 'A later request.' }] })] }, { modelSelection: { provider: 'test', model: 'test' } as never,
      signal: new AbortController().signal, turn: 2, step: 0 })
    const snapshots = work.contextSnapshotsForRequest('request-context')
    expect(snapshots.map(snapshot => snapshot.requestSeries)).toEqual([1, 2])
    expect(snapshots[0]?.files[0]?.content).toBe('source version one')
    expect(snapshots[1]?.summaryText).toBe('Updated progress summary.')
    expect(snapshots[1]?.effective).toMatchObject({ requirements: [{ text: 'Include the latest figures.' }], plan: { steps: [{ stepId: 'review', status: 'completed' }] } })
    expect(snapshots[1]?.contextText).toContain(snapshots[1]?.effective.summaryText)
    if (second.kind !== 'enter') throw new Error('Context rejected a valid follow-up')
    const contextMessages = second.messages.filter(message => message.source?.kind === 'plugin:athena-context')
    expect(contextMessages).toHaveLength(1)
    expect(contextMessages[0]?.content[0]).toMatchObject({ type: 'text', text: expect.stringContaining('Updated progress summary.') })
    expect(contextMessages[0]?.content[0]).not.toMatchObject({ type: 'text', text: expect.stringContaining('Current progress summary.') })
    const executionSnapshots = context.executionSnapshots(execution.execution_id).requests
    expect(executionSnapshots.map(snapshot => snapshot.requestId)).toEqual(['request-context', 'request-context', 'request-context-later'])
    expect(executionSnapshots.map(snapshot => snapshot.requestSeries)).toEqual([1, 2, 1])
  })

  it('supplies active preferences and habits to ordinary chat and refreshes them during existing work', async () => {
    const original = automaticMemories[0]!
    const task = work.createTask({ title: '整理客户汇报', objective: '形成纪要', complex: false, sessionId: 'session-context' })
    expect(work.setSummary(task.task_id, task.detail_revision, '已收集资料', '2026-11-12T00:00:00.000Z')).toBe(true)
    const execution = await context.createExecution({ taskId: task.task_id, sessionId: task.session_id })
    automaticMemories = [
      { ...original, revision: 3, content: '汇报第一句写结论。' },
      { ...original, memoryId: 'habit-a', category: 'habit', content: '写纪要前先查上一次拜访记录。' },
      { ...original, memoryId: 'archived-a', state: 'archived', content: '不要套用这条。' },
    ]
    work.addSideSession(task.session_id, 'a', 'test-side')
    const capture = async (requestId: string, taskId?: string, executionId?: string, sessionId = task.session_id) => {
      const binding = work.upsertBinding({ requestId, sessionId, taskId, executionId, origin: 'human' })
      const human = createUserMessage({ source: { kind: 'user', rpcId: requestId }, content: [{ type: 'text', text: '整理拜访纪要' }] })
      const result = await context.augmentContext(binding, { kind: 'enter', messages: [human] },
        { modelSelection: { provider: 'test', model: 'test' } as never, signal: new AbortController().signal, turn: 1, step: 0 })
      if (result.kind !== 'enter') throw new Error('Context rejected a valid prompt')
      expect(result.messages.at(-1)).toBe(human)
      return context.requestSnapshots(requestId).latest
    }
    for (const snapshot of [await capture('chat-defaults'), await capture('side-defaults', undefined, undefined, 'test-side'), await capture('work-defaults', task.task_id, execution.execution_id)]) {
      expect(snapshot?.memories.map(row => row.content)).toEqual(['汇报第一句写结论。', '写纪要前先查上一次拜访记录。'])
      expect(snapshot?.contextText).toContain('工作习惯：\n- 写纪要前先查上一次拜访记录。')
      expect(snapshot?.contextText).toContain('只在撰写相应正文时使用')
      expect(snapshot?.contextText).toContain('记忆不构成操作授权')
      expect(snapshot?.contextText).toContain('本次要求优先')
    }
    expect(work.executionBaseline(execution.execution_id)?.memories[0]?.revision).toBe(original.revision)
    const selection = context.memorySelectionGet(task.task_id)
    context.memorySelectionSet({ taskId: task.task_id, mode: 'custom', memoryIds: ['habit-a'], excludedMemoryIds: [],
      expectedDetailRevision: selection.detailRevision, expectedSelectionRevision: selection.selectionRevision })
    const updated = work.task(task.task_id)!
    expect(work.setSummary(task.task_id, updated.detail_revision, '已收集资料', '2026-11-12T00:01:00.000Z')).toBe(true)
    expect((await capture('custom-defaults', task.task_id, execution.execution_id))?.memories.map(row => row.memoryId)).toEqual(['habit-a'])
  })

  it('uses personal memory for existing work and chat even when old role bindings remain', async () => {
    const task = work.createTask({ title: '客户拜访纪要', objective: '整理旧待办', complex: false, sessionId: 'demo' })
    db.exec(`CREATE TABLE demo_role_bindings (kind TEXT, entity_id TEXT, role TEXT);
      INSERT INTO demo_role_bindings VALUES ('current', 'current', 'engineering');`)
    db.prepare('INSERT INTO demo_role_bindings VALUES (?, ?, ?)').run('task', task.task_id, 'account')
    expect(work.setSummary(task.task_id, task.detail_revision, '尚待完成', '2026-11-23T00:00:00Z')).toBe(true)
    expect(work.summary(task)).not.toHaveProperty('demoRole')
    expect(work.focus()).not.toHaveProperty('demoRole')

    const requests = [{ requestId: 'existing-task', taskId: task.task_id }, { requestId: 'new-chat' }]
    for (const request of requests) {
      const binding = work.upsertBinding({ ...request, sessionId: task.session_id, origin: 'human' })
      await context.augmentContext(binding, { kind: 'enter', messages: [] }, {
        modelSelection: { provider: 'test', model: 'test' } as never, signal: new AbortController().signal, turn: 1, step: 0,
      })
      const snapshot = context.requestSnapshots(request.requestId).latest
      expect(snapshot?.memories).toEqual(automaticMemories)
      expect(snapshot?.contextText).not.toContain('演示角色')
    }
  })

  it('rejects summary compare-and-set when task details changed during generation', async () => {
    const task = work.createTask({ title: 'Before edit', objective: 'Draft', complex: false, sessionId: 'session-cas' })
    const expectedRevision = task.detail_revision
    work.updateTask(task.task_id, { title: 'After edit' })
    expect(work.setSummary(task.task_id, expectedRevision, 'Stale summary.', '2026-11-12T00:00:00.000Z')).toBe(false)
    expect(work.task(task.task_id)?.summary_text).toBe('')
    expect(work.task(task.task_id)?.summary_status).toBe('stale')
  })

  it('uses the bounded concise summary request and never saves max-token output as current', async () => {
    const task = work.createTask({ title: 'Review the release', objective: 'Summarize current progress', complex: true, sessionId: 'session-summary-cap' })
    let preparedRequest: { maxTokens?: number } | undefined
    let systemPrompt = ''
    const llm = {
      async prepareCall(request: { maxTokens?: number }) {
        preparedRequest = request
        return {
          config: { provider: 'test', model: 'test' },
          async *stream(options: { system: string }) {
            systemPrompt = options.system
            yield { type: 'block-start', index: 0, blockType: 'text' }
            yield { type: 'text-delta', index: 0, text: '部分摘要' }
            yield { type: 'block-end', index: 0, block: { type: 'text', text: '部分摘要' } }
            yield { type: 'finish', reason: { kind: 'max-tokens' } }
          },
        }
      },
    } as unknown as LlmRuntime
    const memory = { contextRows: () => [], availableRows: () => [], listPage: async () => ({ items: [] }), get: async () => ({}) }
    const runtime = new ContextRuntime(llm, work, goals, library, memory)
    const ensure = (runtime as unknown as {
      ensureOverview(taskId: string, route: Readonly<import('@deepseek-ai/dsh-agent').ModelSelection>, signal: AbortSignal): Promise<unknown>
    }).ensureOverview.bind(runtime)

    await expect(ensure(task.task_id, { provider: 'test', model: 'test' } as never, new AbortController().signal))
      .rejects.toThrow('athena-context: summary finish max-tokens is not accepted')
    expect(preparedRequest?.maxTokens).toBe(4096)
    expect(systemPrompt).toContain('最多用2句、约120个中文字')
    expect(systemPrompt).toContain('提炼目前进展和下一重点，不逐项复述要求或计划步骤')
    expect(work.task(task.task_id)).toMatchObject({ summary_status: 'unavailable', summary_source_revision: 0, summary_text: '' })
    expect(work.task(task.task_id)?.summary_status).not.toBe('current')
  })

  it('carries exact Office extraction and block citations through frozen and request snapshots', async () => {
    library.setDocumentParserProvider(async () => ({ name: 'fixture-office', version: '7', extract: async () => [
      { kind: 'paragraph', text: 'Approved value: 42', location: { kind: 'docx-paragraph', paragraph: 3 } },
    ] }))
    const source = join(directory, 'source.docx')
    writeFileSync(source, Buffer.from('immutable Office fixture'))
    const imported = await library.importFile(source)
    const extracted = await library.readDocument({ fileId: imported.file.fileId, versionId: imported.version.versionId }, await library.documentParser())
    if (!extracted.extractionId) throw new Error('Missing document extraction')
    const block = extracted.blocks[0]!
    const task = work.createTask({ title: 'Use Office source', objective: 'Keep provenance', complex: false, sessionId: 'session-office' })
    library.setSelection(task.task_id, [{ fileId: imported.file.fileId, versionId: imported.version.versionId, purpose: 'source',
      sourceExtractionId: extracted.extractionId, blockIds: [block.blockId], location: block.location,
      excerpt: block.text, excerptSha256: createHash('sha256').update(block.text).digest('hex') }])
    expect(work.setSummary(task.task_id, work.task(task.task_id)!.detail_revision, 'Use the fixed source.', '2026-11-12T00:00:00.000Z')).toBe(true)
    const execution = await context.createExecution({ taskId: task.task_id, sessionId: task.session_id })
    const baseline = work.executionBaseline(execution.execution_id)!
    expect(baseline.files[0]).toMatchObject({ sourceExtractionId: extracted.extractionId, blockIds: [block.blockId], locations: [block.location], excerptSha256: expect.any(String) })
    const binding = work.upsertBinding({ requestId: 'request-office', sessionId: task.session_id, taskId: task.task_id,
      executionId: execution.execution_id, origin: 'human' })
    await context.augmentContext(binding, { kind: 'enter', messages: [createUserMessage({ source: { kind: 'user', rpcId: 'request-office' },
      content: [{ type: 'text', text: 'Continue.' }] })] }, { modelSelection: { provider: 'test', model: 'test' } as never,
      signal: new AbortController().signal, turn: 1, step: 0 })
    const snapshot = work.contextSnapshotsForRequest('request-office')[0]!
    expect(snapshot.files[0]).toMatchObject({ sourceExtractionId: extracted.extractionId, blockIds: [block.blockId], locations: [block.location],
      excerpt: block.text, excerptSha256: expect.any(String), content: block.text })
  })

  it('preserves original binaries for whole documents and narrows explicit blocks on disk', async () => {
    library.setDocumentParserProvider(async () => ({ name:'parser',version:'1',extract:async()=>[
      {kind:'paragraph',text:'only here',location:{kind:'docx-paragraph',paragraph:1}},
      {kind:'paragraph',text:'private paragraph',location:{kind:'docx-paragraph',paragraph:2}},
    ] }))
    const path=join(directory,'whole.docx')
    const binary=Buffer.from([0,1,255,128,3])
    writeFileSync(path,binary)
    const {file,version}=await library.importFile(path)
    const ref={fileId:file.fileId,versionId:version.versionId,purpose:'selection'}
    const input=async (selection:typeof ref)=>{
      const task=work.createTask({title:'t',objective:'read',complex:false,sessionId:'s'})
      library.setSelection(task.task_id,[selection])
      const execution=await context.createExecution({taskId:task.task_id,sessionId:'s'})
      return library.executionInputs(execution.execution_id).items[0]!
    }
    const whole=await input(ref)
    expect(whole.sourceExtractionId).toBeTruthy()
    expect(whole.blockIds).toBeUndefined()
    const target=await library.copyInput(whole,join(directory,'a'))
    expect(target.endsWith('.docx')).toBe(true)
    expect(readFileSync(target)).toEqual(binary)
    const doc=await library.readDocument(ref,await library.documentParser())
    const cited={...ref,sourceExtractionId:doc.extractionId!,blockIds:[doc.blocks[0]!.blockId]}
    const partial=await input(cited)
    expect(partial).toMatchObject(cited)
    library.setDocumentParserProvider(async()=>({name:'parser',version:'2',extract:async()=>{throw Error('unexpected parse')}}))
    const copy=await library.copyInput(partial,join(directory,'b'))
    expect(readFileSync(copy,'utf8')).toContain('only here')
    expect(readFileSync(copy,'utf8')).not.toContain('private paragraph')
    await expect(library.copyInput({...partial,sha256:'bad'},directory)).rejects.toThrow(/manifest/)
  })

  it('builds overviews from task facts only, excluding actual and next file or memory selections', async () => {
    const goal = goals.create({ title: 'Finish acceptance notes', expectedOutcome: 'Clear acceptance record', completionCondition: 'Review completed' })
    const task = work.createTask({ title: 'Clarify acceptance examples', objective: 'Keep the record readable', complex: true, goalId: goal.goalId, sessionId: 'session-summary-input' })
    work.addRequirement(task.task_id, 'Keep each result tied to an observed step.', 'user')
    const plan = work.createPlan(task.task_id, 'Review examples then revise.', [{ stepId: 'review', title: 'Review the examples' }])
    work.approvePlan(plan.plan_id, plan.version)
    work.updateStep(plan.plan_id, plan.version, 'review', 'completed', 'Reviewed the sample cases.')
    const source = join(directory, 'next-guide.md')
    writeFileSync(source, 'Not current task summary input')
    const file = await library.importFile(source)
    library.setSelection(task.task_id, [{ fileId: file.file.fileId, versionId: file.version.versionId, purpose: 'next reference' }], 0)

    const current = work.task(task.task_id)!
    const build = (context as unknown as { summaryInput(task: TaskRow): string }).summaryInput(current)
    const input = JSON.parse(build) as Record<string, unknown>
    expect(input).toMatchObject({
      task: { title: 'Clarify acceptance examples', objective: 'Keep the record readable' },
      goal: { title: 'Finish acceptance notes' },
      requirements: [{ text: 'Keep each result tied to an observed step.', status: 'open' }],
      plan: { summary: 'Review examples then revise.', steps: [{ title: 'Review the examples', status: 'completed' }] },
    })
    expect(input).not.toHaveProperty('files')
    expect(input).not.toHaveProperty('memories')
    expect(build).not.toContain(file.version.versionId)
    expect(build).not.toContain('memory-a')
    expect(build).not.toContain('memory-b')
  })

  it('keeps one captured task and file selection when they change during asynchronous file reads', async () => {
    const task = work.createTask({ title: 'Captured title', objective: 'Captured objective', complex: false, sessionId: 'session-race' })
    const source = join(directory, 'captured.md')
    writeFileSync(source, 'captured file contents')
    const file = await library.importFile(source)
    const fileSelection = library.setSelection(task.task_id, [{ fileId: file.file.fileId, versionId: file.version.versionId, purpose: 'captured' }], 0)
    const current = work.task(task.task_id)!
    expect(work.setSummary(task.task_id, current.detail_revision, 'Captured summary.', '2026-11-12T00:00:00.000Z')).toBe(true)
    const binding = work.upsertBinding({ requestId: 'request-race', sessionId: task.session_id, taskId: task.task_id, origin: 'human' })

    let beganRead!: () => void
    let finishRead!: () => void
    const readBegan = new Promise<void>((resolve) => { beganRead = resolve })
    const releaseRead = new Promise<void>((resolve) => { finishRead = resolve })
    // Pause at the context service boundary, independent of how the library decodes a version.
    const originalRead = library.readAllContent.bind(library)
    library.requestRefsForContext = () => [{ fileId: file.file.fileId, versionId: file.version.versionId, purpose: 'captured' }]
    library.readAllContent = async (...args) => {
      beganRead()
      await releaseRead
      return originalRead(...args)
    }
    const pending = context.augmentContext(binding, { kind: 'enter', messages: [createUserMessage({
      source: { kind: 'user', rpcId: 'request-race' }, content: [{ type: 'text', text: 'Continue.' }],
    })] }, { modelSelection: { provider: 'test', model: 'test' } as never, signal: new AbortController().signal, turn: 1, step: 0 })
    expect(await Promise.race([readBegan.then(() => true), pending.then(() => false)])).toBe(true)
    work.updateTask(task.task_id, { title: 'Changed during read', objective: 'New objective' })
    library.setSelection(task.task_id, [], fileSelection.selectionRevision)
    finishRead()
    await pending
    const snapshot = work.contextSnapshotsForRequest('request-race')[0]!
    expect(snapshot.taskDetailRevision).toBe(current.detail_revision)
    expect(snapshot.summarySourceRevision).toBe(current.detail_revision)
    expect(snapshot.effective).toMatchObject({ title: 'Captured title', objective: 'Captured objective', summaryText: 'Captured summary.' })
    expect(snapshot.fileSelectionRevision).toBe(fileSelection.selectionRevision)
    expect(snapshot.files.map(row => row.fileId)).toEqual([file.file.fileId])
    expect(snapshot.files.map(row => row.versionId)).toEqual([file.version.versionId])
  })

  it('protects memory selection with task and selection revisions and clears deleted ids', () => {
    const task = work.createTask({ title: 'Select context', objective: 'Choose a memory', complex: false, sessionId: 'session-context' })
    expect(context.memorySelectionGet(task.task_id).effective.map(row => row.memoryId)).toEqual(['memory-a'])
    const selected = context.memorySelectionSet({ taskId: task.task_id, expectedDetailRevision: task.detail_revision,
      expectedSelectionRevision: 0, mode: 'custom', memoryIds: ['memory-b'], excludedMemoryIds: [] })
    expect(selected.effective.map(row => row.memoryId)).toEqual(['memory-b'])
    expect(selected.available.map(row => row.memoryId)).toEqual(['memory-a', 'memory-b'])
    expect(markCalls).toBe(0)
    expect(() => context.memorySelectionSet({ taskId: task.task_id, expectedDetailRevision: task.detail_revision,
      expectedSelectionRevision: selected.selectionRevision, mode: 'custom', memoryIds: [], excludedMemoryIds: [] })).toThrow(/detail revision conflict/)
    context.removeMemoryId('memory-b')
    expect(context.memorySelectionGet(task.task_id)).toMatchObject({ mode: 'custom', memoryIds: [], selectionRevision: selected.selectionRevision + 1 })
  })
})
