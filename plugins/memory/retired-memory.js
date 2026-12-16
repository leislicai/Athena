import { existsSync } from 'node:fs';

export const MEMORY_CATEGORIES = ['preference', 'habit'];
const retired = new Set(['role', 'goal']);
const markerPrefix = 'athena-request:';

/** Remove retired personal records from the request ledger and its paired user-memory store. */
export function pruneRetiredMemories(db, memoryDatabasePath) {
  const hasMemory = memoryDatabasePath !== undefined && existsSync(memoryDatabasePath);
  if (hasMemory) db.prepare('ATTACH DATABASE ? AS personal').run(memoryDatabasePath);
  try {
    db.exec('BEGIN IMMEDIATE');
    try {
      let memories = 0;
      if (hasMemory) {
        const requests = db.prepare('SELECT id, backend_id, category FROM memory_requests').all();
        const byRequestId = new Map(requests.map(row => [row.id, row.category]));
        const byBackendId = new Map(requests.filter(row => row.backend_id != null).map(row => [row.backend_id, row.category]));
        const remove = db.prepare('DELETE FROM personal.user WHERE id = ?');
        for (const row of db.prepare('SELECT id, keywords FROM personal.user').all()) {
          const keywords = JSON.parse(row.keywords);
          const marker = keywords.find(keyword => typeof keyword === 'string' && keyword.startsWith(markerPrefix));
          const category = (marker === undefined ? undefined : byRequestId.get(marker.slice(markerPrefix.length)))
            ?? byBackendId.get(row.id) ?? keywords[0];
          if (retired.has(category)) memories += Number(remove.run(row.id).changes);
        }
      }
      const requests = Number(db.prepare("DELETE FROM memory_requests WHERE category IN ('role', 'goal')").run().changes);
      db.exec('COMMIT');
      return { requests, memories };
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  } finally {
    if (hasMemory) db.exec('DETACH DATABASE personal');
  }
}
