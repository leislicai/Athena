/** Synthetic local library read benchmark. Run after scripts/athena.py sync. */
import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { performance } from 'node:perf_hooks'
import { LibraryStore } from '../vendor/deepseek-harness/packages/athena/app-api/src/library/store.ts'
import { openWorkDatabase } from '../vendor/deepseek-harness/packages/athena/app-api/src/work/schema.ts'

const db = await openWorkDatabase(':memory:')
const directory = await mkdtemp(join(tmpdir(), 'athena-library-bench-'))
const rounds = 7

try {
  const store = new LibraryStore(db, join(directory, 'managed'))
  const path = join(directory, 'quarter.csv')
  const records = Array.from({ length: 100000 }, (_, index) => index + ',海棠,2026-12,410')
  const csv = records.join('\r\n') + '\r\n'
  await writeFile(path, csv)
  const { file: { fileId }, version: { versionId } } = await store.importFile(path)
  async function measure(name, read, expected) {
    assert.equal(await read(), expected)
    const times = []
    for (let i = 0; i < rounds; i++) {
      const start = performance.now()
      const text = await read()
      times.push(performance.now() - start)
      assert.equal(text, expected)
    }
    times.sort((a, b) => a - b)
    return { name, medianMs: Number(times[Math.floor(rounds / 2)].toFixed(2)) }
  }
  const tests = [
    await measure('readAllText', () => store.readAllText(fileId, versionId), records.join('\n') + '\n'),
    await measure('readText', async () => (await store.readText(fileId, versionId, 1, 200)).text, records.slice(0, 200).join('\n')),
  ]
  console.log(JSON.stringify({ node: process.version, records: records.length, bytes: Buffer.byteLength(csv), rounds, tests }, null, 2))
} finally {
  db.close()
  await rm(directory, { recursive: true, force: true })
}
