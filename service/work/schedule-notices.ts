import type { DatabaseSync } from 'node:sqlite'

export interface PendingNotice {
  delivery_id: string
  main_session: string
  source_session: string
  completed: number
  created_at: number
  body: string | null
}

/** Keep only routing data until a scheduler receipt verifies the turn. Never store prompts here. */
export class ScheduleNotices {
  constructor(private readonly db: DatabaseSync) {}

  enqueue(main: string, source: string, id: string, completed: boolean, reminder?: string): void {
    this.db.prepare(`INSERT OR IGNORE INTO athena_schedule_notices
      (delivery_id, main_session, source_session, completed, created_at, body) VALUES (?,?,?,?,?,?)`)
      .run(id, main, source, Number(completed), Date.now(), reminder ?? null)
  }

  pending(): PendingNotice[] {
    return this.db.prepare('SELECT * FROM athena_schedule_notices ORDER BY rowid').all() as unknown as PendingNotice[]
  }

  confirm(row: PendingNotice, titles: string[]): string {
    const names = titles.map(title => '「' + title.trim().replace(/\s+/gu, ' ').replace(/[\\*`_<>[\]~|]/gu, '\\$&') + '」').join('、')
    const body = '定时任务' + names + (row.completed ? '已执行完毕。' : '本次未完成，请检查后重试。')
    this.db.prepare('UPDATE athena_schedule_notices SET body=? WHERE delivery_id=?').run(body, row.delivery_id)
    return body
  }

  remove(id: string): void {
    this.db.prepare('DELETE FROM athena_schedule_notices WHERE delivery_id=?').run(id)
  }
}
