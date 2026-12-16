/** Local instruction-only skill versions and independent capability availability. */

import { randomUUID } from 'node:crypto'
import type { DatabaseSync, SQLOutputValue } from 'node:sqlite'
import type { AthenaSkillDetail, AthenaSkillSaveRequest, AthenaSkillSummary, AthenaAtomicTool, AthenaPersonalToolConfig } from '../../contracts/types.ts'

interface SkillRow extends Record<string, SQLOutputValue> { skill_id: string; name: string; description: string; head_version: number }
interface VersionRow extends Record<string, SQLOutputValue> { version: number; name: string; description: string; content: string; created_at: string }

/** Personal skill storage shares the existing Athena work database. */
export class CapabilityStore {
  /** @param db - work database. @param atomic - existing transaction owner. */
  constructor(private readonly db: DatabaseSync, private readonly atomic: <T>(operation: () => T) => T) {}

  /** @param kind - capability type. @param id - capability identity. @returns current availability. */
  enabled(kind: 'skill' | 'tool', id: string): boolean {
    const row = this.db.prepare('SELECT enabled FROM athena_capability_state WHERE kind=? AND capability_id=?')
      .get(kind, id) as { enabled: number } | undefined
    return row?.enabled !== 0 && !this.deleted(id)
  }

  /** @param kind - capability type. @param id - identity. @param enabled - next availability. */
  setEnabled(kind: 'skill' | 'tool', id: string, enabled: boolean): void {
    this.db.prepare(`INSERT INTO athena_capability_state(kind,capability_id,enabled) VALUES(?,?,?)
      ON CONFLICT(kind,capability_id) DO UPDATE SET enabled=excluded.enabled`).run(kind, id, enabled ? 1 : 0)
  }

  /** @param id - skill identity. @returns whether it has been removed from the directory. */
  deleted(id: string): boolean {
    return this.db.prepare("SELECT 1 FROM athena_catalog_deleted WHERE kind='skill' AND id=?").get(id) !== undefined
  }

  /** @param id - skill identity. @returns whether a local version exists. */
  has(id: string): boolean {
    return this.db.prepare('SELECT 1 FROM athena_skills WHERE skill_id=?').get(id) !== undefined
  }

  /** @param id - skill identity. Remove it from future selection; keep adopted versions. */
  delete(id: string): void {
    if (!this.has(id)) throw new Error('默认技能可复制到个人后管理。')
    this.atomic(() => {
      this.db.prepare("INSERT OR REPLACE INTO athena_catalog_deleted(kind,id,deleted_at) VALUES('skill',?,?)").run(id, new Date().toISOString())
      this.setEnabled('skill', id, false)
    })
  }

  /** @param tools - registered MCP operations. Cache descriptions for disconnected sources. */
  rememberTools(tools: readonly AthenaAtomicTool[]): void {
    this.atomic(() => {
      const write = this.db.prepare('INSERT OR REPLACE INTO athena_tool_directory(name,definition_json) VALUES(?,?)')
      for (const tool of tools) if (tool.source === 'mcp') write.run(tool.name, JSON.stringify(tool))
    })
  }

  /** @returns previously discovered MCP tool descriptions. */
  rememberedTools(): AthenaAtomicTool[] {
    return this.db.prepare('SELECT definition_json FROM athena_tool_directory ORDER BY name').all()
      .map(row => JSON.parse(String(row['definition_json'])) as AthenaAtomicTool)
  }

  /** @returns saved presentation and usage notes keyed by atomic operation. */
  personalTools(): Map<string, AthenaPersonalToolConfig> {
    const rows = this.db.prepare('SELECT tool_name, name, description FROM athena_personal_tools').all()
    return new Map(rows.map(row => [String(row['tool_name']), { toolName: String(row['tool_name']), name: String(row['name']), description: String(row['description']) }]))
  }

  /** @param config - personal name and usage notes for an existing operation. */
  savePersonalTool(config: AthenaPersonalToolConfig): void {
    if ([config.toolName, config.name, config.description].some(value => value.trim() === '')) throw new Error('请填写工具名称和用途说明。')
    this.db.prepare(`INSERT INTO athena_personal_tools(tool_name,name,description) VALUES(?,?,?)
      ON CONFLICT(tool_name) DO UPDATE SET name=excluded.name,description=excluded.description`)
      .run(config.toolName, config.name.trim(), config.description.trim())
  }

  /** @param name - operation whose personal configuration is removed. */
  removePersonalTool(name: string): void {
    this.db.prepare('DELETE FROM athena_personal_tools WHERE tool_name=?').run(name)
  }

  /** @returns all personally authored skill summaries. */
  list(): AthenaSkillSummary[] {
    return this.db.prepare("SELECT * FROM athena_skills WHERE skill_id NOT IN (SELECT id FROM athena_catalog_deleted WHERE kind='skill') ORDER BY updated_at DESC").all()
      .map(row => this.summary(row as SkillRow))
  }

  private summary(row: SkillRow): AthenaSkillSummary {
    return { skillId: row.skill_id, name: row.name, description: row.description, source: 'personal',
      enabled: this.enabled('skill', row.skill_id), version: row.head_version }
  }

  /** @param skillId - local skill identity. @returns current instructions and immutable history. */
  get(skillId: string): AthenaSkillDetail {
    const row = this.db.prepare('SELECT * FROM athena_skills WHERE skill_id=?').get(skillId) as SkillRow | undefined
    if (row === undefined) throw new Error('athena-skill: skill is unavailable')
    const versions = this.db.prepare('SELECT * FROM athena_skill_versions WHERE skill_id=? ORDER BY version DESC')
      .all(skillId).map(value => {
        const version = value as VersionRow
        return { version: version.version, name: version.name, description: version.description,
          content: version.content, createdAt: version.created_at }
      })
    const head = versions.find(version => version.version === row.head_version)
    if (head === undefined) throw new Error('athena-skill: current version is unavailable')
    return { skill: this.summary(row), content: head.content, versions }
  }

  /** @param request - instruction text and expected head. @returns newly saved version and history. */
  save(request: AthenaSkillSaveRequest): AthenaSkillDetail {
    if ([request.name, request.description, request.content].some(value => value.trim() === '')) {
      throw new Error('athena-skill: name, description and instructions are required')
    }
    if (request.skillId !== undefined && !this.has(request.skillId)) throw new Error('请复制到个人后编辑。')
    return this.atomic(() => {
      const skillId = request.skillId ?? `athena:${randomUUID()}`
      const current = this.has(skillId) ? this.get(skillId) : undefined
      if (current !== undefined && current.skill.version !== request.expectedVersion) {
        throw new Error('athena-skill: skill was updated; reopen it before saving')
      }
      const version = (current?.skill.version ?? 0) + 1
      const at = new Date().toISOString()
      this.db.prepare(`INSERT INTO athena_skills(skill_id,name,description,head_version,updated_at) VALUES(?,?,?,?,?)
        ON CONFLICT(skill_id) DO UPDATE SET name=excluded.name,description=excluded.description,
        head_version=excluded.head_version,updated_at=excluded.updated_at`)
        .run(skillId, request.name.trim(), request.description.trim(), version, at)
      this.db.prepare(`INSERT INTO athena_skill_versions(skill_id,version,name,description,content,created_at)
        VALUES(?,?,?,?,?,?)`).run(skillId, version, request.name.trim(), request.description.trim(), request.content, at)
      return this.get(skillId)
    })
  }
}
