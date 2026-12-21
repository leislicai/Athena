// @vitest-environment jsdom
import { useRef, useState, useSyncExternalStore } from 'react'
import { afterEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { zh, type AthenaKey } from '../../client/locales.ts'
import { WorkStore, type WorkRemoteFace } from '../../client/state/work.ts'
import { LibraryStore, type LibraryRemoteFace } from '../../client/state/library.ts'
import { type LibraryViewMode } from '../../client/library/page.tsx'
import { useLibraryNavigation } from '../../client/shell/use-library-navigation.tsx'
import { renderWorkspaceContent } from '../../client/shell/workspace-content.tsx'
import type { AthenaResourceLinkValue } from '@athena/contracts'

afterEach(()=>{cleanup();vi.unstubAllGlobals()})
const t = (key: AthenaKey) => zh[key]
const ok = <T,>(value:T) => ({ok:true,value})
const tasks = Array.from({length:7},(_,i)=>({taskId:'task'+i,title:'工作 '+i,status:'confirmed'}))
const artifact = {taskId:'task0',artifactId:'a',fileId:'f',versionId:'v',versionNumber:2,kind:'deliverable',
  name:'结果.md',mimeType:'text/markdown',createdAt:'2026-12-17T02:00:00Z',description:'',executionId:'ex'}
function setup(rows:unknown[]=tasks, artifacts:unknown[]=[artifact], folderRemote:Partial<LibraryRemoteFace>={}) {
  const taskQuery=vi.fn(async()=>ok({items:rows}))
  const taskArtifactsList=vi.fn(async({taskId})=>ok({items:taskId==='task0'?artifacts:[]}))
  const libraryLinksList=vi.fn(async({targetId})=>ok({items:[{linkId:'link',fileName:'输入-'+targetId+'.md',
    fileId:'input',versionId:'v1',versionNumber:1,purpose:'source'}]}))
  const work=new WorkStore({taskQuery,taskArtifactsList} as unknown as WorkRemoteFace)
  const library=new LibraryStore({libraryList:async()=>ok({items:[]}),libraryLinksList,...folderRemote} as unknown as LibraryRemoteFace)
  const goalState={linkedTasks:[],goals:[{goalId:'g',title:'年度计划'}],selectedGoalId:'g'}
  const goals={refresh:vi.fn(),selectGoal:vi.fn()}
  function Workspace(){
    const workState=useSyncExternalStore(work.subscribe,work.getSnapshot)
    const libraryState=useSyncExternalStore(library.subscribe,library.getSnapshot)
    const [libraryMode,setLibraryMode]=useState<LibraryViewMode>('all')
    const [libraryRelationId,setLibraryRelationId]=useState<string>()
    const [libraryLinkedFiles,setLibraryLinkedFiles]=useState<readonly AthenaResourceLinkValue[]>([])
    const [libraryLinksCursor,setLibraryLinksCursor]=useState<string>()
    const libraryRelationRequestId=useRef(0)
    const props={work,library,t,setDirectoryPickerError:vi.fn(),openLibrarySettings:vi.fn(),workState,libraryState,goalState,goals,view:'library',libraryMode,setLibraryMode,
      libraryRelationId,setLibraryRelationId,libraryLinkedFiles,setLibraryLinkedFiles,libraryLinksCursor,setLibraryLinksCursor,libraryRelationRequestId}
    const navigation=useLibraryNavigation(props as unknown as Parameters<typeof useLibraryNavigation>[0])
    return renderWorkspaceContent({...props,...navigation} as unknown as Parameters<typeof renderWorkspaceContent>[0])
  }
  render(<Workspace/>)
  return {taskQuery,taskArtifactsList,libraryLinksList,work,library}
}
it('opens By work in the live workspace and selects the first work once, including links and results',async()=>{
  const {taskArtifactsList,libraryLinksList}=setup()
  fireEvent.click(screen.getByRole('button',{name:'按工作'}))
  expect(await screen.findByText('输入-task0.md')).toBeTruthy()
  expect(await screen.findByText('结果.md')).toBeTruthy()
  expect(taskArtifactsList).toHaveBeenCalledTimes(1)
  expect(libraryLinksList).toHaveBeenCalledTimes(1)
  fireEvent.click(screen.getByRole('button',{name:'工作 1'}))
  expect(await screen.findByText('输入-task1.md')).toBeTruthy()
  expect(screen.queryByText('结果.md')).toBeNull()
  fireEvent.click(screen.getByRole('button',{name:'按长期目标'}))
  expect(await screen.findByText('输入-g.md')).toBeTruthy()
  fireEvent.click(screen.getByRole('button',{name:'按工作'}))
  expect(await screen.findByText('输入-task0.md')).toBeTruthy()
  await waitFor(()=>expect(taskArtifactsList).toHaveBeenCalledTimes(3))
})

it('can open work with no tasks, then recover after loading the list',async()=>{
  const {taskQuery,taskArtifactsList,libraryLinksList}=setup([])
  fireEvent.click(screen.getByRole('button',{name:'按工作'}))
  expect(await screen.findByText(t('library.emptyRelations'))).toBeTruthy()
  expect(taskArtifactsList).not.toHaveBeenCalled()
  expect(libraryLinksList).not.toHaveBeenCalled()
  taskQuery.mockResolvedValue(ok({items:tasks}))
  fireEvent.click(screen.getByRole('button',{name:'按工作'}))
  expect(await screen.findByText('输入-task0.md')).toBeTruthy()
  expect(taskArtifactsList).toHaveBeenCalledTimes(1)
})

it('preserves a loaded selection on repeat clicks and after a search with no matches',async()=>{
  const {taskArtifactsList,libraryLinksList}=setup()
  fireEvent.click(screen.getByRole('button',{name:'按工作'}))
  await screen.findByText('输入-task0.md')
  const current=screen.getByRole('button',{name:'工作 0'})
  for(let i=0;i<10;i++)fireEvent.click(current)
  expect(screen.getByText('输入-task0.md')).toBeTruthy()
  expect(libraryLinksList).toHaveBeenCalledTimes(1)
  const search=screen.getByRole('searchbox')
  fireEvent.change(search,{target:{value:'工作 5'}})
  await screen.findByText('输入-task5.md')
  fireEvent.change(search,{target:{value:'无匹配'}})
  expect(screen.queryByText('输入-task5.md')).toBeNull()
  fireEvent.change(search,{target:{value:''}})
  expect(screen.getByText('输入-task5.md')).toBeTruthy()
  expect(taskArtifactsList).toHaveBeenCalledTimes(2)
  expect(libraryLinksList).toHaveBeenCalledTimes(2)
})

it('ignores delayed links and results when switching to a different task',async()=>{
  const {taskArtifactsList,libraryLinksList}=setup()
  let release!:()=>void
  const gate=new Promise<void>(resolve=>{release=resolve})
  taskArtifactsList.mockImplementationOnce(async()=>{await gate;return ok({items:[artifact]})})
  libraryLinksList.mockImplementationOnce(async()=>{
    await gate
    return ok({items:[{linkId:'stale',fileName:'过期资料.md',fileId:'s',versionId:'old',versionNumber:1,purpose:'source'}]})
  })
  fireEvent.click(screen.getByRole('button',{name:'按工作'}))
  await waitFor(()=>expect(libraryLinksList).toHaveBeenCalledOnce())
  fireEvent.click(screen.getByRole('button',{name:'工作 2'}))
  await screen.findByText('输入-task2.md')
  release()
  await Promise.all([libraryLinksList.mock.results[0]!.value,taskArtifactsList.mock.results[0]!.value])
  expect(screen.getByText('输入-task2.md')).toBeTruthy()
  expect(screen.queryByText('过期资料.md')).toBeNull()
  expect(screen.queryByText('结果.md')).toBeNull()
})

it('re-enters the populated work and goal views twenty times with bounded requests',async()=>{
  const {taskArtifactsList,libraryLinksList}=setup()
  for(let i=0;i<20;i++) {
    fireEvent.click(screen.getByRole('button',{name:'按工作'}))
    await screen.findByText('输入-task0.md')
    fireEvent.click(screen.getByRole('button',{name:'按长期目标'}))
    await screen.findByText('输入-g.md')
  }
  expect(taskArtifactsList).toHaveBeenCalledTimes(20)
  expect(libraryLinksList).toHaveBeenCalledTimes(40)
})

async function connectedFolder(){
  const local={rootId:'local',kind:'managed',displayName:'Local',displayPath:'/local',status:'online',attachedAt:''} as const
  let root={rootId:'ext',kind:'external' as const,displayName:'合同',displayPath:'/contracts',status:'online' as const,attachedAt:''}
  let detached=false
  const pick=vi.fn(async():Promise<string|null>=>'/new')
  vi.stubGlobal('__DSH_DIRECTORY_PICKER__',{pick})
  const update=vi.fn<LibraryRemoteFace['libraryRootUpdate']>(async request=>{
    root={...root,displayName:request.displayName,displayPath:request.sourcePath??root.displayPath}
    return {ok:true,value:root}
  })
  const detach=vi.fn<LibraryRemoteFace['libraryRootDetach']>(async()=>{
    detached=true
    return {ok:true,value:{detached:true}}
  })
  const browse=vi.fn<LibraryRemoteFace['libraryRootBrowse']>(async()=>({ok:true,value:{
    items:[{kind:'directory',relativePath:'sub',name:root.displayPath==='/new'?'新目录':'旧目录'}]}}))
  setup(tasks,[],{
    libraryRootList:async()=>({ok:true,value:{roots:detached?[local]:[local,root]}}),
    libraryRootBrowse:browse,libraryRootUpdate:update,libraryRootDetach:detach,
    libraryManagedBrowse:async()=>({ok:true,value:{items:[]}}),
  })
  fireEvent.click(screen.getByRole('button',{name:'资料库管理'}))
  await screen.findByText('/contracts')
  return {pick,update,detach,browse}
}
const button=(name:string)=>screen.getByRole('button',{name})
const inDialog=(name:string)=>within(screen.getByRole('dialog')).getByRole('button',{name})
it('renames through the management row and reflects the alias in the sidebar and folder title',async()=>{
  const {update,browse}=await connectedFolder()
  expect(screen.getAllByLabelText('更多操作 · Athena 本地')).toHaveLength(2)
  const menus=screen.getAllByRole('button',{name:'更多操作 · 合同'})
  expect(menus).toHaveLength(2)
  fireEvent.click(menus[1]!)
  fireEvent.click(inDialog('重命名'))
  const input=screen.getByLabelText('显示名称')
  fireEvent.change(input,{target:{value:'  '}})
  expect(inDialog('保存').hasAttribute('disabled')).toBe(true)
  fireEvent.change(input,{target:{value:'  归档  '}})
  fireEvent.click(inDialog('保存'))
  await waitFor(()=>expect(screen.queryByRole('dialog')).toBeNull())
  expect(update).toHaveBeenCalledWith({rootId:'ext',displayName:'归档'})
  expect(browse).not.toHaveBeenCalled()
  fireEvent.click(button('归档'))
  await screen.findByRole('heading',{name:'归档'})
  expect(await screen.findByText('旧目录')).toBeTruthy()
})
it('edits a live folder from its title, cancels the picker, retries a rejected change and resets the directory',async()=>{
  const {pick,update}=await connectedFolder()
  fireEvent.click(button('合同'))
  await screen.findByText('旧目录')
  fireEvent.click(screen.getAllByRole('button',{name:'更多操作 · 合同'})[1]!)
  fireEvent.click(inDialog('编辑接入'))
  pick.mockResolvedValueOnce(null)
  fireEvent.click(inDialog('更换位置'))
  await waitFor(()=>expect(pick).toHaveBeenCalledOnce())
  expect(inDialog('保存').hasAttribute('disabled')).toBe(true)
  fireEvent.click(inDialog('更换位置'))
  await screen.findByText('/new')
  update.mockRejectedValueOnce(new Error('mismatch'))
  fireEvent.click(inDialog('保存'))
  expect((await screen.findByRole('alert')).textContent).toBe(zh['library.locationError'])
  expect(screen.getByText('旧目录')).toBeTruthy()
  fireEvent.click(inDialog('保存'))
  expect(await screen.findByText('新目录')).toBeTruthy()
  expect(screen.queryByText('旧目录')).toBeNull()
  expect(update).toHaveBeenLastCalledWith({rootId:'ext',displayName:'合同',sourcePath:'/new'})
})
it('requires confirmation before detaching the active folder, then browses the managed root',async()=>{
  const {detach,browse}=await connectedFolder()
  fireEvent.click(button('合同'))
  await screen.findByText('旧目录')
  const row=within(screen.getByRole('complementary'))
  fireEvent.contextMenu(row.getByText('合同'))
  fireEvent.click(inDialog('移除文件夹'))
  const decision=screen.getByRole('alertdialog',{name:'移除文件夹'})
  expect(decision.textContent).toContain('不删除本机文件夹')
  expect(within(decision).getByText('/contracts')).toBeTruthy()
  const cancel=within(decision).getByRole('button',{name:'取消'})
  expect(document.activeElement).toBe(cancel)
  fireEvent.click(cancel)
  expect(detach).not.toHaveBeenCalled()
  fireEvent.click(row.getByLabelText('更多操作 · 合同'))
  fireEvent.click(inDialog('移除文件夹'))
  fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button',{name:'移除文件夹'}))
  await screen.findByRole('heading',{name:'Athena 本地'})
  expect(row.queryByText('合同')).toBeNull()
  expect(screen.queryByText('旧目录')).toBeNull()
  expect(detach).toHaveBeenCalledExactlyOnceWith({rootId:'ext'})
  expect(browse).toHaveBeenCalledOnce()
})

async function localWorkspace(){
  let name='Local',hidden=false
  const folders=new Set(['00_待整理','03_工作文件','归档'])
  const roots=()=>[{rootId:'local',kind:'managed' as const,displayName:name,customLabel:name!=='Local',
    sidebarHidden:hidden,displayPath:'/local',status:'online' as const,attachedAt:''}]
  const file={fileId:'file',name:'周报.md',kind:'text' as const,sourceKind:'imported' as const,rootId:'local',
    currentVersionId:'ver',currentVersionNumber:1,displayPath:'/local/周报.md',sourceStatus:'online' as const,updatedAt:'2026-12-17T01:00:00Z'}
  let location:string|undefined
  const edit=vi.fn<LibraryRemoteFace['libraryManagedEdit']>(async request=>{
    const path=request.relativePath??''
    switch(request.action){
      case 'hide':hidden=true;break
      case 'show':hidden=false;break
      case 'label':name=request.name!;break
      case 'reset':name='Local';break
      case 'create':folders.add(request.name!);break
      case 'rename':folders.delete(path);folders.add(request.name!);break
      case 'deleteEmpty':if(location===path)throw new Error('not empty');folders.delete(path);break
      case 'moveFile':location=path;break
    }
    return {ok:true,value:{roots:roots()}}
  })
  const pick=vi.fn(async()=>'/src/周报.md')
  vi.stubGlobal('__DSH_FILE_PICKER__',{pick})
  const add=vi.fn<LibraryRemoteFace['libraryFilePickImport']>(async request=>{
    location=request.destination
    return {ok:true,value:{file,created:true,version:{versionId:'ver',versionNumber:1,bytes:4,sha256:'hash',
      mimeType:'text/markdown',createdAt:file.updatedAt,readable:true}}}
  })
  setup(tasks,[],{
    libraryRootList:async()=>({ok:true,value:{roots:roots()}}),
    libraryManagedEdit:edit,libraryFilePickImport:add,
    libraryList:async request=>({ok:true,value:{items:location!==undefined&&request.relativePath===location?
      [{...file,relativePath:[location,file.name].filter(Boolean).join('/')}]:[]}}),
    libraryManagedBrowse:async request=>({ok:true,value:{items:request.relativePath?[]:Array.from(folders).map(name=>({
      name,kind:'directory' as const,relativePath:name}))}}),
  })
  fireEvent.click(button('资料库管理'))
  await screen.findByText('/local')
  return {edit,add,nav:within(screen.getByRole('complementary'))}
}

it('offers local rename, storage settings and reversible sidebar hiding without external detach',async()=>{
  const {nav,edit}=await localWorkspace()
  fireEvent.contextMenu(nav.getByText('Athena 本地'))
  expect(inDialog('更换存储位置')).toBeTruthy()
  expect(screen.queryByText('移除文件夹')).toBeNull()
  fireEvent.click(inDialog('重命名'))
  fireEvent.change(screen.getByLabelText('显示名称'),{target:{value:'我的库'}})
  fireEvent.click(inDialog('保存'))
  await nav.findByText('我的库')
  fireEvent.click(nav.getByLabelText('更多操作 · 我的库'))
  fireEvent.click(screen.getByText('从侧栏隐藏'))
  await waitFor(()=>expect(nav.queryByText('我的库')).toBeNull())
  fireEvent.click(button('在侧栏显示'))
  await nav.findByText('我的库')
  fireEvent.click(nav.getByLabelText('更多操作 · 我的库'))
  fireEvent.click(inDialog('恢复默认名称'))
  await nav.findByText('Athena 本地')
  expect(edit.mock.calls.map(call=>call[0].action)).toEqual(['label','hide','show','reset'])
})

it('creates, renames and deletes an empty local folder while protecting system directories',async()=>{
  const {nav,edit}=await localWorkspace()
  fireEvent.click(nav.getByText('Athena 本地'))
  await screen.findByText('归档')
  fireEvent.click(button('更多操作 · 00_待整理'))
  expect(screen.queryByText('删除空文件夹')).toBeNull()
  fireEvent.click(inDialog('关闭'))
  fireEvent.click(button('更多操作 · 03_工作文件'))
  expect(screen.queryByText('重命名')).toBeNull()
  fireEvent.click(inDialog('关闭'))
  fireEvent.click(screen.getByRole('button',{name:/新建文件夹/}))
  fireEvent.change(screen.getByLabelText('文件夹名称'),{target:{value:'整理'}})
  fireEvent.click(inDialog('保存'))
  fireEvent.contextMenu(await screen.findByText('整理'))
  fireEvent.click(inDialog('重命名'))
  fireEvent.change(screen.getByLabelText('文件夹名称'),{target:{value:'新名'}})
  fireEvent.click(inDialog('保存'))
  await screen.findByText('新名')
  fireEvent.click(button('更多操作 · 新名'))
  fireEvent.click(inDialog('删除空文件夹'))
  expect(document.activeElement).toBe(inDialog('取消'))
  fireEvent.click(inDialog('删除空文件夹'))
  await waitFor(()=>expect(screen.queryByRole('dialog')).toBeNull())
  expect(screen.queryByText('新名')).toBeNull()
  expect(edit.mock.calls.map(call=>call[0].action)).toEqual(['create','rename','deleteEmpty'])
})

it('imports into the open directory and moves only the selected local copy to the parent',async()=>{
  const {nav,add,edit}=await localWorkspace()
  fireEvent.click(nav.getByText('Athena 本地'))
  fireEvent.click(await screen.findByText('归档'))
  await screen.findByText('/ 归档')
  fireEvent.click(button('添加文件到此处'))
  fireEvent.click(inDialog('添加文件'))
  await screen.findByText('周报.md')
  expect(add).toHaveBeenCalledWith({sourcePath:'/src/周报.md',destination:'归档'})
  fireEvent.click(button('更多操作 · 周报.md'))
  fireEvent.click(inDialog('移动到…'))
  await waitFor(()=>expect(inDialog('移到这里').hasAttribute('disabled')).toBe(false))
  fireEvent.click(inDialog('移到这里'))
  await waitFor(()=>expect(screen.queryByRole('dialog')).toBeNull())
  expect(edit).toHaveBeenCalledWith({action:'moveFile',fileId:'file',relativePath:''})
  expect(screen.queryByText('周报.md')).toBeNull()
  fireEvent.click(nav.getByText('Athena 本地'))
  await screen.findByText('周报.md')
})
