/** Durable Athena assistant configuration, selection, and execution pin storage. */

import { createHash, randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import { BUILTIN_ASSISTANTS, BUILTIN_SKILLS } from './builtins.ts'
import type {
  AthenaAssistantCategory, AthenaAssistantConfig, AthenaAssistantDefaultValue,
  AthenaAssistantMutationValue, AthenaAssistantSkillSnapshot, AthenaAssistantState,
  AthenaAssistantSummary, AthenaAssistantVersion, AthenaExecutionAssistant,
} from '../../contracts/types.ts'

export interface AssistantSkillSnapshot extends AthenaAssistantSkillSnapshot { readonly content: string; readonly skillId?: string }
export interface ResolvedAssistantBinding {
  readonly assistantId: string
  readonly versionId: string
  readonly selectionSource: string
  readonly modelSelection: { readonly provider: string; readonly model: string; readonly reasoningEffort?: string }
  readonly toolProfileKey: string
  readonly toolProfileVersion: string
  readonly toolNames?: readonly string[]
  readonly methodSnapshotId: string
  readonly skills: readonly AssistantSkillSnapshot[]
}

interface AssistantRow { assistant_id: string; category: AthenaAssistantCategory; name: string; state: AthenaAssistantState; head_version_id: string; created_at: string; updated_at: string; created_by: 'user' | 'builtin' }
interface VersionRow { assistant_id: string; version_id: string; version: number; config_json: string; content_sha256: string; tool_profile_version: string; skill_snapshots_json: string; created_at: string; created_by: 'user' | 'builtin' }
interface DefaultRow { category: AthenaAssistantCategory; assistant_id: string; version_id: string; revision: number; updated_at: string }
interface SelectionRow { session_id: string; request_id: string; assistant_id: string; version_id: string; requested_assistant_id: string | null; requested_version_id: string | null; selection_source: string; model_candidate_json: string | null; actual_route_json: string | null; tool_profile_version: string | null; state: 'armed' | 'resolved'; resolved_json: string | null; created_at: string; consumed_execution_id: string | null }
interface ExecutionAssistantRow { execution_id: string; assistant_id: string; version_id: string; method_snapshot_id: string; configured_route_json: string | null; applied_route_json: string | null; tool_profile_key: string; tool_profile_version: string; skill_snapshots_json: string; selected_at: string }

const PROFILE_VERSION = 'athena-tool-profile-v1'
const now = (): string => new Date().toISOString()
const parse = <T>(value: string): T => JSON.parse(value) as T
const sha256 = (value: string): string => createHash('sha256').update(value).digest('hex')

function summary(row: AssistantRow, version: VersionRow): AthenaAssistantSummary {
  return { origin: row.created_by === 'builtin' && version.created_by === 'builtin' ? 'default' : 'personal', assistantId: row.assistant_id, category: row.category, name: row.name, state: row.state,
    headVersionId: row.head_version_id, headVersion: version.version, createdAt: row.created_at, updatedAt: row.updated_at }
}

function nextTimestamp(after: string): string {
  return new Date(Math.max(Date.now(), Date.parse(after) + 1)).toISOString()
}

function versionValue(row: VersionRow): AthenaAssistantVersion {
  const config = parse<AthenaAssistantConfig>(row.config_json)
  const skills = parse<AssistantSkillSnapshot[]>(row.skill_snapshots_json)
  return { ...config, assistantId: row.assistant_id, versionId: row.version_id, version: row.version,
    createdAt: row.created_at, createdBy: row.created_by, toolProfileVersion: row.tool_profile_version,
    skillSnapshots: skills.map(({ name, provider, contentSha256 }) => ({ name, provider, contentSha256 })) }
}

/**
 * Own assistant tables in the shared Athena work database.
 * @param db - open work database.
 * @param atomic - synchronous transaction owned by WorkStore.
 */
export class AssistantStore {
  constructor(private readonly db: DatabaseSync, private readonly atomic: <T>(operation: () => T) => T) {}

  /** Seed missing defaults and version updated system templates in existing data sets. */
  seedBuiltins(): void {
    this.atomic(() => {
      for (const config of BUILTIN_ASSISTANTS) {
        const existing = this.db.prepare(`SELECT a.* FROM athena_assistants a
          JOIN athena_assistant_versions v ON v.version_id=a.head_version_id
          WHERE a.category=? AND a.created_by='builtin' AND v.created_by='builtin'
          AND a.assistant_id NOT IN (SELECT id FROM athena_catalog_deleted WHERE kind='assistant')
          ORDER BY a.created_at LIMIT 1`).get(config.category) as AssistantRow | undefined
        const skills: AssistantSkillSnapshot[] = BUILTIN_SKILLS.filter(skill => config.skillNames.includes(skill.id))
          .map(skill => ({ name: skill.name, skillId: skill.id, provider: 'Athena', content: skill.content, contentSha256: sha256(skill.content) }))
        const assistantId = existing?.assistant_id ?? randomUUID()
        const previous = existing === undefined ? undefined : this.versionRow(assistantId, existing.head_version_id)
        const changed = previous === undefined || previous.config_json !== JSON.stringify(config)
          || previous.skill_snapshots_json !== JSON.stringify(skills)
        let versionId = existing?.head_version_id
        const at = existing === undefined ? now() : nextTimestamp(existing.updated_at)
        if (changed) {
          versionId = randomUUID()
          if (existing === undefined) this.insertAssistantVersion(assistantId, versionId, 1, config, skills, at, 'builtin')
          else {
            this.insertVersion(assistantId, versionId, previous!.version + 1, config, skills, at, 'builtin')
            this.db.prepare('UPDATE athena_assistants SET name=?,head_version_id=?,updated_at=? WHERE assistant_id=?')
              .run(config.name, versionId, at, assistantId)
          }
        }
        const current = this.defaults().find(item => item.category === config.category)
        if (current === undefined && existing?.state !== 'disabled') {
          this.db.prepare('INSERT INTO assistant_defaults(category,assistant_id,version_id,revision,updated_at) VALUES(?,?,?,?,?)')
            .run(config.category, assistantId, versionId!, 1, at)
        } else if (changed && current?.assistantId === assistantId && current.versionId === previous?.version_id) {
          this.db.prepare('UPDATE assistant_defaults SET version_id=?,revision=revision+1,updated_at=? WHERE category=?')
            .run(versionId!, at, config.category)
        }
      }
    })
  }

  /** Return assistants in stable category/name order. */
  list(category?: AthenaAssistantCategory, includeDisabled = false): AthenaAssistantSummary[] {
    const rows = this.db.prepare(`SELECT a.*,v.version AS head_version,v.created_by AS head_created_by FROM athena_assistants a JOIN athena_assistant_versions v ON v.version_id=a.head_version_id
      WHERE a.assistant_id NOT IN (SELECT id FROM athena_catalog_deleted WHERE kind='assistant') AND (? IS NULL OR a.category=?) AND (?=1 OR a.state='active') ORDER BY a.category,a.name,a.assistant_id`)
      .all(category ?? null, category ?? null, includeDisabled ? 1 : 0) as unknown as (AssistantRow & { head_version: number; head_created_by: 'user' | 'builtin' })[]
    return rows.map(row => ({ origin: row.created_by === 'builtin' && row.head_created_by === 'builtin' ? 'default' : 'personal', assistantId: row.assistant_id, category: row.category, name: row.name, state: row.state,
      headVersionId: row.head_version_id, headVersion: row.head_version, createdAt: row.created_at, updatedAt: row.updated_at }))
  }

  /** Read one assistant and all exact immutable versions. */
  get(assistantId: string): { assistant: AthenaAssistantSummary; head: AthenaAssistantVersion; versions: AthenaAssistantVersion[] } {
    const row = this.db.prepare('SELECT * FROM athena_assistants WHERE assistant_id=?').get(assistantId) as AssistantRow | undefined
    if (row === undefined) throw new Error('athena-assistant: unknown assistant')
    const rows = this.db.prepare('SELECT * FROM athena_assistant_versions WHERE assistant_id=? ORDER BY version DESC').all(assistantId) as unknown as VersionRow[]
    const headRow = rows.find(version => version.version_id === row.head_version_id)
    if (headRow === undefined) throw new Error('athena-assistant: assistant head is missing')
    return { assistant: summary(row, headRow), head: versionValue(headRow), versions: rows.map(versionValue) }
  }

  /** Read one immutable version by id. */
  version(versionId: string): AthenaAssistantVersion {
    const row = this.db.prepare('SELECT * FROM athena_assistant_versions WHERE version_id=?').get(versionId) as VersionRow | undefined
    if (row === undefined) throw new Error('athena-assistant: unknown assistant version')
    return versionValue(row)
  }

  /** Create a new assistant with immutable version one. */
  create(config: AthenaAssistantConfig, skills: readonly AssistantSkillSnapshot[]): AthenaAssistantMutationValue {
    const assistantId = randomUUID(), versionId = randomUUID(), at = now()
    return this.atomic(() => {
      this.insertAssistantVersion(assistantId, versionId, 1, config, skills, at, 'user')
      const saved = this.get(assistantId)
      if (!this.defaults().some(item => item.category === config.category)) {
        this.setDefault(config.category, assistantId, versionId, 0)
      }
      return { assistant: saved.assistant, version: saved.head }
    })
  }

  /** Append a validated immutable version with head compare-and-set. */
  saveVersion(assistantId: string, expectedHeadVersionId: string, config: AthenaAssistantConfig, skills: readonly AssistantSkillSnapshot[]): AthenaAssistantMutationValue {
    return this.atomic(() => {
      const assistant = this.db.prepare('SELECT * FROM athena_assistants WHERE assistant_id=?').get(assistantId) as AssistantRow | undefined
      if (assistant === undefined) throw new Error('athena-assistant: unknown assistant')
      if (this.get(assistantId).assistant.origin === 'default') throw new Error('请复制到个人后编辑。')
      if (assistant.head_version_id !== expectedHeadVersionId) throw new Error('athena-assistant: head version conflict')
      if (assistant.category !== config.category) throw new Error('athena-assistant: category cannot change')
      const version = (this.db.prepare('SELECT COALESCE(MAX(version),0)+1 AS value FROM athena_assistant_versions WHERE assistant_id=?').get(assistantId) as { value: number }).value
      const versionId = randomUUID(), at = nextTimestamp(assistant.updated_at)
      this.insertVersion(assistantId, versionId, version, config, skills, at, 'user')
      const result = this.db.prepare('UPDATE athena_assistants SET name=?,head_version_id=?,updated_at=? WHERE assistant_id=? AND head_version_id=?')
        .run(config.name, versionId, at, assistantId, expectedHeadVersionId)
      if (Number(result.changes) !== 1) throw new Error('athena-assistant: head version conflict')
      const saved = this.get(assistantId)
      return { assistant: saved.assistant, version: saved.head }
    })
  }

  /** Clone one immutable version directly as a new assistant's version one. */
  clone(sourceAssistantId: string, sourceVersionId: string): AthenaAssistantMutationValue {
    const source = this.db.prepare('SELECT * FROM athena_assistant_versions WHERE assistant_id=? AND version_id=?').get(sourceAssistantId, sourceVersionId) as VersionRow | undefined
    if (source === undefined) throw new Error('athena-assistant: unknown source version')
    const config = parse<AthenaAssistantConfig>(source.config_json)
    const skills = parse<AssistantSkillSnapshot[]>(source.skill_snapshots_json)
    const assistantId = randomUUID(), versionId = randomUUID(), at = now()
    return this.atomic(() => {
      this.insertAssistantVersion(assistantId, versionId, 1, config, skills, at, 'user', source.tool_profile_version)
      const saved = this.get(assistantId)
      return { assistant: saved.assistant, version: saved.head }
    })
  }

  /** @param assistantId - identity. @param expectedUpdatedAt - last read revision. Remove from future selection. */
  delete(assistantId: string, expectedUpdatedAt: string): void {
    this.atomic(() => {
      const current = this.get(assistantId).assistant
      if (current.updatedAt !== expectedUpdatedAt) throw new Error('athena-assistant: assistant revision conflict')
      this.db.prepare("UPDATE athena_assistants SET state='disabled',updated_at=? WHERE assistant_id=?").run(nextTimestamp(current.updatedAt), assistantId)
      this.db.prepare("INSERT OR REPLACE INTO athena_catalog_deleted(kind,id,deleted_at) VALUES('assistant',?,?)").run(assistantId, now())
      for (const item of this.defaults().filter(item => item.assistantId === assistantId)) {
        const replacement = this.list(item.category)[0] ?? this.list()[0]
        if (replacement === undefined) this.db.prepare('DELETE FROM assistant_defaults WHERE category=?').run(item.category)
        else this.db.prepare('UPDATE assistant_defaults SET assistant_id=?,version_id=?,revision=revision+1,updated_at=? WHERE category=?')
          .run(replacement.assistantId, replacement.headVersionId, now(), item.category)
      }
      this.db.prepare('DELETE FROM task_assistant_selections WHERE assistant_id=?').run(assistantId)
      this.db.prepare("DELETE FROM assistant_request_selections WHERE assistant_id=? AND state='armed'").run(assistantId)
    })
  }

  /** Change enabled state with compare-and-set. */
  setState(assistantId: string, expectedUpdatedAt: string, state: AthenaAssistantState): AthenaAssistantSummary {
    return this.atomic(() => {
      const current = this.db.prepare('SELECT * FROM athena_assistants WHERE assistant_id=?').get(assistantId) as AssistantRow | undefined
      if (current === undefined) throw new Error('athena-assistant: unknown assistant')
      if (current.updated_at !== expectedUpdatedAt) throw new Error('athena-assistant: assistant revision conflict')
      if (state === 'disabled' && this.defaults().some(item => item.assistantId === assistantId)) {
        throw new Error('athena-assistant: change the category default before disabling this assistant')
      }
      const at = nextTimestamp(current.updated_at)
      this.db.prepare('UPDATE athena_assistants SET state=?,updated_at=? WHERE assistant_id=? AND updated_at=?').run(state, at, assistantId, expectedUpdatedAt)
      return this.get(assistantId).assistant
    })
  }

  /** Return the two configured category defaults and their CAS revisions. */
  defaults(): AthenaAssistantDefaultValue[] {
    return (this.db.prepare('SELECT * FROM assistant_defaults ORDER BY category').all() as unknown as DefaultRow[])
      .map(row => ({ category: row.category, assistantId: row.assistant_id, versionId: row.version_id, defaultRevision: row.revision }))
  }

  /** Update one category default with compare-and-set. */
  setDefault(category: AthenaAssistantCategory, assistantId: string, versionId: string, expectedRevision: number): AthenaAssistantDefaultValue {
    return this.atomic(() => {
      const assistant = this.db.prepare('SELECT * FROM athena_assistants WHERE assistant_id=?').get(assistantId) as AssistantRow | undefined
      const version = this.db.prepare('SELECT * FROM athena_assistant_versions WHERE assistant_id=? AND version_id=?').get(assistantId, versionId) as VersionRow | undefined
      if (assistant === undefined || version === undefined) throw new Error('athena-assistant: unknown assistant version')
      if (assistant.state !== 'active' || assistant.category !== category) throw new Error('athena-assistant: default must be an active assistant of this category')
      const current = this.db.prepare('SELECT * FROM assistant_defaults WHERE category=?').get(category) as DefaultRow | undefined
      if ((current?.revision ?? 0) !== expectedRevision) throw new Error('athena-assistant: default revision conflict')
      const revision = expectedRevision + 1, at = now()
      this.db.prepare(`INSERT INTO assistant_defaults(category,assistant_id,version_id,revision,updated_at) VALUES(?,?,?,?,?)
        ON CONFLICT(category) DO UPDATE SET assistant_id=excluded.assistant_id,version_id=excluded.version_id,revision=excluded.revision,updated_at=excluded.updated_at`)
        .run(category, assistantId, versionId, revision, at)
      return { category, assistantId, versionId, defaultRevision: revision }
    })
  }

  /** Insert one explicit one-request choice; identical retries are idempotent. */
  setRequestSelection(sessionId: string, requestId: string, assistantId: string, versionId: string): void {
    const version = this.db.prepare('SELECT 1 FROM athena_assistant_versions WHERE assistant_id=? AND version_id=?').get(assistantId, versionId)
    const assistant = this.db.prepare('SELECT state FROM athena_assistants WHERE assistant_id=?').get(assistantId) as { state?: string } | undefined
    if (version === undefined || assistant?.state !== 'active') throw new Error('athena-assistant: selection must name an active saved version')
    this.atomic(() => {
      const current = this.db.prepare('SELECT * FROM assistant_request_selections WHERE session_id=? AND request_id=?').get(sessionId, requestId) as SelectionRow | undefined
      if (current !== undefined) {
        if (current.state === 'armed' && current.assistant_id === assistantId && current.version_id === versionId) return
        throw new Error('athena-assistant: request selection is already consumed or conflicts')
      }
      this.db.prepare(`INSERT INTO assistant_request_selections(session_id,request_id,assistant_id,version_id,requested_assistant_id,requested_version_id,selection_source,state,created_at)
        VALUES(?,?,?,?,?,?,'explicit','armed',?)`).run(sessionId, requestId, assistantId, versionId, assistantId, versionId, now())
    })
  }

  /** Clear only an armed choice not yet resolved by step setup. */
  clearRequestSelection(sessionId: string, requestId: string): boolean {
    return this.atomic(() => Number(this.db.prepare("DELETE FROM assistant_request_selections WHERE session_id=? AND request_id=? AND state='armed'")
      .run(sessionId, requestId).changes) === 1)
  }

  /** Resolve and freeze the assistant choice for one request. */
  resolveRequest(input: { sessionId: string; requestId: string; taskId?: string; currentExecutionId?: string
    selectedAssistantId: string; selectedVersionId: string; selectionSource: string; modelCandidate: ModelSelectionLike }): ResolvedAssistantBinding {
    return this.atomic(() => {
      const row = this.db.prepare('SELECT * FROM assistant_request_selections WHERE session_id=? AND request_id=?').get(input.sessionId, input.requestId) as SelectionRow | undefined
      if (row?.state === 'resolved' && row.resolved_json !== null) return parse<ResolvedAssistantBinding>(row.resolved_json)
      const requestedAssistantId = row?.requested_assistant_id ?? row?.assistant_id ?? null
      const requestedVersionId = row?.requested_version_id ?? row?.version_id ?? null
      let assistantId = input.selectedAssistantId, versionId = input.selectedVersionId, source = input.selectionSource
      if (input.currentExecutionId !== undefined) {
        const current = this.executionPin(input.currentExecutionId)
        if (current !== undefined) {
          assistantId = current.assistant_id; versionId = current.version_id; source = 'execution-pin'
          if (requestedAssistantId !== null && requestedVersionId !== null && input.taskId !== undefined) this.setTaskSelectionInTransaction(input.taskId, requestedAssistantId, requestedVersionId)
        }
      } else if (row?.state === 'armed' && requestedAssistantId !== null && requestedVersionId !== null) {
        assistantId = requestedAssistantId; versionId = requestedVersionId; source = 'request-explicit'
      }
      const version = this.versionRow(assistantId, versionId)
      if (source !== 'execution-pin') this.assertActive(assistantId)
      const config = parse<AthenaAssistantConfig>(version.config_json)
      const modelSelection = config.modelSelection ?? input.modelCandidate
      const pinnedSkills = input.currentExecutionId === undefined ? undefined : this.executionPin(input.currentExecutionId)
      const skills = pinnedSkills === undefined
        ? this.activeSkills(parse<AssistantSkillSnapshot[]>(version.skill_snapshots_json))
        : parse<AssistantSkillSnapshot[]>(pinnedSkills.skill_snapshots_json)
      const binding: ResolvedAssistantBinding = { assistantId, versionId, selectionSource: source, modelSelection,
        toolProfileKey: config.toolProfileKey, toolProfileVersion: version.tool_profile_version,
        ...(config.toolNames === undefined ? {} : { toolNames: config.toolNames }),
        methodSnapshotId: sha256(JSON.stringify({ description: config.description, instructions: config.instructions, role: config.role,
          inputRequirements: config.inputRequirements, deliverableRequirements: config.deliverableRequirements })), skills }
      const effectiveRow = this.db.prepare('SELECT * FROM assistant_request_selections WHERE session_id=? AND request_id=?').get(input.sessionId, input.requestId) as SelectionRow | undefined
      const requestedFields = requestedAssistantId === null
        ? { assistantId: null, versionId: null }
        : { assistantId: requestedAssistantId, versionId: requestedVersionId ?? null }
      if (effectiveRow === undefined) {
        this.db.prepare(`INSERT INTO assistant_request_selections(session_id,request_id,assistant_id,version_id,requested_assistant_id,requested_version_id,selection_source,model_candidate_json,tool_profile_version,state,resolved_json,created_at)
          VALUES(?,?,?,?,?,?,?,?,?,'resolved',?,?)`).run(input.sessionId, input.requestId, assistantId, versionId,
          requestedFields.assistantId, requestedFields.versionId, source, JSON.stringify(input.modelCandidate), binding.toolProfileVersion, JSON.stringify(binding), now())
      } else {
        this.db.prepare(`UPDATE assistant_request_selections SET assistant_id=?,version_id=?,selection_source=?,model_candidate_json=?,tool_profile_version=?,state='resolved',resolved_json=?
          WHERE session_id=? AND request_id=? AND state='armed'`).run(assistantId, versionId, source, JSON.stringify(input.modelCandidate), binding.toolProfileVersion,
          JSON.stringify(binding), input.sessionId, input.requestId)
      }
      return binding
    })
  }

  /** Read the latest task selection and revision. */
  taskSelection(taskId: string): { assistantId?: string; versionId?: string; revision: number } {
    const row = this.db.prepare('SELECT * FROM task_assistant_selections WHERE task_id=?').get(taskId) as { assistant_id: string | null; version_id: string | null; revision: number } | undefined
    return { ...(row?.assistant_id ? { assistantId: row.assistant_id } : {}), ...(row?.version_id ? { versionId: row.version_id } : {}), revision: row?.revision ?? 0 }
  }

  /** Compare-and-set the assistant used by a task's next execution. */
  setTaskSelection(taskId: string, expectedRevision: number, assistantId: string, versionId: string): number {
    const version = this.db.prepare('SELECT 1 FROM athena_assistant_versions WHERE assistant_id=? AND version_id=?').get(assistantId, versionId)
    const assistant = this.db.prepare('SELECT state FROM athena_assistants WHERE assistant_id=?').get(assistantId) as { state?: string } | undefined
    if (version === undefined || assistant?.state !== 'active') throw new Error('athena-assistant: selection must name an active saved version')
    return this.atomic(() => {
      const current = this.taskSelection(taskId)
      if (current.revision !== expectedRevision) throw new Error('athena-assistant: task selection revision conflict')
      const next = expectedRevision + 1
      this.db.prepare(`INSERT INTO task_assistant_selections(task_id,assistant_id,version_id,revision,updated_at) VALUES(?,?,?,?,?)
        ON CONFLICT(task_id) DO UPDATE SET assistant_id=excluded.assistant_id,version_id=excluded.version_id,revision=excluded.revision,updated_at=excluded.updated_at`)
        .run(taskId, assistantId, versionId, next, now())
      return next
    })
  }

  /** Carry an initial complex-work request choice into its task while plan approval is pending. */
  queueTaskSelectionFromRequest(taskId: string, sessionId: string, requestId: string): void {
    this.atomic(() => {
      const binding = this.resolvedRequest(sessionId, requestId)
      if (binding === undefined) return
      const current = this.taskSelection(taskId)
      if (current.revision !== 0 || current.assistantId !== undefined) return
      this.db.prepare('INSERT INTO task_assistant_selections(task_id,assistant_id,version_id,revision,updated_at) VALUES(?,?,?,?,?)')
        .run(taskId, binding.assistantId, binding.versionId, 1, now())
    })
  }

  /** Read one execution's immutable assistant pin. */
  executionPin(executionId: string): ExecutionAssistantRow | undefined {
    return this.db.prepare('SELECT * FROM execution_assistants WHERE execution_id=?').get(executionId) as ExecutionAssistantRow | undefined
  }

  /** Read the latest exact assistant version adopted by a task execution. */
  latestTaskPin(taskId: string): ExecutionAssistantRow | undefined {
    return this.db.prepare(`SELECT ea.* FROM execution_assistants ea JOIN executions e ON e.execution_id=ea.execution_id
      WHERE e.task_id=? ORDER BY e.started_at DESC LIMIT 1`).get(taskId) as ExecutionAssistantRow | undefined
  }

  /** Read one armed or resolved request selection. */
  requestSelection(sessionId: string, requestId: string): SelectionRow | undefined {
    return this.db.prepare('SELECT * FROM assistant_request_selections WHERE session_id=? AND request_id=?').get(sessionId, requestId) as SelectionRow | undefined
  }

  /** Copy the resolved request binding to an execution exactly once. */
  adoptExecution(executionId: string, sessionId: string, requestId: string): void {
    this.atomic(() => this.adoptExecutionInTransaction(executionId, sessionId, requestId))
  }

  /** Copy a request binding while WorkStore owns the surrounding execution transaction. */
  adoptExecutionInTransaction(executionId: string, sessionId: string, requestId: string): void {
    const selection = this.requestSelection(sessionId, requestId)
    if (selection === undefined || selection.state !== 'resolved' || selection.resolved_json === null) return
    const binding = parse<ResolvedAssistantBinding>(selection.resolved_json)
    const existing = this.executionPin(executionId)
    if (existing !== undefined) return
    const version = this.versionRow(binding.assistantId, binding.versionId)
    this.assertActive(binding.assistantId)
    const appliedRoute = selection.actual_route_json
    this.db.prepare(`INSERT INTO execution_assistants(execution_id,assistant_id,version_id,method_snapshot_id,configured_route_json,applied_route_json,tool_profile_key,tool_profile_version,skill_snapshots_json,selected_at)
        VALUES(?,?,?,?,?,?,?,?,?,?)`).run(executionId, binding.assistantId, binding.versionId, binding.methodSnapshotId,
      parse<AthenaAssistantConfig>(version.config_json).modelSelection ? JSON.stringify(parse<AthenaAssistantConfig>(version.config_json).modelSelection) : null,
      appliedRoute, binding.toolProfileKey, binding.toolProfileVersion, JSON.stringify(binding.skills), now())
    this.db.prepare('UPDATE assistant_request_selections SET consumed_execution_id=? WHERE session_id=? AND request_id=?')
      .run(executionId, sessionId, requestId)
  }

  /** Copy task-next or prior exact pin while WorkStore owns execution creation. */
  adoptExecutionForTaskInTransaction(executionId: string, taskId: string): void {
    if (this.executionPin(executionId) !== undefined) return
    const next = this.taskSelection(taskId)
    const previous = next.assistantId === undefined ? this.latestTaskPin(taskId) : undefined
    const last = previous !== undefined && this.list().some(item => item.assistantId === previous.assistant_id) ? previous : undefined
    const defaults = this.defaults().find(row => row.category === 'general')
    const assistantId = next.assistantId ?? last?.assistant_id ?? defaults?.assistantId
    const versionId = next.versionId ?? last?.version_id ?? defaults?.versionId
    if (assistantId === undefined || versionId === undefined) throw new Error('athena-assistant: no assistant is available for the new execution')
    this.assertActive(assistantId)
    const version = this.versionRow(assistantId, versionId)
    const config = parse<AthenaAssistantConfig>(version.config_json)
    const skills = this.activeSkills(parse<AssistantSkillSnapshot[]>(version.skill_snapshots_json))
    const methodSnapshotId = sha256(JSON.stringify({ description: config.description, instructions: config.instructions, role: config.role,
      inputRequirements: config.inputRequirements, deliverableRequirements: config.deliverableRequirements }))
    this.db.prepare(`INSERT INTO execution_assistants(execution_id,assistant_id,version_id,method_snapshot_id,configured_route_json,applied_route_json,tool_profile_key,tool_profile_version,skill_snapshots_json,selected_at)
      VALUES(?,?,?,?,?,NULL,?,?,?,?)`).run(executionId, assistantId, versionId, methodSnapshotId,
      config.modelSelection === undefined ? null : JSON.stringify(config.modelSelection), config.toolProfileKey, version.tool_profile_version, JSON.stringify(skills), now())
  }

  /** Pin the first actual request route recorded for an adopted execution. */
  pinAppliedRoute(executionId: string, selection: ModelSelectionLike): void {
    this.db.prepare('UPDATE execution_assistants SET applied_route_json=COALESCE(applied_route_json,?) WHERE execution_id=?')
      .run(JSON.stringify(selection), executionId)
  }

  /** Update the first request's resolved route when its request/header is committed. */
  updateRequestRoute(sessionId: string, requestId: string, selection: ModelSelectionLike): void {
    const row = this.requestSelection(sessionId, requestId)
    if (row?.state !== 'resolved' || row.resolved_json === null) return
    const binding = parse<ResolvedAssistantBinding>(row.resolved_json)
    const next = { ...binding, modelSelection: selection }
    this.db.prepare('UPDATE assistant_request_selections SET actual_route_json=COALESCE(actual_route_json,?),resolved_json=? WHERE session_id=? AND request_id=? AND state=\'resolved\'')
      .run(JSON.stringify(selection), JSON.stringify(next), sessionId, requestId)
  }

  /** Read the immutable binding resolved for one request. */
  resolvedRequest(sessionId: string, requestId: string): ResolvedAssistantBinding | undefined {
    const row = this.requestSelection(sessionId, requestId)
    if (row?.state !== 'resolved' || row.resolved_json === null) return undefined
    return parse<ResolvedAssistantBinding>(row.resolved_json)
  }

  /** Project an execution pin without inventing data for earlier executions. */
  executionAssistant(executionId: string): AthenaExecutionAssistant | undefined {
    const row = this.executionPin(executionId)
    if (row === undefined) return undefined
    const version = this.versionRow(row.assistant_id, row.version_id)
    const catalogLabel = (selection: ModelSelectionLike | undefined): { label: string; reasoningLabel?: string } | undefined => {
      if (selection === undefined) return undefined
      const label = `${selection.provider}/${selection.model}`
      return { label, ...(selection.reasoningEffort ? { reasoningLabel: selection.reasoningEffort } : {}) }
    }
    const configuredTools = parse<AthenaAssistantConfig>(version.config_json).toolNames
    const appliedRoute = row.applied_route_json === null ? undefined : parse<ModelSelectionLike>(row.applied_route_json)
    const configuredRoute = row.configured_route_json === null ? undefined : parse<ModelSelectionLike>(row.configured_route_json)
    const configuredModel = catalogLabel(configuredRoute)
    const appliedModel = catalogLabel(appliedRoute)
    const skills = parse<AssistantSkillSnapshot[]>(row.skill_snapshots_json)
    return { executionId, assistantId: row.assistant_id, versionId: row.version_id, version: version.version,
      ...(configuredTools === undefined ? {} : { toolNames: configuredTools }),
      adoptionStatus: 'adopted', methodSnapshotId: row.method_snapshot_id, toolProfileKey: row.tool_profile_key,
      toolProfileVersion: row.tool_profile_version, ...(configuredModel === undefined ? {} : { configuredModel }),
      ...(appliedModel === undefined ? {} : { appliedModel }),
      appliedSkills: skills.map(({ name, provider, contentSha256 }) => ({ name, provider, contentSha256 })), selectedAt: row.selected_at }
  }

  private activeSkills(skills: readonly AssistantSkillSnapshot[]): AssistantSkillSnapshot[] {
    const state = this.db.prepare("SELECT enabled FROM athena_capability_state WHERE kind='skill' AND capability_id=?")
    return skills.filter(skill => {
      const row = state.get(skill.skillId ?? skill.name) as { enabled: number } | undefined
      return row?.enabled !== 0 && this.db.prepare("SELECT 1 FROM athena_catalog_deleted WHERE kind='skill' AND id=?").get(skill.skillId ?? skill.name) === undefined
    })
  }

  private insertAssistantVersion(assistantId: string, versionId: string, version: number, config: AthenaAssistantConfig,
    skills: readonly AssistantSkillSnapshot[], at: string, createdBy: 'user' | 'builtin', profileVersion = PROFILE_VERSION): void {
    this.db.prepare(`INSERT INTO athena_assistants(assistant_id,category,name,state,head_version_id,created_at,updated_at,created_by)
      VALUES(?,?,?,'active',?,?,?,?)`).run(assistantId, config.category, config.name, versionId, at, at, createdBy)
    this.insertVersion(assistantId, versionId, version, config, skills, at, createdBy, profileVersion)
  }

  private insertVersion(assistantId: string, versionId: string, version: number, config: AthenaAssistantConfig,
    skills: readonly AssistantSkillSnapshot[], at: string, createdBy: 'user' | 'builtin', profileVersion = PROFILE_VERSION): void {
    const contentSha256 = sha256(JSON.stringify({ config, skills, toolProfileVersion: profileVersion }))
    this.db.prepare(`INSERT INTO athena_assistant_versions(assistant_id,version_id,version,config_json,content_sha256,tool_profile_version,skill_snapshots_json,created_at,created_by)
      VALUES(?,?,?,?,?,?,?,?,?)`).run(assistantId, versionId, version, JSON.stringify(config), contentSha256, profileVersion, JSON.stringify(skills), at, createdBy)
  }

  private versionRow(assistantId: string, versionId: string): VersionRow {
    const row = this.db.prepare('SELECT * FROM athena_assistant_versions WHERE assistant_id=? AND version_id=?').get(assistantId, versionId) as VersionRow | undefined
    if (row === undefined) throw new Error('athena-assistant: unknown assistant version')
    return row
  }

  private setTaskSelectionInTransaction(taskId: string, assistantId: string, versionId: string): void {
    this.assertActive(assistantId)
    const revision = this.taskSelection(taskId).revision + 1
    this.db.prepare(`INSERT INTO task_assistant_selections(task_id,assistant_id,version_id,revision,updated_at) VALUES(?,?,?,?,?)
      ON CONFLICT(task_id) DO UPDATE SET assistant_id=excluded.assistant_id,version_id=excluded.version_id,revision=excluded.revision,updated_at=excluded.updated_at`)
      .run(taskId, assistantId, versionId, revision, now())
  }

  private assertActive(assistantId: string): void {
    const row = this.db.prepare('SELECT state FROM athena_assistants WHERE assistant_id=?').get(assistantId) as { state?: string } | undefined
    if (row?.state !== 'active') throw new Error('athena-assistant: selected assistant is disabled; choose an active version before starting a new execution')
  }
}

type ModelSelectionLike = { readonly provider: string; readonly model: string; readonly reasoningEffort?: string }
