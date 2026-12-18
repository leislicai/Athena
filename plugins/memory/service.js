import { personalJson } from './personal-json.js';
import { classifyMemory } from './classify.js';
import { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';
import { mkdirSync, existsSync } from 'node:fs';
import { dirname } from 'node:path';
import { MEMORY_CATEGORIES, pruneRetiredMemories } from './retired-memory.js';

const categories = new Set(MEMORY_CATEGORIES);
const states = new Set(['active', 'pending', 'archived']);

export function createMemoryService({ backend, databasePath, memoryDatabasePath, jsonPath, missingEngine = false }) {
  mkdirSync(dirname(databasePath), { recursive: true });
  const missingRequests = !existsSync(databasePath);
  const db = new DatabaseSync(databasePath);
  db.exec('PRAGMA busy_timeout = 5000');
  db.exec(`CREATE TABLE IF NOT EXISTS memory_requests (
    id TEXT PRIMARY KEY, workspace TEXT NOT NULL, session_id TEXT NOT NULL,
    category TEXT NOT NULL, content TEXT NOT NULL, state TEXT NOT NULL,
    backend_id TEXT, created_at TEXT NOT NULL, save_origin TEXT NOT NULL DEFAULT 'legacy',
    source_user_request_id TEXT, source_tool_call_id TEXT, source_user_seq INTEGER,
    source_task_id TEXT, source_task_title TEXT, revision INTEGER NOT NULL DEFAULT 1,
    updated_at TEXT NOT NULL DEFAULT '')`);
  const cols = new Set((db.prepare('PRAGMA table_info(memory_requests)').all()).map(row => row.name));
  for (const [name, ddl] of [
    ['save_origin', "TEXT NOT NULL DEFAULT 'legacy'"], ['source_user_request_id', 'TEXT'], ['source_tool_call_id', 'TEXT'],
    ['source_user_seq', 'INTEGER'], ['source_task_id', 'TEXT'], ['source_task_title', 'TEXT'], ['revision', 'INTEGER NOT NULL DEFAULT 1'], ['updated_at', "TEXT NOT NULL DEFAULT ''"],
  ]) if (!cols.has(name)) db.exec(`ALTER TABLE memory_requests ADD COLUMN ${name} ${ddl}`);
  db.exec("UPDATE memory_requests SET updated_at = created_at WHERE updated_at = ''");
  let publish;
  try {
    pruneRetiredMemories(db, memoryDatabasePath);
    publish = personalJson(db, jsonPath, memoryDatabasePath, { requests: missingRequests, engine: missingEngine });
  } catch (error) {
    db.close();
    throw error;
  }
  // Athena request ids are the stable public memory ids. The meow-memory row id
  // is an internal physical id and may have been rewritten by its legacy migration.
  // Recover only exact, unique marker matches; never guess across ambiguous rows.
  if (backend.findByRequestMarker) {
    const saved = db.prepare("SELECT id,backend_id,category,session_id FROM memory_requests WHERE state='saved' AND backend_id IS NOT NULL").all();
    for (const request of saved) {
      const matches = backend.findByRequestMarker(request.id);
      if (matches.length !== 1) continue;
      const row = matches[0];
      if (!row.keywords?.includes(request.category) || (request.session_id && row.source_session !== request.session_id)) continue;
      if (row.id !== request.backend_id) {
        db.prepare("UPDATE memory_requests SET backend_id=? WHERE id=? AND state='saved' AND backend_id=?")
          .run(row.id, request.id, request.backend_id);
      }
    }
  }
  publish();
  let eventSink = () => {};
  let toolProvenanceResolver = () => ({});
  const emit = event => { publish(); try { eventSink(event); } catch (error) { console.error('[athena-memory] event sink failed', error); } };

  function prepare(input, session, saveOrigin, provenance = {}) {
    if (input.category !== undefined && !categories.has(input.category)) throw new Error('不支持的记忆类型。');
    const content = input.content?.trim();
    if (!content) throw new Error('请补充需要记住的内容。');
    if (!session?.cwd || !session?.id) throw new Error('请先选择当前工作。');
    const at = new Date().toISOString();
    return { id: randomUUID(), workspace: session.cwd, session_id: session.id, category: input.category ?? classifyMemory(content), content,
      state: 'pending', backend_id: null, created_at: at, save_origin: saveOrigin,
      source_user_request_id: provenance.sourceUserRequestId ?? null,
      source_tool_call_id: provenance.sourceToolCallId ?? null,
      source_user_seq: provenance.sourceUserSeq ?? null,
      source_task_id: input.sourceTaskId ?? provenance.sourceTaskId ?? null,
      source_task_title: provenance.sourceTaskTitle ?? null, revision: 1, updated_at: at };
  }
  function persist(request) {
    db.prepare(`INSERT INTO memory_requests
      (id,workspace,session_id,category,content,state,backend_id,created_at,save_origin,source_user_request_id,source_tool_call_id,source_user_seq,source_task_id,source_task_title,revision,updated_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(request.id, request.workspace, request.session_id, request.category, request.content,
      request.state, request.backend_id, request.created_at, request.save_origin, request.source_user_request_id,
      request.source_tool_call_id, request.source_user_seq, request.source_task_id, request.source_task_title, request.revision, request.updated_at);
    publish();
  }
  function requestRow(row) {
    return { memoryRequestId: row.id, ...(row.backend_id ? { memoryId: row.id } : {}), category: row.category,
      content: row.content, state: row.state === 'pending' || row.state === 'committing' ? 'pending' : 'active',
      saveOrigin: row.save_origin, ...(row.source_user_request_id ? { sourceUserRequestId: row.source_user_request_id } : {}),
      ...(row.source_tool_call_id ? { sourceToolCallId: row.source_tool_call_id } : {}), ...(row.source_user_seq == null ? {} : { sourceUserSeq: row.source_user_seq }),
      ...(row.source_task_id ? { sourceTaskId: row.source_task_id } : {}), ...(row.source_task_title ? { sourceTaskTitle: row.source_task_title } : {}),
      sourceSessionId: row.session_id, createdAt: row.created_at, updatedAt: row.updated_at || row.created_at, revision: row.revision };
  }
  function getRequest(id) { return db.prepare('SELECT * FROM memory_requests WHERE id=?').get(id); }
  async function commit(request) {
    const stored = await backend.save(request);
    const at = new Date().toISOString();
    db.prepare("UPDATE memory_requests SET state='saved', backend_id=?, revision=revision+1, updated_at=? WHERE id=? AND state IN ('pending','committing')")
      .run(stored.id, at, request.id);
    const item = rowsWithMeta().find(row => row.memoryRequestId === request.id);
    emit({ type: 'memory/changed', memoryRequestId: request.id, memoryId: request.id, revision: item?.revision ?? stored.revision ?? 1, state: 'active', saveOrigin: request.save_origin,
      category: request.category,
      ...(request.source_user_request_id ? { sourceUserRequestId: request.source_user_request_id } : {}),
      ...(request.source_tool_call_id ? { sourceToolCallId: request.source_tool_call_id } : {}),
      ...(request.source_user_seq == null ? {} : { sourceUserSeq: request.source_user_seq }), sourceSessionId: request.session_id,
      ...(request.source_task_id ? { sourceTaskId: request.source_task_id } : {}) });
    return { status: 'saved', state: 'active', memoryRequestId: request.id, memoryId: request.id, revision: item?.revision ?? stored.revision ?? 1,
      saveOrigin: request.save_origin, sourceUserRequestId: request.source_user_request_id, sourceToolCallId: request.source_tool_call_id,
      sourceTaskId: request.source_task_id, summary: `已记住：${request.content}`, item: item ? publicRow(item) : undefined };
  }
  const rowsWithMeta = () => {
    const all = backend.list('active').concat(backend.list('archived'));
    const byId = new Map(db.prepare('SELECT * FROM memory_requests WHERE backend_id IS NOT NULL').all().map(row => [row.backend_id, row]));
    return all.flatMap(row => {
      const meta = byId.get(row.id);
      const category = meta?.category ?? row.keywords?.[0];
      if (!categories.has(category)) return [];
      return { memoryRequestId: meta?.id, memoryId: meta?.id ?? row.id, backendId: row.id, category, content: row.content, state: row.status, saveOrigin: meta?.save_origin ?? 'legacy',
        ...(meta?.source_user_request_id ? { sourceUserRequestId: meta.source_user_request_id } : {}),
        ...(meta?.source_tool_call_id ? { sourceToolCallId: meta.source_tool_call_id } : {}),
        ...(meta?.source_user_seq == null ? {} : { sourceUserSeq: meta.source_user_seq }),
        ...(meta?.source_task_id ? { sourceTaskId: meta.source_task_id } : {}), ...(meta?.source_task_title ? { sourceTaskTitle: meta.source_task_title } : {}),
        sourceSessionId: meta?.session_id ?? row.source_session ?? '', createdAt: new Date(row.created_at).toISOString(), updatedAt: new Date(row.updated_at).toISOString(), revision: row.revision ?? 1 };
    });
  };
  const publicRow = row => { const { backendId, ...value } = row; return value; };
  const physicalId = memoryId => db.prepare('SELECT backend_id FROM memory_requests WHERE id=? AND state=\'saved\'').get(memoryId)?.backend_id ?? memoryId;
  const stableId = id => db.prepare('SELECT id FROM memory_requests WHERE backend_id=? AND state=\'saved\'').get(id)?.id ?? id;
  const list = state => {
    if (!states.has(state)) throw new Error('无效的记忆状态');
    const saved = rowsWithMeta().filter(row => row.state === state).map(publicRow);
    const pending = state === 'pending' ? db.prepare("SELECT * FROM memory_requests WHERE state='pending' ORDER BY created_at DESC").all().map(requestRow) : [];
    return saved.concat(pending);
  };
  const requireExpected = (row, expected) => { if (!row || row.revision !== expected) throw new Error('memory revision conflict'); };

  return {
    async propose(input, session, provenance = {}) {
      const request = prepare(input, session, 'automatic', provenance);
      persist(request);
      return commit(request);
    },
    async saveFromUser(input, session, provenance = {}) {
      const request = prepare(input, session, 'explicit', provenance);
      persist(request);
      return commit(request);
    },
    async confirm({ memoryRequestId, expectedRevision }) {
      const request = getRequest(memoryRequestId); requireExpected(request, expectedRevision);
      if (request.state === 'saved') return this.get({ memoryRequestId: request.id });
      if (request.state !== 'pending') throw new Error('这项记忆已处理。');
      db.prepare("UPDATE memory_requests SET save_origin='confirmed',revision=revision+1,updated_at=? WHERE id=? AND revision=?").run(new Date().toISOString(), memoryRequestId, expectedRevision);
      request.save_origin = 'confirmed'; request.revision += 1;
      return commit(request);
    },
    async editPendingAndConfirm({ memoryRequestId, content, expectedRevision }) {
      const request = getRequest(memoryRequestId); requireExpected(request, expectedRevision);
      if (request.state !== 'pending') throw new Error('这项记忆已处理。');
      const next = content?.trim(); if (!next) throw new Error('请补充需要记住的内容。');
      const at = new Date().toISOString();
      const result = db.prepare("UPDATE memory_requests SET content=?,category=?,state='committing',save_origin='confirmed',revision=revision+1,updated_at=? WHERE id=? AND state='pending' AND revision=?")
        .run(next, classifyMemory(next, request.category), at, memoryRequestId, expectedRevision);
      if (Number(result.changes) !== 1) throw new Error('memory revision conflict');
      return commit(getRequest(memoryRequestId));
    },
    reject({ memoryRequestId, expectedRevision }) {
      const request = getRequest(memoryRequestId); requireExpected(request, expectedRevision);
      const result = db.prepare("UPDATE memory_requests SET state='rejected',revision=revision+1,updated_at=? WHERE id=? AND state='pending' AND revision=?")
        .run(new Date().toISOString(), memoryRequestId, expectedRevision);
      if (Number(result.changes) !== 1) throw new Error('memory revision conflict');
      emit({ type: 'memory/proposal', memoryRequestId, ...(request.source_user_request_id ? { sourceUserRequestId: request.source_user_request_id } : {}),
        ...(request.source_tool_call_id ? { sourceToolCallId: request.source_tool_call_id } : {}),
        ...(request.source_user_seq == null ? {} : { sourceUserSeq: request.source_user_seq }), sourceSessionId: request.session_id, category: request.category, state: 'rejected', revision: expectedRevision + 1 });
      return { memoryRequestId, state: 'rejected', revision: expectedRevision + 1 };
    },
    async listPage({ state, query, category, cursor, limit = 50 }) {
      let items = list(state).filter(row => category === undefined || row.category === category);
      if (query) { const q = query.toLocaleLowerCase(); items = items.filter(row => row.content.toLocaleLowerCase().includes(q)); }
      items.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
      const start = cursor ? Math.max(0, items.findIndex(row => row.memoryRequestId === cursor || row.memoryId === cursor) + 1) : 0;
      const page = items.slice(start, start + Math.max(1, Math.min(100, limit)));
      return { items: page, ...(start + page.length < items.length ? { nextCursor: page.at(-1)?.memoryRequestId ?? page.at(-1)?.memoryId } : {}),
        counts: { active: list('active').length, pending: list('pending').length, archived: list('archived').length } };
    },
    async searchPage({ query, state, category, limit = 50 }) {
      const statesToSearch = state ? [state] : ['active', 'pending', 'archived'];
      const q = query.toLocaleLowerCase();
      const items = statesToSearch.flatMap(list).filter(row => (!category || row.category === category) && row.content.toLocaleLowerCase().includes(q)).slice(0, limit);
      return { items };
    },
    async get({ memoryRequestId, memoryId }) {
      if (memoryRequestId) {
        const row = getRequest(memoryRequestId); if (!row) throw new Error('这项记忆不存在。');
        if (row.state === 'rejected') return { memoryRequestId, state: 'rejected', revision: row.revision };
        if (row.state === 'saved') {
          const saved = rowsWithMeta().find(item => item.backendId === row.backend_id);
          if (!saved) throw new Error('已保存的记忆不存在。');
          return { item: publicRow(saved), memoryRequestId, memoryId: row.id, state: saved.state, revision: saved.revision };
        }
        return { item: requestRow(row), memoryRequestId, state: 'pending', revision: row.revision };
      }
      const item = rowsWithMeta().find(row => row.memoryId === memoryId); if (!item) throw new Error('这项记忆不存在。'); return { item: publicRow(item), state: item.state, revision: item.revision };
    },
    availableRows() { return list('active').filter(row => row.state === 'active'); },
    contextRows(session) {
      const selected = backend.contextSelection?.(session);
      if (!selected) return [];
      const selectedIds = new Set(selected.injectedIds.map(stableId));
      return rowsWithMeta().filter(row => row.state === 'active' && selectedIds.has(row.memoryId)).map(publicRow);
    },
    markContextRows(session, memoryIds) { backend.markContextRows?.(session, memoryIds.map(physicalId)); },
    async update({ memoryId, content, expectedRevision }) {
      const row = rowsWithMeta().find(item => item.memoryId === memoryId); requireExpected(row, expectedRevision);
      const next = content.trim();
      if (!next) throw new Error('请补充需要记住的内容。');
      const category = next === row.content ? row.category : classifyMemory(next, row.category);
      const patch = { content: next };
      if (category !== row.category) {
        // Keep the stable request marker and the existing keywords for legacy records.
        const stored = backend.list(row.state).find(entry => entry.id === row.backendId);
        if (!stored) throw new Error('memory revision conflict');
        patch.keywords = [category, ...(stored.keywords ?? []).filter(word => !categories.has(word))];
      }
      const success = await backend.updateWithRevision(row.backendId, patch, expectedRevision);
      if (!success) throw new Error('memory revision conflict');
      if (row.memoryRequestId) {
        db.prepare("UPDATE memory_requests SET content=?, category=? WHERE id=? AND backend_id=? AND state='saved'")
          .run(next, category, row.memoryRequestId, row.backendId);
      }
      const updated = await this.get({ memoryId });
      emit({ type: 'memory/changed', memoryId, category, revision: updated.revision, state: updated.state, saveOrigin: updated.item?.saveOrigin ?? 'legacy',
        sourceSessionId: updated.item?.sourceSessionId ?? '' });
      return updated;
    },
    async archive({ memoryId, expectedRevision }) {
      const row = rowsWithMeta().find(item => item.memoryId === memoryId); requireExpected(row, expectedRevision);
      if (!await backend.updateStatus(physicalId(memoryId), 'archived', expectedRevision)) throw new Error('memory revision conflict');
      const updated = await this.get({ memoryId });
      emit({ type: 'memory/changed', memoryId, revision: updated.revision, state: 'archived', saveOrigin: updated.item?.saveOrigin ?? 'legacy', sourceSessionId: updated.item?.sourceSessionId ?? '' });
      return updated;
    },
    async restore({ memoryId, expectedRevision }) {
      const row = rowsWithMeta().find(item => item.memoryId === memoryId); requireExpected(row, expectedRevision);
      if (!await backend.updateStatus(physicalId(memoryId), 'active', expectedRevision)) throw new Error('memory revision conflict');
      const updated = await this.get({ memoryId });
      emit({ type: 'memory/changed', memoryId, revision: updated.revision, state: 'active', saveOrigin: updated.item?.saveOrigin ?? 'legacy', sourceSessionId: updated.item?.sourceSessionId ?? '' });
      return updated;
    },
    async permanentlyDelete({ memoryId, expectedRevision }) {
      const row = rowsWithMeta().find(item => item.memoryId === memoryId); requireExpected(row, expectedRevision);
      if (row.state !== 'archived') throw new Error('只有已归档的记忆可以永久删除。');
      const backendId = physicalId(memoryId);
      await backend.permanentlyDelete(backendId); db.prepare('DELETE FROM memory_requests WHERE id=? AND backend_id=?').run(memoryId, backendId);
      emit({ type: 'memory/changed', memoryId, revision: expectedRevision + 1, state: 'deleted', saveOrigin: row.saveOrigin, sourceSessionId: row.sourceSessionId });
      return { memoryId, state: 'deleted', revision: expectedRevision + 1 };
    },
    pending() { return db.prepare("SELECT id AS memoryRequestId,category,content,created_at,revision FROM memory_requests WHERE state='pending' ORDER BY created_at").all(); },
    list,
    async restoreLegacy(id, session) { const result = await backend.restore(id, session); publish(); return result; },
    search(query, session) { return backend.search(query, session); },
    read(id, session) { return backend.read(id, session); },
    async updateLegacy(id, content, session) { const result = await backend.update(id, content, session); publish(); return result; },
    async archiveLegacy(id, session) { const result = await backend.archive(id, session); publish(); return result; },
    context(session) { return backend.context(session); },
    setEventSink(sink) { eventSink = typeof sink === 'function' ? sink : () => {}; },
    setToolProvenanceResolver(resolver) { toolProvenanceResolver = typeof resolver === 'function' ? resolver : () => ({}); },
    toolProvenance(sessionId, sourceToolCallId) { return { ...toolProvenanceResolver(sessionId), sourceToolCallId: String(sourceToolCallId) }; },
    attachUserRequestSequence(sessionId, requestId, userSeq) {
      const rows = db.prepare('SELECT id,backend_id,category,state,revision,save_origin,source_task_id,source_task_title FROM memory_requests WHERE session_id=? AND source_user_request_id=? AND source_user_seq IS NULL').all(sessionId, requestId);
      if (rows.length === 0) return 0;
      db.prepare('UPDATE memory_requests SET source_user_seq=? WHERE session_id=? AND source_user_request_id=? AND source_user_seq IS NULL').run(userSeq, sessionId, requestId);
      for (const row of rows) emit({ type: row.state === 'pending' ? 'memory/proposal' : 'memory/changed', memoryRequestId: row.id,
        ...(row.backend_id ? { memoryId: row.id } : {}), revision: row.state === 'saved' ? (rowsWithMeta().find(item => item.backendId === row.backend_id)?.revision ?? row.revision) : row.revision,
        state: row.state === 'pending' ? 'pending' : 'active', category: row.category, saveOrigin: row.save_origin,
        sourceUserRequestId: requestId, sourceUserSeq: userSeq, sourceSessionId: sessionId,
        ...(row.source_task_id ? { sourceTaskId: row.source_task_id } : {}), ...(row.source_task_title ? { sourceTaskTitle: row.source_task_title } : {}) });
      return rows.length;
    },
    close() { db.close(); },
  };
}
