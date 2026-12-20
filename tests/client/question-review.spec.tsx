// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import type { ConversationState } from '../../client/state/shared-conversation.ts'
import { activeQuestionOf } from '../../client/state/conversation/active-question.ts'
import { messagesOf } from '../../client/state/conversation/messages.ts'
import { QuestionQueue } from '../../client/state/questions.ts'
import { Composer } from '../../client/conversation/composer.tsx'
import { QuestionsContext } from '../../client/conversation/question-panel.tsx'
import { type AthenaKey, zh, en } from '../../client/locales.ts'

const proto=HTMLDialogElement.prototype
const methods=Object.getOwnPropertyDescriptors(proto)
beforeEach(()=>{
  proto.showModal=function(){this.open=true}
  proto.close=function(){this.open=false}
})
afterEach(()=>{
  cleanup()
  for(const key of ['showModal','close'] as const){
    if(methods[key]) Object.defineProperty(proto,key,methods[key])
    else Reflect.deleteProperty(proto,key)
  }
})
const option=[{label:'甲',description:'周三发车'},{label:'乙'}]
const pending={session:'here',id:'time',title:'具体几点？',options:[]}
const link={fileId:'f',linkId:'r',versionId:'v1',versionNumber:1,fileName:'记录.txt',
  submittedRequestId:'req',targetKind:'message',targetId:'here:3',purpose:'conversation-message'}
const found={3:[link,{...link,targetId:'there:3',fileName:'另一聊天'},
  {...link,submittedRequestId:'other',fileName:'另一请求'}]}
type Entry=Parameters<typeof messagesOf>[0][number]
const event=(seq:number,type:string,data:object={}):Entry=>({type:'event',event:{seq,type,data,time:seq*10}} as unknown as Entry)
const entries=[
  event(1,'turn/start'),event(2,'user/message',{source:{kind:'plugin:athena-work'},content:[{type:'text',text:'无关背景'}]}),
  event(3,'user/message',{source:{kind:'user',rpcId:'req'},content:[{type:'text',text:'写个提醒'}]}),
  event(4,'tool/call',{name:'ask_user_question',callId:'c1',arguments:JSON.stringify({
    questions:[{id:'when',question:'哪一天？',options:option}]})}),
  event(5,'tool/result',{message:{toolCallId:'c1',isError:false,content:[{type:'text',
    text:JSON.stringify({answers:[{id:'when',selected:['甲']}]})}]}}),
  event(6,'tool/call',{name:'ask_user_question',callId:'c2',arguments:JSON.stringify({
    questions:[{id:pending.id,question:pending.title}]})}),
]
function mounted(english=false) {
  const t=(key:AthenaKey)=>(english?en:zh)[key]
  const queue=new QuestionQueue()
  const submit=vi.fn()
  const remove=queue.add({...pending,submit})
  const read=vi.fn().mockResolvedValue(found)
  const original=vi.fn(()=>'周三发车。\n周三上午九点到门口。')
  const library={catalog:vi.fn(),importChatFile:vi.fn(),messageResourcesBatch:read}
  const conversation={send:vi.fn(),stop:vi.fn(),setDraft:vi.fn()}
  const state={phase:'subscribed',running:true,activeTurnSeq:1,sessionId:'here',messages:messagesOf(entries),
    activeQuestion:activeQuestionOf('here',entries),submittedSource:original,draft:'下一条草稿',streaming:[],
    activity:null,error:null,modelSelection:null,sending:false} as ConversationState
  const page=(override:Partial<ConversationState>={})=><QuestionsContext.Provider value={queue}>
    <Composer t={t} state={{...state,...override}} library={library} conversation={conversation}
      assistants={[]} assistantChoice={null} onAssistantChoice={vi.fn()} focusTick={0}/>
  </QuestionsContext.Provider>
  const view=render(page())
  const open=()=>fireEvent.click(screen.getByRole('button',{name:t('question.review')}))
  return {read,original,conversation,submit,queue,remove,t,open,state,rerender:(patch:Partial<ConversationState>)=>view.rerender(page(patch))}
}

it.each([false,true])('reviews submitted sources and earlier answers without touching the response, English %s',async english=>{
  const {read,original,conversation,submit,open,t}=mounted(english)
  const edit=screen.getByRole('textbox')
  fireEvent.change(edit,{target:{value:' 9:\n00 '}})
  expect(read).not.toHaveBeenCalled()
  open()
  const panel=within(screen.getByRole('dialog',{name:t('question.review')}))
  expect(panel.getByText('写个提醒')).toBeTruthy()
  expect(panel.getByText('哪一天？')).toBeTruthy()
  expect(panel.getByText('甲')).toBeTruthy()
  expect(panel.getByText(t('question.explanation'))).toBeTruthy()
  expect(panel.getByText('周三发车')).toBeTruthy()
  const launch=await panel.findByRole('button',{name:/记录\.txt/})
  expect(read).toHaveBeenCalledExactlyOnceWith({sessionId:'here',messageSeqs:[3],lastRequestId:'req'})
  expect(panel.queryByText(/无关背景|另一聊天|另一请求|下一条草稿/)).toBeNull()
  expect(original).not.toHaveBeenCalled()
  fireEvent.click(launch)
  expect(original).toHaveBeenCalledOnce()
  expect(panel.queryByText(t('reply.findSelection'))).toBeNull()
  const find=panel.getByRole('searchbox')
  fireEvent.change(find,{target:{value:'周三'}})
  fireEvent.keyDown(find,{key:'Enter'})
  expect(panel.getByText('2 / 2')).toBeTruthy()
  fireEvent.keyDown(find,{key:'Escape'})
  expect(document.activeElement).toBe(launch)
  fireEvent.click(panel.getByRole('button',{name:t('question.back')}))
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(edit).toHaveProperty('value',' 9:\n00 ')
  expect(submit).not.toHaveBeenCalled()
  expect(conversation.send).not.toHaveBeenCalled()
  expect(conversation.setDraft).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button',{name:t('question.submit')}))
  expect(submit).toHaveBeenCalledExactlyOnceWith({custom:'9:\n00'})
})

it('retries only the submitted source lookup and reads just a selected passage',async()=>{
  const {read,original,open,t,submit}=mounted()
  read.mockRejectedValueOnce(new Error('connection lost'))
    .mockResolvedValueOnce({3:[{...link,excerpt:'仅所选内容'}]})
  open()
  const panel=within(screen.getByRole('dialog'))
  expect((await panel.findByRole('alert')).textContent).toContain(t('reply.linksUnavailable'))
  fireEvent.click(panel.getByRole('button',{name:t('action.retry')}))
  fireEvent.click(await panel.findByRole('button',{name:/记录\.txt/}))
  expect(panel.getByRole('region').textContent).toBe('仅所选内容')
  expect(read).toHaveBeenCalledTimes(2)
  expect(original).not.toHaveBeenCalled()
  expect(submit).not.toHaveBeenCalled()
})

it('closes on a changed turn and discards its delayed read even when the new question repeats the ID',async()=>{
  const {read,open,queue,remove,rerender,t,submit}=mounted()
  const late=Promise.withResolvers<typeof found>()
  read.mockReturnValueOnce(late.promise)
  open()
  expect(screen.getByRole('dialog')).toBeTruthy()
  rerender({activeTurnSeq:8})
  expect(screen.queryByRole('dialog')).toBeNull()
  act(()=>{remove();queue.add({...pending,submit})})
  await act(async()=>{late.resolve(found);await late.promise})
  expect(screen.queryByText(/记录\.txt|已答问题/)).toBeNull()
  expect(screen.queryByRole('button',{name:t('question.review')})).toBeNull()
  expect(submit).not.toHaveBeenCalled()
})
