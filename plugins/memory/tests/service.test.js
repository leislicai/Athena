import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { classifyMemory } from '../classify.js';
import { createMemoryService } from '../service.js';

test('memory save policy, revision CAS, archive, restore, and archived-only deletion', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'athena-memory-service-'));
  const rows = new Map();
  const events = [];
  const backend = {
    async save(request) {
      const current = rows.get(request.id);
      if (current) return current;
      const at = new Date().toISOString();
      const row = { id: request.id, content: request.content, status: 'active', keywords: [request.category],
        source_session: request.session_id, created_at: at, updated_at: at, revision: 1 };
      rows.set(row.id, row);
      return row;
    },
    list(state) { return [...rows.values()].filter(row => row.status === state); },
    contextSelection() { return { injectedIds: [...rows.keys()] }; },
    async updateWithRevision(id, patch, expectedRevision) {
      const row = rows.get(id);
      if (!row || row.revision !== expectedRevision) return false;
      Object.assign(row, patch, { revision: row.revision + 1, updated_at: new Date().toISOString() });
      return true;
    },
    async updateStatus(id, status, expectedRevision) { return this.updateWithRevision(id, { status }, expectedRevision); },
    async permanentlyDelete(id) { rows.delete(id); },
  };
  const memory = createMemoryService({ backend, databasePath: join(directory, 'memory.sqlite') });
  memory.setEventSink(event => events.push(event));
  const session = { cwd: directory, id: 'session-memory-policy' };
  try {
    const preference = await memory.propose({ category: 'preference', content: 'Start reports with the conclusion.' }, session);
    assert.equal(preference.status, 'saved');
    assert.equal(preference.item.saveOrigin, 'automatic');
    assert.equal(memory.contextRows(session).length, 1);

    await assert.rejects(() => memory.propose({ category: 'role', content: 'Own customer research.' }, session), /不支持的记忆类型/);
    await assert.rejects(() => memory.saveFromUser({ category: 'goal', content: 'Finish the study.' }, session), /不支持的记忆类型/);
    assert.deepEqual(memory.pending(), []);
    assert.equal(memory.contextRows(session).length, 1);
    const updated = await memory.update({ memoryId: preference.memoryId, content: 'Lead reports with a recommendation.', expectedRevision: preference.revision });
    await assert.rejects(() => memory.update({ memoryId: preference.memoryId, content: 'Stale edit.', expectedRevision: preference.revision }), /revision conflict/);
    assert.equal(updated.revision, preference.revision + 1);

    const explicit = await memory.saveFromUser({ category: 'habit', content: 'Keep the weekly review.' }, session);
    assert.equal(explicit.item.saveOrigin, 'explicit');
    assert.equal(explicit.state, 'active');
    const archived = await memory.archive({ memoryId: explicit.memoryId, expectedRevision: explicit.revision });
    assert.equal(archived.state, 'archived');
    await assert.rejects(() => memory.permanentlyDelete({ memoryId: explicit.memoryId, expectedRevision: archived.revision - 1 }), /revision conflict/);
    await assert.rejects(() => memory.permanentlyDelete({ memoryId: preference.memoryId, expectedRevision: updated.revision }), /已归档/);
    const restored = await memory.restore({ memoryId: explicit.memoryId, expectedRevision: archived.revision });
    assert.equal(restored.state, 'active');
    const archivedAgain = await memory.archive({ memoryId: explicit.memoryId, expectedRevision: restored.revision });
    const deleted = await memory.permanentlyDelete({ memoryId: explicit.memoryId, expectedRevision: archivedAgain.revision });
    assert.equal(deleted.revision, archivedAgain.revision + 1);
    assert.ok(events.some(event => event.type === 'memory/changed' && event.memoryId === preference.memoryId));
  } finally {
    memory.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

test('automatic context rows follow the injection selection without changing seen state', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'athena-memory-selection-'));
  const rows = new Map();
  let selectedId;
  let markCalls = 0;
  const backend = {
    async save(request) {
      const row = { id: request.id, content: request.content, status: 'active', keywords: [request.category], source_session: request.session_id,
        created_at: new Date().toISOString(), updated_at: new Date().toISOString(), revision: 1 };
      rows.set(row.id, row);
      return row;
    },
    list(state) { return [...rows.values()].filter(row => row.status === state); },
    contextSelection() { return { injectedIds: [selectedId] }; },
    markContextRows() { markCalls += 1; },
    async updateWithRevision() { return false; },
    async updateStatus() { return false; },
    async permanentlyDelete(id) { rows.delete(id); },
  };
  const memory = createMemoryService({ backend, databasePath: join(directory, 'memory.sqlite') });
  memory.setEventSink(() => {});
  try {
    const first = await memory.saveFromUser({ category: 'preference', content: 'The selected injected memory.' }, { cwd: directory, id: 'session-selection' });
    selectedId = first.memoryId;
    await memory.saveFromUser({ category: 'habit', content: 'Available but not automatically injected.' }, { cwd: directory, id: 'session-selection' });
    const available = memory.availableRows();
    const selected = memory.contextRows({ id: 'session-selection' });
    assert.deepEqual(selected.map(row => row.memoryId), [selectedId]);
    assert.equal(available.length, 2);
    memory.contextRows({ id: 'session-selection' });
    assert.equal(markCalls, 0);
  } finally {
    memory.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

test('classifies the working method separately from the output format without asking the user', () => {
  for (const content of ['日期统一使用 YYYY/MM/DD', '汇报时先说结论，再列依据', 'PPT 使用简洁商务风格', '默认使用中文回复', 'Keep answers concise.']) {
    assert.equal(classifyMemory(content), 'preference', content);
  }
  for (const content of ['开始复杂任务前先提交计划', '开发完成后主动进行测试', '调研时优先查阅官方资料', '生成文件后主动检查排版', 'Run tests before delivery.']) {
    assert.equal(classifyMemory(content), 'habit', content);
  }
  assert.equal(classifyMemory('沿用上次约定', 'habit'), 'habit');
});
