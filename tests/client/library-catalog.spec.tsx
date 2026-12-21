// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { LibraryPage, type LibraryPageProps } from '../../client/library/page.tsx'
import { zh } from '../../client/locales.ts'
import type { AthenaLibraryFileValue } from '@athena/contracts'

afterEach(cleanup)
const file:AthenaLibraryFileValue={fileId:'f',name:'notes.md',kind:'text',sourceKind:'external',rootId:'r',relativePath:'notes.md',
  currentVersionId:'v',currentVersionNumber:1,sourceStatus:'online',updatedAt:'2026-12-17T01:00:00Z',displayPath:'/test/notes.md'}
function props(){
  const catalog=vi.fn(async()=>({items:[file]}))
  const organize=vi.fn(async()=>{})
  const onJoin=vi.fn()
  const onOpenLinkedFile=vi.fn()
  const p={mode:'all',store:{catalog,organize},roots:[{rootId:'r',kind:'external',name:'folder',status:'online'}],
    files:[],query:'',entries:[],relations:[],labels:{title:'Library',search:'Search',recent:'Recent',origin:'Source',refresh:'Refresh'},
    t:(key:keyof typeof zh)=>zh[key],onOpenLinkedFile,onJoin} as unknown as LibraryPageProps
  return {catalog,organize,onJoin,onOpenLinkedFile,p}
}
it('opens the displayed immutable version, changes layout without requerying, and stages the selected file',async()=>{
 const {p,catalog,onOpenLinkedFile,onJoin}=props()
 render(<LibraryPage {...p}/>)
 await screen.findAllByText('notes.md')
 fireEvent.click(screen.getAllByText('notes.md')[0]!)
 expect(onOpenLinkedFile).toHaveBeenCalledWith('f','v')
 const count=catalog.mock.calls.length
 fireEvent.click(screen.getByLabelText(zh['library.grid']))
 expect(catalog.mock.calls.length).toBe(count)
 fireEvent.click(screen.getByText(zh['library.select']))
 fireEvent.click(screen.getAllByText('notes.md')[1]!)
 fireEvent.click(screen.getByText(zh['library.join']))
 expect(onJoin).toHaveBeenCalledWith([file],undefined)
})
it('requires confirmation for removal and never calls detach',async()=>{
 const {p,organize}=props()
 const detach=vi.fn()
 render(<LibraryPage {...p} onDetachRoot={detach}/>)
 await screen.findAllByText('notes.md')
 fireEvent.click(screen.getByLabelText('更多操作 · notes.md'))
 fireEvent.click(screen.getByText(zh['library.remove']))
 expect(organize).not.toHaveBeenCalled()
 expect(screen.getByRole('alertdialog').textContent).toContain('notes.md')
 expect(document.activeElement).toBe(screen.getByRole('button',{name:zh['library.cancel']}))
 fireEvent.click(screen.getByRole('button',{name:zh['library.remove']}))
 await waitFor(()=>expect(organize).toHaveBeenCalledWith({fileIds:['f'],action:'remove'}))
 expect(detach).not.toHaveBeenCalled()
})


it('does not adopt a changed external file until explicitly selected, and preserves a saved choice',async()=>{
  const {p,onOpenLinkedFile}=props()
  const adopt=vi.fn(async()=>({...file,currentVersionId:'v2'}))
  const checkSource=vi.fn(async()=>({...file,sourceChange:'changed'}))
  Object.assign(p.store!,{adopt,checkSource})
  render(<LibraryPage {...p}/>)
  const open=(await screen.findAllByText('notes.md'))[0]!
  fireEvent.click(open)
  await screen.findByText(zh['library.changedHint'])
  expect(adopt).not.toHaveBeenCalled()
  expect(onOpenLinkedFile).not.toHaveBeenCalled()
  fireEvent.click(screen.getByText(zh['library.cancel']))
  expect(onOpenLinkedFile).not.toHaveBeenCalled()
  fireEvent.click(open)
  fireEvent.click(await screen.findByText(zh['library.savedCopy']))
  expect(onOpenLinkedFile).toHaveBeenCalledWith('f','v')
  expect(adopt).not.toHaveBeenCalled()
  fireEvent.click(open)
  fireEvent.click(await screen.findByText(zh['library.newCopy']))
  await waitFor(()=>expect(adopt).toHaveBeenCalledWith('r','notes.md'))
  expect(onOpenLinkedFile).toHaveBeenLastCalledWith('f','v2')
})

it('keeps selected inputs with the document creation prompt and does not send',async()=>{
  const {p,onJoin}=props()
  render(<LibraryPage {...p}/>)
  await screen.findAllByText('notes.md')
  fireEvent.click(screen.getByText(zh['library.select']))
  fireEvent.click(screen.getAllByText('notes.md')[1]!)
  fireEvent.click(screen.getByText(zh['library.create']))
  expect(onJoin).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button',{name:zh['library.sheet']}))
  expect(onJoin).toHaveBeenCalledExactlyOnceWith([file],zh['library.askSheet'])
})

it('filters related work by title without leaving a previous result under an unrelated heading',async()=>{
  const {p}=props()
  const onSelectRelation=vi.fn()
  render(<LibraryPage {...p} mode="work" selectedRelationId="old" onSelectRelation={onSelectRelation}
    relations={[{id:'old',title:'晨会'},{id:'new',title:'周报'}]} relatedArtifacts={[]}
    linkedFiles={[{fileId:'f',fileName:'旧材料',linkId:'a',versionId:'v',versionNumber:1,purpose:'input'}]}/>)
  fireEvent.change(screen.getByRole('searchbox'),{target:{value:'周报'}})
  expect(onSelectRelation).toHaveBeenCalledWith('new')
  expect(screen.queryByText('旧材料')).toBeNull()
})

it('keeps unsupported files out of the draft while allowing preview',async()=>{
  const {p,catalog,onJoin,onOpenLinkedFile}=props()
  catalog.mockResolvedValue({items:[{...file,supported:false}]})
  render(<LibraryPage {...p}/>)
  const open=(await screen.findAllByText('notes.md'))[0]!
  fireEvent.click(open)
  expect(onOpenLinkedFile).toHaveBeenCalledWith('f','v')
  fireEvent.click(screen.getByText(zh['library.select']))
  fireEvent.click(open)
  fireEvent.click(screen.getByText(zh['library.join']))
  expect(screen.getByText(zh['library.unsupportedRef'])).toBeTruthy()
  expect(onJoin).not.toHaveBeenCalled()
})

it('explains missing pickers independently and opens each supported picker after confirmation',()=>{
  const {p}=props()
  const onPickFile=vi.fn(),onPickRoot=vi.fn()
  const labels={...p.labels,attachFolder:'Connect',importFile:'Import'}
  const page={...p,labels,onPickFile,onPickRoot,mode:'folders' as const,relativePath:'',selectedRootId:'r',
    roots:[{rootId:'r',kind:'managed' as const,name:'Local',status:'online' as const,displayPath:'/test'}]}
  const view=render(<LibraryPage {...page} canImportFile={false} canAttachFolder/>)
  expect(screen.getByText(zh['library.importHere'])).toHaveProperty('disabled',true)
  expect(screen.getByText(zh['library.notAvailable'])).toBeTruthy()
  expect(screen.queryByText(zh['library.folderUnavailable'])).toBeNull()
  fireEvent.click(screen.getByLabelText('Connect'))
  fireEvent.click(screen.getByText(zh['library.choose']))
  expect(onPickRoot).toHaveBeenCalledOnce()
  view.rerender(<LibraryPage {...page} canImportFile canAttachFolder={false}/>)
  expect(screen.getByText(zh['library.folderUnavailable'])).toBeTruthy()
  expect(screen.queryByText(zh['library.notAvailable'])).toBeNull()
  fireEvent.click(screen.getByText(zh['library.importHere']))
  fireEvent.click(screen.getByText('Import'))
  expect(onPickFile).toHaveBeenCalledWith('')
})
