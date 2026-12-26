/** Athena work database schema and bootstrap. */

import type { DatabaseSync } from 'node:sqlite'

/** Bumped only with a backward-compatible migration step. */
export const SCHEMA_VERSION = 33

const DDL: readonly string[] = [
  'CREATE TABLE IF NOT EXISTS tr_experiment (session TEXT PRIMARY KEY, config TEXT NOT NULL, first_request TEXT NOT NULL, input_digest TEXT NOT NULL)',
  'CREATE TABLE IF NOT EXISTS tr_run (session TEXT NOT NULL, request TEXT NOT NULL, config TEXT NOT NULL, reader TEXT, reviewer TEXT, PRIMARY KEY(session,request))',
  `CREATE TABLE IF NOT EXISTS tr_agent_batch (
    session TEXT NOT NULL, request TEXT NOT NULL, PRIMARY KEY(session,request),
    FOREIGN KEY(session,request) REFERENCES tr_run(session,request) ON DELETE CASCADE)`,
  "CREATE TABLE IF NOT EXISTS tr_preference (id INTEGER PRIMARY KEY CHECK (id=1),mode TEXT NOT NULL CHECK(mode IN ('auto','balanced','fewer','more')))",
  `CREATE TABLE IF NOT EXISTS tr_feedback (
    seq INTEGER PRIMARY KEY, session TEXT NOT NULL, request TEXT NOT NULL,
    value TEXT NOT NULL CHECK(value IN ('missed','right','excess')), UNIQUE(session,request),
    FOREIGN KEY(session,request) REFERENCES tr_run(session,request) ON DELETE CASCADE)`,
  `CREATE TABLE IF NOT EXISTS tr_work (
    id TEXT PRIMARY KEY, owner TEXT NOT NULL, task TEXT NOT NULL, head INTEGER NOT NULL DEFAULT 0,
    UNIQUE(owner,task))`,
  "CREATE UNIQUE INDEX IF NOT EXISTS tr_task ON tr_work(task) WHERE task<>''",
  `CREATE TABLE IF NOT EXISTS tr_input (
    seq INTEGER PRIMARY KEY AUTOINCREMENT, source TEXT NOT NULL, request TEXT NOT NULL,
    work TEXT NOT NULL REFERENCES tr_work(id) ON DELETE CASCADE, digest TEXT NOT NULL,
    protection INTEGER NOT NULL, view INTEGER NOT NULL, received INTEGER NOT NULL,
    origin TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'queued', revision INTEGER,
    UNIQUE(source,request,origin))`,
  'CREATE INDEX IF NOT EXISTS tr_queue ON tr_input(work,status,seq)',
  `CREATE TABLE IF NOT EXISTS tr_revision (
    work TEXT NOT NULL REFERENCES tr_work(id) ON DELETE CASCADE, revision INTEGER NOT NULL,
    event TEXT NOT NULL, snapshot TEXT NOT NULL, PRIMARY KEY(work,revision), UNIQUE(work,event))`,
  `CREATE TABLE IF NOT EXISTS tr_call (
    seq INTEGER PRIMARY KEY REFERENCES tr_input(seq) ON DELETE CASCADE, basis INTEGER NOT NULL,
    budget INTEGER NOT NULL, elapsed INTEGER, outcome TEXT NOT NULL, usage TEXT)`,
  `CREATE TABLE IF NOT EXISTS tr_check_required (
    execution TEXT PRIMARY KEY, basis TEXT NOT NULL)`,
  'CREATE TABLE IF NOT EXISTS athena_delivery_checks (execution_id TEXT PRIMARY KEY, failures INTEGER NOT NULL, result TEXT NOT NULL)',
  'CREATE TABLE IF NOT EXISTS athena_summary_previews (session_id TEXT PRIMARY KEY,value TEXT NOT NULL)',
  `CREATE TABLE IF NOT EXISTS athena_intent_revisions (
    session_id TEXT NOT NULL, task_id TEXT NOT NULL, request_id TEXT NOT NULL, revision INTEGER NOT NULL,
    frame TEXT NOT NULL, PRIMARY KEY(session_id,task_id,revision), UNIQUE(session_id,task_id,request_id))`,
  `CREATE TABLE IF NOT EXISTS athena_report_state (
    session_id TEXT NOT NULL, task_id TEXT NOT NULL, request_id TEXT NOT NULL,
    facts TEXT NOT NULL, active INTEGER NOT NULL, PRIMARY KEY(session_id,task_id))`,
  `CREATE TABLE IF NOT EXISTS athena_summary_receipts (
    session_id TEXT NOT NULL, destination_id TEXT NOT NULL, request_id TEXT NOT NULL,
    status TEXT NOT NULL CHECK(status IN ('pending','delivered','unknown')), PRIMARY KEY(session_id,request_id))`,
  `CREATE TABLE IF NOT EXISTS tr_operation (
    id TEXT PRIMARY KEY, side TEXT NOT NULL, request TEXT NOT NULL, destination TEXT NOT NULL,
    digest TEXT NOT NULL, phase TEXT NOT NULL CHECK(phase IN ('reserved','dispatching','pending','unknown','delivered','cancelled')),
    UNIQUE(side,request), FOREIGN KEY(side,request) REFERENCES athena_summary_receipts(session_id,request_id) ON DELETE CASCADE)`,
  'CREATE TABLE IF NOT EXISTS athena_schedule_plans (id TEXT PRIMARY KEY, plan TEXT NOT NULL)',
  'CREATE TABLE IF NOT EXISTS athena_schedule_runs (id TEXT PRIMARY KEY, schedule_id TEXT NOT NULL, destination TEXT, result TEXT NOT NULL)',
  'CREATE INDEX IF NOT EXISTS athena_schedule_history ON athena_schedule_runs(schedule_id)',
  `CREATE TABLE IF NOT EXISTS athena_schedule_notices (
    delivery_id TEXT PRIMARY KEY, main_session TEXT NOT NULL, source_session TEXT NOT NULL,
    completed INTEGER NOT NULL, created_at INTEGER NOT NULL, body TEXT
  )`,
  'CREATE TABLE IF NOT EXISTS schema_meta (version INTEGER NOT NULL)',
  `CREATE TABLE IF NOT EXISTS athena_tool_directory (name TEXT PRIMARY KEY, definition_json TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS athena_catalog_deleted (kind TEXT NOT NULL, id TEXT NOT NULL, deleted_at TEXT NOT NULL, PRIMARY KEY(kind,id))`,
  `CREATE TABLE IF NOT EXISTS athena_skills (
    skill_id TEXT PRIMARY KEY, name TEXT NOT NULL, description TEXT NOT NULL,
    head_version INTEGER NOT NULL, updated_at TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS athena_skill_versions (
    skill_id TEXT NOT NULL, version INTEGER NOT NULL, name TEXT NOT NULL, description TEXT NOT NULL,
    content TEXT NOT NULL, created_at TEXT NOT NULL, PRIMARY KEY(skill_id,version))`,
  `CREATE TABLE IF NOT EXISTS athena_capability_state (
    kind TEXT NOT NULL, capability_id TEXT NOT NULL, enabled INTEGER NOT NULL,
    PRIMARY KEY(kind,capability_id))`,
  `CREATE TABLE IF NOT EXISTS conversation_work_actions (
    action_id TEXT PRIMARY KEY, session_id TEXT NOT NULL, source_request_id TEXT NOT NULL,
    task_id TEXT NOT NULL, status TEXT NOT NULL, card_json TEXT NOT NULL,
    UNIQUE(session_id, source_request_id, task_id))`,
  `CREATE INDEX IF NOT EXISTS conversation_work_actions_session ON conversation_work_actions(session_id, status)`,
  'CREATE TABLE IF NOT EXISTS athena_side_chats (chat_id TEXT PRIMARY KEY, main_session TEXT NOT NULL, session_id TEXT NOT NULL UNIQUE, title TEXT NOT NULL, updated_at TEXT NOT NULL)',
  "CREATE TABLE IF NOT EXISTS athena_side_state (session_id TEXT PRIMARY KEY, state TEXT NOT NULL CHECK(state IN ('archived','deleted')))",
  'CREATE INDEX IF NOT EXISTS athena_side_main ON athena_side_chats(main_session, updated_at)',
  `CREATE TABLE IF NOT EXISTS conversation_topics (
    request_id TEXT PRIMARY KEY, session_id TEXT NOT NULL, contexts_json TEXT NOT NULL)`,
  `CREATE INDEX IF NOT EXISTS conversation_topics_session ON conversation_topics(session_id)`,
  `CREATE TABLE IF NOT EXISTS tasks (
    task_id TEXT PRIMARY KEY, title TEXT NOT NULL, objective TEXT NOT NULL,
    goal_id TEXT, status TEXT NOT NULL, complexity TEXT NOT NULL,
    require_plan INTEGER NOT NULL DEFAULT 1,
    plan_id TEXT, plan_version INTEGER,
    session_id TEXT NOT NULL, origin_user_seq INTEGER,
    material_refs_json TEXT NOT NULL DEFAULT '[]', summary_ref TEXT, pinned INTEGER NOT NULL DEFAULT 0,
    detail_revision INTEGER NOT NULL DEFAULT 1, summary_text TEXT NOT NULL DEFAULT '', summary_source_revision INTEGER NOT NULL DEFAULT 0,
    summary_generated_at TEXT, summary_status TEXT NOT NULL DEFAULT 'stale', summary_error_code TEXT,
    created_at TEXT NOT NULL, updated_at TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS task_requirements (
    requirement_id TEXT PRIMARY KEY, task_id TEXT NOT NULL, text TEXT NOT NULL,
    source TEXT NOT NULL, status TEXT NOT NULL, created_at TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS plan_versions (
    plan_id TEXT PRIMARY KEY, task_id TEXT NOT NULL, version INTEGER NOT NULL,
    status TEXT NOT NULL, summary TEXT NOT NULL, source_user_seq INTEGER,
    created_at TEXT NOT NULL, approved_at TEXT, project_scope_json TEXT,
    UNIQUE(task_id, version))`,
  'CREATE TABLE IF NOT EXISTS athena_plan_chats (plan_id TEXT PRIMARY KEY, session_id TEXT NOT NULL)',
  'CREATE INDEX IF NOT EXISTS athena_actions_task ON conversation_work_actions(task_id, status)',
  `CREATE TABLE IF NOT EXISTS plan_steps (
    plan_id TEXT NOT NULL, step_id TEXT NOT NULL, seq INTEGER NOT NULL,
    title TEXT NOT NULL, detail TEXT, expected_output TEXT,
    status TEXT NOT NULL DEFAULT 'pending', started_at TEXT, completed_at TEXT, note TEXT,
    PRIMARY KEY(plan_id, step_id))`,
  `CREATE TABLE IF NOT EXISTS executions (
    execution_id TEXT PRIMARY KEY, task_id TEXT NOT NULL, session_id TEXT NOT NULL,
    plan_id TEXT, plan_version INTEGER, status TEXT NOT NULL,
    anchor_user_seq INTEGER, anchor_turn_seq INTEGER, last_seq INTEGER,
    started_at TEXT NOT NULL, ended_at TEXT,
    report_turn_seq INTEGER, report_json TEXT, result_ref_json TEXT)`,
  'CREATE INDEX IF NOT EXISTS athena_executions_task ON executions(task_id, status)',
  'CREATE INDEX IF NOT EXISTS athena_execution_time ON executions(task_id,started_at)',
  'CREATE INDEX IF NOT EXISTS athena_tasks_updated ON tasks(updated_at,task_id)',
  'CREATE INDEX IF NOT EXISTS athena_goal_tasks ON tasks(goal_id,updated_at,task_id) WHERE goal_id IS NOT NULL',
  "CREATE INDEX IF NOT EXISTS athena_open_tasks ON tasks(updated_at,task_id) WHERE status NOT IN ('confirmed','cancelled')",
  `CREATE TABLE IF NOT EXISTS turn_bindings (
    binding_id TEXT PRIMARY KEY, request_id TEXT NOT NULL UNIQUE, session_id TEXT NOT NULL,
    user_seq INTEGER, user_message_id TEXT, turn_seq INTEGER,
    task_id TEXT, execution_id TEXT, origin TEXT NOT NULL, created_at TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS work_focus (
    id TEXT PRIMARY KEY CHECK (id = 'current'), task_id TEXT, updated_at TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS business_events (
    seq INTEGER PRIMARY KEY AUTOINCREMENT, type TEXT NOT NULL, at TEXT NOT NULL,
    task_id TEXT, goal_id TEXT, plan_id TEXT, execution_id TEXT, payload_json TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS goals (
    goal_id TEXT PRIMARY KEY, title TEXT NOT NULL, expected_outcome TEXT,
    completion_condition TEXT, status TEXT NOT NULL, revision INTEGER NOT NULL,
    created_at TEXT NOT NULL, updated_at TEXT NOT NULL, achieved_at TEXT, achieved_note TEXT)`,
  `CREATE TABLE IF NOT EXISTS athena_goal_suggestion_generations (
    generation_id TEXT PRIMARY KEY, goal_id TEXT NOT NULL, goal_revision INTEGER NOT NULL,
    session_id TEXT NOT NULL, request_id TEXT NOT NULL UNIQUE, status TEXT NOT NULL,
    started_at TEXT NOT NULL, completed_at TEXT, error_summary TEXT)`,
  `CREATE TABLE IF NOT EXISTS athena_goal_suggestions (
    suggestion_id TEXT PRIMARY KEY, goal_id TEXT NOT NULL, generation_id TEXT NOT NULL,
    goal_revision INTEGER NOT NULL, complexity TEXT NOT NULL, title TEXT NOT NULL,
    objective TEXT NOT NULL, rationale TEXT, status TEXT NOT NULL, source TEXT NOT NULL,
    created_at TEXT NOT NULL, accepted_at TEXT, task_id TEXT, disposition TEXT, match_task_id TEXT, match_kind TEXT)`,
  'CREATE TABLE IF NOT EXISTS athena_result_reads (id INTEGER PRIMARY KEY CHECK(id=1), through_seq INTEGER NOT NULL)',
  'INSERT OR IGNORE INTO athena_result_reads SELECT 1, COALESCE(MAX(seq),0) FROM business_events',
  "CREATE INDEX IF NOT EXISTS business_deliveries ON business_events(seq) WHERE type='task.awaiting_confirm'",
  'CREATE INDEX IF NOT EXISTS business_events_task ON business_events(task_id, seq)',
  'CREATE INDEX IF NOT EXISTS business_events_goal ON business_events(goal_id, seq)',
  'CREATE INDEX IF NOT EXISTS goals_updated ON goals(updated_at DESC, goal_id DESC)',
  'CREATE INDEX IF NOT EXISTS goal_generations_session ON athena_goal_suggestion_generations(session_id, status)',
  'CREATE INDEX IF NOT EXISTS goal_suggestions_goal ON athena_goal_suggestions(goal_id, created_at DESC, suggestion_id DESC)',
  'CREATE INDEX IF NOT EXISTS goal_suggestions_generation ON athena_goal_suggestions(generation_id, created_at, suggestion_id)',
  'CREATE INDEX IF NOT EXISTS turn_bindings_session ON turn_bindings(session_id, turn_seq)',
  'CREATE INDEX IF NOT EXISTS athena_bindings_task ON turn_bindings(task_id, created_at) WHERE task_id IS NOT NULL',
  'CREATE INDEX IF NOT EXISTS athena_requirements_task ON task_requirements(task_id, created_at)',
  `CREATE TABLE IF NOT EXISTS library_roots (
    root_id TEXT PRIMARY KEY, root_kind TEXT NOT NULL, display_name TEXT NOT NULL, absolute_path TEXT NOT NULL UNIQUE,
    status TEXT NOT NULL, attached_at TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS library_local_preferences (
    id INTEGER PRIMARY KEY CHECK(id=1), label TEXT, sidebar_hidden INTEGER NOT NULL DEFAULT 0)`,
  `CREATE TABLE IF NOT EXISTS library_root_checks (
    root_id TEXT PRIMARY KEY REFERENCES library_roots(root_id) ON DELETE CASCADE,
    checked_at TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS library_files (
    file_id TEXT PRIMARY KEY, name TEXT NOT NULL, source_kind TEXT NOT NULL,
    current_version_id TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS library_preferences (
    file_id TEXT PRIMARY KEY REFERENCES library_files(file_id) ON DELETE CASCADE,
    pinned_at TEXT, opened_at TEXT, removed_at TEXT, source_change TEXT, origin TEXT)`,
  `CREATE TABLE IF NOT EXISTS library_sources (
    file_id TEXT PRIMARY KEY, source_key TEXT NOT NULL UNIQUE, display_path TEXT NOT NULL, source_path TEXT,
    root_id TEXT, relative_path TEXT,
    FOREIGN KEY(file_id) REFERENCES library_files(file_id),
    FOREIGN KEY(root_id) REFERENCES library_roots(root_id))`,
  `CREATE TABLE IF NOT EXISTS library_file_versions (
    version_id TEXT PRIMARY KEY, file_id TEXT NOT NULL, version_number INTEGER NOT NULL,
    sha256 TEXT NOT NULL, bytes INTEGER NOT NULL, mime_type TEXT NOT NULL,
    storage_locator TEXT NOT NULL, source_modified_at TEXT, created_at TEXT NOT NULL,
    UNIQUE(file_id, sha256), UNIQUE(file_id, version_number),
    FOREIGN KEY(file_id) REFERENCES library_files(file_id))`,
  `CREATE TABLE IF NOT EXISTS resource_links (
    link_id TEXT PRIMARY KEY, file_id TEXT NOT NULL, version_id TEXT NOT NULL,
    target_kind TEXT NOT NULL, target_id TEXT NOT NULL, purpose TEXT NOT NULL,
    excerpt TEXT, source_request_id TEXT, created_at TEXT NOT NULL,
    source_extraction_id TEXT, block_ids_json TEXT, location_json TEXT, excerpt_sha256 TEXT,
    UNIQUE(file_id, version_id, target_kind, target_id, purpose),
    FOREIGN KEY(file_id) REFERENCES library_files(file_id),
    FOREIGN KEY(version_id) REFERENCES library_file_versions(version_id))`,
  `CREATE TABLE IF NOT EXISTS resource_sends (
    request_id TEXT PRIMARY KEY, session_id TEXT NOT NULL, mode TEXT NOT NULL,
    refs_json TEXT NOT NULL, status TEXT NOT NULL, message_seq INTEGER,
    created_at TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS task_file_input_selections (
    task_id TEXT PRIMARY KEY, selection_revision INTEGER NOT NULL,
    refs_json TEXT NOT NULL, updated_at TEXT NOT NULL,
    FOREIGN KEY(task_id) REFERENCES tasks(task_id))`,
  `CREATE TABLE IF NOT EXISTS task_memory_selections (
    task_id TEXT PRIMARY KEY, selection_revision INTEGER NOT NULL DEFAULT 0,
    mode TEXT NOT NULL DEFAULT 'automatic', memory_ids_json TEXT NOT NULL DEFAULT '[]',
    excluded_memory_ids_json TEXT NOT NULL DEFAULT '[]', updated_at TEXT NOT NULL,
    FOREIGN KEY(task_id) REFERENCES tasks(task_id))`,
  `CREATE TABLE IF NOT EXISTS context_snapshots (
    context_sequence INTEGER NOT NULL DEFAULT 0, snapshot_id TEXT PRIMARY KEY, session_id TEXT NOT NULL, request_id TEXT NOT NULL,
    request_series INTEGER NOT NULL, turn INTEGER NOT NULL, step INTEGER NOT NULL,
    task_id TEXT, execution_id TEXT, created_at TEXT NOT NULL,
    task_detail_revision INTEGER, summary_source_revision INTEGER, payload_json TEXT NOT NULL,
    UNIQUE(session_id, request_id, request_series))`,
  'CREATE INDEX IF NOT EXISTS context_snapshots_request ON context_snapshots(session_id, request_id, request_series)',
  'CREATE INDEX IF NOT EXISTS context_snapshots_execution ON context_snapshots(execution_id, request_series)',
  `CREATE TABLE IF NOT EXISTS execution_context_baselines (
    execution_id TEXT PRIMARY KEY, snapshot_id TEXT NOT NULL UNIQUE, created_at TEXT NOT NULL,
    payload_json TEXT NOT NULL, FOREIGN KEY(execution_id) REFERENCES executions(execution_id))`,
  `CREATE TABLE IF NOT EXISTS task_input_message_adoptions (
    task_id TEXT NOT NULL, request_id TEXT NOT NULL, adopted_at TEXT NOT NULL,
    PRIMARY KEY(task_id, request_id),
    FOREIGN KEY(task_id) REFERENCES tasks(task_id))`,
  `CREATE TABLE IF NOT EXISTS execution_input_manifests (
    execution_id TEXT PRIMARY KEY, selection_revision INTEGER NOT NULL,
    source_request_id TEXT, frozen_at TEXT NOT NULL,
    FOREIGN KEY(execution_id) REFERENCES executions(execution_id))`,
  `CREATE TABLE IF NOT EXISTS execution_file_inputs (
    execution_id TEXT NOT NULL, file_id TEXT NOT NULL, version_id TEXT NOT NULL,
    sha256 TEXT NOT NULL, purpose TEXT NOT NULL, excerpt TEXT, source_request_id TEXT,
    source_extraction_id TEXT, block_ids_json TEXT, location_json TEXT, excerpt_sha256 TEXT,
    PRIMARY KEY(execution_id, file_id),
    FOREIGN KEY(execution_id) REFERENCES execution_input_manifests(execution_id),
    FOREIGN KEY(file_id) REFERENCES library_files(file_id),
    FOREIGN KEY(version_id) REFERENCES library_file_versions(version_id))`,
  `CREATE TABLE IF NOT EXISTS session_default_cwds (
    session_id TEXT PRIMARY KEY, default_cwd TEXT NOT NULL, updated_at TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS task_workspaces (
    task_id TEXT PRIMARY KEY, relative_path TEXT NOT NULL UNIQUE, state TEXT NOT NULL DEFAULT 'uncreated', created_at TEXT NOT NULL,
    FOREIGN KEY(task_id) REFERENCES tasks(task_id))`,
  `CREATE TABLE IF NOT EXISTS project_request_selections (
    request_id TEXT PRIMARY KEY, session_id TEXT NOT NULL, source_path TEXT NOT NULL,
    display_name TEXT NOT NULL, display_path TEXT NOT NULL, selection_revision INTEGER NOT NULL, task_id TEXT, created_at TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS project_execution_bindings (
    execution_id TEXT PRIMARY KEY, task_id TEXT NOT NULL, project_root TEXT NOT NULL, plan_id TEXT NOT NULL,
    plan_version INTEGER NOT NULL, scope_json TEXT NOT NULL, approved_at TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'adopted')`,
  `CREATE TABLE IF NOT EXISTS project_execution_commands (
    execution_id TEXT NOT NULL, tool_call_id TEXT NOT NULL, command TEXT NOT NULL, result_json TEXT NOT NULL,
    created_at TEXT NOT NULL, PRIMARY KEY(execution_id,tool_call_id))`,
  `CREATE TABLE IF NOT EXISTS project_execution_changes (
    execution_id TEXT NOT NULL, path TEXT NOT NULL, before_sha256 TEXT, after_sha256 TEXT, diff_json TEXT NOT NULL,
    PRIMARY KEY(execution_id,path))`,
  `CREATE TABLE IF NOT EXISTS project_execution_baselines (
    execution_id TEXT NOT NULL, path TEXT NOT NULL, content TEXT, before_sha256 TEXT,
    PRIMARY KEY(execution_id,path))`,
  `CREATE TABLE IF NOT EXISTS athena_artifacts (
    artifact_id TEXT PRIMARY KEY, task_id TEXT NOT NULL, kind TEXT NOT NULL, file_id TEXT NOT NULL,
    current_version_id TEXT NOT NULL, description TEXT NOT NULL, created_at TEXT NOT NULL, UNIQUE(task_id,file_id),
    FOREIGN KEY(task_id) REFERENCES tasks(task_id), FOREIGN KEY(file_id) REFERENCES library_files(file_id),
    FOREIGN KEY(current_version_id) REFERENCES library_file_versions(version_id))`,
  'CREATE INDEX IF NOT EXISTS library_artifacts_by_file ON athena_artifacts(file_id)',
  `CREATE TABLE IF NOT EXISTS athena_artifact_versions (
    artifact_id TEXT NOT NULL, version_id TEXT NOT NULL, task_id TEXT NOT NULL, execution_id TEXT NOT NULL, kind TEXT NOT NULL,
    plan_id TEXT, plan_version INTEGER, step_id TEXT, request_id TEXT, request_series INTEGER,
    request_snapshot_id TEXT, baseline_id TEXT, tool_call_id TEXT, message_seq INTEGER, description TEXT NOT NULL,
    created_at TEXT NOT NULL, PRIMARY KEY(artifact_id,version_id),
    FOREIGN KEY(artifact_id) REFERENCES athena_artifacts(artifact_id),
    FOREIGN KEY(version_id) REFERENCES library_file_versions(version_id))`,
  'CREATE INDEX IF NOT EXISTS athena_artifact_page ON athena_artifact_versions(task_id,created_at,artifact_id)',
  `CREATE TABLE IF NOT EXISTS message_artifact_versions (
    session_id TEXT NOT NULL, message_seq INTEGER NOT NULL, artifact_id TEXT NOT NULL, version_id TEXT NOT NULL,
    PRIMARY KEY(session_id,message_seq,artifact_id),
    FOREIGN KEY(artifact_id,version_id) REFERENCES athena_artifact_versions(artifact_id,version_id))`,
  `CREATE TABLE IF NOT EXISTS tool_call_messages (
    session_id TEXT NOT NULL, tool_call_id TEXT NOT NULL, message_seq INTEGER NOT NULL,
    PRIMARY KEY(session_id,tool_call_id))`,
  `CREATE TABLE IF NOT EXISTS library_document_extractions (
    extraction_id TEXT PRIMARY KEY, file_id TEXT NOT NULL, version_id TEXT NOT NULL, extractor_name TEXT NOT NULL,
    extractor_version TEXT NOT NULL, state TEXT NOT NULL, error_code TEXT, error_message TEXT,
    created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
    UNIQUE(file_id,version_id,extractor_name,extractor_version),
    FOREIGN KEY(file_id) REFERENCES library_files(file_id), FOREIGN KEY(version_id) REFERENCES library_file_versions(version_id))`,
  `CREATE TABLE IF NOT EXISTS library_document_blocks (
    extraction_id TEXT NOT NULL, block_id TEXT NOT NULL, ordinal INTEGER NOT NULL, kind TEXT NOT NULL, text TEXT NOT NULL,
    location_json TEXT NOT NULL, PRIMARY KEY(extraction_id,block_id), UNIQUE(extraction_id,ordinal),
    FOREIGN KEY(extraction_id) REFERENCES library_document_extractions(extraction_id))`,
  'CREATE INDEX IF NOT EXISTS library_by_folder ON library_sources(root_id, relative_path)',
  'CREATE INDEX IF NOT EXISTS library_files_updated ON library_files(updated_at DESC, file_id DESC)',
  'CREATE INDEX IF NOT EXISTS resource_links_target ON resource_links(target_kind, target_id, created_at)',
  'CREATE INDEX IF NOT EXISTS resource_links_file ON resource_links(file_id, version_id)',
  "CREATE INDEX IF NOT EXISTS athena_message_file_use ON resource_links(file_id, created_at) WHERE target_kind='message'",
  'CREATE INDEX IF NOT EXISTS execution_file_inputs_execution ON execution_file_inputs(execution_id)',
  'CREATE INDEX IF NOT EXISTS athena_input_file_use ON execution_file_inputs(file_id, execution_id)',
  `CREATE TABLE IF NOT EXISTS athena_assistants (
    assistant_id TEXT PRIMARY KEY, category TEXT NOT NULL, name TEXT NOT NULL, state TEXT NOT NULL,
    head_version_id TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, created_by TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS athena_assistant_versions (
    assistant_id TEXT NOT NULL, version_id TEXT PRIMARY KEY, version INTEGER NOT NULL,
    config_json TEXT NOT NULL, content_sha256 TEXT NOT NULL, tool_profile_version TEXT NOT NULL,
    skill_snapshots_json TEXT NOT NULL, created_at TEXT NOT NULL, created_by TEXT NOT NULL,
    UNIQUE(assistant_id,version), FOREIGN KEY(assistant_id) REFERENCES athena_assistants(assistant_id))`,
  `CREATE TABLE IF NOT EXISTS assistant_defaults (
    category TEXT PRIMARY KEY, assistant_id TEXT NOT NULL, version_id TEXT NOT NULL,
    revision INTEGER NOT NULL, updated_at TEXT NOT NULL,
    FOREIGN KEY(assistant_id) REFERENCES athena_assistants(assistant_id),
    FOREIGN KEY(version_id) REFERENCES athena_assistant_versions(version_id))`,
  `CREATE TABLE IF NOT EXISTS plan_assistant_requests (
    task_id TEXT PRIMARY KEY REFERENCES tasks(task_id) ON DELETE CASCADE,
    session_id TEXT NOT NULL, request_id TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS task_assistant_selections (
    task_id TEXT PRIMARY KEY, assistant_id TEXT, version_id TEXT, revision INTEGER NOT NULL DEFAULT 0,
    updated_at TEXT NOT NULL, FOREIGN KEY(task_id) REFERENCES tasks(task_id),
    FOREIGN KEY(assistant_id) REFERENCES athena_assistants(assistant_id),
    FOREIGN KEY(version_id) REFERENCES athena_assistant_versions(version_id))`,
  `CREATE TABLE IF NOT EXISTS assistant_request_selections (
    session_id TEXT NOT NULL, request_id TEXT NOT NULL, assistant_id TEXT NOT NULL, version_id TEXT NOT NULL,
    requested_assistant_id TEXT, requested_version_id TEXT, selection_source TEXT NOT NULL,
    model_candidate_json TEXT, actual_route_json TEXT, tool_profile_version TEXT, state TEXT NOT NULL, resolved_json TEXT,
    created_at TEXT NOT NULL, consumed_execution_id TEXT,
    PRIMARY KEY(session_id,request_id), FOREIGN KEY(assistant_id) REFERENCES athena_assistants(assistant_id),
    FOREIGN KEY(version_id) REFERENCES athena_assistant_versions(version_id))`,
  `CREATE TABLE IF NOT EXISTS execution_assistants (
    execution_id TEXT PRIMARY KEY, assistant_id TEXT NOT NULL, version_id TEXT NOT NULL,
    method_snapshot_id TEXT NOT NULL, configured_route_json TEXT, applied_route_json TEXT,
    tool_profile_key TEXT NOT NULL, tool_profile_version TEXT NOT NULL,
    skill_snapshots_json TEXT NOT NULL, selected_at TEXT NOT NULL,
    FOREIGN KEY(execution_id) REFERENCES executions(execution_id),
    FOREIGN KEY(assistant_id) REFERENCES athena_assistants(assistant_id),
    FOREIGN KEY(version_id) REFERENCES athena_assistant_versions(version_id))`,
  'CREATE INDEX IF NOT EXISTS assistant_versions_head ON athena_assistant_versions(assistant_id,version DESC)',
  'CREATE INDEX IF NOT EXISTS execution_assistants_version ON execution_assistants(assistant_id,version_id)',
]

/**
 * Open the work database, apply the schema, and recover interrupted work.
 * @param path - absolute SQLite file path.
 * @returns the open database.
 */
export async function openWorkDatabase(path: string): Promise<DatabaseSync> {
  const { DatabaseSync, backup } = await import('node:sqlite')
  const db = new DatabaseSync(path)
  // Reject unknown formats before the first DDL or application data mutation.
  if (db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='schema_meta'").get()) {
    const row = db.prepare('SELECT version FROM schema_meta LIMIT 1').get()
    if (row && (!Number.isInteger(row.version) || Number(row.version) < 1 || Number(row.version) > SCHEMA_VERSION)) {
      db.close()
      throw new Error('athena-work: unsupported schema version ' + String(row.version))
    }
    if (row && Number(row.version)<SCHEMA_VERSION && path!==':memory:' && path) {
      // SQLite backup includes committed WAL pages. Never copy just the base file.
      try {
        const { randomUUID } = await import('node:crypto')
        const target = path+'.before-v'+String(SCHEMA_VERSION)+'-'+randomUUID()+'.bak'
        await backup(db,target)
        const copy=new DatabaseSync(target,{readOnly:true})
        try {
          if (copy.prepare('PRAGMA quick_check').get()?.quick_check!=='ok' ||
            copy.prepare('SELECT version FROM schema_meta LIMIT 1').get()?.version!==row.version)
            throw new Error('无法核对工作库备份，已停止升级。')
        } finally { copy.close() }
      } catch (error) { db.close(); throw error }
    }
  }
  // SQLite lower() is ASCII-only. Match the same literal Unicode labels as the Today view.
  db.function('athena_fold', { deterministic: true, directOnly: true },
    value => typeof value === 'string' ? value.normalize('NFC').toLowerCase() : '')
  db.exec('PRAGMA journal_mode = WAL')
  db.exec('PRAGMA foreign_keys = ON')
  try {
    db.exec('BEGIN IMMEDIATE')
    migrate(db)
    db.exec('COMMIT')
    return db
  } catch (error) {
    if (db.isTransaction) db.exec('ROLLBACK')
    db.close()
    throw error
  }
}

function migrate(db:DatabaseSync):void {
  for (const statement of DDL) db.exec(statement)
  for (const table of ['resource_links', 'execution_file_inputs'] as const) {
    const columns = new Set((db.prepare(`PRAGMA table_info(${table})`).all() as unknown as { name?: string }[]).map(column => column.name))
    if (!columns.has('source_extraction_id')) db.exec(`ALTER TABLE ${table} ADD COLUMN source_extraction_id TEXT`)
    if (!columns.has('block_ids_json')) db.exec(`ALTER TABLE ${table} ADD COLUMN block_ids_json TEXT`)
    if (!columns.has('location_json')) db.exec(`ALTER TABLE ${table} ADD COLUMN location_json TEXT`)
    if (!columns.has('excerpt_sha256')) db.exec(`ALTER TABLE ${table} ADD COLUMN excerpt_sha256 TEXT`)
  }
  db.exec("UPDATE library_document_extractions SET state='failed',error_code='HOST_RESTARTED',error_message='Host stopped during document extraction' WHERE state='extracting'")
  const columns = db.prepare('PRAGMA table_info(executions)').all() as unknown as { name?: string }[]
  if (!columns.some(column => column.name === 'report_turn_seq')) {
    db.exec('ALTER TABLE executions ADD COLUMN report_turn_seq INTEGER')
  }
  const planColumns = db.prepare('PRAGMA table_info(plan_versions)').all() as unknown as { name?: string }[]
  if (!planColumns.some(column => column.name === 'project_scope_json')) db.exec('ALTER TABLE plan_versions ADD COLUMN project_scope_json TEXT')
  const goalColumns = db.prepare('PRAGMA table_info(goals)').all() as unknown as { name?: string }[]
  if (!goalColumns.some(column => column.name === 'achieved_note')) db.exec('ALTER TABLE goals ADD COLUMN achieved_note TEXT')
  const suggestionColumns = db.prepare('PRAGMA table_info(athena_goal_suggestions)').all() as unknown as { name?: string }[]
  if (!suggestionColumns.some(column => column.name === 'disposition')) db.exec('ALTER TABLE athena_goal_suggestions ADD COLUMN disposition TEXT')
  for (const name of ['match_task_id', 'match_kind']) {
    if (!suggestionColumns.some(column => column.name === name)) db.exec(`ALTER TABLE athena_goal_suggestions ADD COLUMN ${name} TEXT`)
  }
  const inputColumns = db.prepare('PRAGMA table_info(execution_file_inputs)').all() as unknown as { name?: string }[]
  if (!inputColumns.some(column => column.name === 'excerpt')) db.exec('ALTER TABLE execution_file_inputs ADD COLUMN excerpt TEXT')
  const snapshotColumns = new Set((db.prepare('PRAGMA table_info(context_snapshots)').all() as unknown as { name?: string }[]).map(column => column.name))
  if (!snapshotColumns.has('context_sequence')) db.exec('ALTER TABLE context_snapshots ADD COLUMN context_sequence INTEGER NOT NULL DEFAULT 0')
  let snapshotSequence = (db.prepare('SELECT COALESCE(MAX(context_sequence),0) AS value FROM context_snapshots').get() as { value: number }).value
  const unsequencedSnapshots = db.prepare('SELECT snapshot_id FROM context_snapshots WHERE context_sequence=0 ORDER BY rowid').all() as { snapshot_id: string }[]
  const sequenceSnapshot = db.prepare('UPDATE context_snapshots SET context_sequence=? WHERE snapshot_id=?')
  for (const snapshot of unsequencedSnapshots) {
    snapshotSequence += 1
    sequenceSnapshot.run(snapshotSequence, snapshot.snapshot_id)
  }
  db.exec('CREATE UNIQUE INDEX IF NOT EXISTS context_snapshots_sequence ON context_snapshots(context_sequence)')
  db.exec('CREATE INDEX IF NOT EXISTS context_snapshots_execution_sequence ON context_snapshots(execution_id,context_sequence)')
  const taskColumns = new Set((db.prepare('PRAGMA table_info(tasks)').all() as unknown as { name?: string }[]).map(column => column.name))
  for (const [name, declaration] of [
    ['detail_revision', 'INTEGER NOT NULL DEFAULT 1'], ['summary_text', "TEXT NOT NULL DEFAULT ''"],
    ['summary_source_revision', 'INTEGER NOT NULL DEFAULT 0'], ['summary_generated_at', 'TEXT'],
    ['summary_status', "TEXT NOT NULL DEFAULT 'stale'"], ['summary_error_code', 'TEXT'],
  ] as const) if (!taskColumns.has(name)) db.exec(`ALTER TABLE tasks ADD COLUMN ${name} ${declaration}`)
  db.exec('CREATE TABLE IF NOT EXISTS athena_personal_tools (tool_name TEXT PRIMARY KEY, name TEXT NOT NULL, description TEXT NOT NULL)')
  const meta = db.prepare('SELECT version FROM schema_meta LIMIT 1').get() as { version?: number } | undefined
  if (meta === undefined) db.prepare('INSERT INTO schema_meta(version) VALUES (?)').run(SCHEMA_VERSION)
  else if (meta.version === 1) {
    const taskColumns = db.prepare('PRAGMA table_info(tasks)').all() as unknown as { name?: string }[]
    if (!taskColumns.some(column => column.name === 'pinned')) db.exec('ALTER TABLE tasks ADD COLUMN pinned INTEGER NOT NULL DEFAULT 0')
    db.prepare('UPDATE schema_meta SET version = ?').run(SCHEMA_VERSION)
  } else if (meta.version === 2) {
    db.prepare('UPDATE schema_meta SET version = ?').run(SCHEMA_VERSION)
  } else if (meta.version === 3) {
    db.prepare('UPDATE schema_meta SET version = ?').run(SCHEMA_VERSION)
  } else if (meta.version === 4) {
    db.prepare('UPDATE schema_meta SET version = ?').run(SCHEMA_VERSION)
  } else if (meta.version === 5) {
    db.prepare('UPDATE schema_meta SET version = ?').run(SCHEMA_VERSION)
  } else if (meta.version === 6) {
    db.prepare('UPDATE schema_meta SET version = ?').run(SCHEMA_VERSION)
  } else if (meta.version === 7) {
    // v8 narrows summaries to task/goal/requirement/plan facts. Existing summaries
    // may mention next selections as if they were used, so regenerate on next request.
    db.exec("UPDATE tasks SET summary_status = 'stale', summary_error_code = NULL")
    db.prepare('UPDATE schema_meta SET version = ?').run(SCHEMA_VERSION)
  } else if (meta.version === 8) {
    db.prepare('UPDATE schema_meta SET version = ?').run(SCHEMA_VERSION)
  } else if (meta.version === 9) {
    const artifactVersionColumns = new Set((db.prepare('PRAGMA table_info(athena_artifact_versions)').all() as unknown as { name?: string }[]).map(column => column.name))
    if (!artifactVersionColumns.has('kind')) db.exec("ALTER TABLE athena_artifact_versions ADD COLUMN kind TEXT NOT NULL DEFAULT 'deliverable'")
    db.prepare('UPDATE schema_meta SET version = ?').run(SCHEMA_VERSION)
  } else if (meta.version === 10) {
    const workspaceColumns = new Set((db.prepare('PRAGMA table_info(task_workspaces)').all() as unknown as { name?: string }[]).map(column => column.name))
    if (!workspaceColumns.has('relative_path')) {
      db.exec("ALTER TABLE task_workspaces ADD COLUMN relative_path TEXT NOT NULL DEFAULT ''")
      db.exec("UPDATE task_workspaces SET relative_path=task_id WHERE relative_path=''")
    }
    if (!workspaceColumns.has('state')) db.exec("ALTER TABLE task_workspaces ADD COLUMN state TEXT NOT NULL DEFAULT 'uncreated'")
    db.prepare('UPDATE schema_meta SET version = ?').run(SCHEMA_VERSION)
  } else if (meta.version === 11) {
    const workspaceColumns = new Set((db.prepare('PRAGMA table_info(task_workspaces)').all() as unknown as { name?: string }[]).map(column => column.name))
    if (!workspaceColumns.has('state')) db.exec("ALTER TABLE task_workspaces ADD COLUMN state TEXT NOT NULL DEFAULT 'uncreated'")
    db.prepare('UPDATE schema_meta SET version = ?').run(SCHEMA_VERSION)
  } else if (meta.version === 12) {
    db.prepare('UPDATE schema_meta SET version = ?').run(SCHEMA_VERSION)
  } else if (meta.version === 13) {
    for (const table of ['resource_links', 'execution_file_inputs'] as const) {
      const columns = new Set((db.prepare(`PRAGMA table_info(${table})`).all() as unknown as { name?: string }[]).map(column => column.name))
      if (!columns.has('source_extraction_id')) db.exec(`ALTER TABLE ${table} ADD COLUMN source_extraction_id TEXT`)
      if (!columns.has('block_ids_json')) db.exec(`ALTER TABLE ${table} ADD COLUMN block_ids_json TEXT`)
      if (!columns.has('location_json')) db.exec(`ALTER TABLE ${table} ADD COLUMN location_json TEXT`)
      if (!columns.has('excerpt_sha256')) db.exec(`ALTER TABLE ${table} ADD COLUMN excerpt_sha256 TEXT`)
    }
    db.prepare('UPDATE schema_meta SET version = ?').run(SCHEMA_VERSION)
  } else if (meta.version === 14) {
    for (const table of ['resource_links', 'execution_file_inputs'] as const) {
      const columns = new Set((db.prepare(`PRAGMA table_info(${table})`).all() as unknown as { name?: string }[]).map(column => column.name))
      if (!columns.has('source_extraction_id')) db.exec(`ALTER TABLE ${table} ADD COLUMN source_extraction_id TEXT`)
      if (!columns.has('block_ids_json')) db.exec(`ALTER TABLE ${table} ADD COLUMN block_ids_json TEXT`)
      if (!columns.has('location_json')) db.exec(`ALTER TABLE ${table} ADD COLUMN location_json TEXT`)
      if (!columns.has('excerpt_sha256')) db.exec(`ALTER TABLE ${table} ADD COLUMN excerpt_sha256 TEXT`)
    }
    db.prepare('UPDATE schema_meta SET version = ?').run(SCHEMA_VERSION)
  } else if (meta.version === 15) {
    db.prepare('UPDATE schema_meta SET version = ?').run(SCHEMA_VERSION)
  } else if (meta.version === 16) {
    const selectionColumns = new Set((db.prepare('PRAGMA table_info(assistant_request_selections)').all() as unknown as { name?: string }[]).map(column => column.name))
    if (!selectionColumns.has('actual_route_json')) db.exec('ALTER TABLE assistant_request_selections ADD COLUMN actual_route_json TEXT')
    db.prepare('UPDATE schema_meta SET version = ?').run(SCHEMA_VERSION)
  } else if (meta.version === 17) {
    db.prepare('UPDATE schema_meta SET version = ?').run(SCHEMA_VERSION)
  } else if (meta.version === 18) {
    db.prepare('UPDATE schema_meta SET version = ?').run(SCHEMA_VERSION)
  } else if (meta.version === 19) {
    db.prepare('UPDATE schema_meta SET version = ?').run(SCHEMA_VERSION)
  } else if (meta.version === 20) {
    db.prepare('UPDATE schema_meta SET version = ?').run(SCHEMA_VERSION)
  } else if (meta.version === 21 || meta.version === 22 || meta.version === 23 || meta.version === 24 || meta.version === 25 || meta.version === 26 || meta.version === 27 || meta.version === 28 || meta.version === 29 || meta.version === 30 || meta.version === 31) {
    db.prepare('UPDATE schema_meta SET version = ?').run(SCHEMA_VERSION)
  } else if (meta.version === 32) {
    // tr_agent_batch is additive. Earlier requests have no delegation grant.
    db.prepare('UPDATE schema_meta SET version = ?').run(SCHEMA_VERSION)
  } else if (meta.version === SCHEMA_VERSION) {
    // Current schema is ready.
  } else throw new Error(`athena-work: unsupported schema version ${String(meta.version)}`)
}
