import { expect, it } from 'vitest'
import { messagesOf } from '../../client/state/conversation/messages.ts'
import { activeQuestionOf, reviewQuestion } from '../../client/state/conversation/active-question.ts'

type Entry=Parameters<typeof messagesOf>[0][number]
const event=(seq:number,type:string,data:object={}):Entry=>({type:'event',event:{seq,type,data,time:seq*10}} as unknown as Entry)
const start=event(1,'turn/start')
const user=(seq:number,rpcId='my-input')=>event(seq,'user/message',{source:{kind:'user',rpcId},content:[{type:'text',text:'我的原始问题'}]})
const item={session:'here',id:'where',title:'哪个会场？',options:[{label:'甲',description:'东门'},{label:'乙'}]}
const ask=(seq:number,callId:string,id='where',name='ask_user_question')=>event(seq,'tool/call',{name,callId,
  arguments:JSON.stringify({questions:[{id,question:item.title,options:item.options}]})})
const result=(seq:number,toolCallId:string,id:string,failed=false)=>event(seq,'tool/result',{message:{toolCallId,isError:failed,
  content:[{type:'text',text:JSON.stringify({answers:[{id,selected:['甲']}]})}]}})
const firstAsk=ask(3,'first','earlier')
const answered=result(4,'first','earlier')
const open=ask(7,'second')
const current=[start,user(2),firstAsk,answered,event(5,'step/end'),event(6,'step/start'),open]
function state(entries:Entry[]=current){
  return {phase:'subscribed' as const,sessionId:'here',activeTurnSeq:1,running:true,
    messages:messagesOf(entries),activeQuestion:activeQuestionOf('here',entries)}
}

it('only identifies a matching unanswered tool call and already accepted decisions in this request',()=>{
  const view=state()
  const context=reviewQuestion(view,item)
  expect(context?.prompt.text).toBe('我的原始问题')
  expect(context?.answers.map(m=>m.decision)).toEqual([{question:item.title,answer:'甲',optionDescription:'东门'}])
  expect(reviewQuestion(view,{...item,callId:'second'})?.prompt.id).toBe('2')
  expect(reviewQuestion(state([start,user(2),firstAsk,result(4,'first','earlier',true),open]),item)?.answers).toEqual([])
  for(const patch of [{id:'earlier'},{session:'there'},{title:'其他问题'},{callId:'first'},
    {options:item.options.toReversed()},{options:[{label:'甲',description:'西门'},{label:'乙'}]}])
    expect(reviewQuestion(view,{...item,...patch})).toBeUndefined()
  for(const patch of [{sessionId:'there'},{running:false},{activeTurnSeq:2},{messages:view.messages.slice(1)},
    {messages:[...view.messages,view.messages[0]!]}])
    expect(reviewQuestion({...view,...patch},item)).toBeUndefined()
})

it('does not guess a source for merged, ended, ambiguous or out-of-window requests',()=>{
  for(const entries of [
    current.slice(1),current.slice(0,-1),[...current,event(8,'turn/end',{reason:{kind:'completed'}})],
    [...current,event(8,'step/end')],[...current,result(8,'second','where')],[...current,ask(8,'third')],
    [...current,event(8,'turn/start')],[...current,user(8,'later')],[start,user(2),user(3,'other'),open],
    [start,user(2),firstAsk,answered,ask(7,'first')],[start,user(2),ask(7,'second','where','other')],
    [start,user(2),ask(7,'second','athena-work-selection')],[start,open],
  ]) expect(reviewQuestion(state(entries),item)).toBeUndefined()
})
