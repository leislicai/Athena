import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

// This file is portable. SQLite keeps the live search, revision and request indexes.
// A missing projection can be rebuilt. Never replay an old snapshot over a live index.
const userColumns = ['id', 'title', 'content', 'importance', 'keywords', 'status', 'source_session',
  'hit_count', 'created_at', 'updated_at', 'last_accessed_at', 'revision'];
const requestColumns = ['id', 'workspace', 'session_id', 'category', 'content', 'state', 'backend_id',
  'created_at', 'save_origin', 'source_user_request_id', 'source_tool_call_id', 'source_user_seq',
  'source_task_id', 'source_task_title', 'revision', 'updated_at'];

function insertRows(db, table, columns, rows) {
  const stmt = db.prepare('INSERT INTO ' + table + '(' + columns.join(',') + ') VALUES (' + columns.map(() => '?').join(',') + ')');
  for (const row of rows) {
    if (!row.id || typeof row.content !== 'string' || !Number.isSafeInteger(row.revision)) throw new Error('个人记忆记录损坏');
    stmt.run(...columns.map(key => key === 'keywords' ? JSON.stringify(row[key]) : row[key]));
  }
}

export function personalJson(db, path, enginePath, missing) {
  if (!path) return () => {};
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  db.prepare('ATTACH DATABASE ? AS engine').run(enginePath);
  if (existsSync(path)) {
    const data = JSON.parse(readFileSync(path, 'utf8'));
    if (data.version !== 1 || !Array.isArray(data.memories) || !Array.isArray(data.requests)) {
      throw new Error('无法识别个人记忆版本，未覆盖原文件');
    }
    if (missing.requests || missing.engine) {
      db.exec('BEGIN IMMEDIATE');
      try {
        if (missing.requests) insertRows(db, 'memory_requests', requestColumns, data.requests);
        if (missing.engine) insertRows(db, 'engine.user', userColumns, data.memories);
        db.exec('COMMIT');
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
    }
  } else if (missing.engine && db.prepare("SELECT 1 FROM memory_requests WHERE state='saved'").get()) {
    throw new Error('记忆索引与 JSON 同时缺失，已停止初始化');
  }
  return function publish() {
    const requests = db.prepare('SELECT ' + requestColumns.join(',') + " FROM memory_requests WHERE state<>'rejected' ORDER BY id").all();
    const memories = db.prepare('SELECT ' + userColumns.join(',') + ' FROM engine.user ORDER BY id').all()
      .map(row => ({ ...row, keywords: JSON.parse(row.keywords) }));
    const serialized = JSON.stringify({ version: 1, memories, requests }, null, 2) + '\n';
    const tmp = path + '.' + randomUUID() + '.tmp';
    try {
      writeFileSync(tmp, serialized, { flag: 'wx', mode: 0o600, flush: true });
      renameSync(tmp, path);
    } finally { rmSync(tmp, { force: true }); }
  };
}
