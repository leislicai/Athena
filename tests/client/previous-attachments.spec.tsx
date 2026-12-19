// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor, within } from '@testing-library/react'
import { useState } from 'react'
import type { LibraryDraftResource } from '../../client/state/library.ts'
import { zh, en } from '../../client/locales.ts'
import { renderChatComposer } from '../../client/conversation/chat-composer.tsx'
import { QuestionsContext } from '../../client/conversation/question-panel.tsx'
import { QuestionQueue } from '../../client/state/questions.ts'
import type { AthenaResourceLinkValue } from '@athena/contracts'
import { completeSubmission, previousAttachments, useMessageResources } from '../../client/conversation/use-message-resources.ts'

afterEach(cleanup)

const submitted = {fileId:'file',versionId:'v1',purpose:'conversation-message',sourceExtractionId:'read-1',
  blockIds:['a','b'],location:{kind:'docx-paragraph' as const,paragraph:5},excerpt:'first\nsecond',excerptSha256:'digest'}
const link:AthenaResourceLinkValue={...submitted,linkId:'original',fileName:'read.docx',versionNumber:1,
  targetKind:'message',targetId:'first:3',submittedRequestId:'ask',createdAt:'then'}
const user={id:'3',role:'user' as const,text:'use this',requestId:'ask'}
const assistant={id:'4',role:'assistant' as const,text:'what next?'}
const view={sessionId:'first',messages:[user,assistant]}

it('restores a complete verified submission in its original order or offers no bulk action',()=>{
  const one={...link,submission:{index:0,count:2}}
  const two={...link,fileId:'b',linkId:'second',versionId:'bv1',submission:{index:1,count:2}}
  const read=(...items:AthenaResourceLinkValue[])=>completeSubmission('first',user,items)
  expect(read(two,one)?.map(x=>x.ref)).toEqual([submitted,{...submitted,fileId:'b',versionId:'bv1'}])
  expect(previousAttachments(view,{'3':[two,one]})).toEqual(read(one,two))
  expect(read(two,one,{...link,linkId:'later',submittedRequestId:'wrong'})).toHaveLength(2)
  expect(read()).toBeUndefined()
  expect(read(link)).toBeUndefined()
  expect(read(one)).toBeUndefined()
  for(const change of [{targetId:'another:3'},{submittedRequestId:'wrong'},{purpose:'task'},{fileId:one.fileId},
    {submission:{index:0,count:2}},{submission:{index:1,count:1}},{submission:{index:1.5,count:2}}])
    expect(read(one,{...two,...change})).toBeUndefined()
  expect(completeSubmission(null,user,[one,two])).toBeUndefined()
})

it('keeps the original selection and no mutable link fields, without looking past a newer plain message',()=>{
  const draft=previousAttachments(view,{'3':[link]})
  expect(draft).toEqual([{fileName:link.fileName,versionNumber:1,ref:submitted}])
  expect(draft[0]!.ref.blockIds).not.toBe(link.blockIds)
  for(const changed of [{targetId:'second:3'},{targetKind:'task' as const},{submittedRequestId:'not-this'},
    {purpose:'task-input'},{targetId:'first:7'}]) {
    expect(previousAttachments(view,{'3':[{...link,...changed}]})).toEqual([])
  }
  const {submittedRequestId:_, ...manual} = link
  expect(previousAttachments(view,{'3':[manual]})).toEqual([])
  for(const later of [{...user,id:'9'}, {...user,id:'sending'}, {...user,id:'03'}, {...user,requestId:'different'}]) {
    expect(previousAttachments({...view,messages:[...view.messages,later]},{'3':[link]})).toEqual([])
  }
  expect(previousAttachments({...view,sessionId:null},{'3':[link]})).toEqual([])
})

it('never flashes a link from a different session and drops late or failed responses',async()=>{
  type Page=Readonly<Record<string,readonly AthenaResourceLinkValue[]>>
  const late=Promise.withResolvers<Page>()
  const next=Promise.withResolvers<Page>()
  const lookup=vi.fn().mockResolvedValueOnce({'3':[link]}).mockReturnValueOnce(late.promise)
    .mockReturnValueOnce(next.promise).mockResolvedValueOnce(null)
  const library={messageResourcesBatch:lookup}
  const {result,rerender}=renderHook(({sessionId,messages})=>useMessageResources(library,{sessionId,messages}),{initialProps:view})
  await waitFor(()=>expect(result.current['3']).toEqual([link]))
  expect(lookup).toHaveBeenCalledWith({sessionId:'first',messageSeqs:[3],lastRequestId:'ask'})
  rerender({...view,sessionId:'slow'})
  expect(result.current).toEqual({})
  rerender({...view,sessionId:'current'})
  expect(result.current).toEqual({})
  const visible={...link,targetId:'current:3'}
  await act(async()=>{next.resolve({'3':[visible]})})
  await act(async()=>{late.resolve({'3':[{...link,targetId:'slow:3'}]})})
  expect(result.current['3']).toEqual([visible])
  rerender({messages:[...view.messages],sessionId:'current'})
  await waitFor(()=>expect(result.current).toEqual({}))
})

function composer() {
  const send=vi.fn(async()=>true)
  const stop=vi.fn(async()=>true)
  const catalog=vi.fn(async()=>({items:[
    {fileId:'file',name:'read.docx',supported:true,currentVersionId:'v2',currentVersionNumber:2},
    {fileId:'other',name:'other.txt',kind:'text',currentVersionId:'x',currentVersionNumber:1},
  ]}))
  const queue=new QuestionQueue()
  type Inputs=Parameters<typeof renderChatComposer>[0]
  function Pane({links=[link],blocked=false,running=false,sending=false,initial=[],english=false,topicId=null}:{
    topicId?:string|null
    links?:AthenaResourceLinkValue[];blocked?:boolean;running?:boolean;sending?:boolean;initial?:LibraryDraftResource[];english?:boolean
  }) {
    const [draft,setDraft]=useState('the second choice')
    const [draftFiles,setDraftFiles]=useState<readonly LibraryDraftResource[]>(initial)
    const props={t:(key:keyof typeof zh)=>(english?en:zh)[key],state:{...view,phase:'subscribed',draft,running,sending},
      conversation:{send,stop,setDraft,getSnapshot:()=>({...view,draft})},topicId,focusTick:0,blocked,draftFiles,setDraftFiles,setDraft,
      notice:null,memoryState:{},libraryState:{},library:{catalog,getSnapshot:()=>({draftResources:draftFiles})},messageResources:{'3':links},
      onAssistantChoice:vi.fn(),assistants:[],assistantChoice:null,openPicker:vi.fn()} as unknown as Inputs
    return <QuestionsContext.Provider value={queue}>{renderChatComposer(props)}</QuestionsContext.Provider>
  }
  return {Pane,send,stop,queue,catalog}
}

it('hides unrelated questions in legacy filtered topics and keeps full chats available before turn projection',async()=>{
  const {Pane,queue,stop}=composer()
  queue.add({session:view.sessionId,title:'客户是谁',options:[],submit:vi.fn()})
  const {rerender}=render(<Pane topicId="legacy" blocked/>)
  expect(screen.queryByRole('form')).toBeNull()
  expect(screen.getByRole('textbox')).toHaveProperty('value','the second choice')
  rerender(<Pane topicId="legacy" running/>)
  expect(screen.getByRole('form',{name:'客户是谁'})).toBeTruthy()
  rerender(<Pane topicId="side:x"/>)
  expect(screen.getByRole('form',{name:'客户是谁'})).toBeTruthy()
  rerender(<Pane/>)
  await act(async()=>{fireEvent.click(screen.getByRole('button',{name:zh['question.stop']}))})
  expect(stop).toHaveBeenCalledExactlyOnceWith(view.sessionId)
})

it('adds only on demand, permits removal and never lets the current file pointer shadow a citation', async()=>{
  const {Pane,send,catalog}=composer()
  render(<Pane/>)
  const input=screen.getByRole('textbox')
  const select=screen.getByRole('button',{name:/沿用上条资料.*read.docx.*v1 · 选段/})
  expect(catalog).not.toHaveBeenCalled()
  fireEvent.click(select)
  expect(document.activeElement).toBe(input)
  expect(input).toHaveProperty('value','the second choice')
  expect(send).not.toHaveBeenCalled()
  expect(screen.queryByRole('button',{name:/沿用上条资料/})).toBeNull()
  fireEvent.click(screen.getByRole('button',{name:'移除: read.docx'}))
  fireEvent.click(screen.getByRole('button',{name:'添加资料'}))
  await screen.findByText('other.txt')
  const group=screen.getByRole('group',{name:'上条消息的资料'})
  expect(within(group).getByRole('button',{name:/read.docx.*选段/})).toBeTruthy()
  expect(screen.getAllByRole('button',{name:/read.docx/})).toHaveLength(2)
  fireEvent.keyDown(group,{key:'Escape'})
  fireEvent.keyDown(input,{key:'Enter'})
  await waitFor(()=>expect(send).toHaveBeenCalledWith('the second choice',[],undefined))
})

it('restores the exact original reference, keeps it after rejection and clears it on acceptance', async()=>{
  const {Pane,send}=composer()
  send.mockResolvedValueOnce(false)
  render(<Pane english/>)
  fireEvent.click(screen.getByRole('button',{name:/Reuse attachment.*Excerpt/}))
  const input=screen.getByRole('textbox')
  await act(async()=>{fireEvent.keyDown(input,{key:'Enter'})})
  expect(send).toHaveBeenCalledWith('the second choice',[submitted],undefined)
  expect(input).toHaveProperty('value','the second choice')
  expect(screen.getByRole('button',{name:'Remove: read.docx'})).toBeTruthy()
  fireEvent.keyDown(input,{key:'Enter'})
  await waitFor(()=>expect(input).toHaveProperty('value',''))
  expect(screen.queryByRole('button',{name:'Remove: read.docx'})).toBeNull()
  expect(send).toHaveBeenCalledTimes(2)
})

it('focuses the first file for multiple choices, lets Escape close and adds only the chosen file',async()=>{
  const {Pane,send}=composer()
  const other={...link,fileId:'second',versionId:'v9',versionNumber:9,fileName:'two.docx'}
  render(<Pane links={[link,other]}/>)
  const button=screen.getByRole('button',{name:'从上条的 2 份资料中选择'})
  fireEvent.click(button)
  const group=screen.getByRole('group',{name:'上条消息的资料'})
  expect(document.activeElement).toBe(within(group).getByRole('button',{name:/read.docx/}))
  fireEvent.keyDown(document.activeElement!,{key:'Escape'})
  expect(document.activeElement).toBe(button)
  expect(screen.queryByRole('group')).toBeNull()
  fireEvent.click(button)
  fireEvent.click(screen.getByRole('button',{name:/two.docx/}))
  expect(send).not.toHaveBeenCalled()
  fireEvent.keyDown(screen.getByRole('textbox'),{key:'Enter'})
  await waitFor(()=>expect(send).toHaveBeenCalledWith('the second choice',[{...submitted,fileId:'second',versionId:'v9'}],undefined))
})

it('does not replace a different version in a draft, interfere with an active request or cover a question',async()=>{
  const {Pane,queue}=composer()
  const current={fileName:link.fileName,ref:{fileId:'file',versionId:'v2',purpose:submitted.purpose},versionNumber:2}
  const pane=render(<Pane initial={[current]}/>)
  expect(screen.getByText('v2 · 全文')).toBeTruthy()
  fireEvent.click(screen.getByRole('button',{name:'添加资料'}))
  await screen.findByText('other.txt')
  expect(screen.queryByRole('group')).toBeNull()
  for(const state of [{running:true},{sending:true},{blocked:true}]) {
    pane.rerender(<Pane key={JSON.stringify(state)} {...state}/>)
    expect(screen.queryByRole('button',{name:/沿用上条资料/})).toBeNull()
  }
  act(()=>{queue.add({session:view.sessionId,title:'回答问题',options:[],submit:vi.fn()})})
  pane.rerender(<Pane/>)
  expect(screen.queryByRole('button',{name:/沿用上条资料/})).toBeNull()
  expect(screen.getByText('回答问题')).toBeTruthy()
})
