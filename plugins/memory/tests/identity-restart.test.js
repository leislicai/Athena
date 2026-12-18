import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync, statSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { MemoryDb, newId } from '../../../vendor/dsh-meow-memory/lib/index.js';
import { createMemoryService } from '../service.js';
import { deleteArchivedMemory } from '../archived-memory.js';

test('Athena memory ids, provenance, CRUD, and selection survive meow-memory reopen migration', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'athena-memory-identity-'));
  const workspace = join(directory, 'personal-memory');
  const memoryPath = join(workspace, '.dsh-meow', 'memory.db');
  const metadataPath = join(directory, 'athena-memory.sqlite');
  mkdirSync(join(workspace, '.dsh-meow'), { recursive: true });
  const categories = ['preference', 'habit'];
  const requests = categories.map((category, index) => ({
    id: randomUUID(), category, content: `Saved ${category} statement ${index + 1}.`,
    source_user_request_id: `user-request-${index + 1}`, source_tool_call_id: `call-${index + 1}`,
    source_user_seq: 100 + index, source_task_id: `task-${index + 1}`,
  }));
  const createdAt = new Date().toISOString();
  const db = new DatabaseSync(metadataPath);
  db.exec(`CREATE TABLE memory_requests (
    id TEXT PRIMARY KEY, workspace TEXT NOT NULL, session_id TEXT NOT NULL, category TEXT NOT NULL,
    content TEXT NOT NULL, state TEXT NOT NULL, backend_id TEXT, created_at TEXT NOT NULL,
    save_origin TEXT NOT NULL, source_user_request_id TEXT, source_tool_call_id TEXT,
    source_user_seq INTEGER, source_task_id TEXT, source_task_title TEXT,
    revision INTEGER NOT NULL, updated_at TEXT NOT NULL)`);
  let memoryDb = new MemoryDb(memoryPath);
  const oldIds = new Map();
  for (const request of requests) {
    const oldId = request.id;
    oldIds.set(oldId, oldId);
    memoryDb.insert({ id: oldId, level: 'user', content: request.content, project: '全局', importance: 3,
      source_session: 'session-restart', keywords: [request.category, `athena-request:${request.id}`] });
    db.prepare(`INSERT INTO memory_requests
      (id,workspace,session_id,category,content,state,backend_id,created_at,save_origin,
       source_user_request_id,source_tool_call_id,source_user_seq,source_task_id,source_task_title,revision,updated_at)
      VALUES (?,?,?,?,?,'saved',?,?,?,?,?,?,?,NULL,1,?)`).run(request.id, workspace, 'session-restart', request.category,
      request.content, oldId, createdAt, 'explicit', request.source_user_request_id, request.source_tool_call_id,
      request.source_user_seq, request.source_task_id, createdAt);
  }
  memoryDb.close();

  // Opening the real meow-memory database runs its shipped migration and rewrites UUID row ids.
  memoryDb = new MemoryDb(memoryPath);
  const migratedRows = memoryDb.list('user');
  assert.equal(migratedRows.length, requests.length);
  for (const request of requests) {
    const row = migratedRows.find(item => item.keywords.includes(`athena-request:${request.id}`));
    assert.ok(row);
    assert.notEqual(row.id, oldIds.get(request.id));
    assert.match(row.id, /^[0-9a-z]{9}-/);
  }
  const editedRequest = requests[0];
  const editedPhysical = migratedRows.find(row => row.keywords.includes(`athena-request:${editedRequest.id}`));
  const editedContent = 'User edited this memory before restart.';
  assert.equal(memoryDb.update('user', editedPhysical.id, { content: editedContent }, editedPhysical.revision), true);
  const editedRevision = editedPhysical.revision + 1;
  memoryDb.close();
  memoryDb = new MemoryDb(memoryPath);

  const backend = {
    findByRequestMarker(requestId) {
      const marker = `athena-request:${requestId}`;
      return memoryDb.list('user').filter(row => row.keywords.includes(marker));
    },
    async save(request) {
      const existing = this.findByRequestMarker(request.id);
      if (existing.length > 1) throw new Error('ambiguous marker');
      if (existing.length === 1) return existing[0];
      return memoryDb.insert({ id: newId(Date.parse(request.created_at)), level: 'user', content: request.content,
        project: '全局', importance: 3, source_session: request.session_id,
        keywords: [request.category, `athena-request:${request.id}`] });
    },
    list(state) { return ['user','project','fact','lesson','topic','rules','soul'].flatMap(level => memoryDb.list(level, { status: state })); },
    contextSelection() { return { injectedIds: [...selectedPhysicalIds] }; },
    markContextRows(_session, ids) { markedPhysicalIds = ids; },
    updateWithRevision(id, patch, expectedRevision) {
      const match = memoryDb.findByIdAll(id);
      return match.length === 1 && memoryDb.update(match[0].level, id, patch, expectedRevision);
    },
    updateStatus(id, status, expectedRevision) { return this.updateWithRevision(id, { status }, expectedRevision); },
    permanentlyDelete(id) { return deleteArchivedMemory(memoryPath, ['soul','user','project','fact','lesson','topic','rules'], id); },
  };
  let selectedPhysicalIds = migratedRows.map(row => row.id);
  let markedPhysicalIds = [];
  const jsonPath = join(directory, 'memories.json');
  const openService = (missingEngine = false) => createMemoryService({
    backend, databasePath: metadataPath, memoryDatabasePath: memoryPath, jsonPath, missingEngine,
  });
  let memory = openService();
  try {
    const listed = memory.list('active');
    assert.equal(listed.length, requests.length);
    for (const request of requests) {
      const row = listed.find(item => item.memoryId === request.id);
      assert.ok(row, `stable id restored for ${request.category}`);
      if (request.id === editedRequest.id) {
        assert.equal(row.content, editedContent);
        assert.equal(row.revision, editedRevision);
      }
      assert.equal(row.sourceUserRequestId, request.source_user_request_id);
      assert.equal(row.sourceToolCallId, request.source_tool_call_id);
      assert.equal(row.sourceUserSeq, request.source_user_seq);
      assert.equal(row.sourceTaskId, request.source_task_id);
      assert.equal((await memory.get({ memoryRequestId: request.id })).memoryId, request.id);
    }
    assert.deepEqual(memory.contextRows({ id: 'session-restart' }).map(row => row.memoryId).sort(), requests.map(row => row.id).sort());
    memory.markContextRows({ id: 'session-restart' }, requests.map(row => row.id));
    assert.deepEqual(markedPhysicalIds.sort(), migratedRows.map(row => row.id).sort());

    const fresh = await memory.saveFromUser({ category: 'habit', content: 'New stable memory after migration.' },
      { cwd: workspace, id: 'session-restart' }, { sourceUserRequestId: 'new-user-request', sourceToolCallId: 'new-call', sourceUserSeq: 200 });
    const freshPhysical = backend.findByRequestMarker(fresh.memoryId);
    assert.equal(fresh.memoryId, fresh.memoryRequestId);
    assert.equal(freshPhysical.length, 1);
    assert.match(freshPhysical[0].id, /^[0-9a-z]{9}-/);
    assert.notEqual(freshPhysical[0].id, fresh.memoryId);

    const manual = await memory.saveFromUser({ content: '输出文档时，日期统一使用 YYYY/MM/DD 格式。' },
      { cwd: workspace, id: 'session-restart' });
    assert.equal(manual.item.category, 'preference');
    const changed = await memory.update({ memoryId: manual.memoryId, content: '开发完成后，先跑测试再交付。', expectedRevision: manual.revision });
    assert.equal(changed.item.category, 'habit');
    assert.equal(backend.findByRequestMarker(manual.memoryId).length, 1);
    assert.equal(backend.findByRequestMarker(manual.memoryId)[0].keywords[0], 'habit');
    await assert.rejects(() => memory.update({ memoryId: manual.memoryId, content: '统一用中文', expectedRevision: manual.revision }), /revision conflict/);

    // A second real close/reopen keeps the physical id and the stable Athena id mapping.
    memory.close();
    memoryDb.close();
    memoryDb = new MemoryDb(memoryPath);
    memory = openService();
    const reopenedManual = await memory.get({ memoryId: manual.memoryId });
    assert.equal(reopenedManual.item.category, 'habit');
    assert.equal(reopenedManual.item.content, changed.item.content);
    assert.equal(reopenedManual.item.memoryId, manual.memoryId);
    const reopenedFresh = await memory.get({ memoryId: fresh.memoryId });
    assert.equal(reopenedFresh.item.memoryId, fresh.memoryId);
    assert.equal(reopenedFresh.item.sourceUserRequestId, 'new-user-request');
    assert.equal(reopenedFresh.item.sourceUserSeq, 200);
    selectedPhysicalIds = memoryDb.list('user').filter(row => row.status === 'active').map(row => row.id);
    assert.ok(memory.contextRows({ id: 'session-restart' }).some(row => row.memoryId === fresh.memoryId));

    const target = memory.list('active').find(row => row.memoryId === listed[0].memoryId);
    const updated = await memory.update({ memoryId: target.memoryId, content: 'Edited after reopen.', expectedRevision: target.revision });
    assert.equal(updated.item.memoryId, target.memoryId);
    assert.equal(updated.item.content, 'Edited after reopen.');
    const archived = await memory.archive({ memoryId: target.memoryId, expectedRevision: updated.revision });
    assert.equal(archived.item.memoryId, target.memoryId);
    const restored = await memory.restore({ memoryId: target.memoryId, expectedRevision: archived.revision });
    assert.equal(restored.item.memoryId, target.memoryId);

    const toDelete = memory.list('active').find(row => row.memoryId === listed[1].memoryId);
    const archivedForDelete = await memory.archive({ memoryId: toDelete.memoryId, expectedRevision: toDelete.revision });
    await memory.permanentlyDelete({ memoryId: toDelete.memoryId, expectedRevision: archivedForDelete.revision });
    assert.equal(memory.list('active').some(row => row.memoryId === toDelete.memoryId), false);
    const persisted = new DatabaseSync(metadataPath);
    assert.equal(persisted.prepare('SELECT 1 FROM memory_requests WHERE id=?').get(toDelete.memoryId), undefined);
    persisted.close();
    const remainingRequest = requests.find(request => request.id !== toDelete.memoryId);
    assert.equal(memory.list('active').find(row => row.memoryId === remainingRequest.id).sourceUserSeq, remainingRequest.source_user_seq);

    const json = readFileSync(jsonPath, 'utf8');
    assert.equal(statSync(jsonPath).mode & 0o777, 0o600);
    assert.equal(JSON.parse(json).version, 1);
    assert.ok(!json.includes(toDelete.memoryId));
    const before = memory.list('active').sort((a,b) => a.memoryId.localeCompare(b.memoryId));
    memory.close();
    memoryDb.close();
    rmSync(metadataPath);
    rmSync(memoryPath);
    memoryDb = new MemoryDb(memoryPath);
    memory = openService(true);
    assert.deepEqual(memory.list('active').sort((a,b) => a.memoryId.localeCompare(b.memoryId)), before);
    assert.equal((await memory.get({ memoryId: manual.memoryId })).item.category, 'habit');
  } finally {
    memory.close();
    memoryDb.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
