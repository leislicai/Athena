import type { AthenaArtifactValue, AthenaConversationWorkAction, AthenaSideChatChange } from '../../contracts/types.ts'
/**
 * SQLite persistence for Athena work objects.
 *
 * One writer (this store) owns every table; callers await each mutation so the
 * business event appended in the same operation observes the committed row.
 * @module @deepseek-ai/dsh-athena-app-api/work/store
 */

import { TranslationStore } from '../translation/store.ts'
import { sideDeletionScope, survivingChat } from './side-deletion.ts'
import { createHash, randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import type { SessionId } from '@athena/platform/session/types'
import type {
  AthenaWorkEventPayload,
  AthenaExecutionStatus,
  AthenaExecutionValue,
  AthenaPlanStepValue,
  AthenaPlanValue,
  AthenaResultRef,
  AthenaStepStatus,
  AthenaTaskDetail,
  AthenaTaskFilters,
  AthenaTaskStatus,
  AthenaTaskSummary,
  AthenaWorkActionResult,
  AthenaWorkConversationValue,
  AthenaWorkEventFrame,
  AthenaWorkEventType,
  AthenaWorkFocusValue,
  AthenaWorkReport,
  AthenaWorkTodayValue,
  AthenaWorkGroup,
  AthenaActivityDay,
  AthenaActivityItem,
  AthenaActivityType,
  AthenaContextSnapshot,
  AthenaExecutionContextBaseline,
  AthenaProjectPlanScope,
  AthenaProjectExecutionValue,
  AthenaProjectRequestSelectionValue,
} from '../../contracts/types.ts'

/** Task row. */
export interface TaskRow {
  task_id: string
  title: string
  objective: string
  goal_id: string | null
  status: AthenaTaskStatus
  complexity: 'simple' | 'complex'
  require_plan: number
  plan_id: string | null
  plan_version: number | null
  session_id: string
  origin_user_seq: number | null
  material_refs_json: string
  summary_ref: string | null
  created_at: string
  updated_at: string
  pinned: number
  detail_revision: number
  summary_text: string
  summary_source_revision: number
  summary_generated_at: string | null
  summary_status: 'current' | 'stale' | 'updating' | 'unavailable'
  summary_error_code: string | null
}

/** Plan version row. */
export interface PlanRow {
  plan_id: string
  task_id: string
  version: number
  status: 'proposed' | 'approved' | 'superseded'
  summary: string
  source_user_seq: number | null
  created_at: string
  approved_at: string | null
  project_scope_json?: string | null
}

export interface ProjectBindingRow {
  execution_id: string
  task_id: string
  project_root: string
  plan_id: string
  plan_version: number
  scope_json: string
  approved_at: string
  status: string
}

/** Step row. */
export interface StepRow {
  plan_id: string
  step_id: string
  seq: number
  title: string
  detail: string | null
  expected_output: string | null
  status: AthenaStepStatus
  started_at: string | null
  completed_at: string | null
  note: string | null
}

/** Execution row. */
export interface ExecutionRow {
  execution_id: string
  task_id: string
  session_id: string
  plan_id: string | null
  plan_version: number | null
  status: AthenaExecutionStatus
  anchor_user_seq: number | null
  anchor_turn_seq: number | null
  last_seq: number | null
  started_at: string
  ended_at: string | null
  report_turn_seq: number | null
  report_json: string | null
  result_ref_json: string | null
}

/** Requirement row. */
export interface RequirementRow {
  requirement_id: string
  task_id: string
  text: string
  source: 'user' | 'result-review'
  status: 'open' | 'met'
  created_at: string
}

/** Binding row. */
export interface BindingRow {
  binding_id: string
  request_id: string
  session_id: string
  user_seq: number | null
  user_message_id: string | null
  turn_seq: number | null
  task_id: string | null
  execution_id: string | null
  origin: 'human' | 'plugin-continuation'
  created_at: string
}

const now = (): string => new Date().toISOString()
const parse = <T>(text: string | null): T | undefined =>
  text === null ? undefined : JSON.parse(text) as T

export interface ArtifactRecordRow {
  artifact_id: string
  kind: 'process' | 'deliverable'
  file_id: string
  version_id: string
  name: string
  version_number: number
  mime_type: string
  sha256: string
  task_id: string
  execution_id: string
  plan_id: string | null
  plan_version: number | null
  step_id: string | null
  request_id: string | null
  request_series: number | null
  request_snapshot_id: string | null
  baseline_id: string | null
  tool_call_id: string | null
  message_seq: number | null
  created_at: string
  description: string
}

/** Artifact version row that links its registering tool call to the assistant message that issued it. */
interface ArtifactMessageLinkRow {
  artifact_id: string
  version_id: string
  task_id: string
  session_id: string
}

/** Project folder the user selected for one request. */
interface ProjectSelectionRow {
  session_id: string
  source_path: string
  display_name: string
  display_path: string
  selection_revision: number
}

/** SQLite-backed work repository. */
export class WorkStore {
  readonly translation: TranslationStore
  private static row<T>(value: unknown): T { return value as T }

  /** @returns the row an operation just wrote or the caller named; fails loudly when it is missing. */
  private known<T>(row: T | undefined, what: 'task' | 'plan' | 'execution' | 'binding'): T {
    if (row === undefined) throw new Error(`athena-work: unknown ${what}`)
    return row
  }

  /** Last event seq this store observed or appended. */
  lastSeq = 0
  private readonly listeners = new Set<(event: AthenaWorkEventFrame) => void>()
  private transactionDepth = 0
  private readonly deferredEvents: AthenaWorkEventFrame[] = []
  private readonly closing = new Map<string, ReadonlySet<string>>()

  /**
   * @param db - open database whose schema already exists.
   */
  constructor(private readonly db: DatabaseSync) {
    this.translation = new TranslationStore(db)
    const row = this.db.prepare('SELECT COALESCE(MAX(seq), 0) AS seq FROM business_events').get() as { seq: number }
    this.lastSeq = row.seq
  }

  /**
   * Works whose folder may be in use: running, planning, or waiting for plan approval.
   * @returns their task ids.
   */
  activeTaskIds(): string[] {
    const rows = this.db.prepare("SELECT task_id FROM tasks WHERE status IN ('running','planning','plan_pending')")
      .all() as { task_id: string }[]
    return rows.map(row => row.task_id)
  }

  setProjectSelection(input: {
    sessionId: string
    requestId: string
    sourcePath: string
    displayName: string
    displayPath: string
  }): AthenaProjectRequestSelectionValue {
    const prior = this.db.prepare('SELECT selection_revision FROM project_request_selections WHERE request_id=?').get(input.requestId) as { selection_revision: number } | undefined
    const revision = (prior?.selection_revision ?? 0) + 1
    this.db.prepare('INSERT OR REPLACE INTO project_request_selections(request_id,session_id,source_path,display_name,display_path,selection_revision,created_at) VALUES(?,?,?,?,?,?,?)')
      .run(input.requestId, input.sessionId, input.sourcePath, input.displayName, input.displayPath, revision, now())
    return {
      sessionId: input.sessionId as SessionId, requestId: input.requestId, displayName: input.displayName,
      displayPath: input.displayPath, selectionRevision: revision,
    }
  }
  projectSelection(requestId: string): ProjectSelectionRow | undefined {
    return WorkStore.row(this.db.prepare('SELECT session_id,source_path,display_name,display_path,selection_revision FROM project_request_selections WHERE request_id=?').get(requestId))
  }
  associateProjectSelection(requestId: string, sessionId: string, taskId: string): void {
    this.db.prepare('UPDATE project_request_selections SET task_id=? WHERE request_id=? AND session_id=?').run(taskId, requestId, sessionId)
  }
  projectRootForTask(taskId: string): string | undefined {
    return (this.db.prepare('SELECT source_path FROM project_request_selections WHERE task_id=? ORDER BY created_at DESC LIMIT 1').get(taskId) as { source_path: string } | undefined)?.source_path
  }
  bindProjectExecution(input: {
    executionId: string
    taskId: string
    projectRoot: string
    planId: string
    planVersion: number
    scope: AthenaProjectPlanScope
    approvedAt: string
  }): void {
    this.db.prepare('INSERT OR REPLACE INTO project_execution_bindings(execution_id,task_id,project_root,plan_id,plan_version,scope_json,approved_at,status) VALUES(?,?,?,?,?,?,?,\'adopted\')')
      .run(input.executionId, input.taskId, input.projectRoot, input.planId, input.planVersion,
        JSON.stringify(input.scope), input.approvedAt)
  }
  projectBinding(executionId: string): ProjectBindingRow | undefined {
    return WorkStore.row(this.db.prepare("SELECT * FROM project_execution_bindings WHERE execution_id=? AND status IN ('adopted','completed')").get(executionId))
  }
  completeProjectExecution(executionId: string): void {
    const binding = this.projectBinding(executionId)
    if (binding === undefined || binding.status !== 'adopted') return
    this.db.prepare("UPDATE project_execution_bindings SET status='completed' WHERE execution_id=? AND status='adopted'").run(executionId)
    this.append('task.detail-changed', { taskId: binding.task_id, executionId, payload: {
      detailRevision: this.task(binding.task_id)?.detail_revision ?? 0,
    } })
  }
  saveProjectCommand(executionId: string, toolCallId: string, command: string, result: unknown): void {
    this.db.prepare('INSERT OR REPLACE INTO project_execution_commands(execution_id,tool_call_id,command,result_json,created_at) VALUES(?,?,?,?,?)')
      .run(executionId, toolCallId, command, JSON.stringify(result), now())
    const binding = this.projectBinding(executionId)
    if (binding !== undefined) this.append('task.detail-changed', { taskId: binding.task_id, executionId,
      payload: { detailRevision: this.task(binding.task_id)?.detail_revision ?? 0 } })
  }
  saveProjectChange(
    executionId: string,
    path: string,
    beforeSha256: string | undefined,
    afterSha256: string | undefined,
    diff: readonly string[],
  ): void {
    this.db.prepare('INSERT OR REPLACE INTO project_execution_changes(execution_id,path,before_sha256,after_sha256,diff_json) VALUES(?,?,?,?,?)')
      .run(executionId, path, beforeSha256 ?? null, afterSha256 ?? null, JSON.stringify(diff))
  }
  saveProjectBaseline(executionId: string, path: string, content: string | undefined, beforeSha256: string | undefined): void {
    this.db.prepare('INSERT OR REPLACE INTO project_execution_baselines(execution_id,path,content,before_sha256) VALUES(?,?,?,?)')
      .run(executionId, path, content ?? null, beforeSha256 ?? null)
  }
  projectBaselines(executionId: string): { path: string; content: string | null; before_sha256: string | null }[] {
    return WorkStore.row(this.db.prepare('SELECT path,content,before_sha256 FROM project_execution_baselines WHERE execution_id=? ORDER BY path').all(executionId))
  }
  projectExecution(executionId: string): AthenaProjectExecutionValue | undefined {
    const binding = this.projectBinding(executionId)
    if (binding === undefined) return undefined
    const commands = this.db.prepare('SELECT tool_call_id,command,result_json FROM project_execution_commands WHERE execution_id=? ORDER BY created_at,tool_call_id').all(executionId) as { tool_call_id: string; command: string; result_json: string }[]
    const changes = this.db.prepare('SELECT path,before_sha256,after_sha256,diff_json FROM project_execution_changes WHERE execution_id=? ORDER BY path').all(executionId) as { path: string; before_sha256: string | null; after_sha256: string | null; diff_json: string }[]
    return {
      taskId: binding.task_id,
      executionId,
      project: {
        displayPath: binding.project_root, planId: binding.plan_id, planVersion: binding.plan_version,
        scope: JSON.parse(binding.scope_json) as AthenaProjectPlanScope, approvedAt: binding.approved_at,
      },
      commands: commands.map(row => ({
        toolCallId: row.tool_call_id, command: row.command,
        ...JSON.parse(row.result_json) as Omit<AthenaProjectExecutionValue['commands'][number], 'toolCallId' | 'command'>,
      })),
      changes: changes.map(row => ({
        path: row.path, ...(row.before_sha256 === null ? {} : { beforeSha256: row.before_sha256 }),
        ...(row.after_sha256 === null ? {} : { afterSha256: row.after_sha256 }), diff: JSON.parse(row.diff_json) as string[],
      })),
    }
  }

  /** Get or create one stable task workspace path. */
  taskWorkspace(taskId: string, relativePath: string): { path: string; created: boolean } {
    const prior = this.db.prepare('SELECT relative_path FROM task_workspaces WHERE task_id=?').get(taskId) as { relative_path?: string } | undefined
    const path = prior?.relative_path || relativePath
    if (prior?.relative_path) return { path, created: false }
    this.db.prepare("INSERT INTO task_workspaces(task_id,relative_path,state,created_at) VALUES(?,?,'uncreated',?)").run(taskId, relativePath, now())
    return { path: relativePath, created: true }
  }

  /** Read the durable workspace path without creating a directory. */
  taskWorkspacePath(taskId: string): string | undefined {
    return (this.db.prepare('SELECT relative_path FROM task_workspaces WHERE task_id=?').get(taskId) as { relative_path?: string } | undefined)?.relative_path
  }

  taskWorkspaceState(taskId: string): 'uncreated' | 'ready' | 'missing' | undefined {
    const row = this.db.prepare('SELECT state FROM task_workspaces WHERE task_id=?').get(taskId) as { state?: 'uncreated' | 'ready' | 'missing' } | undefined
    return row?.state
  }

  markTaskWorkspaceReady(taskId: string, path: string): void {
    const changed = this.db.prepare("UPDATE task_workspaces SET state='ready' WHERE task_id=? AND relative_path=? AND state!='ready'").run(taskId, path).changes > 0
    if (changed) this.append('workspace.ready', { taskId, payload: { workspacePath: path } })
  }

  /** Create a stable artifact identity and append an immutable version provenance row. */
  registerArtifact(input: {
    taskId: string
    kind: 'process' | 'deliverable'
    fileId: string
    versionId: string
    description: string
    executionId: string
    planId?: string
    planVersion?: number
    stepId?: string
    requestId?: string
    requestSeries?: number
    requestSnapshotId?: string
    baselineId?: string
    toolCallId?: string
  }): string {
    const prior = this.db.prepare('SELECT artifact_id FROM athena_artifacts WHERE task_id=? AND file_id=?').get(input.taskId, input.fileId) as { artifact_id: string } | undefined
    const artifactId = prior?.artifact_id ?? randomUUID()
    const at = now()
    if (prior === undefined) this.db.prepare('INSERT INTO athena_artifacts(artifact_id,task_id,kind,file_id,current_version_id,description,created_at) VALUES(?,?,?,?,?,?,?)')
      .run(artifactId, input.taskId, input.kind, input.fileId, input.versionId, input.description, at)
    else this.db.prepare('UPDATE athena_artifacts SET kind=?,current_version_id=?,description=? WHERE artifact_id=?')
      .run(input.kind, input.versionId, input.description, artifactId)
    this.db.prepare(`INSERT OR IGNORE INTO athena_artifact_versions(artifact_id,version_id,task_id,execution_id,kind,plan_id,plan_version,step_id,
      request_id,request_series,request_snapshot_id,baseline_id,tool_call_id,description,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
      .run(artifactId, input.versionId, input.taskId, input.executionId, input.kind, input.planId ?? null,
        input.planVersion ?? null, input.stepId ?? null, input.requestId ?? null, input.requestSeries ?? null,
        input.requestSnapshotId ?? null, input.baselineId ?? null, input.toolCallId ?? null, input.description, at)
    this.append('artifact.registered', { taskId: input.taskId, executionId: input.executionId, planId: input.planId, payload: {
      artifactId, fileId: input.fileId, versionId: input.versionId, artifactKind: input.kind, description: input.description,
    } })
    if (input.toolCallId !== undefined) {
      const linked = this.db.prepare('SELECT av.artifact_id,av.version_id,av.task_id,t.session_id,m.message_seq FROM athena_artifact_versions av JOIN executions t USING(execution_id) JOIN tool_call_messages m ON m.session_id=t.session_id AND m.tool_call_id=av.tool_call_id WHERE av.artifact_id=? AND av.version_id=?')
        .get(artifactId, input.versionId) as (ArtifactMessageLinkRow & { message_seq: number } | undefined)
      if (linked !== undefined) this.linkArtifactMessage(linked, linked.message_seq)
    }
    return artifactId
  }

  /** Remember visible assistant messages that contain real model tool-call blocks. */
  recordToolCallMessages(sessionId: string, messageSeq: number, callIds: readonly string[]): void {
    for (const callId of callIds) {
      this.db.prepare('INSERT OR REPLACE INTO tool_call_messages(session_id,tool_call_id,message_seq) VALUES(?,?,?)').run(sessionId, callId, messageSeq)
      const rows = this.db.prepare(`SELECT av.artifact_id,av.version_id,av.task_id,t.session_id FROM athena_artifact_versions av
        JOIN executions t USING(execution_id) WHERE t.session_id=? AND av.tool_call_id=?`).all(sessionId, callId) as
        { artifact_id: string; version_id: string; task_id: string; session_id: string }[]
      for (const row of rows) {
        this.db.prepare('UPDATE athena_artifact_versions SET message_seq=? WHERE artifact_id=? AND version_id=?')
          .run(messageSeq, row.artifact_id, row.version_id)
        this.linkArtifactMessage(row, messageSeq)
      }
    }
  }

  /** Bind versions registered before the final assistant message to its exact committed sequence. */
  bindArtifactsToMessage(executionId: string, messageSeq: number, artifactIds: readonly string[]): void {
    this.bindArtifactVersionsToMessage(executionId, messageSeq, this.resolveReportArtifactVersions(executionId, artifactIds))
  }

  /** Resolve one latest version per stable artifact identity in an execution. Omitted ids mean deliverables only. */
  resolveReportArtifactVersions(executionId: string, artifactIds?: readonly string[]): { artifactId: string; versionId: string }[] {
    if (this.execution(executionId) === undefined) throw new Error('athena-work: unknown execution')
    if (artifactIds !== undefined && new Set(artifactIds).size !== artifactIds.length) throw new Error('athena-work: duplicate report artifact id')
    if (artifactIds?.length === 0) return []
    const requested = artifactIds === undefined ? undefined : new Set(artifactIds)
    const rows = this.db.prepare(`SELECT av.artifact_id,av.version_id,v.version_number,av.created_at
      FROM athena_artifact_versions av JOIN library_file_versions v ON v.version_id=av.version_id
      WHERE av.execution_id=? ${requested === undefined ? "AND av.kind='deliverable'" : ''}
      ORDER BY av.artifact_id,v.version_number DESC,av.created_at DESC,av.version_id DESC`).all(executionId) as
      { artifact_id: string; version_id: string; version_number: number; created_at: string }[]
    const latest = new Map<string, { artifactId: string; versionId: string }>()
    for (const row of rows) {
      if (requested !== undefined && !requested.has(row.artifact_id)) continue
      if (!latest.has(row.artifact_id)) latest.set(row.artifact_id, { artifactId: row.artifact_id, versionId: row.version_id })
    }
    if (requested === undefined) return [...latest.values()]
    const resolved = [...requested].flatMap(artifactId => latest.get(artifactId) ?? [])
    if (resolved.length !== requested.size) {
      throw new Error('athena-work: every report artifact must have a version registered in this execution')
    }
    return resolved
  }

  /** Persist exact artifact versions on the finalized report and bind only those versions to its message. */
  bindArtifactVersionsToMessage(executionId: string, messageSeq: number,
    artifactVersions: readonly { artifactId: string; versionId: string }[]): void {
    const execution = this.execution(executionId)
    if (execution === undefined) throw new Error('athena-work: unknown execution')
    for (const ref of artifactVersions) {
      const row = this.db.prepare(`SELECT av.artifact_id,av.version_id,av.task_id,t.session_id FROM athena_artifact_versions av
        JOIN executions t USING(execution_id) WHERE av.execution_id=? AND av.artifact_id=? AND av.version_id=?`)
        .get(executionId, ref.artifactId, ref.versionId) as ArtifactMessageLinkRow | undefined
      if (row === undefined) throw new Error('athena-work: report artifact version does not belong to this execution')
      this.db.prepare('UPDATE athena_artifact_versions SET message_seq=? WHERE artifact_id=? AND version_id=?')
        .run(messageSeq, row.artifact_id, row.version_id)
      this.linkArtifactMessage(row, messageSeq)
    }
  }

  /** Resolve missing historical report pins for one recovered session, then idempotently restore their message links. */
  recoverFinalizedReportArtifactLinks(sessionId: string): void {
    const rows = this.db.prepare(`SELECT e.execution_id,e.report_json,e.result_ref_json FROM executions e
      WHERE e.session_id=? AND e.report_json IS NOT NULL AND e.result_ref_json IS NOT NULL`)
      .all(sessionId) as { execution_id: string; report_json: string; result_ref_json: string }[]
    for (const row of rows) {
      const report = parse<AthenaWorkReport>(row.report_json)
      const resultRef = parse<AthenaResultRef>(row.result_ref_json)
      if (report?.status !== 'done' || resultRef?.report.status !== 'done') continue
      const persistedVersions = report.artifactVersions ?? resultRef.report.artifactVersions
      if (persistedVersions === undefined) {
        const ids = report.artifactIds ?? resultRef.report.artifactIds
        const artifactVersions = this.resolveReportArtifactVersions(row.execution_id, ids)
        const resolvedReport: AthenaWorkReport = { ...report,
          artifactIds: artifactVersions.map(ref => ref.artifactId), artifactVersions }
        const resolvedResultRef: AthenaResultRef = { ...resultRef, report: resolvedReport }
        this.atomic(() => {
          this.setExecution(row.execution_id,
            { report_json: JSON.stringify(resolvedReport), result_ref_json: JSON.stringify(resolvedResultRef) })
          this.bindArtifactVersionsToMessage(row.execution_id, resultRef.messageSeq, artifactVersions)
        })
      } else {
        this.bindArtifactVersionsToMessage(row.execution_id, resultRef.messageSeq, persistedVersions)
      }
    }
  }

  private linkArtifactMessage(row: ArtifactMessageLinkRow, messageSeq: number): void {
    const added = this.db.prepare('INSERT OR IGNORE INTO message_artifact_versions(session_id,message_seq,artifact_id,version_id) VALUES(?,?,?,?)')
      .run(row.session_id, messageSeq, row.artifact_id, row.version_id).changes > 0
    if (added) this.append('artifact.message-linked', { taskId: row.task_id, payload: { artifactId: row.artifact_id, versionId: row.version_id, messageSeq } })
  }

  artifactRecord(artifactId: string): ArtifactRecordRow | undefined {
    return this.db.prepare(`SELECT a.artifact_id,av.kind,a.file_id,v.version_id,f.name,v.version_number,v.mime_type,v.sha256,a.task_id,
      av.execution_id,av.plan_id,av.plan_version,av.step_id,av.request_id,av.request_series,av.request_snapshot_id,av.baseline_id,
      av.tool_call_id,av.message_seq,av.created_at,av.description FROM athena_artifacts a
      JOIN athena_artifact_versions av ON av.artifact_id=a.artifact_id AND av.version_id=a.current_version_id
      JOIN library_files f ON f.file_id=a.file_id JOIN library_file_versions v ON v.version_id=a.current_version_id
      WHERE a.artifact_id=?`).get(artifactId) as ArtifactRecordRow | undefined
  }

  artifactVersionRecords(artifactId: string, cursor?: string, limit = 50): { rows: ArtifactRecordRow[]; nextCursor?: string } {
    const offset = artifactCursor('versions', cursor)
    const rows = this.db.prepare(`SELECT a.artifact_id,av.kind,a.file_id,v.version_id,f.name,v.version_number,v.mime_type,v.sha256,av.task_id,
      av.execution_id,av.plan_id,av.plan_version,av.step_id,av.request_id,av.request_series,av.request_snapshot_id,av.baseline_id,
      av.tool_call_id,av.message_seq,av.created_at,av.description FROM athena_artifact_versions av JOIN athena_artifacts a USING(artifact_id)
      JOIN library_files f ON f.file_id=a.file_id JOIN library_file_versions v ON v.version_id=av.version_id
      WHERE av.artifact_id=? ORDER BY v.version_number DESC`).all(artifactId) as unknown as ArtifactRecordRow[]
    return artifactPage('versions', rows, offset, limit)
  }

  /**
   * Read approved versions from the accepted execution, never from the latest file pointer.
   * @param main - authoritative personal main session.
   * @param goalId - selected goal.
   * @returns all visible task states in recency order and pinned deliverables.
   */
  goalOutcomes(main: string, goalId: string) {
    const owner = '(t.session_id = ? OR t.session_id IN (SELECT session_id FROM athena_side_chats WHERE main_session = ?))'
    const tasks = this.db.prepare(`SELECT t.task_id, t.status FROM tasks t WHERE t.goal_id=? AND ${owner}
      ORDER BY t.updated_at DESC,t.task_id DESC`).all(goalId, main, main) as Pick<TaskRow, 'task_id' | 'status'>[]
    const rows = this.db.prepare(`SELECT DISTINCT a.artifact_id,av.kind,a.file_id,v.version_id,f.name,v.version_number,v.mime_type,v.sha256,av.task_id,
      av.execution_id,av.plan_id,av.plan_version,av.step_id,av.request_id,av.request_series,av.request_snapshot_id,av.baseline_id,
      av.tool_call_id,av.message_seq,av.created_at,av.description FROM tasks t JOIN executions e ON e.task_id=t.task_id
      JOIN athena_artifact_versions av ON av.execution_id=e.execution_id AND av.task_id=t.task_id
      JOIN athena_artifacts a ON a.artifact_id=av.artifact_id AND a.task_id=t.task_id
      JOIN library_files f ON f.file_id=a.file_id JOIN library_file_versions v ON v.version_id=av.version_id
      WHERE t.goal_id=? AND ${owner} AND av.kind='deliverable' AND json_extract(e.result_ref_json,'$.accepted')=1
      AND (json_type(e.result_ref_json,'$.report.artifactVersions') IS NULL OR EXISTS (
        SELECT 1 FROM json_each(e.result_ref_json,'$.report.artifactVersions') ref
        WHERE json_extract(ref.value,'$.artifactId')=av.artifact_id AND json_extract(ref.value,'$.versionId')=av.version_id
      )) ORDER BY av.created_at DESC,a.artifact_id DESC`).all(goalId, main, main)
    return { tasks, acceptedFiles: WorkStore.row<ArtifactRecordRow[]>(rows).map(artifactValue) }
  }

  taskArtifactRecords(taskId: string, cursor?: string, limit = 50): { rows: ArtifactRecordRow[]; nextCursor?: string } {
    const offset = artifactCursor('task', cursor)
    const rows = this.db.prepare(`SELECT a.artifact_id,av.kind,a.file_id,v.version_id,f.name,v.version_number,v.mime_type,v.sha256,av.task_id,
      av.execution_id,av.plan_id,av.plan_version,av.step_id,av.request_id,av.request_series,av.request_snapshot_id,av.baseline_id,
      av.tool_call_id,av.message_seq,av.created_at,av.description FROM athena_artifacts a
      JOIN athena_artifact_versions av ON av.artifact_id=a.artifact_id AND av.version_id=a.current_version_id
      JOIN library_files f ON f.file_id=a.file_id JOIN library_file_versions v ON v.version_id=a.current_version_id
      WHERE a.task_id=? ORDER BY av.created_at DESC,a.artifact_id DESC`).all(taskId) as unknown as ArtifactRecordRow[]
    return artifactPage('task', rows, offset, limit)
  }

  /**
   * Collect recent deliverables linked to messages.
   * @param sessionId - source chat.
   * @returns deliverables pinned to the versions seen in this chat.
   */
  chatDeliverables(sessionId: string): ArtifactRecordRow[] {
    const rows = this.db.prepare(`SELECT DISTINCT m.message_seq FROM message_artifact_versions m
      JOIN athena_artifact_versions v USING(artifact_id,version_id)
      WHERE m.session_id=? AND v.kind='deliverable' ORDER BY m.message_seq DESC LIMIT 12`)
      .all(sessionId) as { message_seq: number }[]
    const linked = this.messageArtifactRecords(sessionId, rows.map(row => row.message_seq))
    return rows.flatMap(row => linked.get(row.message_seq) ?? []).filter(file => file.kind === 'deliverable')
  }

  messageArtifactRecords(sessionId: string, messageSeqs: readonly number[]): Map<number, ArtifactRecordRow[]> {
    const result = new Map<number, ArtifactRecordRow[]>()
    if (messageSeqs.length === 0) return result
    if (messageSeqs.length > 200 || messageSeqs.some(seq => !Number.isSafeInteger(seq) || seq < 0)) throw new Error('athena-work: invalid message artifact batch')
    const placeholders = messageSeqs.map(() => '?').join(',')
    const rows = this.db.prepare(`SELECT m.message_seq AS relationMessageSeq,av.artifact_id,av.kind,a.file_id,v.version_id,f.name,v.version_number,v.mime_type,v.sha256,
      av.task_id,av.execution_id,av.plan_id,av.plan_version,av.step_id,av.request_id,av.request_series,av.request_snapshot_id,
      av.baseline_id,av.tool_call_id,av.created_at,av.description FROM message_artifact_versions m
      JOIN athena_artifact_versions av ON av.artifact_id=m.artifact_id AND av.version_id=m.version_id
      JOIN athena_artifacts a USING(artifact_id) JOIN library_files f ON f.file_id=a.file_id JOIN library_file_versions v ON v.version_id=m.version_id
      WHERE m.session_id=? AND m.message_seq IN (${placeholders}) ORDER BY m.message_seq,av.created_at,av.artifact_id`)
      .all(sessionId, ...messageSeqs) as unknown as (Omit<ArtifactRecordRow, 'message_seq'> & { relationMessageSeq: number })[]
    for (const row of rows) {
      const { relationMessageSeq, ...record } = row
      const relationRow = { ...record, message_seq: relationMessageSeq } as ArtifactRecordRow
      result.set(relationMessageSeq, [...(result.get(relationMessageSeq) ?? []), relationRow])
    }
    return result
  }

  /** Whether a caller is already inside {@link atomic} on this connection. */
  inTransaction(): boolean {
    return this.transactionDepth > 0
  }

  /** Run synchronous domain writes atomically and notify event readers after commit. */
  atomic<T>(operation: () => T): T {
    if (this.transactionDepth !== 0) throw new Error('athena-work: nested store transaction')
    const priorSeq = this.lastSeq
    this.db.exec('BEGIN IMMEDIATE')
    this.transactionDepth = 1
    let value: T
    try {
      value = operation()
      this.db.exec('COMMIT')
    } catch (error) {
      this.db.exec('ROLLBACK')
      this.transactionDepth = 0
      this.deferredEvents.length = 0
      this.lastSeq = priorSeq
      throw error
    }
    this.transactionDepth = 0
    const committed = this.deferredEvents.splice(0)
    for (const event of committed) for (const listener of this.listeners) listener(event)
    return value
  }

  /** Release only an unfinished execution belonging to the stopped turn.
   * @param executionId - Execution bound to this turn.
   */
  interruptExecution(executionId: string): void {
    this.atomic(() => {
      const execution = this.execution(executionId)
      if (execution?.status !== 'running' || this.task(execution.task_id)?.status !== 'running') return
      const taskId = execution.task_id
      this.setExecution(executionId, { status: 'interrupted', ended_at: new Date().toISOString() })
      this.updateTask(taskId, { status: 'interrupted' })
      this.append('execution.interrupted', { taskId, executionId, payload: {} })
    })
  }

  /** Mark in-flight executions as interrupted after a Host restart. */
  recoverInterrupted(): void {
    const active = this.db.prepare("SELECT session_id,card_json FROM conversation_work_actions WHERE status='running'").all()
    for (const row of active) {
      const card = JSON.parse(row.card_json as string) as AthenaConversationWorkAction
      this.saveConversationAction(row.session_id as string, { ...card, status: 'failed' })
    }
    const rows = this.db.prepare("SELECT execution_id, task_id FROM executions WHERE status = 'running'").all() as {
      execution_id: string
      task_id: string
    }[]
    for (const row of rows) {
      this.db.prepare("UPDATE executions SET status = 'interrupted' WHERE execution_id = ?").run(row.execution_id)
      this.db.prepare("UPDATE tasks SET status = 'interrupted', updated_at = ? WHERE task_id = ? AND status = 'running'")
        .run(now(), row.task_id)
      this.append('execution.interrupted', { taskId: row.task_id, executionId: row.execution_id, payload: {} })
    }
    // Previous releases kept pending work after its only chat was deleted.
    // Reconcile only orphaned work, preserving anything taken up in another chat.
    this.atomic(() => {
      const stale = this.db.prepare(`SELECT task_id,session_id FROM tasks WHERE status NOT IN ('confirmed','cancelled')
        AND session_id IN (SELECT session_id FROM athena_side_state WHERE state='deleted')`).all()
      for (const row of stale) {
        const id = String(row.task_id)
        if (!survivingChat(this.db, id, String(row.session_id))) this.cancelTask(id, 'side_chat_deleted')
      }
      this.db.exec("DELETE FROM conversation_work_actions WHERE session_id IN (SELECT session_id FROM athena_side_state WHERE state='deleted')")
    })
  }

  // --- reads ---------------------------------------------------------------

  task(taskId: string): TaskRow | undefined {
    return WorkStore.row<TaskRow | undefined>(this.db.prepare('SELECT * FROM tasks WHERE task_id = ?').get(taskId))
  }

  /** Include work from this personal chat tree, even after the source chat is removed. */
  personalTasks(sessionId: string): TaskRow[] {
    const main = this.mainFor(sessionId)
    if (this.isDeletedChat(sessionId)) return []
    if(this.translation.lab.pinned(sessionId))return this.tasks(sessionId)
    return WorkStore.row<TaskRow[]>(this.db.prepare(`SELECT * FROM tasks WHERE session_id = ?
      OR session_id IN (SELECT session_id FROM athena_side_chats WHERE main_session = ?
        AND session_id NOT IN (SELECT session FROM tr_experiment))
      ORDER BY updated_at DESC, task_id DESC`).all(main, main))
  }

  canDiscuss(sessionId: string, task: TaskRow): boolean {
    if (sessionId!==task.session_id && (this.translation.lab.pinned(sessionId) || this.translation.lab.pinned(task.session_id)))return false
    return !this.chatUnavailable(sessionId) && !this.taskClosing(task.task_id) && this.mainFor(sessionId) === this.mainFor(task.session_id)
  }

  tasks(sessionId?: string): TaskRow[] {
    const rows = sessionId === undefined
      ? this.db.prepare('SELECT * FROM tasks ORDER BY updated_at DESC, task_id DESC').all()
      : this.db.prepare('SELECT * FROM tasks WHERE session_id = ? ORDER BY updated_at DESC, task_id DESC').all(sessionId)
    return WorkStore.row<TaskRow[]>(rows)
  }

  /** List a stable page of tasks; cursor values are scoped to the exact query. */
  queryTasks(scope: 'recent' | 'all' | 'pinned' | 'goal' | 'goal-link', limit: number, goalId?: string, cursor?: string, main?: string, options?: AthenaTaskFilters): { rows: TaskRow[]; nextCursor?: string } {
    if (options && scope !== 'all' && scope !== 'pinned') throw new Error('athena-work: invalid filter scope')
    const search = options?.search?.trim() ?? ''
    const relation = options?.relation
    if (relation !== undefined && relation !== 'linked' && relation !== 'independent') throw new Error('athena-work: invalid relation')
    const filterKey = options?.history || relation || search ? JSON.stringify([!!options?.history, relation, search]) : undefined
    if (scope === 'recent') return { rows: this.db.prepare('SELECT * FROM tasks ORDER BY updated_at DESC, task_id DESC LIMIT 20').all() as unknown as TaskRow[] }
    let after: { updatedAt: string; taskId: string } | undefined
    if (cursor !== undefined) {
      try {
        const decoded = JSON.parse(Buffer.from(cursor, 'base64url').toString()) as { scope: string; goalId?: string; updatedAt: string; taskId: string; filterKey?: string }
        if (decoded.filterKey !== filterKey || decoded.scope !== scope || decoded.goalId !== goalId || typeof decoded.updatedAt !== 'string' || typeof decoded.taskId !== 'string') throw new Error()
        after = decoded
      } catch { throw new Error('athena-work: invalid or mismatched task cursor') }
    }
    const scoped = scope === 'goal' || scope === 'goal-link'
    if (scope === 'goal-link' && (!goalId || !main)) throw new Error('athena-work: missing goal or session')
    let filters = scope === 'pinned' ? 'pinned = 1' : scope === 'goal' ? 'goal_id = ?'
      : scope === 'goal-link' ? '(goal_id IS NULL OR goal_id = ?)' : '1 = 1'
    const args: (string | number)[] = scoped ? [goalId ?? ''] : []
    if (options?.history) filters += " AND status IN ('confirmed', 'cancelled')"
    if (relation) filters += relation === 'linked' ? ' AND goal_id IS NOT NULL' : ' AND goal_id IS NULL'
    if (search) {
      filters += ' AND instr(lower(title), lower(?)) > 0'
      args.push(search)
    }
    const owner = scoped && main ? ' AND (session_id = ? OR session_id IN (SELECT session_id FROM athena_side_chats WHERE main_session = ?))' : ''
    if (owner) args.push(main ?? '', main ?? '')
    const pageSql = after ? ' AND (updated_at < ? OR (updated_at = ? AND task_id < ?))' : ''
    if (after) args.push(after.updatedAt, after.updatedAt, after.taskId)
    args.push(limit + 1)
    const found = this.db.prepare(`SELECT * FROM tasks WHERE ${filters}${owner}${pageSql} ORDER BY updated_at DESC, task_id DESC LIMIT ?`).all(...args) as unknown as TaskRow[]
    const more = found.length > limit
    const rows = found.slice(0, limit)
    const last = rows.at(-1)
    return { rows, ...(more && last ? { nextCursor: Buffer.from(JSON.stringify({ scope, filterKey, ...(scoped ? { goalId } : {}), updatedAt: last.updated_at, taskId: last.task_id })).toString('base64url') } : {}) }
  }

  setPinned(taskId: string, pinned: boolean): void {
    const task = this.task(taskId)
    if (task === undefined) throw new Error('athena-work: unknown task')
    if ((task.pinned === 1) === pinned) return
    const result = this.db.prepare('UPDATE tasks SET pinned = ?, updated_at = ? WHERE task_id = ?').run(pinned ? 1 : 0, now(), taskId)
    if (Number(result.changes) === 0) throw new Error('athena-work: unknown task')
    this.append(pinned ? 'task.pinned' : 'task.unpinned', { taskId, payload: { pinned } })
  }

  execution(executionId: string): ExecutionRow | undefined {
    return WorkStore.row<ExecutionRow | undefined>(this.db.prepare('SELECT * FROM executions WHERE execution_id = ?').get(executionId))
  }

  executions(taskId: string): ExecutionRow[] {
    return WorkStore.row<ExecutionRow[]>(this.db.prepare('SELECT * FROM executions WHERE task_id = ? ORDER BY started_at ASC').all(taskId))
  }

  latestExecution(taskId: string): ExecutionRow | undefined {
    return WorkStore.row<ExecutionRow | undefined>(this.db.prepare('SELECT * FROM executions WHERE task_id = ? ORDER BY started_at DESC LIMIT 1').get(taskId))
  }

  /** When no conversation explicitly requests a continuation, keep the prior execution destination. */
  deliverySession(task: TaskRow): string {
    const session = this.latestExecution(task.task_id)?.session_id ?? task.session_id
    const destination = this.isDeletedChat(session) ? survivingChat(this.db, task.task_id, session) : session
    if (!destination || this.chatUnavailable(destination) || this.taskClosing(task.task_id)) throw new Error('athena-work: unavailable delivery chat')
    return destination
  }

  runningForTask(taskId: string): ExecutionRow | undefined {
    return WorkStore.row<ExecutionRow | undefined>(this.db.prepare("SELECT * FROM executions WHERE task_id=? AND status='running' LIMIT 1").get(taskId))
  }

  runningExecution(sessionId: string): ExecutionRow | undefined {
    return WorkStore.row<ExecutionRow | undefined>(this.db.prepare("SELECT * FROM executions WHERE session_id = ? AND status = 'running' ORDER BY started_at DESC LIMIT 1").get(sessionId))
  }

  plans(taskId: string): PlanRow[] {
    return WorkStore.row<PlanRow[]>(this.db.prepare('SELECT * FROM plan_versions WHERE task_id = ? ORDER BY version DESC').all(taskId))
  }

  plan(planId: string): PlanRow | undefined {
    return WorkStore.row<PlanRow | undefined>(this.db.prepare('SELECT * FROM plan_versions WHERE plan_id = ?').get(planId))
  }

  approvedPlan(taskId: string): PlanRow | undefined {
    return WorkStore.row<PlanRow | undefined>(this.db.prepare("SELECT * FROM plan_versions WHERE task_id = ? AND status = 'approved' ORDER BY version DESC LIMIT 1").get(taskId))
  }

  proposedPlan(taskId: string): PlanRow | undefined {
    return WorkStore.row<PlanRow | undefined>(this.db.prepare("SELECT * FROM plan_versions WHERE task_id = ? AND status = 'proposed' ORDER BY version DESC LIMIT 1").get(taskId))
  }

  steps(planId: string): StepRow[] {
    return WorkStore.row<StepRow[]>(this.db.prepare('SELECT * FROM plan_steps WHERE plan_id = ? ORDER BY seq ASC').all(planId))
  }

  requirements(taskId: string): RequirementRow[] {
    return WorkStore.row<RequirementRow[]>(this.db.prepare('SELECT * FROM task_requirements WHERE task_id = ? ORDER BY created_at ASC').all(taskId))
  }

  focusTaskId(): string | undefined {
    const row = this.db.prepare("SELECT task_id FROM work_focus WHERE id = 'current'").get() as { task_id: string | null } | undefined
    return row?.task_id ?? undefined
  }

  binding(requestId: string): BindingRow | undefined {
    return WorkStore.row<BindingRow | undefined>(this.db.prepare('SELECT * FROM turn_bindings WHERE request_id = ?').get(requestId))
  }

  memorySelection(taskId: string): { revision: number; mode: 'automatic' | 'custom'; memoryIds: string[]; excludedMemoryIds: string[] } {
    const row = this.db.prepare('SELECT * FROM task_memory_selections WHERE task_id=?').get(taskId) as { selection_revision: number; mode: 'automatic' | 'custom'; memory_ids_json: string; excluded_memory_ids_json: string } | undefined
    return row === undefined ? { revision: 0, mode: 'automatic', memoryIds: [], excludedMemoryIds: [] }
      : {
        revision: row.selection_revision, mode: row.mode, memoryIds: JSON.parse(row.memory_ids_json) as string[],
        excludedMemoryIds: JSON.parse(row.excluded_memory_ids_json) as string[],
      }
  }

  setMemorySelection(taskId: string, expectedRevision: number, mode: 'automatic' | 'custom', memoryIds: readonly string[], excludedMemoryIds: readonly string[]): number {
    const current = this.memorySelection(taskId)
    if (current.revision !== expectedRevision) throw new Error('athena-memory: selection revision conflict')
    const ids = [...new Set(memoryIds)].sort()
    const excluded = [...new Set(excludedMemoryIds)].sort()
    if (mode === 'custom' && excluded.length > 0 || mode === 'automatic' && ids.length > 0) throw new Error('athena-memory: invalid selection mode')
    if (current.mode === mode && JSON.stringify(current.memoryIds) === JSON.stringify(ids)
      && JSON.stringify(current.excludedMemoryIds) === JSON.stringify(excluded)) return current.revision
    const next = current.revision + 1
    this.db.prepare(`INSERT INTO task_memory_selections(task_id,selection_revision,mode,memory_ids_json,excluded_memory_ids_json,updated_at) VALUES(?,?,?,?,?,?)
      ON CONFLICT(task_id) DO UPDATE SET selection_revision=excluded.selection_revision,mode=excluded.mode,memory_ids_json=excluded.memory_ids_json,excluded_memory_ids_json=excluded.excluded_memory_ids_json,updated_at=excluded.updated_at`)
      .run(taskId, next, mode, JSON.stringify(ids), JSON.stringify(excluded), now())
    this.bumpDetailRevision(taskId)
    return next
  }

  /** Remove a permanently deleted memory from every task selection. */
  removeMemoryId(memoryId: string): void {
    const rows = this.db.prepare('SELECT task_id,selection_revision,mode,memory_ids_json,excluded_memory_ids_json FROM task_memory_selections').all() as Array<{ task_id: string; selection_revision: number; mode: 'automatic' | 'custom'; memory_ids_json: string; excluded_memory_ids_json: string }>
    for (const row of rows) {
      const memoryIds = (JSON.parse(row.memory_ids_json) as string[]).filter(id => id !== memoryId)
      const excludedMemoryIds = (JSON.parse(row.excluded_memory_ids_json) as string[]).filter(id => id !== memoryId)
      if (memoryIds.length === JSON.parse(row.memory_ids_json).length
        && excludedMemoryIds.length === JSON.parse(row.excluded_memory_ids_json).length) continue
      this.db.prepare('UPDATE task_memory_selections SET selection_revision=?,memory_ids_json=?,excluded_memory_ids_json=?,updated_at=? WHERE task_id=?')
        .run(row.selection_revision + 1, JSON.stringify(memoryIds), JSON.stringify(excludedMemoryIds), now(), row.task_id)
      this.bumpDetailRevision(row.task_id)
    }
  }

  saveContextSnapshot(snapshot: AthenaContextSnapshot): void {
    const sequence = (this.db.prepare('SELECT COALESCE(MAX(context_sequence),0)+1 AS value FROM context_snapshots').get() as { value: number }).value
    this.db.prepare(`INSERT INTO context_snapshots(context_sequence,snapshot_id,session_id,request_id,request_series,turn,step,task_id,execution_id,created_at,task_detail_revision,summary_source_revision,payload_json)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(sequence, snapshot.snapshotId, snapshot.sessionId, snapshot.requestId, snapshot.requestSeries,
      snapshot.turn, snapshot.step, snapshot.taskId ?? null, snapshot.executionId ?? null, snapshot.createdAt,
      snapshot.taskDetailRevision ?? null, snapshot.summarySourceRevision ?? null, JSON.stringify(snapshot))
    this.append('context/snapshot-created', { taskId: snapshot.taskId, executionId: snapshot.executionId, payload: {
      snapshotId: snapshot.snapshotId, requestId: snapshot.requestId, requestSeries: snapshot.requestSeries,
      ...(snapshot.taskDetailRevision === undefined ? {} : { detailRevision: snapshot.taskDetailRevision }),
      ...(snapshot.summarySourceRevision === undefined ? {} : { sourceRevision: snapshot.summarySourceRevision }),
    } })
  }

  saveExecutionBaseline(baseline: AthenaExecutionContextBaseline): void {
    this.db.prepare('INSERT INTO execution_context_baselines(execution_id,snapshot_id,created_at,payload_json) VALUES(?,?,?,?)')
      .run(baseline.executionId, baseline.snapshotId, baseline.createdAt, JSON.stringify(baseline))
  }

  /** Refresh the assistant adoption projection when the first real route header is observed. */
  updateExecutionBaselineAssistant(executionId: string, assistant: NonNullable<AthenaExecutionContextBaseline['assistant']>): void {
    const baseline = this.executionBaseline(executionId)
    if (baseline === undefined) return
    this.db.prepare('UPDATE execution_context_baselines SET payload_json=? WHERE execution_id=?')
      .run(JSON.stringify({ ...baseline, assistant }), executionId)
  }

  /** Set the model route from the real request header on any already-captured request snapshot. */
  updateRequestSnapshotAssistantRoute(requestId: string, route: { provider: string; model: string; reasoningEffort?: string }): void {
    const rows = this.db.prepare('SELECT snapshot_id,payload_json FROM context_snapshots WHERE request_id=?').all(requestId) as { snapshot_id: string; payload_json: string }[]
    const update = this.db.prepare('UPDATE context_snapshots SET payload_json=? WHERE snapshot_id=?')
    for (const row of rows) {
      const snapshot = JSON.parse(row.payload_json) as AthenaContextSnapshot
      if (snapshot.assistant === undefined) continue
      update.run(JSON.stringify({ ...snapshot, assistant: { ...snapshot.assistant, modelSelection: route } }), row.snapshot_id)
    }
  }

  contextSnapshot(snapshotId: string): AthenaContextSnapshot | undefined {
    const row = this.db.prepare('SELECT payload_json FROM context_snapshots WHERE snapshot_id=?').get(snapshotId) as { payload_json: string } | undefined
    return row === undefined ? undefined : JSON.parse(row.payload_json) as AthenaContextSnapshot
  }

  contextSnapshotsForRequest(requestId: string): AthenaContextSnapshot[] {
    return (this.db.prepare('SELECT payload_json FROM context_snapshots WHERE request_id=? ORDER BY request_series').all(requestId) as { payload_json: string }[])
      .map(row => JSON.parse(row.payload_json) as AthenaContextSnapshot)
  }

  executionBaseline(executionId: string): AthenaExecutionContextBaseline | undefined {
    const row = this.db.prepare('SELECT payload_json FROM execution_context_baselines WHERE execution_id=?').get(executionId) as { payload_json: string } | undefined
    return row === undefined ? undefined : JSON.parse(row.payload_json) as AthenaExecutionContextBaseline
  }

  contextSnapshotsForExecution(executionId: string): AthenaContextSnapshot[] {
    return (this.db.prepare('SELECT payload_json FROM context_snapshots WHERE execution_id=? ORDER BY context_sequence').all(executionId) as { payload_json: string }[])
      .map(row => JSON.parse(row.payload_json) as AthenaContextSnapshot)
  }

  nextRequestSeries(sessionId: string, requestId: string): number {
    const row = this.db.prepare('SELECT COALESCE(MAX(request_series),0) AS series FROM context_snapshots WHERE session_id=? AND request_id=?').get(sessionId, requestId) as { series: number }
    return row.series + 1
  }

  bindings(taskId: string): BindingRow[] {
    return WorkStore.row<BindingRow[]>(this.db.prepare('SELECT * FROM turn_bindings WHERE task_id = ? ORDER BY created_at ASC').all(taskId))
  }

  sessionBindings(sessionId: string): BindingRow[] {
    return WorkStore.row<BindingRow[]>(this.db.prepare('SELECT * FROM turn_bindings WHERE session_id = ? AND task_id IS NOT NULL ORDER BY created_at ASC').all(sessionId))
  }

  // --- writes --------------------------------------------------------------

  setFocus(taskId: string | null): void {
    this.db.prepare("INSERT INTO work_focus(id, task_id, updated_at) VALUES ('current', ?, ?) ON CONFLICT(id) DO UPDATE SET task_id = excluded.task_id, updated_at = excluded.updated_at")
      .run(taskId, now())
  }

  createTask(input: {
    title: string
    objective: string
    complex: boolean
    goalId?: string | undefined
    sessionId: string
    originUserSeq?: number | undefined
    awaitingStart?: boolean | undefined
  }): TaskRow {
    if (this.chatUnavailable(input.sessionId)) throw new Error('athena: unavailable side chat')
    const taskId = randomUUID()
    const at = now()
    const status: AthenaTaskStatus = input.awaitingStart ? 'awaiting_start' : input.complex ? 'planning' : 'running'
    this.db.prepare(`INSERT INTO tasks(task_id, title, objective, goal_id, status, complexity, require_plan, session_id, origin_user_seq, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(taskId, input.title, input.objective, input.goalId ?? null, status, input.complex ? 'complex' : 'simple',
        input.complex ? 1 : 0, input.sessionId, input.originUserSeq ?? null, at, at)
    this.append('task.started', { taskId, goalId: input.goalId, payload: { title: input.title, status } })
    return this.known(this.task(taskId), 'task')
  }

  updateTask(taskId: string, fields: Partial<Pick<TaskRow, 'title' | 'objective' | 'status' | 'plan_id' | 'plan_version' | 'goal_id'>>): void {
    const row = this.task(taskId)
    if (row === undefined) throw new Error(`athena-work: unknown task ${taskId}`)
    if (row.status === 'cancelled' && fields.status && fields.status !== 'cancelled') throw new Error('athena-work: this task is closed')
    const next = { ...row, ...fields, updated_at: now() }
    const changed = (['title', 'objective', 'status', 'plan_id', 'plan_version', 'goal_id'] as const).some(key => next[key] !== row[key])
    this.db.prepare(`UPDATE tasks SET title = ?, objective = ?, status = ?, plan_id = ?, plan_version = ?, goal_id = ?, updated_at = ?
      ${changed ? ", detail_revision = detail_revision + 1, summary_status = 'stale'" : ''} WHERE task_id = ?`)
      .run(next.title, next.objective, next.status, next.plan_id, next.plan_version, next.goal_id, next.updated_at, taskId)
    if (changed) this.append('task.detail-changed', { taskId, payload: { detailRevision: row.detail_revision + 1 } })
  }

  bumpDetailRevision(taskId: string): number {
    const result = this.db.prepare("UPDATE tasks SET detail_revision = detail_revision + 1, summary_status = 'stale', updated_at = ? WHERE task_id = ? RETURNING detail_revision")
      .get(now(), taskId) as { detail_revision: number } | undefined
    if (result === undefined) throw new Error(`athena-work: unknown task ${taskId}`)
    this.append('task.detail-changed', { taskId, payload: { detailRevision: result.detail_revision } })
    return result.detail_revision
  }

  setSummary(taskId: string, sourceRevision: number, text: string, generatedAt: string): boolean {
    const result = this.db.prepare('UPDATE tasks SET summary_text = ?, summary_source_revision = ?, summary_generated_at = ?, summary_status = \'current\', summary_error_code = NULL WHERE task_id = ? AND detail_revision = ?')
      .run(text, sourceRevision, generatedAt, taskId, sourceRevision)
    if (Number(result.changes) === 0) return false
    this.append('task.summary-status', { taskId, payload: { sourceRevision, status: 'current', generatedAt } })
    return true
  }

  setSummaryStatus(taskId: string, status: TaskRow['summary_status'], errorCode?: string): void {
    const task = this.task(taskId)
    if (task === undefined || (task.summary_status === status && task.summary_error_code === (errorCode ?? null))) return
    this.db.prepare('UPDATE tasks SET summary_status = ?, summary_error_code = ? WHERE task_id = ?').run(status, errorCode ?? null, taskId)
    this.append('task.summary-status', { taskId, payload: { sourceRevision: task.detail_revision, status, ...(errorCode === undefined ? {} : { errorCode }) } })
  }

  startExecution(input: {
    taskId: string
    sessionId: string
    planId?: string | undefined
    planVersion?: number | undefined
    anchorUserSeq?: number | undefined
    anchorTurnSeq?: number | undefined
  }): ExecutionRow {
    const task = this.task(input.taskId)
    if (!task || task.status === 'cancelled' || !this.canDiscuss(input.sessionId, task)) throw new Error('athena: invalid execution destination')
    if (this.runningForTask(input.taskId)) throw new Error('athena: work already running')
    const executionId = randomUUID()
    this.db.prepare(`INSERT INTO executions(execution_id, task_id, session_id, plan_id, plan_version, status, anchor_user_seq, anchor_turn_seq, started_at)
      VALUES (?, ?, ?, ?, ?, 'running', ?, ?, ?)`)
      .run(executionId, input.taskId, input.sessionId, input.planId ?? null, input.planVersion ?? null,
        input.anchorUserSeq ?? null, input.anchorTurnSeq ?? null, now())
    this.append('execution.started', { taskId: input.taskId, executionId, planId: input.planId, payload: { planVersion: input.planVersion } })
    return this.known(this.execution(executionId), 'execution')
  }

  setExecution(executionId: string, fields: Partial<Pick<ExecutionRow, 'session_id' | 'status' | 'last_seq' | 'ended_at' | 'report_turn_seq' | 'report_json' | 'result_ref_json'>>): ExecutionRow {
    const row = this.execution(executionId)
    if (row === undefined) throw new Error(`athena-work: unknown execution ${executionId}`)
    if (row.status === 'cancelled' && fields.status && fields.status !== 'cancelled') throw new Error('athena-work: execution was cancelled')
    if (fields.session_id && fields.session_id !== row.session_id) {
      const task = this.task(row.task_id)
      if (!task || !['paused', 'interrupted'].includes(row.status) || !this.canDiscuss(fields.session_id, task)) {
        throw new Error('athena: invalid resume destination')
      }
    }
    const next = { ...row, ...fields }
    this.db.prepare('UPDATE executions SET session_id = ?, status = ?, last_seq = ?, ended_at = ?, report_turn_seq = ?, report_json = ?, result_ref_json = ? WHERE execution_id = ?')
      .run(next.session_id, next.status, next.last_seq, next.ended_at, next.report_turn_seq, next.report_json, next.result_ref_json, executionId)
    return this.known(this.execution(executionId), 'execution')
  }

  /** Legacy plans have local message numbers in the original task chat. */
  planSession(planId: string): string | undefined {
    return this.db.prepare('SELECT session_id FROM athena_plan_chats WHERE plan_id=?').get(planId)?.session_id as string | undefined
  }

  createPlan(
    taskId: string,
    summary: string,
    steps: readonly { title: string; detail?: string; expectedOutput?: string; stepId?: string }[],
    sourceUserSeq?: number,
    projectScope?: AthenaProjectPlanScope,
    sessionId?: string,
  ): PlanRow {
    const task = this.task(taskId)
    if (task === undefined) throw new Error(`athena-work: unknown task ${taskId}`)
    if (task.status === 'cancelled' || this.taskClosing(taskId) || (sessionId && !this.canDiscuss(sessionId, task))) throw new Error('athena: invalid plan destination')
    const existing = this.proposedPlan(taskId)
    if (existing !== undefined) throw new Error('athena-work: a proposed plan already waits for confirmation')
    const version = (this.plans(taskId)[0]?.version ?? 0) + 1
    const planId = randomUUID()
    const at = now()
    this.db.prepare(`INSERT INTO plan_versions(plan_id, task_id, version, status, summary, source_user_seq, created_at, project_scope_json)
      VALUES (?, ?, ?, 'proposed', ?, ?, ?, ?)`).run(planId, taskId, version, summary, sourceUserSeq ?? null, at, projectScope === undefined ? null : JSON.stringify(projectScope))
    if (sessionId) this.db.prepare('INSERT INTO athena_plan_chats VALUES (?,?)').run(planId, sessionId)
    const insertStep = this.db.prepare('INSERT INTO plan_steps(plan_id, step_id, seq, title, detail, expected_output, status) VALUES (?, ?, ?, ?, ?, ?, \'pending\')')
    steps.forEach((step, index) => {
      insertStep.run(planId, step.stepId ?? randomUUID(), index + 1, step.title, step.detail ?? null, step.expectedOutput ?? null)
    })
    const revision = task.detail_revision
    this.updateTask(taskId, { status: 'plan_pending' })
    if (this.known(this.task(taskId), 'task').detail_revision === revision) this.bumpDetailRevision(taskId)
    this.append('plan.proposed', { taskId, planId, payload: { version, stepCount: steps.length } })
    return this.known(this.plan(planId), 'plan')
  }

  revisePlan(
    planId: string,
    expectedVersion: number,
    summary: string | undefined,
    steps: readonly { stepId?: string; title: string; detail?: string; expectedOutput?: string }[],
    projectScope?: AthenaProjectPlanScope,
  ): PlanRow {
    const old = this.plan(planId)
    if (old === undefined) throw new Error('athena-work: unknown plan')
    if (old.version !== expectedVersion) throw new Error('athena-work: plan version conflict')
    if (old.status !== 'proposed') throw new Error('athena-work: only a proposed plan can be revised')
    if (this.taskClosing(old.task_id)) throw new Error('athena: closing side chat')
    this.db.prepare("UPDATE plan_versions SET status = 'superseded' WHERE plan_id = ?").run(planId)
    const source = this.planSession(old.plan_id)
    const removed = source !== undefined && this.isDeletedChat(source)
    const next = this.createPlan(old.task_id, summary ?? old.summary, steps, removed ? undefined : old.source_user_seq ?? undefined,
      projectScope ?? parse(old.project_scope_json ?? null), removed ? this.deliverySession(this.known(this.task(old.task_id), 'task')) : source)
    this.append('plan.revised', { taskId: old.task_id, planId: next.plan_id, payload: { version: next.version, from: old.version } })
    return next
  }

  approvePlan(planId: string, expectedVersion: number): PlanRow {
    const row = this.plan(planId)
    if (row === undefined) throw new Error('athena-work: unknown plan')
    if (row.version !== expectedVersion) throw new Error('athena-work: plan version conflict')
    if (row.status !== 'proposed') throw new Error('athena-work: plan is not awaiting confirmation')
    if (this.taskClosing(row.task_id)) throw new Error('athena: closing side chat')
    this.db.prepare("UPDATE plan_versions SET status = 'approved', approved_at = ? WHERE plan_id = ?").run(now(), planId)
    this.updateTask(row.task_id, { status: 'running', plan_id: row.plan_id, plan_version: row.version })
    this.append('plan.approved', { taskId: row.task_id, planId, payload: { version: row.version } })
    this.append('task.status', { taskId: row.task_id, payload: { status: 'running', nextText: '正在执行' } })
    return this.known(this.plan(planId), 'plan')
  }

  updateStep(planId: string, planVersion: number, stepId: string, status: AthenaStepStatus, note?: string): StepRow {
    const plan = this.plan(planId)
    if (plan === undefined || plan.version !== planVersion) throw new Error('athena-work: plan version conflict')
    if (plan.status !== 'approved') throw new Error('athena-work: steps update only on an approved plan')
    const step = this.db.prepare('SELECT * FROM plan_steps WHERE plan_id = ? AND step_id = ?').get(planId, stepId) as StepRow | undefined
    if (step === undefined) throw new Error('athena-work: unknown step')
    if (step.status === status && (note === undefined || note === step.note)) return step
    const at = now()
    this.db.prepare('UPDATE plan_steps SET status = ?, note = COALESCE(?, note), started_at = COALESCE(started_at, ?), completed_at = ? WHERE plan_id = ? AND step_id = ?')
      .run(status, note ?? null, status === 'in_progress' ? at : null, status === 'completed' ? at : null, planId, stepId)
    this.bumpDetailRevision(plan.task_id)
    this.append('step.updated', { taskId: plan.task_id, planId, payload: { stepId, status, version: planVersion } })
    return WorkStore.row<StepRow>(this.db.prepare('SELECT * FROM plan_steps WHERE plan_id = ? AND step_id = ?').get(planId, stepId))
  }

  addRequirement(taskId: string, text: string, source: 'user' | 'result-review'): RequirementRow {
    if (!this.inTransaction()) return this.atomic(() => this.addRequirement(taskId,text,source))
    const requirementId = randomUUID()
    this.db.prepare('INSERT INTO task_requirements(requirement_id, task_id, text, source, status, created_at) VALUES (?, ?, ?, ?, \'open\', ?)')
      .run(requirementId, taskId, text, source, now())
    const task = this.task(taskId)
    if (task) {
      this.translation.ledger.admit({session:task.session_id,owner:task.session_id,task:taskId,
        request:'requirement/'+requirementId,origin:source==='user'?'detail':'review',text})
    }
    this.bumpDetailRevision(taskId)
    this.append('requirement.added', { taskId, payload: { requirementId, source, text } })
    return WorkStore.row<RequirementRow>(this.db.prepare('SELECT * FROM task_requirements WHERE requirement_id = ?').get(requirementId))
  }

  report(executionId: string, report: AthenaWorkReport, reportTurnSeq?: number): ExecutionRow {
    const reportJson = JSON.stringify(report)
    if (report.status === 'blocked') {
      const row = this.execution(executionId)
      if (row === undefined) throw new Error('athena-work: unknown execution')
      this.setExecution(executionId, { status: 'blocked', report_json: reportJson, report_turn_seq: reportTurnSeq ?? null, ended_at: now() })
      this.updateTask(row.task_id, { status: 'blocked' })
      this.append('execution.reported', { taskId: row.task_id, executionId, payload: { status: 'blocked', reasonKind: report.reasonKind } })
      this.append('task.status', { taskId: row.task_id, payload: { status: 'blocked', nextText: report.reasonKind === 'materials' ? '等待资料' : '需要你决定如何继续' } })
      return this.known(this.execution(executionId), 'execution')
    }
    this.setExecution(executionId, { report_json: reportJson, report_turn_seq: reportTurnSeq ?? null })
    this.append('execution.reported', {
      taskId: this.known(this.execution(executionId), 'execution').task_id, executionId, payload: { status: 'done' },
    })
    return this.known(this.execution(executionId), 'execution')
  }

  finalizeResult(executionId: string, ref: {
    messageSeq: number
    assistantMessageId?: string | undefined
    turnSeq?: number | undefined
    report: AthenaWorkReport
  }): ExecutionRow {
    const row = this.execution(executionId)
    if (row === undefined) throw new Error('athena-work: unknown execution')
    const resultRef: AthenaResultRef = {
      executionId, messageSeq: ref.messageSeq, messageId: String(ref.messageSeq),
      ...(ref.assistantMessageId === undefined ? {} : { assistantMessageId: ref.assistantMessageId }),
      ...(ref.turnSeq === undefined ? {} : { turnSeq: ref.turnSeq }), report: ref.report, at: now(),
    }
    this.setExecution(executionId, { status: 'awaiting_confirm', report_json: JSON.stringify(ref.report), result_ref_json: JSON.stringify(resultRef), ended_at: now() })
    this.updateTask(row.task_id, { status: 'awaiting_confirm' })
    this.append('task.awaiting_confirm', { taskId: row.task_id, executionId, payload: { messageSeq: ref.messageSeq } })
    return this.known(this.execution(executionId), 'execution')
  }

  private markResultAccepted(executionId: string, accepted: boolean): void {
    const row = this.execution(executionId)
    if (row === undefined) throw new Error('athena-work: unknown execution')
    const ref = parse<AthenaResultRef>(row.result_ref_json)
    if (ref === undefined) return
    this.setExecution(executionId, { result_ref_json: JSON.stringify({ ...ref, accepted }) })
  }

  /** @param taskId - Owning work. @param executionId - Report being reviewed.
   * @param library - Immutable version reader. @returns Only after all submitted files have passed integrity checks.
   */
  async verifyResultFiles(taskId: string, executionId: string,
    library: Pick<import('../library/store.ts').LibraryStore, 'readVersionBytes'>): Promise<void> {
    const execution = this.execution(executionId)
    if (execution?.task_id !== taskId || execution.status !== 'awaiting_confirm') throw new Error('athena-work: result changed')
    const result = parse<AthenaResultRef>(execution.result_ref_json)
    if (result === undefined || result.report.status !== 'done') throw new Error('athena-work: missing result')
    const refs = result.report.artifactVersions ?? this.resolveReportArtifactVersions(executionId, result.report.artifactIds)
    if (result.report.artifactIds?.some(id => !refs.some(ref => ref.artifactId === id))) throw new Error('athena-work: missing output')
    for (const ref of refs) {
      const artifact = this.artifactRecord(ref.artifactId)
      if (artifact?.task_id !== taskId || artifact.execution_id !== executionId || artifact.version_id !== ref.versionId) {
        throw new Error('athena-work: output changed')
      }
      await library.readVersionBytes(artifact.file_id, ref.versionId, 0, 1)
    }
  }

  private requirePendingResult(taskId: string, executionId: string): void {
    if (this.taskClosing(taskId)) throw new Error('athena: closing side chat')
    const execution = this.execution(executionId)
    if (this.task(taskId)?.status !== 'awaiting_confirm' || execution?.task_id !== taskId || execution.status !== 'awaiting_confirm') {
      throw new Error('athena-work: result is no longer pending')
    }
  }

  /** A resumed task owns one brief. Pending questions and permissions still belong to the actual chat. */
  instructionSession(sessionId: string, taskId: string | null): string {
    if (!taskId) return sessionId
    const task = this.task(taskId)
    if (!task || !this.canDiscuss(sessionId,task)) throw new Error('无法核对当前工作的要求。')
    // An owner identifies the work's requirements, never a destination for a new message.
    return this.isDeletedChat(task.session_id) ? this.translation.ledger.ownerOf(taskId) ?? task.session_id : task.session_id
  }

  /** Capture only delivery-relevant facts. Asking about progress must not invalidate a correct draft. */
  deliveryBasis(sessionId: string, taskId: string): string {
    const owner = this.instructionSession(sessionId, taskId)
    return this.deliveryHash(owner, taskId, this.translation.ledger.state(owner,taskId))
  }

  deliveryCheckCurrent(execution: ExecutionRow, session = execution.session_id): boolean {
    const task = execution.task_id
    return this.translation.checkCurrent(execution.execution_id, () => this.deliveryBasis(session,task), () => {
      // An older receipt may hash the original snapshot including excerpts. Match only the
      // current head with today's requirements and files, never search past revisions.
      const owner = this.instructionSession(session,task)
      const row = this.db.prepare(`SELECT r.snapshot FROM tr_work w JOIN tr_revision r ON r.work=w.id AND r.revision=w.head
        WHERE w.owner=? AND w.task=? AND json_type(r.snapshot,'$.turns')='array'`).get(owner,task)
      return row ? this.deliveryHash(owner,task,JSON.parse(String(row.snapshot))) : undefined
    })
  }

  private deliveryHash(owner: string, taskId: string, state: object): string {
    const task = this.task(taskId)
    const files = this.db.prepare('SELECT selection_revision FROM task_file_input_selections WHERE task_id=?').get(taskId)
    const frame = this.translation.intent(owner, taskId)
    return createHash('sha256').update(JSON.stringify({
      objective: task?.objective, plan: task?.plan_id, version: task?.plan_version, files,
      requirements: this.requirements(taskId).filter(row => row.status === 'open'),
      active: frame?.active ?? {},
      conditions: frame?.conditions,
      collaboration: { ...state, asked: undefined, question: undefined, skipQuestions: undefined },
    })).digest('hex')
  }

  approveResult(taskId: string, executionId: string): void {
    this.requirePendingResult(taskId, executionId)
    const execution = this.execution(executionId)!
    if (!this.deliveryCheckCurrent(execution)) throw new Error('要求已变化，请重新核对后再验收。')
    this.markResultAccepted(executionId, true)
    this.setExecution(executionId, { status: 'confirmed', ended_at: now() })
    this.updateTask(taskId, { status: 'confirmed' })
    this.append('task.confirmed', { taskId, executionId, payload: { nextText: '已完成' } })
  }

  requestChanges(taskId: string, executionId: string, note: string): void {
    this.requirePendingResult(taskId, executionId)
    this.markResultAccepted(executionId, false)
    this.setExecution(executionId, { status: 'changes_requested', ended_at: now() })
    this.addRequirement(taskId, note, 'result-review')
    this.updateTask(taskId, { status: 'running' })
    this.append('task.changes_requested', { taskId, executionId, payload: { note } })
  }

  /** Check before stopping an agent, then recheck under the write lock after the async stop. */
  canCancelTask(taskId: string): boolean {
    const task = this.task(taskId)
    if (!task) throw new Error('athena-work: unknown task')
    if (task.status === 'confirmed') throw new Error('athena-work: confirmed work cannot be cancelled')
    return task.status !== 'cancelled'
  }

  cancelTask(taskId: string, reason?: string): void {
    if (!this.inTransaction()) return this.atomic(() => this.cancelTask(taskId, reason))
    if (!this.canCancelTask(taskId)) return
    const latest = this.latestExecution(taskId)
    if (latest !== undefined && !['confirmed', 'cancelled', 'changes_requested'].includes(latest.status)) {
      this.setExecution(latest.execution_id, { status: 'cancelled', ended_at: now() })
    }
    this.db.prepare("UPDATE plan_versions SET status='superseded' WHERE task_id=? AND status='proposed'").run(taskId)
    this.updateTask(taskId, { status: 'cancelled' })
    if (this.focusTaskId() === taskId) this.setFocus(null)
    this.append('task.cancelled', { taskId, executionId: latest?.execution_id, payload: { reason: reason ?? '' } })
  }

  // --- bindings ------------------------------------------------------------

  upsertBinding(input: { requestId: string; sessionId: string; taskId?: string | undefined; executionId?: string | undefined; turnSeq?: number | undefined; userSeq?: number | undefined; userMessageId?: string | undefined; origin: 'human' | 'plugin-continuation' }): BindingRow {
    const existing = this.binding(input.requestId)
    if (existing && existing.session_id !== input.sessionId) throw new Error('athena: request belongs to another chat')
    if (existing === undefined) {
      this.db.prepare(`INSERT INTO turn_bindings(binding_id, request_id, session_id, user_seq, user_message_id, turn_seq, task_id, execution_id, origin, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(randomUUID(), input.requestId, input.sessionId, input.userSeq ?? null, input.userMessageId ?? null,
          input.turnSeq ?? null, input.taskId ?? null, input.executionId ?? null, input.origin, now())
    } else {
      this.db.prepare('UPDATE turn_bindings SET task_id = COALESCE(?, task_id), execution_id = COALESCE(?, execution_id), turn_seq = COALESCE(?, turn_seq), user_seq = COALESCE(?, user_seq), user_message_id = COALESCE(?, user_message_id) WHERE request_id = ?')
        .run(input.taskId ?? null, input.executionId ?? null, input.turnSeq ?? null, input.userSeq ?? null,
          input.userMessageId ?? null, input.requestId)
    }
    return this.known(this.binding(input.requestId), 'binding')
  }

  /** Open the topic for a human message, including ordinary chat with no work. */
  beginDiscussion(sessionId: string, requestId: string): void {
    this.atomic(() => {
      const inserted = this.db.prepare("INSERT OR IGNORE INTO conversation_topics VALUES (?, ?, '[]')").run(requestId, sessionId)
      if (inserted.changes > 0) this.append('conversation.topic_changed', { payload: {} })
    })
  }

  /** Record which work and source version were consulted without changing execution bindings. */
  discussTask(sessionId: string, requestId: string, task: TaskRow, versionId?: string): void {
    const record = (): void => {
      const row = this.db.prepare('SELECT contexts_json FROM conversation_topics WHERE session_id=? AND request_id=?').get(sessionId, requestId)
      if (!row || !this.canDiscuss(sessionId, task)) return
      const contexts = JSON.parse(String(row.contexts_json)) as { taskId: string; detailRevision: number; versionIds: string[] }[]
      const existing = contexts.find(item => item.taskId === task.task_id)
      if (existing?.detailRevision === task.detail_revision && (versionId === undefined || existing.versionIds.includes(versionId))) return
      const versionIds = [...new Set([...(existing?.versionIds ?? []), ...(versionId === undefined ? [] : [versionId])])]
      if (existing) Object.assign(existing, { detailRevision: task.detail_revision, versionIds })
      else contexts.push({ taskId: task.task_id, detailRevision: task.detail_revision, versionIds })
      this.db.prepare('UPDATE conversation_topics SET contexts_json=? WHERE request_id=?').run(JSON.stringify(contexts), requestId)
      this.append('conversation.topic_changed', { taskId: task.task_id, payload: {} })
    }
    if (this.transactionDepth > 0) record()
    else this.atomic(record)
  }

  /** Read the most recent topic, or the previous one while routing the current message. */
  discussionTasks(sessionId: string, exceptRequestId = ''): readonly string[] {
    const row = this.db.prepare('SELECT contexts_json FROM conversation_topics WHERE session_id=? AND request_id<>? ORDER BY rowid DESC LIMIT 1')
      .get(sessionId, exceptRequestId)
    return row === undefined ? [] : (JSON.parse(String(row.contexts_json)) as { taskId: string }[]).map(item => item.taskId)
  }

  /** Persist a work action before it can enter the Agent inbox. */
  saveConversationAction(sessionId: string, card: AthenaConversationWorkAction, current?: () => boolean): boolean {
    return this.atomic(() => {
      if (this.chatUnavailable(sessionId) || (current && !current())) return false
      this.db.prepare(`INSERT INTO conversation_work_actions(action_id,session_id,source_request_id,task_id,status,card_json)
        VALUES (?,?,?,?,?,?) ON CONFLICT(action_id) DO UPDATE SET status=excluded.status,card_json=excluded.card_json`)
        .run(card.actionId, sessionId, card.sourceRequestId, card.taskId, card.status, JSON.stringify(card))
      this.append('conversation.work_action', { taskId: card.taskId, payload: {} })
      return true
    })
  }

  /** Find the chat that requested this step, independently of where the work was created. */
  actionForTask(taskId: string, status: AthenaConversationWorkAction['status']) {
    const row = this.db.prepare(`SELECT session_id,card_json FROM conversation_work_actions
      WHERE task_id=? AND status=? AND session_id NOT IN (SELECT session_id FROM athena_side_state WHERE state='deleted')
      ORDER BY rowid DESC LIMIT 1`).get(taskId, status)
    return row && { sessionId: String(row.session_id), card: JSON.parse(String(row.card_json)) as AthenaConversationWorkAction }
  }

  /** Read work cards and their queue in submission order. */
  conversationActions(sessionId: string, status?: AthenaConversationWorkAction['status']): AthenaConversationWorkAction[] {
    const rows = status === undefined
      ? this.db.prepare('SELECT card_json FROM conversation_work_actions WHERE session_id=? ORDER BY rowid').all(sessionId)
      : this.db.prepare('SELECT card_json FROM conversation_work_actions WHERE session_id=? AND status=? ORDER BY rowid').all(sessionId, status)
    return rows.map(row => JSON.parse(row.card_json as string) as AthenaConversationWorkAction)
  }

  /** Remove a staged discussion binding only if the prompt was never admitted. */
  discardDiscussionBinding(sessionId: string, requestId: string): void {
    this.db.prepare('DELETE FROM turn_bindings WHERE session_id=? AND request_id=? AND turn_seq IS NULL AND user_seq IS NULL')
      .run(sessionId, requestId)
  }

  // --- projections ---------------------------------------------------------

  summary(row: TaskRow, forSession?: string): AthenaTaskSummary {
    const approved = this.approvedPlan(row.task_id)
    const proposed = this.proposedPlan(row.task_id)
    const latest = this.latestExecution(row.task_id)
    const steps = approved === undefined ? [] : this.steps(approved.plan_id)
    const done = steps.filter(step => step.status === 'completed').length
    const executions = this.executions(row.task_id)
    const resultCount = executions.filter(execution => execution.result_ref_json !== null).length
    const report = parse<AthenaWorkReport>(latest?.report_json ?? null)
    const group = this.group(row, report)
    const sourceDeleted = this.isDeletedChat(row.session_id) || (latest && this.isDeletedChat(latest.session_id))
    const survivor = sourceDeleted && group
      ? latest && !this.isDeletedChat(latest.session_id) ? latest.session_id : survivingChat(this.db, row.task_id, '')
      : undefined
    const continuation = survivor && this.db.prepare('SELECT chat_id FROM athena_side_chats WHERE session_id=?').get(survivor)
    return {
      taskId: row.task_id,
      ...(sourceDeleted ? { sourceDeleted: true } : {}),
      ...(continuation ? { continuationSideId: String(continuation.chat_id) } : {}),
      pinned: row.pinned === 1,
      title: row.title,
      status: row.status,
      ...(group === undefined ? {} : { group }),
      complexity: row.complexity,
      ...(row.goal_id === null ? {} : { goalId: row.goal_id }),
      ...(approved === undefined ? {} : { planVersion: approved.version }),
      ...(proposed === undefined ? {} : { pendingPlanVersion: proposed.version }),
      stepCounts: { total: steps.length, done },
      resultCount,
      nextText: this.nextText(row, steps, report, proposed),
      ...(row.status === 'plan_pending' ? { pendingKind: 'plan' as const }
        : row.status === 'awaiting_confirm' ? { pendingKind: 'result' as const } : {}),
      ...(sourceDeleted || row.origin_user_seq === null || (forSession !== undefined && row.session_id !== forSession)
        ? {} : { originUserSeq: row.origin_user_seq }),
      lastActivityAt: row.updated_at,
      updatedAt: row.updated_at,
      detailRevision: row.detail_revision,
      summaryText: row.summary_text,
      summarySourceRevision: row.summary_source_revision,
      ...(row.summary_generated_at === null ? {} : { summaryGeneratedAt: row.summary_generated_at }),
      summaryStatus: row.summary_status,
    }
  }

  private group(row: TaskRow, report: AthenaWorkReport | undefined): AthenaWorkGroup | undefined {
    switch (row.status) {
      case 'awaiting_start':
      case 'plan_pending':
      case 'awaiting_confirm':
        return 'needs_you'
      case 'planning':
      case 'running':
        return 'active'
      case 'paused':
      case 'interrupted':
        return 'needs_resume'
      case 'blocked':
        return report?.reasonKind === 'materials' ? 'needs_materials' : 'needs_you'
      default:
        return undefined
    }
  }

  private nextText(row: TaskRow, steps: StepRow[], report: AthenaWorkReport | undefined, proposed: PlanRow | undefined): string {
    switch (row.status) {
      case 'plan_pending':
        return `等待你确认计划 v${String(proposed?.version ?? 1)}`
      case 'awaiting_start':
        return '等待你开始'
      case 'awaiting_confirm': {
        const files = report?.artifactVersions?.flatMap(ref => {
          const file = this.artifactRecord(ref.artifactId)
          return file?.task_id === row.task_id && file.version_id === ref.versionId && file.kind === 'deliverable'
            ? [file.name + ' · v' + String(file.version_number)] : []
        })
        return files?.length ? files.join('、') : '等待确认成果'
      }
      case 'planning':
        return '正在整理计划'
      case 'running': {
        return steps.find(step => step.status === 'in_progress')?.title ?? '正在执行'
      }
      case 'paused':
        return '已暂停'
      case 'interrupted':
        return '上次运行被中断，可继续'
      case 'blocked':
        return report?.reasonKind === 'materials' ? `等待资料：${report.summary}` : '需要你决定如何继续'
      case 'confirmed':
        return '已完成'
      case 'cancelled':
        return '已取消'
      default:
        return ''
    }
  }

  stepValue(row: StepRow): AthenaPlanStepValue {
    return {
      stepId: row.step_id, seq: row.seq, title: row.title,
      ...(row.detail === null ? {} : { detail: row.detail }),
      ...(row.expected_output === null ? {} : { expectedOutput: row.expected_output }),
      status: row.status,
    }
  }

  planValue(row: PlanRow): AthenaPlanValue {
    return {
      planId: row.plan_id, taskId: row.task_id, version: row.version, status: row.status,
      summary: row.summary, steps: this.steps(row.plan_id).map(step => this.stepValue(step)),
      ...(row.project_scope_json === null || row.project_scope_json === undefined ? {}
        : { projectScope: JSON.parse(row.project_scope_json) as AthenaProjectPlanScope }),
      ...(row.source_user_seq === null ? {} : { sourceUserSeq: row.source_user_seq }),
      createdAt: row.created_at, ...(row.approved_at === null ? {} : { approvedAt: row.approved_at }),
    }
  }

  executionValue(row: ExecutionRow): AthenaExecutionValue {
    const report = parse<AthenaWorkReport>(row.report_json)
    const resultRef = parse<AthenaResultRef>(row.result_ref_json)
    return {
      executionId: row.execution_id, taskId: row.task_id, sessionId: row.session_id,
      ...(row.plan_id === null ? {} : { planId: row.plan_id }),
      ...(row.plan_version === null ? {} : { planVersion: row.plan_version }),
      status: row.status,
      ...(row.anchor_user_seq === null ? {} : { anchorUserSeq: row.anchor_user_seq }),
      ...(row.anchor_turn_seq === null ? {} : { anchorTurnSeq: row.anchor_turn_seq }),
      ...(row.last_seq === null ? {} : { lastSeq: row.last_seq }),
      startedAt: row.started_at, ...(row.ended_at === null ? {} : { endedAt: row.ended_at }),
      ...(report === undefined ? {} : { report }),
      ...(resultRef === undefined ? {} : { resultRef }),
    }
  }

  detail(row: TaskRow): AthenaTaskDetail {
    const currentInstructions = this.translation.currentInstructions(row.session_id, row.task_id).map(({requestId, ...item}) => {
      const origin = this.binding(requestId)
      return !this.isDeletedChat(row.session_id) && origin?.origin === 'human' && origin.session_id === row.session_id && (origin.task_id === row.task_id || origin.task_id === null) && origin.user_seq !== null
        ? { ...item, userSeq: origin.user_seq } : item
    })
    const plans = this.plans(row.task_id)
    const approved = plans.find(plan => plan.status === 'approved')
    const proposed = plans.find(plan => plan.status === 'proposed')
    const executions = this.executions(row.task_id)
    const shownPlan = proposed ?? approved
    const latestExecution = executions[executions.length - 1]
    const results = executions.flatMap((execution) => {
      const ref = parse<AthenaResultRef>(execution.result_ref_json)
      return ref === undefined ? [] : [ref]
    })
    return {
      ...this.summary(row),
      objective: row.objective,
      ...(currentInstructions.length ? { currentInstructions } : {}),
      requirements: this.requirements(row.task_id).map(requirement => ({
        requirementId: requirement.requirement_id, text: requirement.text,
        status: requirement.status, source: requirement.source,
      })),
      ...(shownPlan === undefined ? {} : { plan: this.planValue(shownPlan) }),
      plans: plans.map(plan => this.planValue(plan)),
      ...(latestExecution === undefined ? {} : { execution: this.executionValue(latestExecution) }),
      executions: executions.map(execution => this.executionValue(execution)),
      results,
      bindings: this.bindings(row.task_id).map(binding => ({
        requestId: binding.request_id,
        ...(binding.user_seq === null ? {} : { userSeq: binding.user_seq }),
        ...(binding.turn_seq === null ? {} : { turnSeq: binding.turn_seq }),
        origin: binding.origin,
      })),
    }
  }

  today(): AthenaWorkTodayValue {
    const groups = {
      needsYou: [] as AthenaTaskSummary[], active: [] as AthenaTaskSummary[],
      needsMaterials: [] as AthenaTaskSummary[], needsResume: [] as AthenaTaskSummary[],
    }
    for (const row of this.tasks()) {
      const summary = this.summary(row)
      switch (summary.group) {
        case 'needs_you': groups.needsYou.push(summary); break
        case 'active': groups.active.push(summary); break
        case 'needs_materials': groups.needsMaterials.push(summary); break
        case 'needs_resume': groups.needsResume.push(summary); break
        default: break
      }
    }
    const unread = this.db.prepare(`SELECT seq FROM business_events event
      WHERE seq > (SELECT through_seq FROM athena_result_reads WHERE id=1)
        AND ${visibleDelivery}
        AND NOT EXISTS (SELECT 1 FROM executions e JOIN athena_side_state s USING(session_id)
          WHERE e.execution_id=event.execution_id AND s.state='deleted') ORDER BY seq DESC LIMIT 1`).get()
    return { groups, unreadResultSeq: Number(unread?.seq ?? 0) }
  }

  /** A delayed acknowledgement must not clear a newer delivery. */
  resultsSeen(throughSeq: number): number {
    if (!Number.isSafeInteger(throughSeq) || throughSeq < 1) throw new RangeError('Invalid delivery sequence')
    this.db.prepare(`UPDATE athena_result_reads SET through_seq=max(through_seq,?)
      WHERE id=1 AND EXISTS (SELECT 1 FROM business_events WHERE seq=? AND type='task.awaiting_confirm')`)
      .run(throughSeq, throughSeq)
    return Number(this.db.prepare('SELECT through_seq FROM athena_result_reads WHERE id=1').get()?.through_seq)
  }

  /** Resolve only the exact versions submitted in this execution. */
  private resultFiles(taskId: string, executionId: string) {
    return this.db.prepare(`SELECT DISTINCT a.file_id AS fileId, av.version_id AS versionId, f.name
      FROM executions e JOIN json_each(CASE WHEN json_valid(e.report_json) THEN e.report_json END,'$.artifactVersions') ref
      JOIN athena_artifact_versions av ON av.execution_id=e.execution_id AND av.task_id=e.task_id
        AND av.artifact_id=json_extract(ref.value,'$.artifactId') AND av.version_id=json_extract(ref.value,'$.versionId')
      JOIN athena_artifacts a ON a.artifact_id=av.artifact_id AND a.task_id=e.task_id
      JOIN library_files f ON f.file_id=a.file_id
      WHERE e.task_id=? AND e.execution_id=? AND av.kind='deliverable' ORDER BY ref.key`)
      .all(taskId, executionId) as unknown as { fileId: string; versionId: string; name: string }[]
  }

  focus(): AthenaWorkFocusValue {
    const taskId = this.focusTaskId()
    const selected = taskId === undefined ? undefined : this.task(taskId)
    const running = this.db.prepare("SELECT * FROM executions WHERE status = 'running' ORDER BY started_at DESC LIMIT 1").get() as ExecutionRow | undefined
    return {
      ...(selected === undefined ? {} : { selectedTaskId: selected.task_id, selectedTask: this.summary(selected) }),
      ...(running === undefined ? {} : { runningTaskId: running.task_id, currentExecutionId: running.execution_id }),
    }
  }

  /** A side chat belongs to one continuous conversation, never to another root. */
  sideSession(main: string, id: string): string | undefined {
    return this.db.prepare('SELECT session_id FROM athena_side_chats WHERE main_session=? AND chat_id=?').get(main, id)?.session_id as string | undefined
  }

  addSideSession(main: string, id: string, session: string): void {
    this.db.prepare("INSERT INTO athena_side_chats VALUES (?,?,?,'',?)").run(id, main, session, now())
  }

  mainFor(session: string): string {
    return this.db.prepare('SELECT main_session FROM athena_side_chats WHERE session_id=?').get(session)?.main_session as string | undefined ?? session
  }

  /** Only public human input may name a thread. A blank composition stays out of recents. */
  nameSideChat(session: string, prompt: string): void {
    if (this.chatUnavailable(session)) return
    const title = [...prompt.trim().replace(/\s+/gu, ' ')].slice(0, 32).join('')
    if (title !== '') this.db.prepare("UPDATE athena_side_chats SET title=CASE WHEN title='' THEN ? ELSE title END, updated_at=? WHERE session_id=?")
      .run(title, now(), session)
  }

  chatName(sessionId: string): string {
    const chat = this.db.prepare('SELECT title FROM athena_side_chats WHERE session_id=?').get(sessionId)
    return chat ? String(chat.title) || (this.isDeletedChat(sessionId) ? '已删除旁聊' : '新旁聊') : '主聊'
  }

  isDeletedChat(sessionId: string): boolean {
    return this.db.prepare("SELECT 1 FROM athena_side_state WHERE session_id=? AND state='deleted'").get(sessionId) !== undefined
  }

  chatUnavailable(session: string): boolean {
    return this.closing.has(session) || this.isDeletedChat(session)
  }

  private taskClosing(taskId: string): boolean {
    for (const ids of this.closing.values()) if (ids.has(taskId)) return true
    return false
  }

  deletionScope(session: string) {
    return sideDeletionScope(this.db, session)
  }

  /** Hold admission only while the host stops this session. No SQL lock spans an await. */
  beginSideDeletion(session: string, exclusive: readonly string[]) {
    if (this.chatUnavailable(session) || this.mainFor(session) === session) throw new Error('athena: unavailable side chat')
    this.closing.set(session, new Set(exclusive))
    return () => { this.closing.delete(session) }
  }

  /** Retain the source relationship for work, without making removed transcripts searchable. */
  changeSideChat(main: string, change: AthenaSideChatChange, stopped?: { session: string; detachSchedules: () => void }): void {
    this.atomic(() => {
      const session = this.sideSession(main, change.id)
      if (!session || session === main || this.isDeletedChat(session)) throw new Error('athena: unknown side chat')
      const closing = this.closing.get(session)
      if (closing && stopped?.session !== session) throw new Error('athena: closing side chat')
      if (change.action === 'rename') {
        const title = change.title?.trim().replace(/\s+/gu, ' ')
        if (!title || title.length > 80) throw new Error('athena: invalid chat title')
        this.db.prepare('UPDATE athena_side_chats SET title=? WHERE session_id=?').run(title, session)
      } else if (change.action === 'restore') {
        this.db.prepare('DELETE FROM athena_side_state WHERE session_id=?').run(session)
      } else if (change.action === 'archive' || change.action === 'delete') {
        if (change.action === 'delete') {
          const scope = this.deletionScope(session)
          if (scope.processing && !closing) throw new Error('athena: chat still has active work')
          if (closing && scope.exclusive.some(id => !closing.has(id))) throw new Error('athena: deletion scope changed')
          stopped?.detachSchedules()
          for (const id of scope.exclusive) this.cancelTask(id, 'side_chat_deleted')
          for (const id of scope.shared) {
            const running = this.runningForTask(id)
            if (running?.session_id === session) {
              this.setExecution(running.execution_id, { status: 'interrupted', ended_at: now() })
              this.updateTask(id, { status: 'interrupted' })
              this.append('execution.interrupted', { taskId: id, executionId: running.execution_id, payload: {} })
            } else this.bumpDetailRevision(id)
          }
          this.db.prepare('DELETE FROM conversation_work_actions WHERE session_id=?').run(session)
          this.db.prepare('DELETE FROM conversation_topics WHERE session_id=?').run(session)
          this.translation.lab.clear(session)
          this.translation.ledger.removeSession(session, scope.shared)
          this.db.prepare('DELETE FROM athena_summary_previews WHERE session_id=?').run(session)
          this.db.prepare('DELETE FROM athena_intent_revisions WHERE session_id=? AND task_id NOT IN (SELECT value FROM json_each(?))')
            .run(session, JSON.stringify(scope.shared))
          this.db.prepare('DELETE FROM athena_report_state WHERE session_id=?').run(session)
          this.db.prepare('DELETE FROM athena_summary_receipts WHERE session_id=?').run(session)
          this.db.prepare("UPDATE athena_side_chats SET title='' WHERE session_id=?").run(session)
        }
        this.db.prepare('INSERT OR REPLACE INTO athena_side_state VALUES (?,?)').run(session, change.action === 'archive' ? 'archived' : 'deleted')
      } else throw new Error('athena: unsupported chat operation')
      this.append('conversation.topic_changed', { payload: {} })
    })
  }

  /** Search only the current root and its named side chats, in recency order. */
  conversationIds(main: string): string[] {
    const rows = this.db.prepare("SELECT session_id FROM athena_side_chats WHERE main_session=? AND title<>'' AND session_id NOT IN (SELECT session_id FROM athena_side_state WHERE state='deleted') ORDER BY updated_at DESC").all(main)
    return [main, ...rows.map(row => String(row.session_id))]
  }

  private sideChats(session: string): NonNullable<AthenaWorkConversationValue['sideChats']> {
    const main = this.mainFor(session)
    const chats = this.db.prepare("SELECT chat_id, session_id, title, updated_at, exp.config,exp.input_digest, session_id IN (SELECT session_id FROM athena_side_state) AS archived FROM athena_side_chats LEFT JOIN tr_experiment exp ON exp.session=session_id WHERE main_session=? AND title<>'' AND session_id NOT IN (SELECT session_id FROM athena_side_state WHERE state='deleted') ORDER BY updated_at DESC").all(main) as unknown as {
      chat_id: string; session_id: string; title: string; updated_at: string; archived: number; config:string|null;input_digest:string|null
    }[]
    if (chats.length === 0) return []
    const tasks = this.db.prepare('SELECT tasks.* FROM tasks JOIN athena_side_chats c ON c.session_id=tasks.session_id WHERE c.main_session=? ORDER BY tasks.updated_at DESC').all(main) as unknown as TaskRow[]
    const bySession = new Map<string, AthenaTaskSummary[]>()
    for (const task of tasks) {
      const rows = bySession.get(task.session_id) ?? []
      rows.push(this.summary(task))
      bySession.set(task.session_id, rows)
    }
    return chats.map(chat => ({ id: chat.chat_id, ...(chat.config && chat.input_digest ? {...this.translation.lab.describe(chat.config),labInput:chat.input_digest.slice(0,8)} : {}), ...(chat.archived ? { archived: true } : {}), sessionId: chat.session_id, title: chat.title, updatedAt: chat.updated_at, tasks: bySession.get(chat.session_id) ?? [] }))
  }

  conversation(sessionId: string): AthenaWorkConversationValue {
    if (this.isDeletedChat(sessionId)) return { sessionId, sideChats: this.sideChats(sessionId), tasks: [], bindings: [], plans: [], results: [] }
    const bindings = this.sessionBindings(sessionId)
    const actions = this.conversationActions(sessionId)
    const involved = new Set([...this.discussionTasks(sessionId), ...bindings.map(b => b.task_id), ...actions.map(card => card.taskId)])
    const tasks = this.personalTasks(sessionId).filter(row => row.session_id === sessionId || involved.has(row.task_id))
    const plans = tasks.flatMap(row => this.plans(row.task_id)
      .filter(plan => (plan.source_user_seq !== null || plan.status === 'approved')
        && (this.planSession(plan.plan_id) ?? row.session_id) === sessionId)
      .map(plan => ({
        taskId: row.task_id, planId: plan.plan_id, version: plan.version, status: plan.status,
        ...(plan.source_user_seq === null ? {} : { sourceUserSeq: plan.source_user_seq as number }),
        ...(plan.source_user_seq === null ? {} : { sourceMessageId: String(plan.source_user_seq) }),
      })))
    const results = tasks.flatMap(row => this.executions(row.task_id).filter(execution => execution.session_id === sessionId).flatMap((execution) => {
      const ref = parse<AthenaResultRef>(execution.result_ref_json)
      return ref === undefined ? [] : [{
        taskId: row.task_id, executionId: execution.execution_id,
        messageSeq: ref.messageSeq, messageId: ref.messageId,
        ...(ref.accepted === undefined ? {} : { accepted: ref.accepted }), status: execution.status,
      }]
    }))
    return {
      sessionId, sideChats: this.sideChats(sessionId),
      tasks: tasks.map(row => this.summary(row, sessionId)),
      discussionTaskIds: this.discussionTasks(sessionId),
      actions: actions.map(card => {
        if (card.status !== 'awaiting_plan' && card.status !== 'awaiting_input' && card.status !== 'awaiting_result') return card
        const status = tasks.find(task => task.task_id === card.taskId)?.status
        if (status === 'confirmed') return { ...card, status: 'done' }
        if (status === 'cancelled') return { ...card, status: 'failed' }
        return card
      }),
      bindings: bindings.map(binding => ({
        requestId: binding.request_id, taskId: binding.task_id as string,
        ...(binding.execution_id === null ? {} : { executionId: binding.execution_id }),
        ...(binding.user_seq === null ? {} : { userSeq: binding.user_seq }),
        ...(binding.user_message_id === null ? {} : { userMessageId: binding.user_message_id }),
        ...(binding.turn_seq === null ? {} : { turnSeq: binding.turn_seq }),
        origin: binding.origin,
      })),
      plans,
      results,
    }
  }

  actionResult(taskId?: string): AthenaWorkActionResult {
    return {
      focus: this.focus(),
      ...(taskId === undefined ? {} : { task: this.detail(this.known(this.task(taskId), 'task')) }),
      eventSeq: this.lastSeq,
    }
  }

  // --- events --------------------------------------------------------------

  append(type: AthenaWorkEventType, input: {
    taskId?: string | undefined
    goalId?: string | undefined
    planId?: string | undefined
    executionId?: string | undefined
    payload: AthenaWorkEventPayload
  }): AthenaWorkEventFrame {
    const at = now()
    const result = this.db.prepare('INSERT INTO business_events(type, at, task_id, goal_id, plan_id, execution_id, payload_json) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(type, at, input.taskId ?? null, input.goalId ?? null, input.planId ?? null, input.executionId ?? null,
        JSON.stringify(input.payload))
    const seq = Number(result.lastInsertRowid)
    const event: AthenaWorkEventFrame = {
      seq, type, at,
      ...(input.taskId === undefined ? {} : { taskId: input.taskId }),
      ...(input.goalId === undefined ? {} : { goalId: input.goalId }),
      ...(input.planId === undefined ? {} : { planId: input.planId }),
      ...(input.executionId === undefined ? {} : { executionId: input.executionId }),
      payload: input.payload,
    }
    this.lastSeq = seq
    if (this.transactionDepth > 0) this.deferredEvents.push(event)
    else for (const listener of this.listeners) listener(event)
    return event
  }

  events(afterSeq: number): AthenaWorkEventFrame[] {
    return (this.db.prepare('SELECT * FROM business_events WHERE seq > ? ORDER BY seq ASC').all(afterSeq) as {
      seq: number
      type: AthenaWorkEventType
      at: string
      task_id: string | null
      goal_id: string | null
      plan_id: string | null
      execution_id: string | null
      payload_json: string
    }[]).map(row => ({
      seq: row.seq, type: row.type, at: row.at,
      ...(row.task_id === null ? {} : { taskId: row.task_id }),
      ...(row.goal_id === null ? {} : { goalId: row.goal_id }),
      ...(row.plan_id === null ? {} : { planId: row.plan_id }),
      ...(row.execution_id === null ? {} : { executionId: row.execution_id }),
      payload: JSON.parse(row.payload_json) as AthenaWorkEventPayload,
    }))
  }

  /** Work intensity counts distinct work items, never the number of automated steps. */
  activityCalendar(): AthenaActivityDay[] {
    return this.db.prepare(`SELECT date(at,'localtime') AS day,
      count(DISTINCT CASE WHEN type NOT LIKE 'goal.%' THEN task_id END) AS works,
      count(*) AS events FROM business_events
      WHERE date(at,'localtime') BETWEEN date('now','localtime','-370 days') AND date('now','localtime')
        AND ${visibleActivity} GROUP BY day ORDER BY day`).all() as unknown as AthenaActivityDay[]
  }

  /** Read one activity page from the append-only event table using SQL filtering and keyset bounds. */
  activityPage(direction: 'before' | 'after', cursor: number, limit: number, initial = false, resultsOnly = false, day?: string): {
    items: AthenaActivityItem[]
    nextBeforeSeq?: number
    nextAfterSeq?: number
  } {
    const op = direction === 'before' ? '<' : '>'
    const order = direction === 'before' ? 'DESC' : 'ASC'
    // Page by submission, including when a later confirmation changes its label.
    const filter = resultsOnly ? visibleDelivery : visibleActivity
    const preview = resultsOnly ? `(SELECT CASE WHEN json_valid(report_json)
        THEN substr(json_extract(report_json, '$.summary'), 1, 180) END FROM executions
        WHERE execution_id = event.execution_id AND task_id = event.task_id)` : 'NULL'
    const rows = this.db.prepare(`SELECT event.*, ${preview} AS result_preview,
        ${resultsOnly ? `EXISTS (SELECT 1 FROM business_events decision
          WHERE decision.task_id=event.task_id AND decision.execution_id IS event.execution_id
            AND decision.seq>event.seq AND decision.type='task.confirmed')` : '0'} AS accepted,
        (SELECT title FROM tasks WHERE tasks.task_id = event.task_id) AS task_title
      FROM business_events event WHERE seq ${op} ? AND ${filter}
      ${day === undefined ? '' : "AND date(at,'localtime') = ?"}
      ORDER BY seq ${order} LIMIT ?`).all(cursor, ...(day === undefined ? [] : [day]), limit + 1) as unknown as {
      task_title: string | null
      accepted: number
      result_preview: string | null
      seq: number
      type: AthenaWorkEventType
      at: string
      task_id: string | null
      goal_id: string | null
      plan_id: string | null
      execution_id: string | null
      payload_json: string
    }[]
    const more = rows.length > limit
    const pageRows = rows.slice(0, limit)
    if (direction === 'before') pageRows.reverse()
    const convert = (row: typeof rows[number]): AthenaWorkEventFrame => ({
      seq: row.seq, type: row.accepted ? 'task.confirmed' : row.type, at: row.at,
      ...(row.task_id === null ? {} : { taskId: row.task_id }), ...(row.goal_id === null ? {} : { goalId: row.goal_id }),
      ...(row.plan_id === null ? {} : { planId: row.plan_id }), ...(row.execution_id === null ? {} : { executionId: row.execution_id }),
      payload: JSON.parse(row.payload_json) as AthenaWorkEventPayload,
    })
    const events = pageRows.map(convert)
    const items = events.map((event, index) => {
      const taskTitle = pageRows[index]?.task_title
      const payload = event.payload
      let summary: string
      switch (event.type) {
        case 'task.started': summary = `已创建任务：${payload.title ?? taskTitle ?? '新任务'}`; break
        case 'requirement.added': summary = `补充要求：${payload.text ?? ''}`; break
        case 'requirement.met': summary = '已满足一项补充要求'; break
        case 'step.updated': {
          const step = event.planId && payload.stepId
            ? this.db.prepare('SELECT title FROM plan_steps WHERE plan_id = ? AND step_id = ?').get(event.planId, payload.stepId) as { title?: string } | undefined
            : undefined
          const status = payload.status === 'completed' ? '已完成' : payload.status === 'in_progress' ? '正在进行' : payload.status === 'blocked' ? '受阻' : '等待开始'
          summary = `${step?.title ?? '计划步骤'}：${status}`
          break
        }
        case 'execution.started': summary = `开始执行计划${payload.planVersion === undefined ? '' : ` v${payload.planVersion}`}`; break
        case 'execution.interrupted': summary = '工作已中断，可继续'; break
        case 'execution.reported': summary = '任务暂时受阻'; break
        case 'task.awaiting_confirm': summary = '任务已完成，等待确认'; break
        case 'task.confirmed': summary = '已确认任务成果'; break
        case 'task.changes_requested': summary = '已提交成果修改要求'; break
        case 'task.cancelled': summary = payload.reason === 'side_chat_deleted' ? '旁聊已删除，工作已取消' : '已取消工作'; break
        case 'task.pinned': summary = '已置顶任务'; break
        case 'task.unpinned': summary = '已取消置顶'; break
        case 'execution.paused': summary = '已暂停任务'; break
        case 'execution.resumed': summary = '已继续任务'; break
        case 'plan.approved': summary = `已确认计划 v${payload.version ?? ''}`; break
        case 'plan.revised': summary = `计划已更新至 v${payload.version ?? ''}`; break
        case 'plan.proposed': summary = `已提交计划 v${payload.version ?? ''}`; break
        case 'goal.created': summary = '已创建长期目标'; break
        case 'goal.updated': summary = '已更新长期目标'; break
        case 'goal.task_linked': summary = '目标关联工作已更新'; break
        case 'goal.task_unlinked': summary = '已解除工作关联'; break
        case 'goal.deleted': summary = '已删除目标，关联工作已保留'; break
        case 'goal.achieved': summary = '已确认长期目标达成'; break
        case 'goal.suggestion_generation.started': summary = '开始生成目标工作建议'; break
        case 'goal.suggestion_generation.ready': summary = '目标工作建议已生成'; break
        case 'goal.suggestion_generation.failed': summary = '目标工作建议生成失败'; break
        case 'goal.suggestion.accepted': summary = '已接受目标工作建议'; break
        default: summary = '工作动态更新'
      }
      if (resultsOnly) summary = pageRows[index]?.result_preview?.trim() ?? ''
      return { seq: event.seq, at: event.at, type: event.type as AthenaActivityType,
        ...((resultsOnly || event.type === 'task.awaiting_confirm' || event.type === 'task.confirmed') && event.taskId && event.executionId
          ? { files: this.resultFiles(event.taskId, event.executionId) } : {}),
        ...(taskTitle ? { taskTitle } : {}),
        ...(event.taskId ? { taskId: event.taskId } : {}), ...(event.goalId ? { goalId: event.goalId } : {}),
        ...(event.planId ? { planId: event.planId } : {}), ...(event.executionId ? { executionId: event.executionId } : {}), summary }
    })
    const earliest = items[0]?.seq
    const latest = items.at(-1)?.seq
    return {
      items,
      ...(direction === 'before' && more && earliest !== undefined ? { nextBeforeSeq: earliest } : {}),
      ...(direction === 'after' || initial ? { nextAfterSeq: latest ?? (initial ? 0 : cursor) } : {}),
    }
  }

  /**
   * Subscribe to committed business events.
   * @param listener - receives each event after its transaction commits.
   * @returns disposer unsubscribing the listener.
   */
  /**
   * Subscribe to committed business events.
   * @param listener - receives each event after its transaction commits.
   * @returns disposer unsubscribing the listener.
   */
  onEvent(listener: (event: AthenaWorkEventFrame) => void): () => void {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }
}

function artifactCursor(scope: 'task' | 'versions', cursor?: string): number {
  if (cursor === undefined) return 0
  try {
    const value = JSON.parse(Buffer.from(cursor, 'base64url').toString()) as { scope: string; offset: number }
    if (value.scope !== scope || !Number.isSafeInteger(value.offset) || value.offset < 0) throw new Error()
    return value.offset
  } catch { throw new Error('athena-work: invalid or mismatched artifact cursor') }
}

function artifactPage(scope: 'task' | 'versions', rows: ArtifactRecordRow[], offset: number, limit: number): { rows: ArtifactRecordRow[]; nextCursor?: string } {
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100) throw new Error('athena-work: invalid artifact page size')
  const items = rows.slice(offset, offset + limit)
  return { rows: items, ...(offset + items.length < rows.length
    ? { nextCursor: Buffer.from(JSON.stringify({ scope, offset: offset + items.length })).toString('base64url') } : {}) }
}

/**
 * Expose a file version with its original work and execution references.
 * @param row - registered file version.
 * @returns the immutable public card data.
 */
export function artifactValue(row: ArtifactRecordRow): AthenaArtifactValue {
  return {
    artifactId: row.artifact_id, kind: row.kind, fileId: row.file_id, versionId: row.version_id,
    versionNumber: row.version_number, name: row.name,
    mimeType: row.mime_type, sha256: row.sha256, taskId: row.task_id,
    ...(row.plan_id === null ? {} : { planId: row.plan_id }), ...(row.plan_version === null ? {} : { planVersion: row.plan_version }),
    ...(row.step_id === null ? {} : { stepId: row.step_id }), executionId: row.execution_id,
    ...(row.request_id === null ? {} : { requestId: row.request_id }),
    ...(row.request_series === null ? {} : { requestSeries: row.request_series }),
    ...(row.request_snapshot_id === null ? {} : { requestSnapshotId: row.request_snapshot_id }),
    ...(row.baseline_id === null ? {} : { baselineId: row.baseline_id }),
    ...(row.tool_call_id === null ? {} : { toolCallId: row.tool_call_id }),
    ...(row.message_seq === null ? {} : { messageSeq: row.message_seq }),
    createdAt: row.created_at, description: row.description,
  }
}

// Review is a state change, never a second delivery.
const visibleActivity = `type IN ('task.started','plan.proposed','plan.revised','plan.approved','execution.started','execution.reported','execution.paused','execution.resumed','execution.interrupted','step.updated','requirement.added','requirement.met','task.awaiting_confirm','task.confirmed','task.changes_requested','task.cancelled','task.pinned','task.unpinned','goal.created','goal.updated','goal.task_linked','goal.task_unlinked','goal.deleted','goal.achieved','goal.suggestion_generation.started','goal.suggestion_generation.ready','goal.suggestion_generation.failed','goal.suggestion.accepted')
      AND (type != 'execution.reported' OR json_extract(payload_json, '$.status') = 'blocked')
      AND (type != 'requirement.added' OR json_extract(payload_json, '$.source') != 'result-review')`

const visibleDelivery = `event.type='task.awaiting_confirm' AND event.task_id IS NOT NULL
  AND NOT EXISTS (SELECT 1 FROM business_events decision
    WHERE decision.task_id=event.task_id AND decision.seq>event.seq
      AND (decision.execution_id IS event.execution_id OR decision.type='task.cancelled')
      AND decision.type IN ('task.awaiting_confirm','task.changes_requested','task.cancelled'))`
