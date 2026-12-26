import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, onTestFinished, vi } from 'vitest'
import { openWorkDatabase } from '../../service/work/schema.ts'
import { WorkStore } from '../../service/work/store.ts'
import { LibraryStore } from '../../service/library/store.ts'

async function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'athena-reference-'))
  const db = await openWorkDatabase(':memory:')
  onTestFinished(() => { db.close(); rmSync(root, { recursive: true, force: true }) })
  db.exec(`INSERT INTO tasks(task_id,title,objective,session_id,status,complexity,created_at,updated_at)
      VALUES ('task','Task','Test','main','running','simple','a','a');
    INSERT INTO executions(execution_id,task_id,session_id,status,started_at)
      VALUES ('ex','task','main','running','a');
    INSERT INTO execution_input_manifests(execution_id,selection_revision,frozen_at) VALUES ('ex',3,'2026-02-01');
    INSERT INTO library_files(file_id,name,source_kind,current_version_id,created_at,updated_at)
      WITH RECURSIVE cycle(n) AS (VALUES(1) UNION ALL SELECT n+1 FROM cycle WHERE n<103)
      SELECT printf('f%03d',n),'Same.pdf','imported',printf('b%03d',n),'a','b' FROM cycle;
    INSERT INTO library_sources(file_id,source_key,display_path) SELECT file_id,file_id,name FROM library_files;
    INSERT INTO library_file_versions(version_id,file_id,version_number,sha256,bytes,mime_type,storage_locator,created_at)
      SELECT 'a'||substr(file_id,2),file_id,1,'first',10,'application/pdf','unused','a' FROM library_files
      UNION ALL SELECT current_version_id,file_id,2,'last',12,'application/pdf','unused','b' FROM library_files;
    INSERT INTO resource_links(link_id,file_id,version_id,target_kind,target_id,purpose,created_at)
      SELECT file_id,file_id,version_id,'goal','goal','test','2026-07-01' FROM library_file_versions WHERE version_number=1;
    INSERT INTO execution_file_inputs(execution_id,file_id,version_id,sha256,purpose,source_request_id)
      SELECT 'ex',file_id,version_id,'first','input','request' FROM library_file_versions WHERE version_number=1`)
  return { db, root, library: new LibraryStore(db, join(root, 'managed')) }
}

it('reads a UTF-8 page at byte boundaries, treating only an initial BOM as a signature', async () => {
  const { db, root, library } = await fixture()
  const path = join(root, 'unicode.md')
  const body = '\uFEFF第一行🌳\r\n\uFEFF下一行\r\r\n\n\r末\n'
  writeFileSync(path, body)
  const { file: { fileId }, version: { versionId } } = await library.importFile(path)
  const lines = body.slice(1).split(/\r?\n/)
  for (let offset = 1; offset <= lines.length + 1; offset++) {
    for (const limit of [1, 2, 10]) {
      const selected = lines.slice(offset - 1, offset - 1 + limit)
      expect(await library.readText(fileId, versionId, offset, limit)).toMatchObject({
        lines: selected.length, text: selected.join('\n'), eof: offset - 1 + selected.length >= lines.length,
      })
    }
  }
  const prepare = vi.spyOn(db, 'prepare')
  try {
    expect((await library.readAllContent(fileId, versionId)).content).toBe(lines.join('\n'))
    expect((await library.readAllContent(fileId, versionId, { excerpt: '第一行🌳' })).content).toBe('第一行🌳')
    expect(prepare).toHaveBeenCalledTimes(2)
  } finally { prepare.mockRestore() }
})

it('validates UTF-8 and rejects NUL bytes beyond the visible page, even for a matching file hash', async () => {
  const { root, library } = await fixture()
  const path = join(root, 'binary.pdf')
  for (const suffix of [[0xF0, 0x9F], [0x00]]) {
    const original = Buffer.concat([Buffer.from('Visible\nHidden'), Buffer.from(suffix)])
    writeFileSync(path, original)
    const { file: { fileId }, version: { versionId } } = await library.importFile(path)
    await expect(library.readText(fileId, versionId, 1, 1)).rejects.toThrow(/UTF-8|binary/)
    await expect(library.readAllText(fileId, versionId)).rejects.toThrow()
    const tail = await library.readVersionBytes(fileId, versionId, original.length - 2, 3)
    expect(tail.bytesBase64).toBe(original.subarray(-2).toString('base64'))
    expect(tail.eof).toBe(true)
  }
})

it('pages citations and frozen inputs before decoding, with deterministic ties and exact version labels', async () => {
  const { db, library } = await fixture()
  const links = (cursor?: string) => library.links('goal', 'goal', cursor, 100)
  const inputs = (cursor?: string) => library.executionInputs('ex', cursor)
  expect([...links().items, ...links('100').items]).toEqual(library.goalMaterials('goal'))
  for (const read of [links, inputs]) {
    expect(read().nextCursor).toBe('100')
    expect(read('100').items.map(item => item.versionId)).toEqual(['a101', 'a102', 'a103'])
    expect(read('100').nextCursor).toBeUndefined()
    expect(read('103').items).toEqual([])
    expect(() => read('-1')).toThrow('invalid page cursor')
    expect(() => read('1.5')).toThrow('invalid page cursor')
  }
  expect(inputs('100')).toMatchObject({ frozen: true, selectionRevision: 3 })
  expect(inputs('100').items[0]).toMatchObject({ versionNumber: 1, sha256: 'first', sourceRequestId: 'request' })
  db.exec(`UPDATE resource_links SET location_json='invalid' WHERE file_id='f101';
    UPDATE execution_file_inputs SET block_ids_json='invalid' WHERE file_id='f101'`)
  for (const read of [links, inputs]) {
    expect(read().items).toHaveLength(100)
    expect(() => read('100')).toThrow()
  }
  expect(() => library.goalMaterials('goal')).toThrow()
  expect(() => library.links('goal', 'goal', undefined, 1.5)).toThrow('invalid page size')
})

it('reads selection labels in submitted order with bounded queries, and rejects foreign version IDs', async () => {
  const { db, library } = await fixture()
  const selection = [
    { fileId: 'f003', versionId: 'b003', purpose: 'latest' },
    { fileId: 'f001', versionId: 'a001', purpose: 'early', excerpt: 'Quote' },
    { fileId: 'f003', versionId: 'a003', purpose: 'first', sourceExtractionId: 'pdf', blockIds: ['block'] },
  ]
  db.prepare("INSERT INTO task_file_input_selections VALUES ('task',7,?,'today')").run(JSON.stringify(selection))
  const prepare = vi.spyOn(db, 'prepare')
  try {
    const current = library.selection('task')
    expect(prepare.mock.calls.length).toBeLessThanOrEqual(2)
    expect(current).toMatchObject({ revision: 7, refs: selection })
    expect(current.refs.map(ref => ref.versionNumber)).toEqual([2, 1, 1])
  } finally { prepare.mockRestore() }
  db.exec(`UPDATE task_file_input_selections SET refs_json=json_set(refs_json,'$[1].versionId','a002');
    UPDATE resource_links SET version_id='a002' WHERE file_id='f001';
    UPDATE execution_file_inputs SET version_id='a002' WHERE file_id='f001'`)
  expect(() => library.selection('task')).toThrow('unknown file version')
  expect(() => library.goalMaterials('goal')).toThrow('unknown file version')
  expect(() => library.executionInputs('ex')).toThrow('unknown file version')
})

it('merges opens, frozen inputs and message activity per file without counting goal links', async () => {
  const { db, library } = await fixture()
  db.exec(`DELETE FROM execution_file_inputs WHERE file_id NOT IN ('f002','f003','f004');
    INSERT INTO resource_links(link_id,file_id,version_id,target_kind,target_id,purpose,created_at)
      VALUES ('m2','f002','a002','message','main:1','read','2026-01-01'),
             ('m3','f003','b003','message','main:2','read','2026-03-01');
    INSERT INTO library_preferences(file_id,opened_at) VALUES ('f004','2026-04-01'),('f003','2026-01-01'),('f005','2026-01-01');
    INSERT INTO library_preferences(file_id,opened_at,removed_at) VALUES ('f006','2026-05-01','2026-06-01');
    INSERT INTO resource_links(link_id,file_id,version_id,target_kind,target_id,purpose,created_at)
      VALUES ('m7','f007','a007','message','main:7','read','2026-01-01')`)
  const first = await library.list({ view: 'recent', limit: 2 })
  expect(first.items.map(row => [row.fileId, row.lastUsedAt])).toEqual([['f004','2026-04-01'], ['f003','2026-03-01']])
  expect((await library.list({ view: 'recent', cursor: first.nextCursor! })).items)
    .toMatchObject([{ fileId: 'f002', lastUsedAt: '2026-02-01' }, { fileId: 'f007' }, { fileId: 'f005' }])
  expect((await library.list({ view: 'recent', query: 'same', sort: 'name' })).items.map(row => row.fileId))
    .toEqual(['f007', 'f005', 'f004', 'f003', 'f002'])
  expect((await library.list({ sort: 'used', cursor: '5', limit: 1 })).items[0]?.lastUsedAt).toBeUndefined()
  expect((await library.list({ sort: 'used', limit: 3 })).items.map(row => row.fileId)).toEqual(['f004','f003','f002'])
  expect((await library.list({})).items[0]?.lastUsedAt).toBeUndefined()
})

it('selects the latest extraction separately for every version in one history query', async () => {
  const { db, library } = await fixture()
  db.exec(`INSERT INTO library_document_extractions(extraction_id,file_id,version_id,extractor_name,extractor_version,state,created_at,updated_at)
    VALUES ('first','f001','a001','pdf','1','failed','a','a'),('second','f001','a001','pdf','2','ready','a','b'),
           ('third','f001','b001','pdf','1','partial','a','a')`)
  const prepare = vi.spyOn(db, 'prepare')
  try {
    const value = await library.fileDetail('f001')
    expect(prepare.mock.calls.length).toBeLessThanOrEqual(2)
    expect(value.versions).toMatchObject([
      { versionId: 'b001', extractionId: 'third', extractionState: 'partial' },
      { versionId: 'a001', extractionId: 'second', extractionState: 'ready' },
    ])
    expect(library.versionValueFor('f001', 'a001')).toEqual(value.versions[1])
    expect(() => library.versionValueFor('f001', 'a002')).toThrow('unknown file version')
  } finally { prepare.mockRestore() }
})

it('shows a message artifact only under its recorded owner and file version', async () => {
  const { db } = await fixture()
  const work = new WorkStore(db)
  const artifact = work.registerArtifact({ taskId: 'task', fileId: 'f001', versionId: 'a001', executionId: 'ex',
    description: 'Report', kind: 'deliverable' })
  const bind = db.prepare("INSERT INTO message_artifact_versions VALUES ('main',?,?,'a001')")
  bind.run(11, artifact)
  bind.run(13, artifact)
  const messages = () => work.messageArtifactRecords('main', [11, 13])
  expect(messages().get(11)).toMatchObject([{ file_id: 'f001', version_number: 1, message_seq: 11 }])
  expect(messages().get(13)).toMatchObject([{ file_id: 'f001', version_number: 1, message_seq: 13 }])
  db.exec("UPDATE athena_artifacts SET file_id='f002'")
  expect(messages().size).toBe(0)
  db.exec("UPDATE athena_artifacts SET file_id='f001'; UPDATE athena_artifact_versions SET task_id='other'")
  expect(messages().size).toBe(0)
})

it('pins a whole selection with constant prepares and rolls back a mixed batch', async () => {
  const { db, library } = await fixture()
  const ids = library.goalMaterials('goal').map(item => item.fileId)
  const prepare = vi.spyOn(db, 'prepare')
  try {
    expect(library.organize({ action: 'pin', fileIds: [...ids, ids[0]!] })).toEqual({ updated: ids.length })
    expect(prepare.mock.calls.length).toBeLessThanOrEqual(2)
  } finally { prepare.mockRestore() }
  library.organize({ action: 'remove', fileIds: ['f002'] })
  library.organize({ action: 'unpin', fileIds: ['f001'] })
  expect(() => library.organize({ action: 'pin', fileIds: ['f001','f002'] })).toThrow('unavailable')
  expect(library.file('f001').pinnedAt).toBeUndefined()
  expect(library.file('f002').removedAt).toBeDefined()
  expect(library.file('f003').pinnedAt).toBeDefined()
})
