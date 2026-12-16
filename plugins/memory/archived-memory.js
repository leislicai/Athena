import { DatabaseSync } from 'node:sqlite';

export function deleteArchivedMemory(databasePath, levels, id) {
  const db = new DatabaseSync(databasePath);
  db.exec('PRAGMA busy_timeout = 5000');
  try {
    db.exec('BEGIN IMMEDIATE');
    let removed = false;
    for (const level of levels) {
      if (!/^[a-z_]+$/.test(level)) throw new Error('记忆分类无效。');
      const row = db.prepare(`SELECT status FROM ${level} WHERE id = ?`).get(id);
      if (!row) continue;
      if (row.status !== 'archived') throw new Error('请先归档这条记忆，再永久删除。');
      removed = db.prepare(`DELETE FROM ${level} WHERE id = ? AND status = 'archived'`).run(id).changes > 0;
      break;
    }
    db.exec('COMMIT');
    return { status: 'deleted', removed, summary: '这条记忆已永久删除。' };
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  } finally {
    db.close();
  }
}
