import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import type { Collaboration, DeliveryIntent, IntentChange, IntentFrame, WorkInput } from '../../contracts/translation.ts'
import { advanceIntent } from './dialogue.ts'
import { acceptOutput, holds, outputBasis, rememberTurn, advanceWork, fingerprint, importFrame, protection, BLOCK_SEND, BLOCK_WRITE, BLOCK_FILES } from './collaboration.ts'

type Ticket = {
  seq: number; work: string; view: number; received: number; status: string; digest: string
  protection: number; source: string; request: string; origin: WorkInput['origin']; revision: number | null
}
type Work = { id: string; head: number; owner: string; task: string }
export type Prepared = {
  ticket: Ticket; head: number; state: Collaboration; fence: number
  owner: string; task: string | null; phase: 'primary' | 'supplement'
}
type Projection = {
  lab: import('./lab.ts').TranslationLab
  intent(owner: string,task: string | null): IntentFrame | undefined
  rememberIntent(owner: string,task: string | null,request: string,frame: IntentFrame): void
}

export const parseBudget = (elapsed: number) => Number.isFinite(elapsed) ?
  Math.max(0,Math.min(5500,6500-Math.ceil(elapsed))) : 0

/** Transaction ownership belongs to WorkStore. Only local, synchronous operations here. */
export class WorkLedger {
  private readonly db: DatabaseSync
  private readonly legacy: Projection
  constructor(db: DatabaseSync, legacy: Projection) { this.db=db; this.legacy=legacy }

  private find(owner: string, task: string | null): Work | undefined {
    return this.db.prepare('SELECT * FROM tr_work WHERE owner=? AND task=?').get(owner,task ?? '') as Work | undefined
  }
  private at(work: string, revision: number): Collaboration {
    const row = this.db.prepare('SELECT snapshot FROM tr_revision WHERE work=? AND revision=?').get(work,revision)
    if (!row) throw new Error('当前工作缺少对应的要求记录，暂不能继续修改。')
    return JSON.parse(String(row.snapshot)) as Collaboration
  }
  state(owner: string,task: string | null) {
    const w=this.find(owner,task)
    return w ? this.at(w.id,w.head) : importFrame(this.legacy.intent(owner,task))
  }
  private save(w: Work, state: Collaboration, event: string) {
    const rev=w.head+1
    if (!this.db.prepare('UPDATE tr_work SET head=? WHERE id=? AND head=?').run(rev,w.id,w.head).changes)
      throw new Error('要求已变化，请核对最新工作。')
    this.db.prepare('INSERT INTO tr_revision VALUES (?,?,?,?)').run(w.id,rev,event,JSON.stringify(state))
    return rev
  }
  private ensure(owner: string,task: string | null) {
    const prior=this.find(owner,task)
    if (prior) return prior
    const state=importFrame(this.legacy.intent(owner,task))
    const id=randomUUID()
    this.db.prepare('INSERT INTO tr_work(id,owner,task) VALUES (?,?,?)').run(id,owner,task ?? '')
    this.db.prepare('INSERT INTO tr_revision VALUES (?,0,?,?)').run(id,'legacy',JSON.stringify(state))
    return {id,head:0,owner,task:task??''}
  }
  bind(session: string, task: string, request: string) {
    const w=this.find(session,null)
    if (!w || this.find(session,task)) return
    const row=this.db.prepare("SELECT 1 FROM tr_input WHERE work=? AND source=? AND request=? AND origin='chat' AND status IN ('applied','unchanged','needs_resolution') AND revision=?").get(w.id,session,request,w.head)
    if (!row) return
    this.db.prepare("UPDATE tr_work SET task=? WHERE id=? AND task=''").run(task,w.id)
    // Chat messages already queued for the same provisional work keep their original view and protection.
    this.db.prepare(`UPDATE turn_bindings SET task_id=? WHERE session_id=? AND task_id IS NULL AND user_seq IS NULL
      AND request_id IN (SELECT request FROM tr_input WHERE work=? AND source=? AND origin='chat' AND status='queued')`)
      .run(task, session, w.id, session)
  }

  ticket(input: WorkInput) {
    return this.db.prepare('SELECT * FROM tr_input WHERE source=? AND request=? AND origin=?')
      .get(input.session,input.request,input.origin) as Ticket | undefined
  }
  receive(input: WorkInput, elapsed=0): Ticket {
    const old=this.ticket(input)
    const digest=fingerprint(input.text)
    if (old) {
      if (old.digest!==digest || old.work!==this.find(input.owner,input.task)?.id)
        throw new Error('当前请求与原消息或工作不一致。')
      return old
    }
    const w=this.ensure(input.owner,input.task)
    const received=Date.now()-Math.max(0,Math.min(6500,Math.ceil(elapsed)))
    this.db.prepare('INSERT INTO tr_input(source,request,work,digest,protection,view,received,origin) VALUES(?,?,?,?,?,?,?,?)')
      .run(input.session,input.request,w.id,digest,protection(input.text),w.head,received,input.origin)
    return this.ticket(input)!
  }

  /** Caller must have positive evidence the host never accepted this event. */
  rejectUnsent(ticket: Ticket) {
    this.db.prepare("UPDATE tr_input SET status='rejected' WHERE seq=? AND status='queued'").run(ticket.seq)
  }
  private fence(work: string) {
    return Number(this.db.prepare("SELECT MAX(seq) AS n FROM tr_input WHERE work=? AND status='queued' AND protection<>0").get(work)?.n ?? 0)
  }
  prepare(input: WorkInput, ticket: Ticket): Prepared {
    const w=this.find(input.owner,input.task)
    if (!w || ticket.work!==w.id || ticket.digest!==fingerprint(input.text) || ticket.source!==input.session ||
        ticket.request!==input.request || ticket.origin!==input.origin) throw new Error('准备结果与工作不匹配。')
    return {ticket,head:w.head,state:this.at(w.id,w.head),fence:this.fence(w.id),
      owner:input.owner,task:input.task,phase:input.origin==='detail' && ticket.status!=='queued'?'supplement':'primary'}
  }
  private expired(p: Prepared) {
    const row = this.db.prepare(`SELECT w.head,w.owner,w.task,i.status,i.digest,i.revision
      FROM tr_input i JOIN tr_work w ON w.id=i.work WHERE i.seq=? AND i.work=?`).get(p.ticket.seq,p.ticket.work)
    if (!row || row.owner!==p.owner || row.task!==(p.task ?? '') || row.digest!==p.ticket.digest) return 'binding_lost'
    if (p.phase==='primary' ? row.status!=='queued' : !['applied','unchanged','needs_resolution'].includes(String(row.status)))
      return 'superseded'
    if (row.head!==p.head || (p.phase==='supplement' && row.revision!==p.head) || this.fence(p.ticket.work)!==p.fence)
      return 'basis_changed'
  }
  current(p: Prepared) { return !this.expired(p) }
  claimParse(p: Prepared, budget: number) {
    if (!this.current(p)) return false
    const n=this.db.prepare('INSERT OR IGNORE INTO tr_call(seq,basis,budget,outcome) VALUES(?,?,?,?)')
      .run(p.ticket.seq,p.head,budget,budget>0?'started':'skipped_budget').changes
    return n===1 && budget>0
  }
  settleParse(p: Prepared, elapsed: number, outcome: string, usage?: unknown) {
    this.db.prepare("UPDATE tr_call SET elapsed=?,outcome=?,usage=? WHERE seq=? AND outcome='started'")
      .run(Math.ceil(elapsed),this.current(p)?outcome:'obsolete',usage ? JSON.stringify(usage) : null,p.ticket.seq)
  }
  rememberAnswer(owner:string,task:string|null,request:string,question:string,text:string,callId:string,seq:number) {
    const work=this.find(owner,task)
    if(!work || !this.db.prepare("SELECT 1 FROM tr_input WHERE work=? AND request=? AND status IN ('applied','unchanged','needs_resolution')").get(work.id,request))return
    const state=this.at(work.id,work.head)
    const token=request+'/'+callId
    if (state.turns?.some(t=>t.request===token))return
    rememberTurn(state,{request:token,source:'answer',question:question.slice(0,500),text,seq})
    const revision=this.save(work,state,'answer/'+token)
    // A task started immediately after the answer must inherit this same request.
    // Leave a superseded request on its old revision.
    this.db.prepare("UPDATE tr_input SET revision=? WHERE work=? AND request=? AND origin='chat' AND revision=?")
      .run(revision,work.id,request,work.head)
  }
  admit(input: WorkInput, prepared?: Prepared) {
    const ticket=this.receive(input)
    if (ticket.status!=='queued') return {status:'duplicate' as const}
    const fresh=this.prepare(input,ticket)
    const stale=!!prepared && (prepared.ticket.seq!==ticket.seq || !this.current(prepared))
    if (stale) this.db.prepare("UPDATE tr_call SET outcome='obsolete' WHERE seq=? AND outcome='proposal'").run(ticket.seq)
    const keep=input.origin!=='chat' || this.legacy.lab.get(input.session,input.request).continuity
    const state=advanceWork(fresh.state,input,ticket.seq,keep)
    const previous=this.legacy.intent(input.owner,input.task)
    const intent: IntentChange | undefined=advanceIntent(input,previous)
    const applied={state,intent}
    const changed=intent && !intent.transient && intent.frame.revision!==(previous?.revision ?? 0)
    if (changed) this.legacy.rememberIntent(input.owner,input.task,input.request,intent.frame)
    const update=changed || fingerprint(fresh.state)!==fingerprint(applied.state)
    const revision=update ? this.save(this.find(input.owner,input.task)!,applied.state,'input/'+String(ticket.seq)) : fresh.head
    const status: "needs_resolution"|"applied"|"unchanged"=applied.state.pending.length ? 'needs_resolution' : update ? 'applied' : 'unchanged'
    this.db.prepare("UPDATE tr_input SET status=?,revision=? WHERE seq=? AND status='queued'").run(status,revision,ticket.seq)
    return {status,revision,stale,...applied} as const
  }

  /** Only the current admitted request can publish a new delivery snapshot. Called inside atomic(). */
  commitDelivery(session:string, request:string, owner:string, task:string|null, intent:DeliveryIntent) {
    const work=this.find(owner,task)
    if(!work)return false
    const row=this.db.prepare(`SELECT seq FROM tr_input WHERE source=? AND request=? AND work=? AND origin='chat'
      AND revision=? AND status IN ('applied','unchanged')`).get(session,request,work.id,work.head)
    if(!row || this.fence(work.id))return false
    const state=this.at(work.id,work.head)
    if(state.delivery && fingerprint(intent)===fingerprint(state.delivery))return true
    state.delivery=intent
    const revision=this.save(work,state,'delivery/'+String(row.seq))
    this.db.prepare('UPDATE tr_input SET revision=? WHERE seq=?').run(revision,Number(row.seq))
    return true
  }

  basis(owner:string,task:string|null) {
    const work=this.find(owner,task)
    return work ? JSON.stringify([work.id,work.head,this.fence(work.id)]) : ''
  }
  sources(owner:string,task:string|null,request:string) {
    const work=this.find(owner,task)
    if (!work) return []
    return this.db.prepare(`SELECT source,request,digest FROM tr_input WHERE work=? AND status IN ('applied','needs_resolution','unchanged')
      AND (?<>'' OR request=?) ORDER BY seq`).all(work.id,task??'',request)
  }
  pending(session: string, request: string) {
    return !!this.db.prepare("SELECT 1 FROM tr_input WHERE source=? AND request=? AND origin='chat' AND status='queued'").get(session,request)
  }
  /** Restrictions are read on every dispatch, including when no prepared turn survives a restart. */
  blocked(session: string,owner: string,task: string|null,effect: 'send'|'write'|'files', registration?:unknown): boolean {
    const mask=effect==='send' ? BLOCK_SEND : effect==='files' ? BLOCK_FILES : BLOCK_WRITE
    const fence=this.db.prepare(`SELECT 1 FROM tr_input i JOIN tr_work w ON w.id=i.work
      WHERE i.status='queued' AND (i.protection & ?)<>0 AND (i.source=? OR (w.task=? AND w.owner=?)) LIMIT 1`)
      .get(mask,session,task ?? '',owner)
    if (fence) return true
    const w=this.find(owner,task)
    if (!w) return false
    const state=this.at(w.id,w.head)
    if (effect==='write') {
      // A named, read-only process result may still be registered during a pause on another goal.
      // No exception for a general write, a project mutation, a queued protection or an unknown binding.
      const ref = registration as {source?:string;kind?:string;actionId?:string;actionBasis?:string} | undefined
      if (ref?.kind==='process' && (ref.source===undefined || ref.source==='task') && !state.pauses.some(p=>p.goal==='*')) {
        const a=state.actions.find(a=>a.id===ref.actionId)
        if (a?.kind==='read' && !holds(state,a).length && outputBasis(state,a)===ref.actionBasis) return false
      }
      return !!(state.pauses.length || state.pending.length)
    }
    return effect==='send' && state.pending.length>0
  }
  recordOutput(owner: string, task: string, action: string, basis: string, version: string, prior?: string) {
    const w=this.find(owner,task)
    if (!w) return false
    const state=this.at(w.id,w.head)
    if (!acceptOutput(state,action,basis,version,prior)) return false
    this.save(w,state,'result/'+JSON.stringify([action,basis,version]))
    return true
  }
  removeSession(session:string) {
    this.db.prepare('DELETE FROM tr_work WHERE owner=?').run(session)
    this.db.prepare('DELETE FROM tr_input WHERE source=?').run(session)
  }
}
