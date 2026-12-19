// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import type { LibraryDraftResource } from '../../client/state/library.ts'
import type { AthenaKey } from '../../client/locales.ts'
import { zh, en } from '../../client/locales.ts'
import { renderTurnRow } from '../../client/conversation/turn-row.tsx'
import { RetryDraft } from '../../client/conversation/retry-draft.tsx'

afterEach(cleanup)
const user = {id:'2',role:'user' as const,turnSeq:1,requestId:'r',text:'按附件发车日期写一条通知。'}
const failed = {id:'9',role:'reply-failed' as const,turnSeq:1,text:'尚未完成'}
const rows = [user,{id:'7',role:'tool' as const,turnSeq:1,text:'hidden',
  decision:{question:'哪天？',answer:'周五',optionDescription:'未经允许的承诺'}},failed]
const link = {fileId:'a',versionId:'1',versionNumber:1,purpose:'conversation-message',fileName:'a.txt',
  targetKind:'message' as const,targetId:'chat:2',linkId:'x',submittedRequestId:'r',createdAt:'then',
  excerpt:'发车',submission:{index:0,count:2}}
const other = {...link,fileId:'b',fileName:'b.txt',versionId:'5',versionNumber:5,linkId:'y',submission:{index:1,count:2}}
const links = {'2':[other,link]}
const two='取回问题和 2 份资料'
const byName=(name:string)=>screen.getByRole<HTMLButtonElement>('button',{name})
function fixture() {
  const query=vi.fn().mockResolvedValue(links)
  const setDraft=vi.fn()
  const send=vi.fn()
  const setDraftFiles=vi.fn()
  const live={sessionId:'chat',draft:'',sending:false,running:false}
  const list:LibraryDraftResource[]=[]
  const library={getSnapshot:()=>({draftResources:list}),messageResourcesBatch:query}
  const companion={getFiles:()=>list}
  function page(config:Record<string,unknown>={},state:object={}) {
    const props={
      t:(key:AthenaKey)=>zh[key],setDraft, setDraftFiles, draftFiles:list, blocked:false,
      state:{...live,messages:rows,...state}, scroll:{current:null}, library, messageResources:links,
      conversation:{getSnapshot:()=>live,send},workState:{messageArtifacts:{}},
      actions:new Map(),cards:{bindings:new Map(),tasks:new Map(),plans:new Map(),results:new Map()},
      finalReplies:new Set(), requestIds:new Map([[1,'r']]),indexedTurns:new Map(), resultsFor:()=>[],reactions:{},
      ...config,
    }
    return renderTurnRow(props as unknown as Parameters<typeof renderTurnRow>[0])
  }
  return {page,query,setDraft,setDraftFiles,live,list,send,companion}
}

it.each([true,false])('restores an ordered draft without resending, quoting decisions or using tool text (companion %s)',async(side)=>{
  const {page,query,setDraft,setDraftFiles,send,companion}=fixture()
  render(page(side?{companion}:{}))
  expect(query).not.toHaveBeenCalled()
  expect(setDraft).not.toHaveBeenCalled()
  await act(async()=>{fireEvent.click(byName(two))})
  expect(query).toHaveBeenCalledExactlyOnceWith({sessionId:'chat',messageSeqs:[2],lastRequestId:'r'})
  expect(setDraft).toHaveBeenCalledExactlyOnceWith(user.text)
  expect(setDraftFiles).toHaveBeenCalledExactlyOnceWith([
    {fileName:'a.txt',versionNumber:1,ref:{fileId:'a',versionId:'1',purpose:'conversation-message',excerpt:'发车'}},
    {fileName:'b.txt',versionNumber:5,ref:{fileId:'b',versionId:'5',purpose:'conversation-message',excerpt:'发车'}},
  ])
  expect(send).not.toHaveBeenCalled()
})

it('leaves the draft alone if the host removes or replaces one attachment, retaining text-only recovery',async()=>{
  for(const changed of [null,{'2':[link]},{'2':[link,{...other,excerpt:'替换'}]}]){
    const {page,query,setDraft,setDraftFiles}=fixture()
    query.mockResolvedValue(changed)
    render(page())
    await act(async()=>{fireEvent.click(byName(two))})
    expect(screen.getByText(zh['messages.recoverChanged'])).toBeTruthy()
    expect(setDraft).not.toHaveBeenCalled()
    expect(setDraftFiles).not.toHaveBeenCalled()
    fireEvent.click(byName('只取回问题'))
    expect(query).toHaveBeenCalledOnce()
    expect(setDraft).toHaveBeenCalledExactlyOnceWith(user.text)
    expect(setDraftFiles).not.toHaveBeenCalled()
    cleanup()
  }
})

it('cancels a late result on newer text, incoming files, a different topic, a changed view or a session switch',async()=>{
  for(const change of ['topic','composer','file','liveDraft','liveFile','session','unmount','page','reply']){
    const {page,query,live,list,setDraft,setDraftFiles}=fixture()
    const late=Promise.withResolvers<typeof links>()
    query.mockReturnValue(late.promise)
    const view=render(page())
    fireEvent.click(byName(two))
    expect(byName('只取回问题').disabled).toBe(true)
    if(change==='topic')view.rerender(page({topicId:'other'}))
    if(change==='composer')view.rerender(page({}, {draft:'new'}))
    if(change==='liveDraft')live.draft='new'
    if(change==='session')live.sessionId='another'
    if(change==='file'||change==='liveFile'){
      list.push({fileName:'b',versionNumber:3,ref:{fileId:'b',versionId:'3',purpose:'conversation-message'}})
      if(change==='file')view.rerender(page())
    }
    if(change==='page')view.rerender(page({messageResources:{}}))
    if(change==='reply')view.rerender(page({}, {messages:[...rows,{...user,id:'20',turnSeq:16}]}))
    if(change==='unmount')view.unmount()
    await act(async()=>{late.resolve(links)})
    if (change==='composer' || change==='file') expect(screen.getByText(zh['messages.recoverCancelled'])).toBeTruthy()
    expect(setDraft,change).not.toHaveBeenCalled()
    expect(setDraftFiles,change).not.toHaveBeenCalled()
    cleanup()
  }
})

it('keeps existing resources, protects draft text and skips incomplete or multi-prompt groups',()=>{
  const {page,query,setDraft,setDraftFiles}=fixture()
  const view=render(page({draftFiles:[{}]}))
  expect(byName(two).disabled).toBe(true)
  expect(screen.getByText(zh['messages.recoverBusy'])).toBeTruthy()
  fireEvent.click(byName('只取回问题'))
  expect(setDraft).toHaveBeenCalledExactlyOnceWith(user.text)
  expect(setDraftFiles).not.toHaveBeenCalled()
  view.rerender(page({},{draft:'未发送'}))
  expect(byName(two).disabled).toBe(true)
  expect(byName('只取回问题').disabled).toBe(true)
  view.rerender(page({messageResources:{'2':[link]}}))
  expect(screen.queryByRole('button',{name:two})).toBeNull()
  expect(byName(zh['messages.editRetry'])).toBeTruthy()
  view.rerender(page({}, {messages:[{...user,id:'1'},...rows]}))
  expect(screen.queryByRole('button',{name:two})).toBeNull()
  expect(query).not.toHaveBeenCalled()
})

it('does not fetch or offer attachments for an unlinked message or a previous failure',()=>{
  const library={messageResourcesBatch:vi.fn()}
  const base={t:(key:AthenaKey)=>en[key],sessionId:'s',disabled:false,hasFiles:false,className:'',library,restore:vi.fn()}
  const view=render(<RetryDraft {...base} messages={[{...user,requestId:''},failed]}/>)
  expect(byName(en['messages.editRetry'])).toBeTruthy()
  view.rerender(<RetryDraft {...base} messages={[user,failed,{...user,id:'22',turnSeq:20}]}/>)
  expect(screen.queryByRole('button')).toBeNull()
  expect(library.messageResourcesBatch).not.toHaveBeenCalled()
})
