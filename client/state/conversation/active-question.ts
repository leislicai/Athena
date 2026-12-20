import type { SessionEventLikeEntry } from '@athena/platform/api-session-controller/client'
import { singleQuestion, questionKey, type SingleChoice } from '../../../contracts/clarification.ts'
import type { ConversationState } from './contracts.ts'
import type { PendingQuestion } from '../questions.ts'

type Question = Pick<PendingQuestion,'session'|'id'|'callId'|'title'|'options'>
type Window = Pick<ConversationState,'sessionId'|'activeTurnSeq'|'phase'|'running'|'messages'|'activeQuestion'>

/** Project only the current, unresolved direct ask. The legacy blocking request
 * lacks a call ID, so neither a session nor a question ID can identify it alone. */
export function activeQuestionOf(session:string,entries:readonly SessionEventLikeEntry[]) {
  const index=entries.findLastIndex(e=>e.type==='event' && (e.event.type==='turn/start' || e.event.type==='turn/end'))
  const start=entries[index]
  if (!session || start?.type!=='event' || start.event.type!=='turn/start') return
  const turnSeq=start.event.seq
  const calls=new Set<string>()
  let input:{id:string;requestId:string}|undefined
  let current:{callId:string;seq:number;choice:SingleChoice}|undefined
  for(let i=index+1;i<entries.length;i++){
    const entry=entries[i]!
    if (entry.type!=='event') continue
    const {event}=entry
    if(event.type==='user/message' && event.data.source.kind==='user'){
      const source=event.data.source
      if(input || current || !('rpcId' in source) || !source.rpcId) return
      input={id:String(event.seq),requestId:String(source.rpcId)}
    } else if(event.type==='tool/call'){
      const {name,callId}=event.data
      if(!callId || calls.has(callId)) return
      calls.add(callId)
      if(name!=='ask_user_question') continue
      if(!input || current) return
      const choice=singleQuestion(event.data.arguments)
      if(!choice || choice.id.startsWith('athena-work-')) return
      current={callId,seq:event.seq,choice}
    } else if(event.type==='tool/result' && event.data.message.toolCallId===current?.callId) {
      current=undefined
    } else if(current && (event.type==='step/end' || event.type==='step/start')) return
  }
  if(input && current) return {session,turnSeq,...input,...current}
}

export function reviewQuestion(state:Window,item:Question) {
  const active=state.activeQuestion
  if (!active || !state.running || state.phase!=='subscribed' || state.activeTurnSeq!==active.turnSeq ||
    state.sessionId!==active.session || item.session!==active.session ||
    (item.callId!==undefined && item.callId!==active.callId)) return
  const {choice}=active
  if (choice.id!==item.id || choice.question!==item.title.trim() || choice.labels.size!==item.options.length) return
  const labels=[...choice.labels]
  if(item.options.some(({label,description},i)=>labels[i]!==questionKey(label) ||
    (choice.descriptions.get(labels[i]!)??'')!==(description?.trim()??''))) return

  // A filtered topic may not own this input. Never fall back to the latest visible message.
  const rows=state.messages.filter(m=>m.turnSeq===active.turnSeq)
  const users=rows.filter(m=>m.role==='user')
  const prompt=users[0]
  if (users.length!==1 || !prompt || prompt.id!==active.id || prompt.requestId!==active.requestId) return
  const answers=rows.filter(m=>m.role==='tool' && m.decision && Number(m.id)>Number(prompt.id) && Number(m.id)<active.seq)
  const key=JSON.stringify([active.session,active.turnSeq,prompt.id,active.requestId,active.seq,active.callId])
  return {key,prompt,answers}
}
