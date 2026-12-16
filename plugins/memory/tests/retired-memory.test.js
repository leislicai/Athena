import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { pruneRetiredMemories } from '../retired-memory.js';

test('removes retired memories and requests, including rewritten storage IDs, while keeping supported memories', () => {
  const directory = mkdtempSync(join(tmpdir(), 'athena-retired-memory-'));
  const path = join(directory, 'memory.db');
  const ledger = new DatabaseSync(join(directory, 'requests.db'));
  const memories = new DatabaseSync(path);
  try {
    ledger.exec(`CREATE TABLE memory_requests(id, backend_id, category, state);
      INSERT INTO memory_requests VALUES ('role-request','old-role-id','role','saved'),
        ('goal-request',NULL,'goal','pending'), ('pref-request','pref-id','preference','saved');`);
    memories.exec(`CREATE TABLE user(id PRIMARY KEY, keywords, status);
      INSERT INTO user VALUES ('new-role-id','["athena-request:role-request"]','active'),
        ('legacy-goal','["goal"]','archived'), ('pref-id','["preference","goal"]','active'),
        ('habit-id','["habit"]','archived'), ('legacy-other','["context"]','active');`);

    assert.deepEqual(pruneRetiredMemories(ledger, path), { requests: 2, memories: 2 });
    assert.deepEqual(pruneRetiredMemories(ledger, path), { requests: 0, memories: 0 });
    assert.deepEqual(ledger.prepare('SELECT id FROM memory_requests').all().map(row => row.id), ['pref-request']);
    assert.deepEqual(memories.prepare('SELECT id FROM user ORDER BY id').all().map(row => row.id), ['habit-id', 'legacy-other', 'pref-id']);
  } finally {
    memories.close();
    ledger.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
