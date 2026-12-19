// Read the live session *inside* the user-question callback, before answering it.
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { dsh } from '../loop-v7/connection.mjs'

const src=join(dsh,'apps/athena-client/src/client/state/conversation')
const {messagesOf}=await import(join(src,'messages.ts'))
const {activeQuestionOf,reviewQuestion}=await import(join(src,'active-question.ts'))

export function waitingReview(request) {
  const {session}=request.agent
  const entries=session.snapshotEvents().map(event=>({type:'event',event}))
  const start=entries.findLast(row=>row.event.type==='turn/start').event
  const state={sessionId:session.id,activeTurnSeq:start.seq,phase:'subscribed',running:true,
    messages:messagesOf(entries),activeQuestion:activeQuestionOf(session.id,entries)}
  const [q]=request.questions
  const item={id:q.id,title:q.question,options:q.options??[],session:session.id,callId:request.wait?.callId}
  const input=reviewQuestion(state,item)
  assert(input,'Expected unique in-flight question and prompt')
  assert.equal(reviewQuestion(state,{...item,title:item.title+' (changed)'}),undefined)
  assert.equal(reviewQuestion(state,{...item,session:'other'}),undefined)
  assert.equal(reviewQuestion({...state,messages:[]},item),undefined)
  assert.equal(reviewQuestion({...state,running:false},item),undefined)
  return input
}
