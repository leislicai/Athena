import type { DatabaseSync } from 'node:sqlite'
import type { AthenaScheduleRequest as Request, AthenaScheduleRun, AthenaWorkReport } from '../../contracts/types.ts'
import type { TaskRow, WorkStore } from './store.ts'
import { reminderText } from './reminder.ts'

export interface Plan extends Required<Pick<Request, 'mode' | 'scope' | 'destination' | 'format'>> {
  main: string
  origin: string
  reference?: string
}

export function planFor(input: Request, main: string, origin: string, previous?: Plan): Plan {
  const text = input.prompt ?? ''
  const mode = input.mode ?? (text ? reminderText(text) ? 'reminder'
    : /仅在|有异常|有变化|才提醒|监测|监控/u.test(text) ? 'monitor'
      : /汇总|总结|报告|日报|周报|简报/u.test(text) ? 'report' : 'work' : previous?.mode ?? 'work')
  const format = input.format ?? (/Excel|xlsx/iu.test(text) ? 'xlsx' : /Word|docx/iu.test(text) ? 'docx'
    : /(?:生成|输出|保存).*(?:Markdown|\.md).*文件/iu.test(text) ? 'md' : previous?.format ?? 'text')
  const scope = input.scope ?? previous?.scope ?? (mode !== 'reminder' && /我的工作|工作日报|今天的?工作|今日工作|工作周报|^(?:生成|整理|写)(?:一份)?日报/u.test(text) ? 'work' : 'independent')
  const reference = (input.reference ?? previous?.reference)?.trim()
  if (['goal', 'task', 'file'].includes(scope) && !reference) throw new Error('请指定目标、工作或资料名称')
  const destination = input.destination ?? previous?.destination ?? 'main'
  return {
    main, origin, mode, format, scope, destination,
    ...(['goal', 'task', 'file'].includes(scope) && reference ? { reference } : {})
  }
}

export class SchedulePlans {
  constructor(private readonly db: DatabaseSync, private readonly store: WorkStore) { }
  get(id: string): Plan | undefined {
    const row = this.db.prepare('SELECT plan FROM athena_schedule_plans WHERE id=?').get(id)
    return row && JSON.parse(String(row.plan))
  }
  save(id: string, plan: Plan) {
    this.db.prepare('INSERT OR REPLACE INTO athena_schedule_plans VALUES (?,?)').run(id, JSON.stringify(plan))
  }
  remove(id: string) {
    this.db.prepare('DELETE FROM athena_schedule_notices WHERE delivery_id IN (SELECT id FROM athena_schedule_runs WHERE schedule_id=?)').run(id)
    this.db.prepare('DELETE FROM athena_schedule_plans WHERE id=?').run(id)
    this.db.prepare('DELETE FROM athena_schedule_runs WHERE schedule_id=?').run(id)
  }
  record(id: string, destination: string | null, result: AthenaScheduleRun) {
    return this.db.prepare('INSERT OR IGNORE INTO athena_schedule_runs VALUES (?,?,?,?)')
      .run(result.id, id, destination, JSON.stringify(result)).changes === 1
  }
  delivery(id: string) {
    const row = this.db.prepare('SELECT destination,result FROM athena_schedule_runs WHERE id=?').get(id)
    if (row) return { destination: row.destination as string | null, result: JSON.parse(String(row.result)) as AthenaScheduleRun }
  }
  delivered(id: string) {
    const run = this.delivery(id)?.result
    if (run?.status === 'pending') this.db.prepare('UPDATE athena_schedule_runs SET result=? WHERE id=?')
      .run(JSON.stringify({ ...run, status: 'delivered' }), id)
  }
  history(id: string): AthenaScheduleRun[] {
    return this.db.prepare('SELECT result FROM athena_schedule_runs WHERE schedule_id=? ORDER BY rowid DESC LIMIT 100')
      .all(id).map(row => JSON.parse(String(row.result)))
  }
  // Resolve exact names once. Never expand a missing or ambiguous reference into all personal work.
  resolve(p: Plan) {
    const ref = p.reference ?? ''
    const tasks = () => this.store.personalTasks(p.main)
    const snapshot = (task: TaskRow) => {
      const execution = this.store.latestExecution(task.task_id)
      const report = execution?.report_json ? JSON.parse(execution.report_json) as AthenaWorkReport : undefined
      return {
        title: task.title, status: task.status, created: task.created_at, updated: task.updated_at,
        result: report?.summary?.slice(0, 600), resultTime: execution?.ended_at,
        progress: task.summary_status === 'current' ? task.summary_text.slice(0, 350) : undefined,
      }
    }
    if (p.scope === 'task') {
      const rows = tasks().filter(row => row.task_id === ref || row.title === ref)
      if (rows.length === 1) return { id: rows[0]!.task_id, name: rows[0]!.title, data: snapshot(rows[0]!) }
    } else if (p.scope === 'goal') {
      const rows = this.db.prepare('SELECT goal_id,title,status,expected_outcome FROM goals WHERE goal_id=? OR title=?').all(ref, ref)
      if (rows.length === 1) return {
        id: String(rows[0]!.goal_id), name: String(rows[0]!.title), data: {
          goal: rows[0],
          tasks: tasks().filter(t => t.goal_id === rows[0]!.goal_id).map(snapshot)
        }
      }
    } else if (p.scope === 'file') {
      const rows = this.db.prepare('SELECT file_id,current_version_id,name FROM library_files WHERE file_id=? OR name=?').all(ref, ref)
      if (rows.length === 1) return { id: String(rows[0]!.file_id), name: String(rows[0]!.name), version: String(rows[0]!.current_version_id) }
    } else if (p.scope === 'work') {
      return {
        data: tasks().sort((a, b) => b.updated_at.localeCompare(a.updated_at)).slice(0, 100)
          .map(snapshot)
      }
    } else return {}
    throw new Error('未找到唯一匹配的资料、目标或工作，请核对名称')
  }
}
