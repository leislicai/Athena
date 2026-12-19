import type { DatabaseSync } from 'node:sqlite'
import { QuestionPreferences, type QuestionStyle } from './preference.ts'
import { createHash } from 'node:crypto'

const modes = ['smart','native','custom'] as const
const features = ['guide','audit','agents'] as const
type Mode = typeof modes[number]
type Features = Record<typeof features[number], boolean>
type Selection = Features & {mode:Mode; compare:boolean}
const smart: Features = {guide:true, audit:false, agents:false}
const native: Features = {guide:false, audit:false, agents:false}
// Open factual questions and guided resumption change the treatment from v6.
const comparisonVersion='agent-loop-v7'
export type LabConfig = Selection & {
  style?:QuestionStyle; count?:number; isolation?:2; legacyGroup?:string
}

function decode(row: {config?:unknown}|undefined):LabConfig|undefined {
  if (typeof row?.config!=='string') return
  const data=JSON.parse(row.config)
  if (!data || !['guide','compare','audit'].every(k=>typeof data[k]==='boolean'))
    throw new Error('无法读取本次实验室设置。')
  if (modes.some(mode=>mode===data.mode)) {
    // Existing comparisons with personalization off never received a style hint.
    // Keep that behavior without copying retired switches to new requests.
    if (data.personalize === false && data.guide) delete data.style
    delete data.personalize
    delete data.continuity
    // Missing flags, old presets and comparisons can never authorize delegation.
    data.agents = data.mode === 'custom' && !data.compare && data.agents === true
    return data
  }
  // Historic transcripts keep their original label and isolation. A former text review
  // must never activate a file check or restart a retired model call.
  const bits=['guide','continuity','parse','audit'].map(k=>Number(!!data[k])).join('')
  const names:Record<string,string>={'0000':'A','1000':'B','1100':'C','1110':'D','1101':'E'}
  return {mode:'custom',guide:data.guide,compare:data.compare,
    audit:false,agents:false,style:data.personalize || !data.compare ? data.style : undefined,
    count:data.count,isolation:data.isolation,legacyGroup:data.delivery?'F':names[bits]??bits}
}

/** A switch in another pane cannot change a running turn or a pinned comparison. */
export class TranslationLab {
  private readonly db: DatabaseSync
  readonly preferences:QuestionPreferences
  constructor(db:DatabaseSync) { this.db=db; this.preferences=new QuestionPreferences(db) }

  view() {
    const {daily, comparison} = this.selections()
    return {...daily, compareMode:comparison.mode, preference:this.preferences.read()}
  }

  willPin(session:string) {
    return !!this.pinned(session) || (this.read().compare && this.emptySide(session))
  }

  private emptySide(session:string) {
    return !!this.db.prepare(
      "SELECT 1 FROM athena_side_chats WHERE session_id=? AND title='' AND NOT EXISTS(SELECT 1 FROM tr_run WHERE session=?)"
    ).get(session,session)
  }

  // Separate storage prevents old comparison flags from changing ordinary conversations on upgrade.
  private selections() {
    const rows = this.db.prepare("SELECT capability_id,enabled FROM athena_capability_state WHERE kind='lab-v4'").all()
    const values = new Map(rows.map(row => [row.capability_id, row.enabled === 1]))
    const current = modes.find(k => values.get('mode:'+k)) ?? 'smart'
    const compare = values.get('compare') ?? false
    const pinnedMode = modes.find(k => values.get('comparison:'+k)) ?? current
    const resolve = (mode:Selection['mode']):Selection => {
      const flags = {...(mode === 'native' ? native : smart)}
      if (mode === 'custom') {
        for (const key of features) flags[key] = values.get('custom:'+key) ?? flags[key]
      }
      return {mode, ...flags, compare}
    }
    return {daily:resolve(current), comparison:resolve(pinnedMode), hasCustom:values.has('custom:guide')}
  }

  read() { return this.selections().daily }

  /** The host wraps selection, first-time seeding and resets in one transaction. */
  set(key:Mode | keyof Features | 'compare' | 'reset', enabled:boolean, scope?:'comparison') {
    const comparison = scope === 'comparison'
    const selectMode = modes.some(mode => mode === key)
    if (typeof key !== 'string' || typeof enabled !== 'boolean') throw new Error('无效的实验室设置。')
    if (scope !== undefined && (!comparison || !selectMode)) throw new Error('无效的对照模式。')
    const {daily, hasCustom} = this.selections()
    if (comparison && !daily.compare) throw new Error('请先开启旁聊对照。')
    const put = this.db.prepare("INSERT INTO athena_capability_state(kind,capability_id,enabled) VALUES('lab-v4',?,?) ON CONFLICT(kind,capability_id) DO UPDATE SET enabled=excluded.enabled")
    const saveCustom = (flags:Features) => {
      for (const name of features) put.run('custom:'+name, Number(flags[name]))
    }
    if (key === 'compare') {
      // Choosing another comparison never switches ongoing everyday conversations.
      if (enabled && !daily.compare) {
        for (const mode of modes) put.run('comparison:'+mode, Number(mode === daily.mode))
      }
      put.run('compare', Number(enabled))
    } else if (enabled && selectMode) {
      if (key === 'custom' && !hasCustom) saveCustom(daily)
      for (const mode of modes) put.run((comparison ? 'comparison:' : 'mode:')+mode, Number(key === mode))
    } else if (daily.mode === 'custom' && key === 'reset' && enabled) {
      saveCustom(smart)
    } else if (daily.mode === 'custom' && features.some(name => key === name)) {
      put.run('custom:'+key, Number(enabled))
    } else {
      throw new Error('预置模式不可修改，或实验室选项无效。')
    }
    return this.read()
  }

  private ordinary(selected=this.read()):LabConfig {
    const style=selected.guide ? this.preferences.read().effective : 'balanced'
    return {...selected, compare:false, style}
  }

  describe(config:string) {
    const snapshot=decode({config})!
    const details=snapshot.isolation===2
      ? {labCount:snapshot.count??0,...(snapshot.guide && snapshot.style ? {labStyle:snapshot.style} : {})} : {labLegacy:true}
    return {labGroup:snapshot.legacyGroup ?? snapshot.mode,...details}
  }

  pinned(session:string) {
    return decode(this.db.prepare('SELECT config FROM tr_experiment WHERE session=?').get(session))
  }

  get(session:string,request?:string) {
    const row=request ? this.db.prepare('SELECT config FROM tr_run WHERE session=? AND request=?').get(session,request) : undefined
    return decode(row) ?? this.pinned(session) ?? this.ordinary()
  }

  /** Never fall back to today's switches when the original request cannot be found. */
  canDelegate(session:string, request:string):boolean {
    const row = this.db.prepare(`SELECT config FROM tr_run r WHERE session=? AND request=?
      AND NOT EXISTS (SELECT 1 FROM tr_experiment WHERE session=r.session)
      AND NOT EXISTS (SELECT 1 FROM tr_agent_batch WHERE session=r.session AND request=r.request)`)
      .get(session,request)
    return decode(row)?.agents === true
  }

  /** Claim before the first asynchronous start. A crash or retry cannot restart a batch. */
  claimDelegation(session:string, request:string):boolean {
    if (!this.canDelegate(session,request)) return false
    return this.db.prepare(`INSERT INTO tr_agent_batch(session,request)
      SELECT source,request FROM tr_input WHERE source=? AND request=? AND origin='chat'
      AND status IN ('applied','unchanged') ON CONFLICT(session,request) DO NOTHING`)
      .run(session,request).changes === 1
  }

  capture(session:string,request:string,text:string,refs:readonly {fileId:string;versionId:string;purpose?:string;excerpt?:string;sourceExtractionId?:string;blockIds?:readonly string[];excerptSha256?:string}[]) {
    const existing=decode(this.db.prepare('SELECT config FROM tr_run WHERE session=? AND request=?').get(session,request))
    if (existing) return existing
    let actual = this.pinned(session)
    if (!actual) {
      const {daily, comparison} = this.selections()
      const first = daily.compare && this.emptySide(session)
      actual = first
        ? {...this.ordinary(comparison), compare:true, agents:false, count:refs.length, isolation:2}
        : this.ordinary(daily)
      if (first) {
        const digest=createHash('sha256').update(JSON.stringify([comparisonVersion,text,refs.map(r=>[r.fileId,r.versionId,r.purpose,r.excerpt,r.sourceExtractionId,r.blockIds,r.excerptSha256])])).digest('hex')
        this.db.prepare('INSERT INTO tr_experiment VALUES(?,?,?,?)').run(session,JSON.stringify(actual),request,digest)
      }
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
}
