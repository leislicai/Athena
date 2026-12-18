import type { DatabaseSync } from 'node:sqlite'
import { QuestionPreferences, type QuestionStyle } from './preference.ts'
import { createHash } from 'node:crypto'

const modes = ['guide','continuity','parse','audit'] as const
const required = [...modes,'compare'] as const
const switches = [...required,'personalize'] as const
type Flag = typeof switches[number]
export type LabConfig = Record<typeof required[number],boolean> & {personalize?:boolean;delivery?:true;style?:QuestionStyle;count?:number;isolation?:2}
// Normal chat never borrows the last comparison's permissions, model calls or preference.
const daily:Readonly<Record<Flag,boolean>>=Object.freeze({
  guide:true, continuity:true, parse:false, audit:false, compare:false, personalize:false,
})
// Input hashes from the old pre-execution decision flow are not comparable to loop decisions.
const comparisonVersion='agent-loop-v3'
const patterns = { A:'0000', B:'1000', C:'1100', D:'1110', E:'1101', F:'1100' } as const
// F adds a terminal text submission to C. It cannot be combined with a reader or an independent review.
export function isDeliveryGroup(settings?: LabConfig) {
  return !!(settings?.compare && settings.delivery && settings.guide && settings.continuity && !settings.parse && !settings.audit)
}
export function groupOf(settings:LabConfig) {
  if (isDeliveryGroup(settings)) return 'F'
  const bits=modes.map(k=>Number(settings[k])).join('')
  return Object.entries(patterns).find(([,v])=>v===bits)?.[0] ?? bits
}

function decode(row: {config?:unknown}|undefined) {
  if (typeof row?.config!=='string') return
  const data=JSON.parse(row.config) as LabConfig
  if (!required.every(k=>typeof data[k]==='boolean')) throw new Error('无法读取本次对照组设置。')
  return data
}

/** A switch in another pane cannot change a running turn or a pinned comparison. */
export class TranslationLab {
  private readonly db: DatabaseSync
  readonly preferences:QuestionPreferences
  constructor(db:DatabaseSync) { this.db=db; this.preferences=new QuestionPreferences(db) }

  view() { return {...this.read(), preference:this.preferences.read()} }

  willPin(session:string) {
    return !!this.pinned(session) || (this.read().compare && this.emptySide(session))
  }

  private emptySide(session:string) {
    return !!this.db.prepare(
      "SELECT 1 FROM athena_side_chats WHERE session_id=? AND title='' AND NOT EXISTS(SELECT 1 FROM tr_run WHERE session=?)"
    ).get(session,session)
  }

  /** Only edits the NEXT comparison. Old global switches must not silently start one on upgrade. */
  read(): LabConfig {
    const config={...daily}
    const rows=this.db.prepare("SELECT capability_id,enabled FROM athena_capability_state WHERE kind='lab-v3'").all()
    for(const key of switches){
      const row=rows.find(r=>r.capability_id===key)
      if(row)config[key]=row.enabled===1
    }
    return rows.some(row=>row.capability_id==='delivery' && row.enabled===1)
      ? {...config,delivery:true} : config
  }

  /** The caller wraps a preset change in a single database transaction. */
  set(key:Flag|keyof typeof patterns, enabled:boolean) {
    if(typeof key!=='string' || typeof enabled!=='boolean') throw new Error('无效的实验室设置。')
    const put=this.db.prepare("INSERT INTO athena_capability_state(kind,capability_id,enabled) VALUES('lab-v3',?,?) ON CONFLICT(kind,capability_id) DO UPDATE SET enabled=excluded.enabled")
    if(Object.hasOwn(patterns,key) && enabled) {
      const bits=patterns[key as keyof typeof patterns]
      modes.forEach((mode,i)=>put.run(mode,Number(bits[i])))
      put.run('delivery',Number(key==='F'))
      put.run('compare',1)
    } else if(switches.some(k=>k===key)) {
      put.run(key,Number(enabled))
      if(modes.some(mode=>mode===key))this.db.prepare("DELETE FROM athena_capability_state WHERE kind='lab-v3' AND capability_id='delivery'").run()
    }
    else throw new Error('无效的实验室设置。')
    return this.read()
  }

  describe(config:string) {
    const snapshot=decode({config})!
    const details=snapshot.isolation===2
      ? {labCount:snapshot.count??0,labStyle:snapshot.style??'balanced' as const} : {labLegacy:true}
    return {labGroup:groupOf(snapshot),...details}
  }

  pinned(session:string) {
    return decode(this.db.prepare('SELECT config FROM tr_experiment WHERE session=?').get(session))
  }

  get(session:string,request?:string) {
    const row=request ? this.db.prepare('SELECT config FROM tr_run WHERE session=? AND request=?').get(session,request) : undefined
    return decode(row) ?? this.pinned(session) ?? {...daily,style:this.preferences.read().effective}
  }

  capture(session:string,request:string,text:string,refs:readonly {fileId:string;versionId:string;purpose?:string;excerpt?:string;sourceExtractionId?:string;blockIds?:readonly string[];excerptSha256?:string}[]) {
    const existing=decode(this.db.prepare('SELECT config FROM tr_run WHERE session=? AND request=?').get(session,request))
    if (existing) return existing
    const pinned=this.pinned(session)
    const selected=pinned ?? this.read()
    const first=!pinned && selected.compare && this.emptySide(session)
    const compare=first || !!pinned
    const config:LabConfig=compare ? selected : daily
    const style=pinned ? pinned.style??'balanced'
      : compare && (!config.personalize || !config.guide) ? 'balanced' : this.preferences.read().effective
    const actual:LabConfig={...config,compare,style,...(first?{count:refs.length,isolation:2 as const}:{})}
    if (first) {
      const digest=createHash('sha256').update(JSON.stringify([comparisonVersion,text,refs.map(r=>[r.fileId,r.versionId,r.purpose,r.excerpt,r.sourceExtractionId,r.blockIds,r.excerptSha256])])).digest('hex')
      this.db.prepare('INSERT INTO tr_experiment VALUES(?,?,?,?)').run(session,JSON.stringify(actual),request,digest)
    }
    this.db.prepare('INSERT INTO tr_run(session,request,config) VALUES(?,?,?)').run(session,request,JSON.stringify(actual))
    return actual
  }

  /** Seal the first input with the material actually supplied and the effective route.
   * Exclude the treatment, session IDs and receipt IDs, which intentionally differ by arm. */
  seal(session:string,request:string,text:string,material:string,refs:readonly unknown[],route:readonly unknown[]) {
    const first=this.db.prepare('SELECT config FROM tr_experiment WHERE session=? AND first_request=?').get(session,request)
    const config=decode(first)
    if(config?.isolation!==2)return
    if(refs.length!==config.count || (refs.length>0 && !material.trim()))
      throw new Error('本次对照未完整读取所选材料，请重新选择资料。')
    const hash=createHash('sha256').update(JSON.stringify([comparisonVersion,text,refs,material,route])).digest('hex')
    this.db.prepare('UPDATE tr_experiment SET input_digest=? WHERE session=? AND first_request=?').run(hash,session,request)
  }

  discard(session:string,request:string) {
    this.db.prepare('DELETE FROM tr_run WHERE session=? AND request=?').run(session,request)
    this.db.prepare('DELETE FROM tr_experiment WHERE session=? AND first_request=? AND NOT EXISTS(SELECT 1 FROM tr_run WHERE session=?)').run(session,request,session)
  }

  clear(session:string) {
    this.db.prepare('DELETE FROM tr_feedback WHERE session=?').run(session)
    this.db.prepare('DELETE FROM tr_run WHERE session=?').run(session)
    this.db.prepare('DELETE FROM tr_experiment WHERE session=?').run(session)
  }

  record(session:string,request:string,phase:'reader'|'reviewer',outcome:string) {
    const sql=phase==='reader'?'UPDATE tr_run SET reader=? WHERE session=? AND request=?':'UPDATE tr_run SET reviewer=? WHERE session=? AND request=?'
    this.db.prepare(sql).run(outcome,session,request)
  }
}
