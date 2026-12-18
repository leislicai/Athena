import { ReviewBook } from './review.ts'
import type { DatabaseSync } from 'node:sqlite'
import type { DeliveryState, ReportState, IntentFrame } from '../../contracts/translation.ts'

/** Only structured conversational facts, never the full message, document, or credentials. */
export class TranslationStore {
  private readonly db: DatabaseSync
  readonly reviews: ReviewBook
  constructor(db: DatabaseSync) { this.db = db; this.reviews = new ReviewBook(db) }

  noteCheck(execution: string, ok: boolean, summary: string, basis: string): number {
    const row = this.db.prepare('INSERT INTO athena_delivery_checks(execution_id,failures,result) VALUES(?,?,?) '
      + 'ON CONFLICT(execution_id) DO UPDATE SET failures=failures+excluded.failures,result=excluded.result RETURNING failures')
      .get(execution, ok ? 0 : 1, JSON.stringify({ ok, summary, basis }))
    return Number(row?.failures)
  }

  checkCurrent(execution: string, currentBasis: () => string): boolean {
    const row = this.db.prepare('SELECT result FROM athena_delivery_checks WHERE execution_id=?').get(execution)
    if (!row) return true
    const check = JSON.parse(String(row.result))
    return check.ok === true && check.basis === currentBasis()
  }

  /** Transfer only the frame admitted for the actual user turn that created this task. */
  attachTask(session: string, task: string, request: string): void {
    const row = this.db.prepare('SELECT frame FROM athena_intent_revisions WHERE session_id=? AND task_id=? ORDER BY revision DESC LIMIT 1')
      .get(session, '') as { frame: string } | undefined
    if (!row || this.intent(session, task)) return
    const frame = JSON.parse(row.frame) as IntentFrame
    if (!Object.values(frame.active).some(value => value.requestId === request)) return
    this.rememberIntent(session, task, request, { ...frame, revision: 1 })
  }

  intent(session: string, task: string | null): IntentFrame | undefined {
    const row = this.db.prepare('SELECT frame FROM athena_intent_revisions WHERE session_id=? AND task_id=? ORDER BY revision DESC LIMIT 1')
      .get(session, task ?? '') as { frame: string } | undefined
    return row ? JSON.parse(row.frame) as IntentFrame : undefined
  }

  currentInstructions(session: string, task: string) {
    const frame = this.intent(session, task)
    if (!frame) return []
    return Object.values(frame.active).map(item => {
      const suffix = '/' + item.key
      const replaced = item.replaces?.endsWith(suffix) ? item.replaces.slice(0,-suffix.length) : undefined
      const prior = replaced && this.db.prepare('SELECT frame FROM athena_intent_revisions WHERE session_id=? AND task_id=? AND request_id=?')
        .get(session, task, replaced)
      const previous = prior ? (JSON.parse(String(prior.frame)) as IntentFrame).active[item.key] : undefined
      return { key: item.key, quote: item.quote, requestId: item.requestId,
        ...(previous && previous.id === item.replaces ? {previous:previous.quote} : {}) }
    }).sort((a,b) => Number(!!b.previous) - Number(!!a.previous))
  }

  rememberIntent(session: string, task: string | null, request: string, frame: IntentFrame): void {
    const prior = this.intent(session, task)
    if (frame.revision === prior?.revision && JSON.stringify(frame) === JSON.stringify(prior)) return
    if (frame.revision !== (prior?.revision ?? 0) + 1) throw new Error('当前要求已经更新，请重新核对。')
    this.db.prepare('INSERT INTO athena_intent_revisions(session_id,task_id,request_id,revision,frame) VALUES(?,?,?,?,?)')
      .run(session, task ?? '', request, frame.revision, JSON.stringify(frame))
  }

  report(session: string, task: string | null): ReportState | undefined {
    const row = this.db.prepare('SELECT facts FROM athena_report_state WHERE session_id=? AND task_id=? AND active=1')
      .get(session, task ?? '') as { facts: string } | undefined
    return row ? JSON.parse(row.facts) as ReportState : undefined
  }

  suspendOtherTasks(session: string, task: string | null): void {
    this.db.prepare('UPDATE athena_report_state SET active=0 WHERE session_id=? AND task_id<>? AND active=1')
      .run(session, task ?? '')
  }

  record(session: string, task: string | null, request: string, state?: ReportState): void {
    // Switching topics suspends the old question. A stray "yes" cannot reactivate it.
    this.db.prepare('UPDATE athena_report_state SET active=0 WHERE session_id=? AND active=1').run(session)
    if (state) this.db.prepare(`INSERT INTO athena_report_state(session_id,task_id,request_id,facts,active)
      VALUES (?,?,?,?,1) ON CONFLICT(session_id,task_id) DO UPDATE SET
      request_id=excluded.request_id,facts=excluded.facts,active=1`).run(session, task ?? '', request, JSON.stringify(state))
  }

  delivery(side: string, main: string, request: string): DeliveryState | undefined {
    const row = this.db.prepare('SELECT status FROM athena_summary_receipts WHERE session_id=? AND destination_id=? AND request_id=?')
      .get(side, main, request) as { status: DeliveryState } | undefined
    return row?.status
  }

  reserve(side: string, main: string, request: string): boolean {
    return this.db.prepare(`INSERT OR IGNORE INTO athena_summary_receipts(session_id,destination_id,request_id,status)
      VALUES (?,?,?,'pending')`).run(side, main, request).changes === 1
  }

  settle(side: string, main: string, request: string, status: 'delivered' | 'unknown'): void {
    this.db.prepare(`UPDATE athena_summary_receipts SET status=? WHERE session_id=? AND destination_id=? AND request_id=?
      AND status!='delivered'`).run(status, side, main, request)
  }
}
