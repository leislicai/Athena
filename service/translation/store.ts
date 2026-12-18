import { randomUUID } from 'node:crypto'
import { fingerprint } from './collaboration.ts'
import { TranslationLab } from './lab.ts'
import { WorkLedger } from './ledger.ts'
import type { Readback } from './readback.ts'
import { ReviewBook } from './review.ts'
import type { DatabaseSync } from 'node:sqlite'
import type { DeliveryState, IntentFrame } from '../../contracts/translation.ts'

/** Local record of instructions, optional bounded conversation excerpts, and receipts. */
export class TranslationStore {
  private readonly db: DatabaseSync
  readonly lab: TranslationLab
  readonly ledger: WorkLedger
  readonly reviews: ReviewBook
  constructor(db: DatabaseSync) {
    this.db = db
    this.lab = new TranslationLab(db)
    this.reviews = new ReviewBook(db)
    this.ledger = new WorkLedger(db,this)
  }

  noteCheck(execution: string, ok: boolean, summary: string, basis: string, evidence?: Readback): number {
    const row = this.db.prepare('INSERT INTO athena_delivery_checks(execution_id,failures,result) VALUES(?,?,?) '
      + 'ON CONFLICT(execution_id) DO UPDATE SET failures=failures+excluded.failures,result=excluded.result RETURNING failures')
      .get(execution, ok ? 0 : 1, JSON.stringify({ ok, summary, basis, evidence }))
    return Number(row?.failures)
  }

  hasRequiredCheck(execution: string) {
    return !!this.db.prepare('SELECT 1 FROM tr_check_required WHERE execution=?').get(execution)
  }

  requireCheck(execution: string, basis: string) {
    this.db.prepare('INSERT INTO tr_check_required VALUES (?,?) ON CONFLICT(execution) DO UPDATE SET basis=excluded.basis').run(execution,basis)
  }

  checkCurrent(execution: string, currentBasis: () => string): boolean {
    const row = this.db.prepare('SELECT result FROM athena_delivery_checks WHERE execution_id=?').get(execution)
    const required=this.db.prepare('SELECT basis FROM tr_check_required WHERE execution=?').get(execution)
    if (!row) return !required
    const check = JSON.parse(String(row.result))
    return check.ok === true && (!required || required.basis===check.basis) && check.basis === currentBasis()
  }

  /** Transfer only the frame admitted for the actual user turn that created this task. */
  attachTask(session: string, task: string, request: string): void {
    this.ledger.bind(session,task,request)
    const row = this.db.prepare('SELECT request_id,frame FROM athena_intent_revisions WHERE session_id=? AND task_id=? ORDER BY revision DESC LIMIT 1')
      .get(session, '') as { request_id: string; frame: string } | undefined
    if (!row || this.intent(session,task)) return
    if(row.request_id!==request && !this.ledger.state(session,task).turns?.some(t=>t.request===request)) return
    const frame = JSON.parse(row.frame) as IntentFrame
    this.rememberIntent(session, task, request, { ...frame, revision: 1 })
  }

  intent(session: string, task: string | null): IntentFrame | undefined {
    const row = this.db.prepare('SELECT frame FROM athena_intent_revisions WHERE session_id=? AND task_id=? ORDER BY revision DESC LIMIT 1')
      .get(session, task ?? '') as { frame: string } | undefined
    return row ? JSON.parse(row.frame) as IntentFrame : undefined
  }

  currentInstructions(session: string, task: string) {
    const frame = this.intent(session, task)
    const state=this.ledger.state(session,task)
    const entries: { key: string; quote: string; requestId: string; previous?: string }[] = Object.values(frame?.active ?? {}).map(item => {
      const suffix = '/' + item.key
      const replaced = item.replaces?.endsWith(suffix) ? item.replaces.slice(0,-suffix.length) : undefined
      const prior = replaced && this.db.prepare('SELECT frame FROM athena_intent_revisions WHERE session_id=? AND task_id=? AND request_id=?')
        .get(session, task, replaced)
      const previous = prior ? (JSON.parse(String(prior.frame)) as IntentFrame).active[item.key] : undefined
      return { key: item.key, quote: item.quote, requestId: item.requestId,
        ...(previous && previous.id === item.replaces ? {previous:previous.quote} : {}) }
    })
    for (const item of frame?.conditions ?? []) {
      entries.push({ key: item.test === 'review' && item.proposed ? 'proposed' : 'condition',
        quote: item.quote, requestId: item.requestId, ...(item.previous ? { previous: item.previous.quote } : {}) })
    }
    if (state.goals.length>1 || !frame?.active.goal) {
      for (const goal of state.goals) if (!entries.some(row=>row.key==='goal' && row.quote===goal.outcome))
        entries.push({key:'goal',quote:goal.outcome,requestId:goal.source})
    }
    for (const turn of state.turns ?? []) if(!entries.some(r=>r.quote===turn.text)) {
      entries.push({key:'condition',quote:turn.question ? turn.question+' '+turn.text : turn.text,requestId:turn.request})
    }
    for (const item of state.pauses) entries.push({key:'condition',quote:(item.subject || '修改')+'已暂停',requestId:item.source})
    for (const item of state.rules) if (!entries.some(row=>row.quote===item.quote))
      entries.push({key:item.proposed?'proposed':'condition',quote:item.quote,requestId:item.source})
    return entries.sort((a,b) => Number(!!b.previous) - Number(!!a.previous))
  }

  rememberIntent(session: string, task: string | null, request: string, frame: IntentFrame): void {
    const prior = this.intent(session, task)
    if (frame.revision === prior?.revision && JSON.stringify(frame) === JSON.stringify(prior)) return
    if (frame.revision !== (prior?.revision ?? 0) + 1) throw new Error('当前要求已经更新，请重新核对。')
    this.db.prepare('INSERT INTO athena_intent_revisions(session_id,task_id,request_id,revision,frame) VALUES(?,?,?,?,?)')
      .run(session, task ?? '', request, frame.revision, JSON.stringify(frame))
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

  /** Called in the same short transaction as the original receipt and the one-time approval. */
  reserveDispatch(side:string, main:string, request:string, body:string, versions:readonly string[]) {
    if (!this.db.isTransaction) throw new Error('投递登记需要和原操作一起保存。')
    if (!this.reserve(side,main,request)) throw new Error('请核对原操作。')
    const id=randomUUID()
    const digest=fingerprint([side,main,request,body,versions])
    this.db.prepare("INSERT INTO tr_operation VALUES (?,?,?,?,?,'reserved')").run(id,side,request,main,digest)
    return {id,side,main,request,digest}
  }

  beginDispatch(op:{id:string;side:string;main:string;request:string;digest:string}, valid:boolean) {
    const changed=this.db.prepare(`UPDATE tr_operation SET phase=? WHERE id=? AND side=? AND request=?
      AND destination=? AND digest=? AND phase='reserved'`).run(valid?'dispatching':'cancelled',
        op.id,op.side,op.request,op.main,op.digest).changes
    return valid && changed===1
  }

  cancelUnsubmitted(side:string,main:string,request:string) {
    this.db.prepare(`UPDATE tr_operation SET phase='cancelled' WHERE side=? AND destination=? AND request=?
      AND phase='reserved'`).run(side,main,request)
    return this.operation(side,main,request)?.phase==='cancelled'
  }

  dispatched(id:string) {
    this.db.prepare("UPDATE tr_operation SET phase='pending' WHERE id=? AND phase='dispatching'").run(id)
  }

  operation(side:string,main:string,request:string) {
    return this.db.prepare('SELECT phase,digest FROM tr_operation WHERE side=? AND destination=? AND request=?')
      .get(side,main,request) as {phase:string;digest:string}|undefined
  }

  matchesDispatch(side:string,main:string,request:string,body:string,versions:readonly string[]) {
    const op=this.operation(side,main,request)
    return !!op && ['dispatching','pending','unknown','delivered'].includes(op.phase)
      && op.digest===fingerprint([side,main,request,body,versions])
  }

  settle(side: string, main: string, request: string, status: 'delivered' | 'unknown'): void {
    const op=this.operation(side,main,request)
    if (op && (op.phase==='reserved' || op.phase==='cancelled')) return
    if (op) this.db.prepare(`UPDATE tr_operation SET phase=? WHERE side=? AND destination=? AND request=?
      AND phase!='delivered'`).run(status,side,main,request)
    this.db.prepare(`UPDATE athena_summary_receipts SET status=? WHERE session_id=? AND destination_id=? AND request_id=?
      AND status!='delivered'`).run(status, side, main, request)
  }
}
