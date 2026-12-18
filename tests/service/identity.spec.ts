import { DatabaseSync } from 'node:sqlite'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { it, expect, onTestFinished } from 'vitest'
import { PersonalIdentity } from '../../service/assistant/identity.ts'

it('keeps the profile per data set across restarts, excluding image data from model guidance', () => {
  const folder = mkdtempSync(join(tmpdir(), 'athena-identity-'))
  const path = join(folder, 'work.sqlite')
  let db = new DatabaseSync(path)
  onTestFinished(() => { db.close(); rmSync(folder, { recursive: true, force: true }) })
  const store = new PersonalIdentity(db)
  const initial = store.guidance()
  expect(initial).toContain('你是 Athena。')
  expect(initial).toContain('直接说名字')
  expect(initial).not.toMatch(/个人工作助手|通用助手/u)
  const saved = store.save({ ...store.get(), name: '  小雅  ', style: '  先给结论。 ', avatar: 'data:image/jpeg;base64,/9j/AA==' })
  db.close()
  db = new DatabaseSync(path)
  const reopened = new PersonalIdentity(db)
  expect(reopened.get()).toEqual({ ...saved, revision: 1, name: '小雅', style: '先给结论。' })
  expect(reopened.guidance()).toContain('先给结论。')
  expect(reopened.guidance()).toContain('小雅')
  expect(reopened.guidance()).not.toContain('base64')
  reopened.save({ ...saved, name: 'Athena', style: '' })
  expect(reopened.guidance()).toBe(initial)
  const other = new DatabaseSync(':memory:')
  expect(new PersonalIdentity(other).get()).toEqual({ name: 'Athena', revision: 0, avatar: '', style: '' })
  other.close()
})

it('rejects empty names, oversized input, remote avatars and stale updates without replacing saved settings', () => {
  const db = new DatabaseSync(':memory:')
  onTestFinished(() => db.close())
  const store = new PersonalIdentity(db)
  const initial = store.get()
  for (const patch of [{ name: '  ' }, { name: 'a\nb' }, { name: 'a'.repeat(33) }, { style: 'a'.repeat(601) },
    { avatar: 'https://example.com/pic.jpg' }, { avatar: 'data:image/svg+xml;base64,AA==' }]) {
    expect(() => store.save({ ...initial, ...patch })).toThrow()
  }
  const saved = store.save({ ...initial, name: '小雅' })
  expect(() => store.save(initial)).toThrow()
  expect(store.get()).toEqual(saved)
})
