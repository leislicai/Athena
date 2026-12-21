/** Shared by work lists, activity, approved goal outcomes and the library.
 * Callers bind the task as t and its execution as e. Never substitute a file's latest pointer for a submitted version.
 */
export const latestExecutionRow = `SELECT rowid FROM executions WHERE task_id=t.task_id
  ORDER BY started_at DESC,rowid DESC LIMIT 1`
// json_each also walks objects and scalar values. Only array positions have integer keys.
// Use the checked input (ref.json) and guard string elements before applying JSON paths.
const pin = "CASE WHEN ref.type='object' THEN ref.value END"
export const submittedFiles = `JOIN json_each(CASE WHEN json_valid(e.result_ref_json) THEN e.result_ref_json END, '$.report.artifactVersions') ref
    ON typeof(ref.key)='integer' AND json_extract(ref.json,'$.executionId')=e.execution_id
      AND json_extract(ref.json,'$.report.status')='done'
  JOIN athena_artifact_versions av ON av.task_id=t.task_id AND av.execution_id=e.execution_id AND av.kind='deliverable'
    AND av.artifact_id=json_extract(${pin},'$.artifactId') AND av.version_id=json_extract(${pin},'$.versionId')
  JOIN athena_artifacts a ON a.artifact_id=av.artifact_id AND a.task_id=t.task_id
  JOIN library_files f ON f.file_id=a.file_id
  JOIN library_file_versions v ON v.file_id=f.file_id AND v.version_id=av.version_id`

// For current results exclude returned drafts. Activity history may still show a previous submission.
export const reviewableDelivery = `((e.status='confirmed' AND json_type(ref.json,'$.accepted')='true')
  OR (e.status='awaiting_confirm' AND json_type(ref.json,'$.accepted') IS NULL))`

export const currentFiles = `FROM executions e ${submittedFiles}
  WHERE e.rowid=(${latestExecutionRow}) AND e.status=t.status AND ${reviewableDelivery}`
