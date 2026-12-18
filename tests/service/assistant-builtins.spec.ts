/** Default configuration upgrades preserve personal choices and historical versions. */
import { afterEach, beforeEach, expect, it } from 'vitest'
import type { DatabaseSync } from 'node:sqlite'
import { openWorkDatabase } from '../../service/work/schema.ts'
import { WorkStore } from '../../service/work/store.ts'
import { AssistantStore } from '../../service/assistant/store.ts'
import { BUILTIN_ASSISTANTS, BUILTIN_SKILLS } from '../../service/assistant/builtins.ts'

let db: DatabaseSync
let assistants: AssistantStore
beforeEach(async () => {
  db = await openWorkDatabase(':memory:')
  const work = new WorkStore(db)
  assistants = new AssistantStore(db, operation => work.atomic(operation))
})
afterEach(() => db.close())

it('creates five defaults with matching skills and keeps initialization idempotent', () => {
  assistants.seedBuiltins()
  const defaults = assistants.list().filter(item => item.origin === 'default')
  expect(defaults.map(item => item.name).sort()).toEqual(BUILTIN_ASSISTANTS.map(item => item.name).sort())
  for (const item of defaults) {
    const config = assistants.get(item.assistantId).head
    expect(config.skillNames).toHaveLength(1)
    expect(BUILTIN_SKILLS.some(skill => skill.id === config.skillNames[0])).toBe(true)
    expect(config.skillSnapshots).toHaveLength(1)
    expect(config.toolNames).toContain('read')
    expect(config.toolNames).toContain('write')
  }
  const versions = defaults.map(item => item.headVersionId)
  assistants.seedBuiltins()
  expect(assistants.list().filter(item => item.origin === 'default').map(item => item.headVersionId)).toEqual(versions)
  expect(assistants.defaults()).toHaveLength(5)
})

it('upgrades old system heads while retaining an existing personal default and old versions', () => {
  const config = { ...BUILTIN_ASSISTANTS.find(item => item.category === 'general')!, name: '旧通用助手', skillNames: [] }
  const at = '2026-11-01T00:00:00.000Z'
  db.prepare(`INSERT INTO athena_assistants(assistant_id,category,name,state,head_version_id,created_at,updated_at,created_by)
    VALUES('old-general','general',?,'active','old-version',?,?,'builtin')`).run(config.name, at, at)
  db.prepare(`INSERT INTO athena_assistant_versions(assistant_id,version_id,version,config_json,content_sha256,tool_profile_version,skill_snapshots_json,created_at,created_by)
    VALUES('old-general','old-version',1,?,'old-hash','old-profile','[]',?,'builtin')`).run(JSON.stringify(config), at)
  db.prepare(`INSERT INTO assistant_defaults(category,assistant_id,version_id,revision,updated_at)
    VALUES('general','old-general','old-version',1,?)`).run(at)
  const personalConfig = { ...BUILTIN_ASSISTANTS.find(item => item.category === 'requirements-analysis')!, name: '我的需求分析' }
  db.prepare(`INSERT INTO athena_assistants(assistant_id,category,name,state,head_version_id,created_at,updated_at,created_by)
    VALUES('personal-requirements','requirements-analysis',?,'active','personal-version',?,?,'user')`).run(personalConfig.name, at, at)
  db.prepare(`INSERT INTO athena_assistant_versions(assistant_id,version_id,version,config_json,content_sha256,tool_profile_version,skill_snapshots_json,created_at,created_by)
    VALUES('personal-requirements','personal-version',1,?,'personal-hash','old-profile','[]',?,'user')`).run(JSON.stringify(personalConfig), at)
  db.prepare(`INSERT INTO assistant_defaults(category,assistant_id,version_id,revision,updated_at)
    VALUES('requirements-analysis','personal-requirements','personal-version',1,?)`).run(at)
  assistants.seedBuiltins()
  expect(assistants.get('old-general').head.name).toBe('Athena')
  expect(assistants.get('old-general').versions).toHaveLength(2)
  expect(assistants.version('old-version').name).toBe('旧通用助手')
  expect(assistants.defaults().find(item => item.category === 'general')?.versionId).toBe(assistants.get('old-general').head.versionId)
  expect(assistants.defaults().find(item => item.category === 'requirements-analysis')?.assistantId).toBe('personal-requirements')
  expect(assistants.list().filter(item => item.origin === 'default')).toHaveLength(5)
  expect(assistants.get('personal-requirements').head.name).toBe('我的需求分析')
})
