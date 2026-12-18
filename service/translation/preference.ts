import type { DatabaseSync } from 'node:sqlite'

export type QuestionStyle = 'balanced' | 'more' | 'fewer'
type Mode = 'auto' | QuestionStyle
type Feedback = 'excess' | 'missed' | 'right'
type Update = {
  action: 'set' | 'forget' | 'rate'
  mode?: Mode
  value?: Feedback | 'undo'
  sessionId?: string
  requestId?: string
}

/** Only explicit, revocable ratings on ordinary, admitted turns count. No transcript or answer text. */
export class QuestionPreferences {
  private readonly db:DatabaseSync
  constructor(db:DatabaseSync) { this.db=db }

  read() {
    const mode = (this.db.prepare('SELECT mode FROM tr_preference WHERE id=1').get()?.mode ?? 'auto') as Mode
    const votes = this.db.prepare('SELECT session AS sessionId,request AS requestId,value FROM tr_feedback ORDER BY seq DESC LIMIT 12')
      .all() as unknown as {sessionId:string; requestId:string; value:Feedback}[]
    const delta = votes.reduce((n,v) => n + (v.value==='missed' ? 1 : v.value==='excess' ? -1 : 0),0)
    const effective:QuestionStyle = mode!=='auto' ? mode : delta>=3 ? 'more' : delta<=-3 ? 'fewer' : 'balanced'
    return {mode,effective,votes}
  }

  /** Called within WorkStore.atomic. Changing a rating replaces the old vote for that turn. */
  update(input:Update) {
    if (input.action==='forget') {
      this.db.exec('DELETE FROM tr_feedback; DELETE FROM tr_preference')
      return
    }
    if (input.action==='set' && input.mode && ['auto','balanced','more','fewer'].includes(input.mode)) {
      this.db.prepare('INSERT INTO tr_preference VALUES(1,?) ON CONFLICT(id) DO UPDATE SET mode=excluded.mode').run(input.mode)
      return
    }
    const {sessionId,requestId,value}=input
    if(input.action!=='rate' || !sessionId || !requestId || !value ||
        !['excess','missed','right','undo'].includes(value))throw new Error('无效的提问反馈。')
    const ok=this.db.prepare(`SELECT 1 FROM tr_run r JOIN tr_input i ON i.request=r.request AND i.source=r.session
      WHERE r.session=? AND r.request=? AND i.origin='chat' AND i.status IN ('applied','unchanged','needs_resolution')
      AND json_extract(r.config,'$.compare')=0 AND NOT EXISTS(SELECT 1 FROM tr_experiment WHERE session=r.session)`)
      .get(sessionId,requestId)
    if(!ok)throw new Error('只能对普通聊天中已经接收的请求提供反馈。')
    this.db.prepare('DELETE FROM tr_feedback WHERE session=? AND request=?').run(sessionId,requestId)
    if(value!=='undo')this.db.prepare('INSERT INTO tr_feedback(session,request,value) VALUES(?,?,?)').run(sessionId,requestId,value)
    this.db.exec('DELETE FROM tr_feedback WHERE seq NOT IN (SELECT seq FROM tr_feedback ORDER BY seq DESC LIMIT 12)')
  }
}
