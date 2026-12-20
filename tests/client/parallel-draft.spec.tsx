// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import { act, cleanup, renderHook } from '@testing-library/react'
import { useAlongside } from '../../client/state/alongside.ts'
import { useSplitView } from '../../client/shell/use-split-view.tsx'
import { useWorkspaceNavigation } from '../../client/shell/use-workspace-navigation.tsx'
import { LabStore } from '../../client/state/lab.ts'
import { LibraryStore } from '../../client/state/library.ts'
import { SharedConversation } from '../../client/state/shared-conversation.ts'
import type { Draft } from '../../client/state/topics.ts'
import { en, zh, type AthenaKey } from '../../client/locales.ts'

afterEach(()=>{cleanup();localStorage.clear();vi.unstubAllGlobals()})
const file={fileName:'hidden-file',versionNumber:3,ref:{fileId:'doc',versionId:'v3',purpose:'conversation-message',excerpt:'private excerpt'}}
const assistant={assistantId:'hidden-assistant',versionId:'v2'}

function setup() {
  const config={compare:true,mode:'smart' as const,compareMode:'native' as const,guide:true,audit:false}
  const lab=new LabStore({get:async()=>({ok:true,value:{...config}}),set:vi.fn()})
  const open=vi.fn(()=>new Promise(()=>{}))
  const send=vi.fn()
  const chat=new SharedConversation({lab,sessions:{} as never,remoteSession:{} as never,
    athena:{currentConversation:open,librarySendWithResources:send} as never})
  const saved=new Map<string|null,Draft>()
  const store={index:null}
  const records={getSnapshot:()=>store,subscribe:()=>()=>{}} as never
  const sideTitles:{id:string;title:string;archived:boolean}[]=[]
  const options={sideBySide:true,view:'conversation',topic:null as string|null,t:(key:AthenaKey)=>zh[key]}
  const split=renderHook(()=>{
    const other=useAlongside({chat,records},saved)
    return {other,...useSplitView({...options,other,sideTitles,workState:store,approvalState:{pending:[]},
      assistantState:{assistants:[]},setOverview:vi.fn(),setSideBySide:vi.fn()} as unknown as Parameters<typeof useSplitView>[0])}
  })
  const current=()=>split.result.current
  const choose=(id:string)=>{act(()=>current().openRight(id));return current().rightId!}
  const start=()=>choose('@new')
  return {current,choose,start,config,lab,chat,options,open,send,sideTitles,saved,rerender:split.rerender}
}

it('lists only unsent drafts from this window and restores the right text, versions, assistant and restriction without any host call',async()=>{
  const {current,start,choose,options,lab,config,open,send,rerender}=setup()
  await act(async()=>lab.load())
  const first=start()
  act(()=>current().other.setAssistant(assistant))
  act(()=>expect(current().other.prepareComparison(first.slice(5),{text:'private text',files:[file]},
    ()=>lab.protectDraft(first.slice(5)))).toBe(true))
  const old=current().other
  const second=start()
  act(()=>current().other.setFiles([file]))
  expect(current().other.assistant).toBeNull()
  expect(current().other.state.draft).toBe('')
  const blank=start()
  const active=start()
  const rows=current().choices
  expect(rows.map(item=>item.id)).toEqual([first,second])
  expect(rows.map(item=>item.title)).toEqual(['旁聊草稿 1 · 资料 1','旁聊草稿 2 · 资料 1'])
  expect(JSON.stringify(rows)).not.toMatch(/private|hidden|v3/)
  expect(rows.map(item=>item.id)).not.toContain(blank)
  expect(rows.map(item=>item.id)).not.toContain(active)
  options.t=key=>en[key]
  rerender()
  expect(current().choices[0]?.title).toBe('Draft 1 · Files 1')
  config.compare=false
  await act(async()=>lab.load())
  choose(first)
  expect(current().other.state).toMatchObject({phase:'draft',sessionId:null,draft:'private text'})
  expect(current().other.files).toEqual([file])
  expect(current().other.assistant).toEqual(assistant)
  expect(await current().other.chat.send('private text')).toBe(false)
  act(()=>{old.setText('late edit');old.setFiles([]);old.setAssistant(null)})
  expect(current().other.state.draft).toBe('private text')
  expect(current().other.files).toEqual([file])
  expect(current().other.assistant).toEqual(assistant)
  choose(second)
  expect(current().other.assistant).toBeNull()
  act(()=>current().other.setFiles([]))
  expect(current().choices.map(item=>item.id)).toEqual([first])
  choose(first)
  act(()=>current().toggleSplit())
  expect(current().other.files).toEqual([file])
  expect(open).not.toHaveBeenCalled()
  expect(send).not.toHaveBeenCalled()
})

it('never reclassifies a hosted, archived, unrelated or removed draft as a local side chat',()=>{
  const {current,saved,rerender,sideTitles,options,start,choose,open}=setup()
  saved.set(null,{text:'main',files:[file]})
  saved.set('legacy',{text:'legacy',files:[file]})
  saved.set('side:unknown',{text:'hosted',files:[file]})
  const first=start()
  act(()=>current().other.setText('first'))
  const last=start()
  act(()=>current().other.setText('last'))
  expect(current().choices.map(item=>item.id)).toEqual([first,last])
  options.topic=first
  rerender()
  expect(current().choices.map(item=>item.id)).toEqual([null,last])
  options.view='work'
  rerender()
  expect(current().choices.map(item=>item.id)).toEqual([null])
  options.view='conversation'
  options.topic=null
  sideTitles.push({id:first,title:'Hosted',archived:true})
  rerender()
  expect(current().choices.map(item=>item.id)).toEqual([last])
  saved.delete(last)
  sideTitles[0]!.archived=false
  rerender()
  expect(current().choices.map(item=>item.title)).toEqual(['Hosted'])
  choose(first)
  expect(open).toHaveBeenCalledExactlyOnceWith({sideChatId:first.slice(5)})
  expect(current().other.state.phase).toBe('connecting')
})

it('reopens a hidden draft locally until the same chat has been opened on the host',()=>{
  const {current,options,start,sideTitles,open,rerender}=setup()
  const id=start()
  options.sideBySide=false
  rerender()
  act(()=>current().toggleSplit())
  expect(current().other.state.phase).toBe('draft')
  act(()=>current().other.setText('keep me'))
  act(()=>current().other.setAssistant(assistant))
  act(()=>current().toggleSplit())
  expect(current().other.assistant).toBe(assistant)
  expect(open).not.toHaveBeenCalled()
  sideTitles.push({id,title:'Full chat',archived:false})
  rerender()
  expect(current().choices.map(item=>item.title)).toEqual(['Full chat'])
  act(()=>current().toggleSplit())
  expect(open).toHaveBeenCalledExactlyOnceWith({sideChatId:id.slice(5)})
  expect(current().other.state).toMatchObject({phase:'connecting',draft:'keep me'})
})

it('does not restore a selection or text from workspace drafts after they are discarded',()=>{
  const {current,saved,start,rerender}=setup()
  start()
  act(()=>current().other.setText('old'))
  act(()=>current().other.setAssistant(assistant))
  start()
  expect(current().choices).toHaveLength(1)
  saved.clear()
  rerender()
  expect(current().choices).toHaveLength(0)
  expect(current().other.state.draft).toBe('')
  expect(current().other.assistant).toBeNull()
})

it('hands the selected draft to full chat once, without putting its contents into topic storage',()=>{
  vi.stubGlobal('matchMedia',()=>({matches:false,addEventListener:vi.fn(),removeEventListener:vi.fn()}))
  const store=(snapshot:object)=>({getSnapshot:()=>snapshot,subscribe:()=>()=>{}})
  const {chat,open,send}=setup()
  const library=new LibraryStore({} as never)
  const main={sessionId:'main',mainSessionId:'main',draft:'original',messages:[],streaming:[],sending:false}
  const conversation={...store(main),selectSideChat:vi.fn(),setDraft:vi.fn()}
  const assistants={...store({assistants:[]}),setRequestChoice:vi.fn()}
  const records=store({drawerTaskId:null,index:null,sideChats:[]})
  const props={conversation,library,assistants,alongside:{chat,records},work:records,goals:store({}),
    shortcut:{chat:store({}),records},approvals:store({pending:[]}),panel:store({mode:'workspace'}),
    memory:store({}),modelConnections:store({}),t:(key:AthenaKey)=>zh[key]}
  const nav=renderHook(()=>useWorkspaceNavigation(props as unknown as Parameters<typeof useWorkspaceNavigation>[0]))
  act(()=>nav.result.current.other.choose('side:local',true))
  act(()=>{
    const right=nav.result.current.other
    right.setAssistant(assistant)
    right.setText('private draft')
    right.setFiles([file])
  })
  act(()=>nav.result.current.chooseTopic('side:local'))
  expect(assistants.setRequestChoice).toHaveBeenCalledExactlyOnceWith(assistant)
  expect(conversation.setDraft).toHaveBeenLastCalledWith('private draft')
  expect(library.getSnapshot().draftResources).toEqual([file])
  expect(nav.result.current.other.localDrafts()).toEqual([])
  expect(JSON.stringify(localStorage)).not.toMatch(/private|hidden|v3/)
  expect(conversation.selectSideChat).toHaveBeenCalledExactlyOnceWith('local')
  expect(open).not.toHaveBeenCalled()
  expect(send).not.toHaveBeenCalled()
  act(()=>nav.result.current.chooseTopic(null))
  expect(assistants.setRequestChoice).toHaveBeenLastCalledWith(null)
  expect(library.getSnapshot().draftResources).toEqual([])
})
