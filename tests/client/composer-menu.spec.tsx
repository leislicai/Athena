// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import { useState } from 'react'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { Composer, type ComposerProps } from '../../client/conversation/composer.tsx'
import { zh } from '../../client/locales.ts'

afterEach(()=>{cleanup();vi.unstubAllGlobals()})
const general={assistantId:'gen',origin:'default',name:'通用助手',category:'general',state:'active',headVersionId:'g2',headVersion:2,createdAt:'',updatedAt:''} as const
const all=[general,{...general,assistantId:'mine',origin:'personal',name:'我的日常整理'},{...general,assistantId:'design',headVersionId:'d1',name:'设计师',category:'prototype-design'},
  {...general,name:'隐藏',assistantId:'disabled',state:'disabled'}] as const
function setup() {
  const send=vi.fn(async()=>true)
  const onAttach=vi.fn(), onAddResources=vi.fn()
  const library={
    catalog:vi.fn(async()=>({items:[{fileId:'f',name:'纪要.md',kind:'text',currentVersionId:'original',currentVersionNumber:3}]})),
    importChatFile:vi.fn(async()=>({fileName:'目录.pdf',ref:{fileId:'local',versionId:'v1',purpose:'conversation-message'},versionNumber:1})),
  }
  function Pane({compact=false,running=false,assistantTaskId=null}:{compact?:boolean;running?:boolean;assistantTaskId?:string|null}={}) {
    const [draft,setDraft]=useState('')
    const [choice,pick]=useState<ComposerProps['assistantChoice']>(null)
    return <Composer assistantTaskId={assistantTaskId} t={key=>zh[key]} conversation={{send,setDraft,stop:vi.fn()}} focusTick={0} compact={compact}
      state={{phase:'subscribed',sessionId:'s',running,activity:null,sending:false,draft,error:null,streaming:[],messages:[],modelSelection:null,modelError:false}}
      assistants={all} assistantChoice={choice} onAssistantChoice={pick} onAttach={onAttach}
      library={library as unknown as ComposerProps['library'] & {}} onAddResources={onAddResources}/>
  }
  return {Pane,send,library,onAttach,onAddResources}
}
it('shows only file actions and attaches a specific version without opening the global library',async()=>{
  const {Pane,onAttach,onAddResources,library}=setup()
  render(<Pane/>)
  const plus=screen.getByRole('button',{name:'添加资料'})
  fireEvent.click(plus)
  expect(screen.queryByRole('combobox')).toBeNull()
  expect(screen.queryByText('通用助手')).toBeNull()
  fireEvent.click(await screen.findByText('纪要.md'))
  expect(onAttach).toHaveBeenCalledWith(expect.objectContaining({ref:{fileId:'f',versionId:'original',purpose:'conversation-message'}}))
  fireEvent.click(plus)
  fireEvent.click(screen.getByText('从资料库选择'))
  expect(onAddResources).toHaveBeenCalledOnce()
  expect(library.importChatFile).not.toHaveBeenCalled()
})
it('uses the desktop picker for a compact draft, leaves cancellation alone and imports one file',async()=>{
  const {Pane,onAttach,library}=setup()
  const pick=vi.fn().mockResolvedValueOnce(null).mockResolvedValueOnce('/tmp/目录.pdf')
  vi.stubGlobal('__DSH_FILE_PICKER__',{pick})
  render(<Pane compact/>)
  const plus=screen.getByRole('button',{name:'添加资料'})
  for(const n of [1,2]){
    fireEvent.click(plus)
    fireEvent.click(screen.getByText('从电脑添加文件'))
    await waitFor(()=>expect(plus.hasAttribute('disabled')).toBe(false))
    expect(pick).toHaveBeenCalledTimes(n)
    expect(onAttach).toHaveBeenCalledTimes(n-1)
  }
  expect(library.importChatFile).toHaveBeenCalledWith('/tmp/目录.pdf')
})
it('does not capture email or IME Enter, handles arrows and sends only the cleaned prompt once',async()=>{
  const {Pane,send}=setup()
  render(<Pane/>)
  const input=screen.getByRole('textbox')
  fireEvent.change(input,{target:{value:'me@example.com'}})
  expect(screen.queryByRole('listbox')).toBeNull()
  fireEvent.change(input,{target:{value:'做个页面 @'}})
  expect(screen.getAllByRole('option')).toHaveLength(2)
  expect(screen.queryByText('通用助手')).toBeNull()
  expect(screen.getByText('我的日常整理')).toBeTruthy()
  fireEvent.keyDown(input,{key:'Enter',keyCode:229})
  expect(screen.getByRole('listbox')).toBeTruthy()
  fireEvent.keyDown(input,{key:'ArrowDown'})
  fireEvent.keyDown(input,{key:'Enter'})
  expect(screen.getByText('仅本次')).toBeTruthy()
  expect(send).not.toHaveBeenCalled()
  fireEvent.keyDown(input,{key:'Enter'})
  expect(send).toHaveBeenCalledWith('做个页面',[],{assistantId:'design',versionId:'d1'})
  await waitFor(()=>expect(screen.queryByText('仅本次')).toBeNull())
  fireEvent.change(input,{target:{value:'下一条'}})
  fireEvent.keyDown(input,{key:'Enter'})
  expect(send).toHaveBeenLastCalledWith('下一条',[],undefined)
})
it('keeps a filtered @ choice in one pane, supports Escape, and allows removal',()=>{
  const {Pane}=setup()
  render(<><section><Pane/></section><section><Pane compact/></section></>)
  const [left,right]=screen.getAllByRole('textbox')
  fireEvent.change(left!,{target:{value:'@原型'}})
  fireEvent.click(screen.getByRole('option'))
  expect(within(right!.closest('section')!).queryByText('仅本次')).toBeNull()
  fireEvent.change(right!,{target:{value:'@'}})
  fireEvent.keyDown(right!,{key:'Escape'})
  expect(screen.queryByRole('listbox')).toBeNull()
  fireEvent.click(screen.getByRole('button',{name:'取消指定助手'}))
  expect(screen.queryByText('仅本次')).toBeNull()
})
it('does not offer a tool-profile change inside a running execution',()=>{
  const {Pane}=setup()
  render(<Pane running/>)
  fireEvent.change(screen.getByRole('textbox'),{target:{value:'@'}})
  expect(screen.queryByRole('option')).toBeNull()
  expect(screen.getByText(zh['composer.runningAssistant'])).toBeTruthy()
})

it('restores the fixed work chip after a temporary override and can reset only that work',async()=>{
  const {WorkAssistantContext}=await import('../../client/conversation/work-assistant.tsx')
  const {AssistantStore}=await import('../../client/state/assistants.ts')
  const taskId='task-test'
  const saved={taskId,assistantId:'gen',versionId:'g2',selectionRevision:5,appliesTo:'next-execution'}
  const set=vi.fn(async()=>({ok:true,value:{taskId,selectionRevision:6,appliesTo:'next-execution'}}))
  const store=new AssistantStore({taskAssistantSelectionGet:async()=>({ok:true,value:saved}),taskAssistantSelectionSet:set} as never)
  await store.loadTaskSelection(taskId)
  const {Pane}=setup()
  render(<WorkAssistantContext.Provider value={store}><Pane assistantTaskId={taskId}/></WorkAssistantContext.Provider>)
  expect(screen.getByText('本工作')).toBeTruthy()
  const input=screen.getByRole('textbox')
  fireEvent.change(input,{target:{value:'提交草图 @设计'}})
  fireEvent.click(screen.getByRole('option'))
  expect(screen.queryByText('本工作')).toBeNull()
  fireEvent.keyDown(input,{key:'Enter'})
  await screen.findByText('本工作')
  expect(set).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button',{name:'为这项工作恢复自动安排'}))
  await waitFor(()=>expect(set).toHaveBeenCalledWith({taskId,assistantId:null,versionId:null,expectedSelectionRevision:5}))
  await waitFor(()=>expect(screen.queryByText('本工作')).toBeNull())
  store.dispose()
})

it('presents only active assistants in work details, including a reversible automatic setting',async()=>{
  const {AssistantSetting}=await import('../../client/task-drawer/assistant-setting.tsx')
  const choose=vi.fn()
  render(<AssistantSetting t={key=>zh[key]} assistants={all} busy={false} assistantBusy={false}
    assistantSelection={{taskId:'t',selectionRevision:1,assistantId:'gen',versionId:'g2',appliesTo:'next-execution'}}
    onSetAssistantSelection={choose}/>)
  fireEvent.click(screen.getByText('选择助手'))
  expect(screen.queryByText('隐藏')).toBeNull()
  expect(screen.queryByText('通用助手')).toBeNull()
  expect(screen.getByText('Athena')).toBeTruthy()
  expect(screen.queryByRole('button',{name:/^Athena/})).toBeNull()
  fireEvent.click(screen.getByRole('button',{name:'由 Athena 安排'}))
  expect(choose).toHaveBeenCalledWith(null)
  fireEvent.click(screen.getByText('选择助手'))
  fireEvent.click(screen.getByRole('button',{name:/设计师/}))
  expect(choose).toHaveBeenLastCalledWith({assistantId:'design',versionId:'d1'})
})
