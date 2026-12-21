import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { DatabaseSync } from 'node:sqlite'
import { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { createUserMessage, type UserMessage } from '@deepseek-ai/dsh-llm'
import type { Session, SessionId } from '@deepseek-ai/dsh-session'
import { snapshotJsonValue } from '../../../util/values/src/index.ts'
import { LibraryRuntime, reuseLibraryContext } from '../../adapters/dsh/host/library/runtime.ts'
import { readLibraryPreview } from '../../adapters/dsh/host/library-preview.ts'
import { LibraryStore } from '../../service/library/store.ts'
import { GoalStore } from '../../service/goal/store.ts'
import { openWorkDatabase } from '../../service/work/schema.ts'
import { WorkStore } from '../../service/work/store.ts'
import { WorkRuntime } from '../../adapters/dsh/host/work/runtime.ts'
import { workMessage } from '../../adapters/dsh/host/work/message.ts'
import { installWorkTools } from '../../adapters/dsh/host/work/tools.ts'

interface RegisteredTool {
  readonly name: string
  execute(args: Record<string, unknown>, exec: { agent: Agent }): Promise<unknown>
}

describe('Athena library versions, execution manifests, and message bindings', () => {
  let db: DatabaseSync
  let directory: string
  let library: LibraryStore
  let work: WorkStore

  beforeEach(async () => {
    directory = mkdtempSync(join(tmpdir(), 'athena-library-runtime-'))
    db = await openWorkDatabase(':memory:')
    library = new LibraryStore(db, join(directory, 'managed'))
    work = new WorkStore(db)
  })

  afterEach(() => {
    db?.close()
    if (directory !== undefined) rmSync(directory, { recursive: true, force: true })
  })

  it('searches only version pins of the current delivery, preserving submission order and rejecting unrelated versions', async () => {
    const sessionId = 'files'
    const create = (title: string) => work.createTask({ title, objective: title, complex: false, sessionId }).task_id
    const first = create('First')
    const second = create('Second')
    const start = (taskId: string) => work.startExecution({ taskId, sessionId }).execution_id
    const executionId = start(first)
    const register = async (name: string, kind: 'deliverable' | 'process', taskId = first, execution = executionId) => {
      const path = join(directory, name)
      writeFileSync(path, name)
      const { file, version } = await library.importFile(path)
      const versionId = version.versionId
      const artifactId = work.registerArtifact({ fileId: file.fileId, versionId, kind, taskId, executionId: execution, description: name })
      return { artifactId, versionId }
    }
    const plan = await register('Brief.md', 'deliverable')
    const notes = await register('Notes.md', 'process')
    const data = await register('Appendix.md', 'deliverable')
    const other = await register('Other.md', 'deliverable', second, start(second))
    await register('Omitted.md', 'deliverable')
    work.finalizeResult(executionId, { messageSeq: 2, report: { status: 'done', summary: 'Private note',
      artifactVersions: [data, notes, other, { ...plan, versionId: other.versionId }, plan] } })
    const results = (search: string) => work.queryTasks('all', 10, undefined, undefined, undefined, { search }).rows
    const row = work.listSummaries(results('ppendi'))[0]!
    expect(row.taskId).toBe(first)
    expect(row.deliveryFiles?.map(file => file.name)).toEqual(['Appendix.md', 'Brief.md'])
    for (const query of ['Notes.md', 'Other.md', 'Omitted.md', 'Private note']) expect(results(query)).toHaveLength(0)
    const raw = JSON.parse(work.execution(executionId)!.result_ref_json!)
    const replace = (artifactVersions: unknown) => db.prepare('UPDATE executions SET result_ref_json=? WHERE execution_id=?')
      .run(JSON.stringify({ ...raw, report: { ...raw.report, artifactVersions } }), executionId)
    replace({ leaked: data })
    expect(results('ppendi')).toHaveLength(0)
    replace(['bad-json', data, null, 1, plan, data])
    expect(work.listSummaries(results('ppendi'))[0]?.deliveryFiles?.map(file => file.name)).toEqual(['Appendix.md', 'Brief.md'])
    replace(raw.report.artifactVersions)
    work.cancelTask(first)
    expect(results('ppendi')).toHaveLength(0)
    expect(work.listSummaries([work.task(first)!])[0]?.deliveryFiles).toBeUndefined()
  })

  it('keeps activity and the library on the same submitted pins as work, even with a broken neighbor', async () => {
    const sessionId = 'activity'
    const taskId = work.createTask({ title: 'Report', objective: 'Archive', complex: false, sessionId }).task_id
    const id = work.startExecution({ taskId, sessionId }).execution_id
    const path = join(directory, 'Café_10%.md')
    writeFileSync(path, 'Reviewed')
    const { file: { fileId }, version: { versionId } } = await library.importFile(path)
    const artifactId = work.registerArtifact({ taskId, executionId: id, fileId, versionId, kind: 'deliverable', description: 'Report' })
    const pin = { artifactId, versionId }
    const report = { status: 'done', summary: 'Filed', artifactVersions: [pin] } as const
    work.finalizeResult(id, { messageSeq: 4, report })
    const raw = JSON.parse(work.execution(id)!.result_ref_json!)
    const set = (value: unknown) => db.prepare('UPDATE executions SET result_ref_json=? WHERE execution_id=?')
      .run(JSON.stringify(value), id)
    const activity = () => work.activityPage('before', work.lastSeq + 1, 10, true, true).items[0]!
    const list = async (query?: string) => (await library.list({ view: 'results', ...(query === undefined ? {} : { query }) })).items
    set({ ...raw, executionId: 'other' })
    expect(activity().files).toEqual([])
    expect(await list()).toEqual([])
    const mixed = { ...report, artifactVersions: ['malformed', pin, pin, null] }
    set({ ...raw, report: mixed })
    db.prepare('UPDATE executions SET report_json=? WHERE execution_id=?').run(JSON.stringify(mixed), id)
    expect(activity().files).toEqual([{ fileId, versionId, name: 'Café_10%.md' }])
    expect(await list('CAFE\u0301_10%')).toMatchObject([{ fileId, currentVersionId: versionId }])
    expect(await list('CaféX10')).toEqual([])
    work.requestChanges(taskId, id, 'Please revise')
    expect(await list()).toEqual([])
    expect(work.activityPage('before', work.lastSeq + 1, 20).items.find(row => row.type === 'task.awaiting_confirm')
      ?.files?.[0]?.versionId).toBe(versionId)
  })

  it('pages verified work and scheduled files together without duplicates, removed files or version drift', async () => {
    const create = async (name: string, origin?: 'schedule' | 'chat') => {
      const path = join(directory, name)
      writeFileSync(path, 'v1')
      return { path, ...await library.importFile(path, name, origin) }
    }
    const submitted = await create('B-report.md', 'schedule')
    const sessionId = 'mixed'
    const taskId = work.createTask({ title: 'Report', objective: 'Review', complex: false, sessionId }).task_id
    const executionId = work.startExecution({ taskId, sessionId }).execution_id
    const fileId = submitted.file.fileId
    const versionId = submitted.version.versionId
    const artifactId = work.registerArtifact({ taskId, executionId, fileId, versionId, kind: 'deliverable', description: 'Report' })
    work.finalizeResult(executionId, { messageSeq: 3, report: { status: 'done', summary: 'Report', artifactVersions: [{ artifactId, versionId }] } })
    work.approveResult(taskId, executionId)
    writeFileSync(submitted.path, 'v2')
    await library.importFile(submitted.path, 'B-report.md', 'schedule')
    const first = await create('A-daily.md', 'schedule')
    const last = await create('C-weekly.md', 'schedule')
    await create('D-chat.md', 'chat')
    const hidden = await create('E-removed.md', 'schedule')
    library.organize({ fileIds: [hidden.file.fileId], action: 'remove' })
    // Same-time deliveries must paginate by the same stable secondary key as filtered results.
    db.exec("UPDATE executions SET ended_at='2026-01-01'; UPDATE library_files SET updated_at='2026-01-01'")
    const expected = [first.file.fileId, fileId, last.file.fileId].sort().reverse()
    const page = (cursor?: string) => library.list({ view: 'results', limit: 1, ...(cursor ? { cursor } : {}) })
    const a = await page()
    const b = await page(a.nextCursor)
    const c = await page(b.nextCursor)
    expect(c.nextCursor).toBeUndefined()
    const all = [...a.items, ...b.items, ...c.items]
    expect(all.map(item => item.fileId)).toEqual(expected)
    expect(all.find(item => item.fileId === fileId)).toMatchObject({ origin: 'work', currentVersionId: versionId })
    expect((await library.list({ view: 'results', query: '.md' })).items).toEqual(all)
    expect((await library.list({ view: 'results', origin: 'schedule', sort: 'name' })).items.map(item => item.name))
      .toEqual(['A-daily.md', 'C-weekly.md'])
    expect((await library.list({ view: 'results', origin: 'work', format: 'text' })).items).toMatchObject([{ fileId }])
  })

  it('checks the exact pending output before accepting it and rejects a second decision', async () => {
    const sessionId = 'review'
    const task = work.createTask({ title: '清单', objective: '准备清单', complex: false, sessionId })
    const taskId = task.task_id
    const src = join(directory, '清单.md')
    const search = (query: string) => work.queryTasks('all', 10, undefined, undefined, undefined,
      { search: query, hasFiles: true }).rows
    for (const version of [1, 2]) {
      const executionId = work.startExecution({ taskId, sessionId }).execution_id
      writeFileSync(src, 'version ' + String(version))
      const item = await library.importFile(src)
      const fileId = item.file.fileId
      const versionId = item.version.versionId
      const artifactId = work.registerArtifact({ taskId, kind: 'deliverable', fileId, versionId, executionId, description: '清单' })
      expect((await library.list({ view: 'results' })).items).toHaveLength(0)
      work.finalizeResult(executionId, { messageSeq: 10 + version, report: { status: 'done', summary: '清单', artifactVersions: [{ artifactId, versionId }] } })
      expect(work.activityPage('before', work.lastSeq + 1, 10, true, true).items.map(row => row.files))
        .toEqual([[{ fileId, versionId, name: '清单.md' }]])
      const submitted = work.activityPage('before',work.lastSeq+1,50,true).items.filter(row=>row.type==='task.awaiting_confirm')
      expect(submitted.at(-1)?.files).toEqual([{fileId,versionId,name:'清单.md'}])
      if(version===2)expect(submitted[0]?.files?.[0]?.versionId).not.toBe(versionId)
      const link = { fileId, versionId, name: '清单.md', versionNumber: version }
      expect(search('.MD').map(row => row.task_id)).toEqual([taskId])
      expect(work.today().groups.needsYou[0]?.deliveryFiles).toEqual([link])
      expect(work.summary(work.task(taskId)!)).not.toHaveProperty('deliveryFiles')
      expect(work.summary(work.task(taskId)!).nextText).toBe('清单.md · v' + String(version))
      expect((await library.list({ view: 'results' })).items).toMatchObject([{fileId, currentVersionId:versionId, workId:taskId}])
      if (version === 1) {
        work.requestChanges(taskId, executionId, '补日期')
        expect(search('.md')).toHaveLength(0)
        expect(work.today().groups.active[0]?.deliveryFiles).toBeUndefined()
        expect((await library.list({ view: 'results' })).items).toHaveLength(0)
        expect(work.today().unreadResultSeq).toBe(0)
        expect(() => work.approveResult(taskId, executionId)).toThrow()
        continue
      }
      const stored = db.prepare('SELECT storage_locator FROM library_file_versions WHERE version_id=?').get(versionId)!
      const path = join(directory, 'managed', String(stored.storage_locator))
      const bytes = readFileSync(path)
      rmSync(path)
      await expect(work.verifyResultFiles(taskId, executionId, library)).rejects.toThrow()
      expect(work.task(taskId)?.status).toBe('awaiting_confirm')
      writeFileSync(path, bytes)
      await work.verifyResultFiles(taskId, executionId, library)
      work.atomic(() => work.approveResult(taskId, executionId))
      expect(() => work.approveResult(taskId, executionId)).toThrow()
      expect(work.detail(work.task(taskId)!).results.map(r => r.accepted)).toEqual([false, true])
      expect(work.artifactVersionRecords(artifactId).rows.map(row => row.version_number)).toEqual([2, 1])
      writeFileSync(src, 'unsubmitted edits')
      const edit = await library.importFile(src)
      expect(edit.version.versionId).not.toBe(versionId)
      expect(work.listSummaries(search('.md'))[0]?.deliveryFiles).toEqual([link])
      expect((await library.list({ view:'results' })).items).toMatchObject([
        { currentVersionId:versionId, currentVersionNumber:2, workStatus:'confirmed' }])
      expect((await library.list({ view:'all' })).items[0]?.currentVersionId).toBe(edit.version.versionId)
    }
  })

  it('binds artifact cursors to their owner and continues past concurrent inserts without repeats', async () => {
    const taskId = work.createTask({ title: 'Files', objective: 'Files', complex: false, sessionId: 'main' }).task_id
    const executionId = work.startExecution({ taskId, sessionId: 'main' }).execution_id
    const add = async (name: string, content = name) => {
      const path = join(directory, name + '.txt')
      writeFileSync(path, content)
      const { file, version } = await library.importFile(path)
      return work.registerArtifact({ taskId, executionId, kind: 'deliverable',
        fileId: file.fileId, versionId: version.versionId, description: name })
    }
    const ids = [await add('one'), await add('two'), await add('three')]
    db.exec("UPDATE athena_artifact_versions SET created_at='2026-01-01'")
    const first = work.taskArtifactRecords(taskId, undefined, 1)
    expect(first.nextCursor).toBeTruthy()
    await add('newer')
    const rest = work.taskArtifactRecords(taskId, first.nextCursor, 2)
    expect([...first.rows, ...rest.rows].map(item => item.artifact_id)).toEqual(ids.sort().reverse())
    expect(rest.nextCursor).toBeUndefined()
    expect(() => work.taskArtifactRecords('other', first.nextCursor)).toThrow(/cursor/)
    expect(() => work.artifactVersionRecords(ids[0]!, first.nextCursor)).toThrow(/cursor/)
    const id = await add('one', 'v2')
    const versionPage = work.artifactVersionRecords(id, undefined, 1)
    expect(versionPage.rows[0]?.version_number).toBe(2)
    await add('one', 'v3')
    const second = work.artifactVersionRecords(id, versionPage.nextCursor)
    expect(second.rows.map(item => item.version_number)).toEqual([1])
    expect(() => work.artifactVersionRecords('other', versionPage.nextCursor)).toThrow(/cursor/)
    expect(() => work.artifactVersionRecords(id, 'bad-token')).toThrow(/cursor/)
    for (const size of [0, -1, 1.5, 101]) expect(() => work.taskArtifactRecords(taskId, undefined, size)).toThrow(/page size/)
  })

  it('keeps different source identities separate and reads the old immutable version after an update', async () => {
    const sourceA = join(directory, 'source-a', 'notes.md')
    const sourceB = join(directory, 'source-b', 'notes.md')
    mkdirSync(join(directory, 'source-a'), { recursive: true })
    mkdirSync(join(directory, 'source-b'), { recursive: true })
    writeFileSync(sourceA, '# same content\n')
    writeFileSync(sourceB, '# same content\n')

    const first = await library.importFile(sourceA)
    const otherSource = await library.importFile(sourceB)
    expect(otherSource.file.fileId).not.toBe(first.file.fileId)
    expect(readFileSync(first.file.displayPath, 'utf8')).toBe('# same content\n')
    expect(await library.readAllText(first.file.fileId, first.version.versionId)).toBe('# same content\n')

    writeFileSync(sourceA, '# updated content\n')
    const updated = await library.importFile(sourceA)
    expect(updated.file.fileId).toBe(first.file.fileId)
    expect(updated.version.versionNumber).toBe(2)
    expect(await library.readAllText(first.file.fileId, first.version.versionId)).toBe('# same content\n')
    expect(await library.readAllText(updated.file.fileId, updated.version.versionId)).toBe('# updated content\n')
  })

  it('pins each chat to its own revision even when one task delivers both versions at the same sequence', async () => {
    work.addSideSession('root','review','second')
    const {task_id:taskId}=work.createTask({title:'Notice',objective:'Prepare a notice',complex:false,sessionId:'root'})
    const source=join(directory,'notice.md')
    const versions=[]
    for(const sessionId of ['root','second']){
      const {execution_id:executionId}=work.startExecution({taskId,sessionId})
      writeFileSync(source,'Notice for '+sessionId)
      const {file:{fileId},version:{versionId}}=await library.importFile(source)
      const artifactId=work.registerArtifact({taskId,kind:'deliverable',fileId,versionId,executionId,description:'Notice'})
      versions.push({artifactId,versionId,executionId})
      work.finalizeResult(executionId,{messageSeq:4,report:{status:'done',summary:'Notice',artifactVersions:[{artifactId,versionId}]}})
      work.bindArtifactVersionsToMessage(executionId,4,[{artifactId,versionId}])
      if(sessionId==='root')work.requestChanges(taskId,executionId,'Revise')
    }
    expect(versions[1]!.artifactId).toBe(versions[0]!.artifactId)
    expect(versions[1]!.versionId).not.toBe(versions[0]!.versionId)
    expect(work.taskArtifactRecords(taskId).rows).toMatchObject([{message_seq:4,version_number:2}])
    for (const [index,session] of ['root','second'].entries()) {
      const {versionId,executionId}=versions[index]!
      expect(work.messageArtifactRecords(session,[4]).get(4)).toMatchObject([{
        message_seq:4,version_number:index+1,version_id:versionId,execution_id:executionId,
      }])
    }
  })

  it.each([false, true])('pins process and result artifacts to the delivering chat, cross-chat=%s', async crossChat => {
    const sessionId = 'session-artifact-cards'
    if (crossChat) work.addSideSession('root', 'side', sessionId)
    const task = work.createTask({ title: 'Build a report', objective: 'Keep card versions', complex: false, sessionId: crossChat ? 'root' : sessionId })
    const execution = work.startExecution({ taskId: task.task_id, sessionId })
    const source = join(directory, 'report.md')
    writeFileSync(source, '# Draft v1\n')
    const first = await library.importFile(source)
    const artifactId = work.registerArtifact({ taskId: task.task_id, kind: 'process', fileId: first.file.fileId,
      versionId: first.version.versionId, description: 'Initial working report', executionId: execution.execution_id, toolCallId: 'call-process-v1' })

    // The durable tool-call message arrives after the artifact register tool has completed.
    work.recordToolCallMessages(sessionId, 11, ['call-process-v1'])
    expect(work.messageArtifactRecords(sessionId, [11]).get(11)).toMatchObject([
      { artifact_id: artifactId, version_id: first.version.versionId, version_number: 1, message_seq: 11 },
    ])

    // A final report associates the version it names with the report's own committed message.
    work.bindArtifactsToMessage(execution.execution_id, 20, [artifactId])
    expect(work.messageArtifactRecords(sessionId, [20]).get(20)).toMatchObject([
      { artifact_id: artifactId, version_id: first.version.versionId, version_number: 1, message_seq: 20 },
    ])

    // A later edit appends v2 and its late-arriving tool-call relation without moving the v1 card.
    writeFileSync(source, '# Draft v2\n')
    const second = await library.importFile(source)
    expect(second.file.fileId).toBe(first.file.fileId)
    expect(second.version.versionNumber).toBe(2)
    expect(work.registerArtifact({ taskId: task.task_id, kind: 'process', fileId: second.file.fileId,
      versionId: second.version.versionId, description: 'Revised working report', executionId: execution.execution_id, toolCallId: 'call-process-v2' })).toBe(artifactId)
    work.recordToolCallMessages(sessionId, 31, ['call-process-v2'])

    expect(work.messageArtifactRecords('root', [11, 20, 31]).size).toBe(0)
    const cards = work.messageArtifactRecords(sessionId, [11, 20, 31])
    expect(cards.get(11)).toMatchObject([{ artifact_id: artifactId, version_id: first.version.versionId, version_number: 1, message_seq: 11 }])
    expect(cards.get(20)).toMatchObject([{ artifact_id: artifactId, version_id: first.version.versionId, version_number: 1, message_seq: 20 }])
    expect(cards.get(31)).toMatchObject([{ artifact_id: artifactId, version_id: second.version.versionId, version_number: 2, message_seq: 31 }])
    expect(work.artifactRecord(artifactId)).toMatchObject({ version_id: second.version.versionId, version_number: 2 })
  })

  it('pins latest deliverables to a final report and repairs legacy report links idempotently', async () => {
    const sessionId = 'session-report-artifact-pins'
    const task = work.createTask({ title: 'Final deliverables', objective: 'Pin selected versions', complex: false, sessionId })
    const execution = work.startExecution({ taskId: task.task_id, sessionId })
    const register = async (name: string, kind: 'process' | 'deliverable', executionId = execution.execution_id, toolCallId?: string) => {
      const path = join(directory, name)
      writeFileSync(path, `${name} v1`)
      const first = await library.importFile(path)
      const id = work.registerArtifact({ taskId: task.task_id, kind, fileId: first.file.fileId,
        versionId: first.version.versionId, description: name, executionId, ...(toolCallId ? { toolCallId } : {}) })
      return { path, id, first }
    }
    const a = await register('deliverable-a.md', 'deliverable')
    const b = await register('deliverable-b.md', 'deliverable')
    const c = await register('deliverable-c.md', 'deliverable')
    const process = await register('process-not-a-deliverable.md', 'process', execution.execution_id, 'legacy-process-call')

    // Multiple versions of one stable artifact select its newest version.
    writeFileSync(a.path, 'deliverable-a v2')
    const a2 = await library.importFile(a.path)
    work.registerArtifact({ taskId: task.task_id, kind: 'deliverable', fileId: a2.file.fileId,
      versionId: a2.version.versionId, description: 'deliverable-a revised', executionId: execution.execution_id })

    const automaticallySelected = work.resolveReportArtifactVersions(execution.execution_id)
    expect(automaticallySelected).toEqual([
      { artifactId: a.id, versionId: a2.version.versionId },
      { artifactId: b.id, versionId: b.first.version.versionId },
      { artifactId: c.id, versionId: c.first.version.versionId },
    ].sort((left, right) => left.artifactId.localeCompare(right.artifactId)))
    expect(automaticallySelected).not.toContainEqual({ artifactId: process.id, versionId: process.first.version.versionId })

    // A legacy finalized result without exact pins is repaired on recovery.
    work.bindArtifactsToMessage(execution.execution_id, 11, [process.id])
    work.recordToolCallMessages(sessionId, 12, ['legacy-process-call'])
    const legacyReport = { status: 'done' as const, summary: 'Three deliverables',
      artifactIds: automaticallySelected.map(ref => ref.artifactId) }
    work.finalizeResult(execution.execution_id, { messageSeq: 20, report: legacyReport })
    work.recoverFinalizedReportArtifactLinks(sessionId)
    const repaired = work.execution(execution.execution_id)!
    expect(JSON.parse(repaired.report_json!).artifactVersions).toEqual(automaticallySelected)
    expect(work.messageArtifactRecords(sessionId, [11, 12, 20]).get(11)).toMatchObject([
      { artifact_id: process.id, version_id: process.first.version.versionId },
    ])
    expect(work.messageArtifactRecords(sessionId, [11, 12, 20]).get(12)).toMatchObject([
      { artifact_id: process.id, version_id: process.first.version.versionId },
    ])
    expect(work.messageArtifactRecords(sessionId, [11, 12, 20]).get(20)?.map(ref => `${ref.artifact_id}:${ref.version_id}`).sort()).toEqual([
      `${a.id}:${a2.version.versionId}`, `${b.id}:${b.first.version.versionId}`, `${c.id}:${c.first.version.versionId}`,
    ].sort())
    const eventCount = work.events(0).length
    work.recoverFinalizedReportArtifactLinks(sessionId)
    expect(work.events(0)).toHaveLength(eventCount)
    expect(work.messageArtifactRecords(sessionId, [11, 12]).get(11)).toMatchObject([
      { artifact_id: process.id, version_id: process.first.version.versionId, message_seq: 11 },
    ])

    const otherTask = work.createTask({ title: 'Other execution', objective: 'Keep scope', complex: false, sessionId })
    const otherExecution = work.startExecution({ taskId: otherTask.task_id, sessionId })
    const external = await register('foreign.md', 'deliverable', otherExecution.execution_id)
    expect(() => work.resolveReportArtifactVersions(execution.execution_id, [external.id])).toThrow(/this execution/)
  })

  it('scopes library folder filters at the path boundary and preserves underscores', async () => {
    const rootPath = join(directory, 'external-root')
    mkdirSync(join(rootPath, 'foo_bar'), { recursive: true })
    mkdirSync(join(rootPath, 'foo_bar2'), { recursive: true })
    writeFileSync(join(rootPath, 'foo_bar', 'inside.md'), 'inside')
    writeFileSync(join(rootPath, 'foo_bar2', 'sibling.md'), 'sibling')
    const root = await library.attachRoot(rootPath)
    await library.registerExternalFile(root.rootId, 'foo_bar/inside.md')
    await library.registerExternalFile(root.rootId, 'foo_bar2/sibling.md')

    const page = await library.list({ rootId: root.rootId, relativePath: 'foo_bar' })
    expect(page.items.map(file => file.name)).toEqual(['inside.md'])
  })

  it('detaches a populated external root without deleting its source, cached version, or references', async () => {
    const rootPath = join(directory, 'detachable-root')
    mkdirSync(rootPath, { recursive: true })
    const source = join(rootPath, 'reference.txt')
    writeFileSync(source, 'first line\nsecond line\nthird line\n')
    const root = await library.attachRoot(rootPath)
    const registered = await library.registerExternalFile(root.rootId, 'reference.txt')
    const resource = library.link({ fileId: registered.file.fileId, versionId: registered.version.versionId,
      purpose: 'remember', targetKind: 'message', targetId: 'session-detach:9' })

    library.detachRoot(root.rootId)

    expect(readFileSync(source, 'utf8')).toBe('first line\nsecond line\nthird line\n')
    expect(await library.readAllText(registered.file.fileId, registered.version.versionId)).toBe('first line\nsecond line\nthird line\n')
    expect(library.file(registered.file.fileId)).toMatchObject({ relativePath: 'reference.txt', sourceStatus: 'missing' })
    expect(library.links('message', 'session-detach:9').items).toMatchObject([{ linkId: resource.linkId, fileId: registered.file.fileId }])
    expect((await library.roots()).some(item => item.rootId === root.rootId)).toBe(false)
  })

  it('freezes empty and selected manifests once and snapshots the exact frozen context', async () => {
    const source = join(directory, 'input.md')
    writeFileSync(source, 'version one\n')
    const versionOne = await library.importFile(source)

    const emptyTask = work.createTask({ title: 'Empty inputs', objective: 'smoke', complex: false, sessionId: 'session-empty' })
    const emptyExecution = work.startExecution({ taskId: emptyTask.task_id, sessionId: emptyTask.session_id })
    expect(library.freezeExecution(emptyExecution.execution_id, emptyTask.task_id)).toMatchObject({ selectionRevision: 0, refs: [] })
    library.setSelection(emptyTask.task_id, [{ fileId: versionOne.file.fileId, versionId: versionOne.version.versionId, purpose: 'later' }], 0)
    expect(library.freezeExecution(emptyExecution.execution_id, emptyTask.task_id)).toMatchObject({ selectionRevision: 0, refs: [] })
    expect(library.executionInputs(emptyExecution.execution_id).items).toEqual([])

    const task = work.createTask({ title: 'Fixed input', objective: 'smoke', complex: false, sessionId: 'session-fixed' })
    const selection = library.setSelection(task.task_id, [{ fileId: versionOne.file.fileId, versionId: versionOne.version.versionId, purpose: 'source' }], 0)
    expect(selection.selectionRevision).toBe(1)
    const execution = work.startExecution({ taskId: task.task_id, sessionId: task.session_id })
    library.freezeExecution(execution.execution_id, task.task_id)

    writeFileSync(source, 'version two\n')
    const versionTwo = await library.importFile(source)
    library.setSelection(task.task_id, [{ fileId: versionTwo.file.fileId, versionId: versionTwo.version.versionId, purpose: 'next run' }], 1)
    expect(() => library.assertSelectionRevision(task.task_id, 1)).toThrow(/input selection changed/)
    const replay = library.freezeExecution(execution.execution_id, task.task_id, undefined,
      [{ fileId: versionTwo.file.fileId, versionId: versionTwo.version.versionId, purpose: 'changed' }])
    expect(replay.selectionRevision).toBe(1)
    expect(replay.refs.map(ref => ref.versionId)).toEqual([versionOne.version.versionId])
    expect(await library.readAllText(replay.refs[0]!.fileId, replay.refs[0]!.versionId)).toBe('version one\n')

    const runtime = new LibraryRuntime(library)
    const binding = work.upsertBinding({ requestId: 'fixed-context', sessionId: task.session_id, taskId: task.task_id,
      executionId: execution.execution_id, origin: 'human' })
    const decision = await runtime.augmentContext(binding, {
      kind: 'enter', messages: [createUserMessage({ source: { kind: 'user', rpcId: 'fixed-context' }, content: [{ type: 'text', text: 'use this' }] })],
    })
    if (decision.kind !== 'enter') throw new Error('Expected a library context')
    expect(snapshotJsonValue(decision.messages)).toEqual(decision.messages)
    const injected = decision.messages.find((message: UserMessage) => message.source?.kind === 'plugin:athena-library')
    expect(injected?.source).toMatchObject({ form: 'input-snapshot', executionId: execution.execution_id,
      refs: [{ fileId: versionOne.file.fileId, versionId: versionOne.version.versionId, versionNumber: 1 }] })
    expect(injected?.source).not.toHaveProperty('requestId')
    expect(injected?.source).not.toHaveProperty('excerpt')
  })

  it('reuses only the last visible identical library input, never just a file id or prior event', () => {
    const source = { kind: 'plugin:athena-library', form: 'input-snapshot', executionId: 'run',
      refs: [{ fileId:'file', fileName:'x.md', versionId:'v', versionNumber:1, purpose:'source', excerpt:'part' }] } as const
    const content = [{ type:'text', text:'part' }] as const
    const file = createUserMessage({ source, content:[...content] })
    const note = workMessage({ form:'snapshot', requestId:'continued', sections:[] },'continue')
    const decision = { kind:'enter' as const, messages:[file,note] }
    const projected = (...messages: UserMessage[]) => reuseLibraryContext({ deriveMessages:()=>messages }, decision)
    const blank = { ...file, content:[] }
    const changed = createUserMessage({ source, content:[{type:'text',text:'altered'}] })
    const other = createUserMessage({ source:{...source,executionId:'other'}, content:[...content] })
    const excerpt = createUserMessage({ source:{...source,refs:[{...source.refs[0],excerpt:'other'}]}, content:[...content] })
    expect(projected()).toBe(decision)
    for (const prior of [blank,changed,other,excerpt]) expect(projected(file,prior)).toBe(decision)
    expect(projected(structuredClone(file),note)).toEqual({kind:'enter',messages:[note]})
    expect(decision.messages).toEqual([file,note])
  })

  it('binds an accepted user request to its durable sequence once and keeps ordinary Q&A task-free', async () => {
    const source = join(directory, 'question.md')
    writeFileSync(source, 'distinctive source detail\n')
    const imported = await library.importFile(source)
    const refs = [{ fileId: imported.file.fileId, versionId: imported.version.versionId, purpose: 'answer question' }]
    library.stageSend({ requestId: 'send-failed', sessionId: 'session-qa', mode: 'queue', refs })
    expect(library.requestRefsForContext('session-qa', 'send-failed')).toHaveLength(1)
    library.failedSend('send-failed')
    expect(library.requestRefsForContext('session-qa', 'send-failed')).toEqual([])
    expect(library.messageLinksForSequences('session-qa', [5])['5']).toEqual([])

    library.stageSend({ requestId: 'send-accepted', sessionId: 'session-qa', mode: 'queue', refs })
    library.acceptedSend('send-accepted')
    const binding = work.upsertBinding({ requestId: 'send-accepted', sessionId: 'session-qa', userSeq: 5, userMessageId: '5', origin: 'human' })
    const runtime = new LibraryRuntime(library)
    runtime.onHumanMessage('session-qa', 5, 'send-accepted', binding)
    runtime.onHumanMessage('session-qa', 5, 'send-accepted', binding)
    const persistedRefs = library.messageLinksForSequences('session-qa', [5, 6])
    expect(persistedRefs['5']).toHaveLength(1)
    expect(persistedRefs['5']?.[0]).toMatchObject({ fileId: imported.file.fileId, versionId: imported.version.versionId, versionNumber: 1 })
    expect(persistedRefs['6']).toEqual([])
    expect(work.tasks('session-qa')).toEqual([])

    const decision = await runtime.augmentContext(binding, {
      kind: 'enter', messages: [createUserMessage({ source: { kind: 'user', rpcId: 'send-accepted' }, content: [{ type: 'text', text: 'answer this' }] })],
    })
    if (decision.kind !== 'enter') throw new Error('Expected a library context')
    expect(snapshotJsonValue(decision.messages)).toEqual(decision.messages)
    const injected = decision.messages.find((message: UserMessage) => message.source?.kind === 'plugin:athena-library')
    expect(injected?.source).toMatchObject({ form: 'message-references', requestId: 'send-accepted', refs: [{ fileId: imported.file.fileId, versionId: imported.version.versionId }] })
    expect(injected?.source).not.toHaveProperty('executionId')
    expect(injected?.source).not.toHaveProperty('excerpt')
  })

  it.each([true,false])('keeps quoted Office text through task adoption and local inputs (bound first %s)', async bound => {
    const source = join(directory,'input.docx')
    writeFileSync(source,'unselected-original')
    const {file,version} = await library.importFile(source)
    const base = { fileId:file.fileId, versionId:version.versionId, purpose:'answer' }
    const excerpt = 'same words'
    library.setDocumentParserProvider(async()=>({name:'office',version:'1',extract:async()=>[
      {kind:'paragraph',text:excerpt+' rest of paragraph',location:{kind:'docx-paragraph',paragraph:1}},
      {kind:'paragraph',text:excerpt+' omitted text',location:{kind:'docx-paragraph',paragraph:2}},
    ]}))
    const doc = await library.readDocument(base,await library.documentParser())
    const cite = (index:number)=>({...base,sourceExtractionId:doc.extractionId!,
      blockIds:[doc.blocks[index]!.blockId],location:doc.blocks[index]!.location,excerpt,
      excerptSha256:createHash('sha256').update(excerpt).digest('hex')})
    const requestId='quoted'
    const task=work.createTask({title:'one',objective:'two',complex:false,sessionId:'s'})
    const id=task.task_id
    library.stageSend({sessionId:'s',requestId,mode:'queue',refs:[cite(1)]})
    if (!bound) library.adoptRequestToTask('s',requestId,id)
    library.bindSendMessage(requestId,'s',5)
    expect(library.messageRefsForRequest('s',requestId)).toEqual([cite(1)])
    library.attachMessageToTask('s',5,requestId,id)
    expect(library.selection(id)).toMatchObject({revision:1,refs:[cite(1)]})
    expect(library.setSelection(id,[cite(1)],1).selectionRevision).toBe(1)
    expect(library.setSelection(id,[cite(0)],1).selectionRevision).toBe(2)
    expect(library.selection(id).refs[0]).toMatchObject(cite(0))
    const {execution_id:execution}=work.startExecution({sessionId:'s',taskId:id})
    expect(library.freezeExecution(execution,id).refs[0]).toMatchObject(cite(0))
    library.setSelection(id,[base],2)
    const runtime=new LibraryRuntime(library)
    await runtime.prepareWorkspaceInputs(execution,directory)
    await runtime.prepareWorkspaceInputs(execution,directory)
    const input=join(directory,'01_输入')
    const names=readdirSync(input)
    expect(names).toHaveLength(1)
    const copy=join(input,names[0]!)
    expect(copy.endsWith('.txt')).toBe(true)
    expect(statSync(copy).mode & 0o777).toBe(0o400)
    expect(readFileSync(copy,'utf8')).toBe(excerpt)
    expect(readFileSync(source,'utf8')).toBe('unselected-original')
  })

  it('retains submitted order and group size when timestamps disagree or a link is removed', async () => {
    const refs=[]
    for (const name of ['a','b','c']) {
      const path=join(directory,name+'.txt')
      writeFileSync(path,name+'\nprivate')
      const {file,version}=await library.importFile(path)
      refs.push({fileId:file.fileId,versionId:version.versionId,purpose:'conversation-message',excerpt:name})
    }
    library.stageSend({sessionId:'side',requestId:'ordered',mode:'queue',refs})
    const links=library.bindSendMessage('ordered','side',6)
    for (const [i,link] of links.entries())
      db.prepare('UPDATE resource_links SET created_at=? WHERE link_id=?').run(String(3-i),link.linkId)
    const read=(request?:string)=>library.messageLinksForSequences('side',[6],request)['6']!
    const order=()=>read('ordered').map(item=>[item.excerpt,item.submission])
    expect(read().map(item=>item.excerpt)).toEqual(['c','b','a'])
    expect(order()).toEqual([['a',{index:0,count:3}],['b',{index:1,count:3}],['c',{index:2,count:3}]])
    for(const request of [undefined,'another'])
      expect(read(request).every(row=>row.submission===undefined)).toBe(true)
    expect(library.unlink(links[1]!.linkId)).toBe(true)
    expect(order()).toEqual([['a',{index:0,count:3}],['c',{index:2,count:3}]])
  })

  it('marks only unmodified original attachments in the requested chat and request', async () => {
    const path = join(directory, 'minutes.md')
    writeFileSync(path,'share only this line\nprivate note')
    const {file,version} = await library.importFile(path)
    const ref = {fileId:file.fileId,versionId:version.versionId,purpose:'conversation-message',excerpt:'share only this line'}
    const requestId = 'sent-at-4'
    const target = {targetKind:'message' as const,targetId:'side:4'}
    library.stageSend({sessionId:'side',requestId,mode:'queue',refs:[ref]})
    library.bindSendMessage(requestId,'side',4)
    writeFileSync(path,'new revision')
    const v2 = (await library.importFile(path)).version
    library.link({...target,...ref,versionId:v2.versionId,excerpt:'new revision'})
    library.link({...target,...ref,targetId:'main:4',sourceRequestId:requestId})
    const offered = (session:string,request:string) =>
      library.messageLinksForSequences(session,[4],request)['4']!.filter(link => link.submittedRequestId)
    expect(offered('main',requestId)).toEqual([])
    expect(offered('side','other')).toEqual([])
    expect(offered('side',requestId)).toMatchObject([{...ref,submittedRequestId:requestId,versionNumber:1}])
    library.link({...target,fileId:ref.fileId,versionId:ref.versionId,purpose:ref.purpose,sourceRequestId:requestId})
    expect(offered('side',requestId)).toEqual([])
    expect(library.messageLinksForSequences('side',[4])['4']).toHaveLength(2)
  })

  it('reads pinned passages across pages without invoking the current Office runtime', async () => {
    const path = join(directory,'long.docx')
    writeFileSync(path,'long binary')
    const { file, version } = await library.importFile(path)
    const base = { fileId:file.fileId, versionId:version.versionId, purpose:'read' }
    const parser = { name:'a', version:'1', extract:async()=>Array.from({length:502}, (_,i)=>({
      kind:'paragraph' as const, text:`start ${i} end`, location:{kind:'docx-paragraph' as const,paragraph:i},
    })) }
    const first = await library.readDocument({...base,limit:500},parser)
    expect(first.blocks).toHaveLength(500)
    const last = await library.readDocument({...base,cursor:first.nextCursor!},parser)
    expect(last.blocks.map(b=>b.ordinal)).toEqual([500,501])
    expect(last.nextCursor).toBeUndefined()
    const citation = { ...base, sourceExtractionId:first.extractionId!,
      blockIds:[first.blocks[499]!.blockId,last.blocks[0]!.blockId],
      location:{paragraph:499,kind:'docx-paragraph' as const}, excerpt:'499 end\nstart 500' }
    const send = (ref:typeof citation) => library.stageSend({sessionId:'s',requestId:'q',mode:'queue',refs:[ref]})
    expect(()=>send(citation)).not.toThrow()
    const value = await library.readAllContent(base.fileId,base.versionId,citation)
    expect(value).toMatchObject({content:citation.excerpt,blockIds:citation.blockIds,extractionId:citation.sourceExtractionId})
    const byLocation = { sourceExtractionId:first.extractionId!, location:citation.location }
    const read = (ref:typeof byLocation & { excerpt?:string;blockIds?:string[] }) =>
      library.readAllContent(base.fileId,base.versionId,ref)
    expect((await read(byLocation)).blockIds).toEqual([first.blocks[499]!.blockId])
    await expect(read({...byLocation,excerpt:'500 end'})).rejects.toThrow(/excerpt/)
    await expect(read({...citation,blockIds:[first.blocks[499]!.blockId,last.blocks[1]!.blockId],excerpt:'499 end\nstart 501'})).rejects.toThrow(/excerpt/)
    await expect(read({...byLocation,blockIds:['missing']})).rejects.toThrow(/block/)
    await expect(library.readAllContent(base.fileId,base.versionId,{sourceExtractionId:first.extractionId!,blockIds:[]})).rejects.toThrow(/empty/)
    await expect(library.readAllContent(base.fileId,base.versionId,{blockIds:citation.blockIds})).rejects.toThrow(/extraction/)
  })

  it('retains submitted order, ignores unrelated links and rejects changed scope after binding',async()=>{
    const source=join(directory,'source.md')
    writeFileSync(source,'visible\nnot in the quote')
    const {file,version}=await library.importFile(source)
    const first={fileId:file.fileId,versionId:version.versionId,purpose:'source',excerpt:'visible'}
    const refs=[first]
    for(let i=0;i<50;i++){
      writeFileSync(source,'visible\nversion '+String(i))
      const next=await library.importFile(source)
      refs.unshift({...first,versionId:next.version.versionId})
    }
    library.stageSend({requestId:'many',sessionId:'s',mode:'queue',refs})
    library.bindSendMessage('many','s',10)
    library.link({...first,purpose:'other',targetKind:'message',targetId:'s:10'})
    expect(library.requestRefsForContext('s','many')).toEqual(refs)
    expect(library.messageRefsForRequest('x','many')).toEqual([])
    expect(()=>library.messageRefsForRequest('s','many',11)).toThrow()
    library.link({fileId:first.fileId,versionId:first.versionId,purpose:first.purpose,targetKind:'message',targetId:'s:10'})
    expect(()=>library.requestRefsForContext('s','many')).toThrow(/citation changed/)
  })

  it('previews the archived file, rejects mixed identities and never converts an unapproved version', async () => {
    const signal = new AbortController().signal
    const path = join(directory, 'picture.PNG')
    const bytes = Uint8Array.of(137, 80, 78, 71, 0, 1)
    writeFileSync(path, bytes)
    const first = await library.importFile(path)
    expect(first.file.kind).toBe('image')
    expect(first.version.mimeType).toBe('image/png')
    const request = { fileId: first.file.fileId, versionId: first.version.versionId }
    writeFileSync(path, Uint8Array.of(0, 1, 2))
    await library.importFile(path)
    const original = await readLibraryPreview(library, undefined, request, signal)
    expect(original.data).toEqual(bytes)
    const other = join(directory, 'deck.pptx')
    writeFileSync(other, 'example')
    const deck = await library.importFile(other)
    await expect(readLibraryPreview(library, undefined, { ...request, fileId: deck.file.fileId }, signal)).rejects.toThrow()
    await expect(readLibraryPreview(library, undefined, request, AbortSignal.abort())).rejects.toThrow()
    const source = library.previewSource(deck.file.fileId, deck.version.versionId)
    await expect(source.read(signal, 1)).rejects.toThrow(/admission/)
    expect(source.extension).toBe('pptx')
    expect(source.version).toBe(deck.version.sha256)
    expect((await source.read(signal, 100)).bytes).toEqual(new TextEncoder().encode('example'))
  })

  it.each(['doc', 'ppt', 'xls', 'docx', 'xlsx', 'pptx', 'pdf', 'csv', 'tsv', 'gif', 'svg', 'webp', 'jpg', 'jpeg', 'bmp', 'ico'])(
    'allows versioned %s previews without modifying original bytes', async ext => {
      const path = join(directory, 'test.' + ext)
      writeFileSync(path, 'a,b\n1,2')
      const { file, version } = await library.importFile(path)
      expect(file.kind).not.toBe('unsupported')
      const source = library.previewSource(file.fileId, version.versionId)
      expect(source.extension).toBe(ext)
      expect((await source.read(new AbortController().signal, 100)).bytes).toEqual(new TextEncoder().encode('a,b\n1,2'))
    })

  it('accepts only original passages across the reader’s normalized Windows line endings', async () => {
    const source = join(directory, 'windows.md')
    writeFileSync(source, 'First **line**\r\nSecond line\r\n')
    const { file, version } = await library.importFile(source)
    const page = await library.readText(file.fileId, version.versionId, 1, 2)
    const stage = (excerpt: string) => library.stageSend({ requestId: 'windows-quote', sessionId: 'main', mode: 'queue',
      refs: [{ fileId: file.fileId, versionId: version.versionId, purpose: 'answer', excerpt }] })
    expect(() => stage('First line\nSecond line')).toThrow(/excerpt/)
    expect(() => stage(page.text)).not.toThrow()
  })

  it('preserves blank lines, lone carriage returns and final delimiters in both complete and paged reads', async () => {
    const source = join(directory, 'mixed.md')
    for (const input of ['', '\n', '\r\n\r\n文🌳\r末\n', '🌦️\r\n\nabc\r', '行\r\n'.repeat(5000) + '尾\n']) {
      writeFileSync(source, input)
      const { file: { fileId }, version: { versionId } } = await library.importFile(source)
      const lines = input.split(/\r?\n/)
      expect(await library.readAllText(fileId, versionId)).toBe(lines.join('\n'))
      for (const offset of new Set([1, 2, 3, Math.max(1, lines.length - 1), lines.length, lines.length + 1])) {
        const count = 2
        const selected = lines.slice(offset - 1, offset - 1 + count)
        expect(await library.readText(fileId, versionId, offset, count)).toMatchObject({
          offset, lines: selected.length, text: selected.join('\n'), eof: offset - 1 + selected.length >= lines.length,
        })
      }
    }
  })

  it('still verifies the whole immutable source when reading a small text range', async () => {
    const source = join(directory, 'source.md')
    writeFileSync(source, 'Visible\nUnseen')
    const { file: { fileId }, version: { versionId } } = await library.importFile(source)
    const stored = db.prepare('SELECT storage_locator FROM library_file_versions WHERE version_id=?').get(versionId)!
    const path = join(directory, 'managed', String(stored.storage_locator))
    writeFileSync(path, 'Visible\nEdited')
    await expect(library.readText(fileId, versionId, 1, 1)).rejects.toThrow(/integrity/)
    await expect(library.readAllText(fileId, versionId)).rejects.toThrow(/integrity/)
    writeFileSync(path, 'Visible\nUnseen')
    db.prepare('UPDATE library_file_versions SET bytes=bytes+1 WHERE version_id=?').run(versionId)
    await expect(library.readAllText(fileId, versionId)).rejects.toThrow(/integrity/)
  })

  it('uses the latest human request when an older work snapshot remains in model history', async () => {
    const source = join(directory, 'history-reference.md')
    writeFileSync(source, 'the exact phrase is cedar bridge\n')
    const imported = await library.importFile(source)
    const sessionId = 'session-history-reference' as SessionId
    const staleTask = work.createTask({ title: 'Earlier task', objective: 'Earlier objective', complex: false, sessionId })
    const oldSnapshot = workMessage({ form: 'snapshot', requestId: 'older-work-request', taskId: staleTask.task_id,
      sections: [{ name: 'Earlier task', text: 'Old task context.' }] }, 'Old task context.')
    const context = new Context()
    await context.plugin(SystemPrompt)
    context.provide('workingDirectory' as never, { set: async () => undefined } as never)
    const runtime = new WorkRuntime(context, work, new GoalStore(db, work), () => false, new LibraryRuntime(library), undefined, undefined, join(directory, 'workspaces'))
    const session = { id: sessionId, header: { origin: 'user' } } as unknown as Session
    const agent = { session } as Agent
    const dispose = runtime.install()
    try {
      library.stageSend({ requestId: 'latest-question', sessionId, mode: 'queue', refs: [
        { fileId: imported.file.fileId, versionId: imported.version.versionId, purpose: 'answer', excerpt: 'the exact phrase is cedar bridge' },
      ] })
      library.acceptedSend('latest-question')
      const human = createUserMessage({ source: { kind: 'user', rpcId: 'latest-question' },
        content: [{ type: 'text', text: 'What is the exact phrase?' }] })
      context.emit('session/event', session, { type: 'user/message', seq: 22,
        data: { source: { kind: 'user', rpcId: 'latest-question' } } } as never)
      const decision = await context.waterfall('agent/pre-step', {
        agent, messages: [oldSnapshot, human], turn: 3, step: 0, signal: new AbortController().signal,
      } as never, async () => ({ kind: 'enter' as const, messages: [oldSnapshot, human] }))

      const injected = decision.messages.find((message: UserMessage) => message.source?.kind === 'plugin:athena-library')
      expect(injected?.source).toMatchObject({ form: 'message-references', requestId: 'latest-question',
        refs: [{ fileId: imported.file.fileId, versionId: imported.version.versionId }] })
      expect(injected?.content[0]).toMatchObject({ type: 'text', text: '### history-reference.md · v1 · answer\nthe exact phrase is cedar bridge' })
      expect(work.binding('latest-question')).toMatchObject({ task_id: null, user_seq: 22 })
      expect(work.tasks(sessionId)).toHaveLength(1)
    } finally { dispose() }
  })

  it('injects and freezes accepted staged refs before the durable message event', async () => {
    const source = join(directory, 'staged-before-message.md')
    writeFileSync(source, 'the exact phrase is pine river\n')
    const imported = await library.importFile(source)
    const sessionId = 'session-staged-before-message' as SessionId
    const context = new Context()
    await context.plugin(SystemPrompt)
    context.provide('workingDirectory' as never, { set: async () => undefined } as never)
    const runtime = new WorkRuntime(context, work, new GoalStore(db, work), () => false, new LibraryRuntime(library), undefined, undefined, join(directory, 'workspaces'))
    const session = { id: sessionId, header: { origin: 'user' } } as unknown as Session
    const agent = { session } as Agent
    const dispose = runtime.install()
    try {
      library.stageSend({ requestId: 'accepted-before-message', sessionId, mode: 'queue', refs: [
        { fileId: imported.file.fileId, versionId: imported.version.versionId,
          purpose: 'answer', excerpt: 'the exact phrase is pine river' },
      ] })
      expect(library.requestRefsForContext(sessionId, 'accepted-before-message')).toHaveLength(1)
      library.acceptedSend('accepted-before-message')
      const human = createUserMessage({ source: { kind: 'user', rpcId: 'accepted-before-message' },
        content: [{ type: 'text', text: 'What is the exact phrase?' }] })
      const decision = await context.waterfall('agent/pre-step', {
        agent, messages: [human], turn: 4, step: 0, signal: new AbortController().signal,
      } as never, async () => ({ kind: 'enter' as const, messages: [human] }))
      const injected = decision.messages.find((message: UserMessage) => message.source?.kind === 'plugin:athena-library')
      expect(injected?.content[0]).toMatchObject({ type: 'text', text: '### staged-before-message.md · v1 · answer\nthe exact phrase is pine river' })
      expect(work.binding('accepted-before-message')).toMatchObject({ user_seq: null, task_id: null })
      expect(library.messageLinksForSequences(sessionId, [31])['31']).toEqual([])
      expect(work.tasks(sessionId)).toEqual([])

      const registered: unknown[] = []
      const toolContext = { tools: { register: (tool: unknown) => { registered.push(tool); return () => undefined } } } as unknown as Context
      installWorkTools(toolContext, work, runtime, library)
      const start = registered.find(value => (value as { name?: string }).name === 'athena_work_start') as RegisteredTool
      const result = await start.execute({ title: 'Use selected passage', objective: 'Answer from the excerpt', complex: false }, { agent }) as { taskId: string }
      const task = work.task(result.taskId)!
      const execution = work.latestExecution(task.task_id)!
      expect(library.selection(task.task_id)).toMatchObject({ refs: [
        { fileId: imported.file.fileId, versionId: imported.version.versionId, excerpt: 'the exact phrase is pine river' },
      ] })
      expect(library.executionInputs(execution.execution_id)).toMatchObject({ frozen: true, items: [
        { fileId: imported.file.fileId, versionId: imported.version.versionId, excerpt: 'the exact phrase is pine river' },
      ] })

      library.setSelection(task.task_id, [], library.selection(task.task_id).revision)
      context.emit('session/event', session, { type: 'user/message', seq: 31,
        data: { source: { kind: 'user', rpcId: 'accepted-before-message' } } } as never)
      expect(library.messageLinksForSequences(sessionId, [31])['31']).toMatchObject([
        { fileId: imported.file.fileId, versionId: imported.version.versionId, excerpt: 'the exact phrase is pine river' },
      ])
      expect(library.selection(task.task_id)).toMatchObject({ refs: [] })
      expect(library.executionInputs(execution.execution_id)).toMatchObject({ items: [
        { fileId: imported.file.fileId, versionId: imported.version.versionId, excerpt: 'the exact phrase is pine river' },
      ] })
    } finally { dispose() }
  })

  it('freezes a new task only after work_start adopts its message refs, while old executions stay unrecorded', async () => {
    const source = join(directory, 'work-input.md')
    writeFileSync(source, 'selected excerpt from version one\nother detail\n')
    const versionOne = await library.importFile(source)
    const sessionId = 'session-work-start' as SessionId
    const session = { id: sessionId, header: { origin: 'user' } } as unknown as Session
    const agent = { session } as Agent
    const context = new Context()
    await context.plugin(SystemPrompt)
    context.provide('workingDirectory' as never, { set: async () => undefined } as never)
    const libraryRuntime = new LibraryRuntime(library)
    const runtime = new WorkRuntime(context, work, new GoalStore(db, work), () => false, libraryRuntime, undefined, undefined, join(directory, 'workspaces'))
    const dispose = runtime.install()
    const userMessage = (requestId: string, text: string) => createUserMessage({
      source: { kind: 'user', rpcId: requestId }, content: [{ type: 'text', text }],
    })
    const preStep = async (message: ReturnType<typeof createUserMessage>, turn: number) => context.waterfall('agent/pre-step', {
      agent, messages: [message], turn, step: 0, signal: new AbortController().signal,
    } as never, async () => ({ kind: 'enter' as const, messages: [message] }))
    try {
      const firstRefs = [{ fileId: versionOne.file.fileId, versionId: versionOne.version.versionId,
        purpose: 'task input', excerpt: 'selected excerpt from version one' }]
      library.stageSend({ requestId: 'task-source-v1', sessionId, mode: 'queue', refs: firstRefs })
      library.acceptedSend('task-source-v1')
      const firstMessage = userMessage('task-source-v1', 'Please work from this selected passage.')
      context.emit('session/event', session, { type: 'user/message', seq: 10, data: { source: { kind: 'user', rpcId: 'task-source-v1' } } } as never)
      const beforeStart = await preStep(firstMessage, 1)
      expect(snapshotJsonValue(beforeStart.messages)).toEqual(beforeStart.messages)
      expect(beforeStart.messages.find((message: UserMessage) => message.source?.kind === 'plugin:athena-library')?.content[0])
        .toMatchObject({ type: 'text', text: '### work-input.md · v1 · task input\nselected excerpt from version one' })
      expect(work.tasks(sessionId)).toEqual([])

      const registered: unknown[] = []
      const toolContext = { tools: { register: (tool: unknown) => { registered.push(tool); return () => undefined } } } as unknown as Context
      installWorkTools(toolContext, work, runtime, library)
      const start = registered.find(value => (value as { name?: string }).name === 'athena_work_start') as RegisteredTool
      const result = await start.execute({ title: 'Work from source', objective: 'Use the fixed text', complex: false }, { agent }) as { taskId: string }
      const task = work.task(result.taskId)!
      const execution = work.latestExecution(task.task_id)!
      expect(library.selection(task.task_id)).toMatchObject({ revision: 1,
        refs: [{ fileId: versionOne.file.fileId, versionId: versionOne.version.versionId, excerpt: 'selected excerpt from version one' }] })
      expect(library.executionInputs(execution.execution_id)).toMatchObject({ frozen: true, selectionRevision: 1,
        items: [{ fileId: versionOne.file.fileId, versionId: versionOne.version.versionId, excerpt: 'selected excerpt from version one' }] })

      writeFileSync(source, 'selected excerpt from version two\n')
      const versionTwo = await library.importFile(source)
      const secondRefs = [{ fileId: versionTwo.file.fileId, versionId: versionTwo.version.versionId,
        purpose: 'next request', excerpt: 'selected excerpt from version two' }]
      library.stageSend({ requestId: 'task-source-v2', sessionId, mode: 'queue', refs: secondRefs })
      library.acceptedSend('task-source-v2')
      const secondMessage = userMessage('task-source-v2', 'Discuss a new passage for later.')
      context.emit('session/event', session, { type: 'user/message', seq: 14, data: { source: { kind: 'user', rpcId: 'task-source-v2' } } } as never)
      const duringRun = await preStep(secondMessage, 2)
      expect(snapshotJsonValue(duringRun.messages)).toEqual(duringRun.messages)
      expect(library.selection(task.task_id)).toMatchObject({ revision: 2,
        refs: [{ versionId: versionTwo.version.versionId, excerpt: 'selected excerpt from version two' }] })
      expect(library.executionInputs(execution.execution_id)).toMatchObject({ frozen: true,
        items: [{ versionId: versionOne.version.versionId, excerpt: 'selected excerpt from version one' }] })
      const secondInjected = duringRun.messages.find((message: UserMessage) => message.source?.kind === 'plugin:athena-library')
      expect(secondInjected?.source).toMatchObject({ form: 'input-snapshot', executionId: execution.execution_id,
        refs: [{ versionId: versionOne.version.versionId, excerpt: 'selected excerpt from version one' }] })

      const oldBinding = work.binding('task-source-v1')!
      library.setSelection(task.task_id, [{ fileId: versionOne.file.fileId, versionId: versionOne.version.versionId,
        purpose: 'manual after newer message' }], 2)
      runtime.remember(oldBinding)
      expect(library.selection(task.task_id)).toMatchObject({ revision: 3,
        refs: [{ versionId: versionOne.version.versionId, purpose: 'manual after newer message' }] })
    } finally { dispose() }

    const legacySessionId = 'legacy-session' as SessionId
    const legacyTask = work.createTask({ title: 'Migrated task', objective: 'Keep prior execution behavior', complex: false, sessionId: legacySessionId })
    const legacyExecution = work.startExecution({ taskId: legacyTask.task_id, sessionId: legacySessionId })
    expect(library.executionInputs(legacyExecution.execution_id)).toMatchObject({ frozen: false, items: [] })
    library.stageSend({ requestId: 'legacy-discussion', sessionId: legacySessionId, mode: 'queue', refs: [
      { fileId: versionOne.file.fileId, versionId: versionOne.version.versionId, purpose: 'discuss old task', excerpt: 'selected excerpt from version one' },
    ] })
    library.acceptedSend('legacy-discussion')
    const legacyBinding = work.upsertBinding({ requestId: 'legacy-discussion', sessionId: legacySessionId,
      taskId: legacyTask.task_id, executionId: legacyExecution.execution_id, userSeq: 4, origin: 'human' })
    library.bindSendMessage('legacy-discussion', legacySessionId, 4)
    libraryRuntime.onBinding(legacyBinding)
    const legacyDiscussion = await libraryRuntime.augmentContext(legacyBinding, { kind: 'enter',
      messages: [userMessage('legacy-discussion', 'Discuss this reference with the old task.')] })
    if (legacyDiscussion.kind !== 'enter') throw new Error('Expected a legacy discussion')
    expect(snapshotJsonValue(legacyDiscussion.messages)).toEqual(legacyDiscussion.messages)
    const legacyContext = legacyDiscussion.messages.find((message: UserMessage) => message.source?.kind === 'plugin:athena-library')
    expect(legacyContext?.source).toMatchObject({ form: 'message-references', requestId: 'legacy-discussion' })
    expect(legacyContext?.source).not.toHaveProperty('executionId')
    expect(legacyContext?.content[0]).toMatchObject({ type: 'text', text: '### work-input.md · v1 · discuss old task\nselected excerpt from version one' })
    expect(library.executionInputs(legacyExecution.execution_id).frozen).toBe(false)
  })
})
