// @vitest-environment jsdom
import { act, cleanup, fireEvent, render } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { zh } from '../../client/locales.ts'
import { pickerLabels } from '../../client/conversation/picker-files.ts'
import { ResourcePicker } from '../../client/conversation/resource-picker.tsx'

afterEach(cleanup)

it('lists local files before registration and includes the selected file version on confirmation', async () => {
  const source = { rootId: 'root', relativePath: '政策口径.md', name: '政策口径.md' }
  const existing = { fileId: 'existing', versionId: 'existing-v1', fileName: '财务台账.md', versionNumber: 1 }
  const onRegisterSources = vi.fn(async () => [{
    fileName: source.name, versionNumber: 1, ref: { fileId: 'new', versionId: 'new-v1', purpose: 'picker-selection' },
  }])
  const onConfirm = vi.fn()
  const noop = () => undefined
  const view = render(<ResourcePicker open libraryLabel="资料库" title="添加资料" closeLabel="取消选择" confirmLabel="完成选择"
    searchLabel="搜索文件名" emptyLabel="没有找到资料。" sourceErrorLabel="无法添加所选资料" versionLabel="版本"
    locationLabel="位置" originLabel="来源" previewLabel="查看" removeLabel="移除" selectedLabel="份已选" loadMoreLabel="更多"
    scopes={[{ id: 'folders', label: '文件夹' }]} scope="folders"
    roots={[{ rootId: 'root', name: '推广资料', displayPath: '/materials' }]} selectedRootId="root" relativePath=""
    directories={[]} sourceFiles={[source]} relations={[]} searchEnabled hasMore={false} loading={false} query=""
    files={[]} selection={[existing]} onScopeChange={noop} onRootChange={noop} onRelationChange={noop}
    onOpenDirectory={noop} onParentDirectory={noop} onQueryChange={noop} onToggle={noop} onVersionChange={noop}
    onRequestVersions={noop} onPreview={noop} onClose={noop} onRegisterSources={onRegisterSources}
    onConfirm={onConfirm} onLoadMore={noop} />)

  expect(view.queryByText('没有找到资料。')).toBeNull()
  const checkbox = view.getByRole('checkbox', { name: source.name })
  fireEvent.click(checkbox)
  expect(checkbox.closest('article')?.dataset.selected).toBe('true')
  expect(onRegisterSources).not.toHaveBeenCalled()
  await act(async () => { fireEvent.click(view.getByRole('button', { name: '完成选择' })) })
  expect(onRegisterSources).toHaveBeenCalledExactlyOnceWith([source])
  expect(onConfirm).toHaveBeenCalledExactlyOnceWith([
    { fileId: 'new', versionId: 'new-v1', fileName: source.name, versionNumber: 1 }, existing,
  ])
})

it('uses the current restored version, permits preview-only access, and cancels without registration',()=>{
  const noop=vi.fn()
  const onToggle=vi.fn()
  const onPreview=vi.fn()
  const onRegisterSources=vi.fn()
  const onClose=vi.fn()
  const view=render(<ResourcePicker open libraryLabel="资料库" title="选择工作资料" closeLabel="取消" confirmLabel="确认"
    searchLabel="搜索" emptyLabel="无" sourceErrorLabel="失败" versionLabel="版本" previewOnlyLabel="仅可预览"
    locationLabel="位置" originLabel="来源" previewLabel="查看" removeLabel="移除" selectedLabel="份已选" loadMoreLabel="更多"
    scopes={[{id:'all',label:'全部资料'}]} scope="all" roots={[]} relativePath="" directories={[]} sourceFiles={[]}
    relations={[]} searchEnabled hasMore={false} loading={false} query="" selection={[]}
    files={[{fileId:'f',fileName:'周报',currentVersionId:'v2',versions:[3,2,1].map(n=>({versionId:'v'+n,versionNumber:n,readable:true}))},
      {fileId:'img',fileName:'图片',currentVersionId:'v4',versions:[{versionId:'v4',versionNumber:4,readable:false}]}]}
    onScopeChange={noop} onRootChange={noop} onRelationChange={noop} onOpenDirectory={noop} onParentDirectory={noop}
    onQueryChange={noop} onToggle={onToggle} onVersionChange={noop} onRequestVersions={noop} onPreview={onPreview}
    onClose={onClose} onRegisterSources={onRegisterSources} onConfirm={noop} onLoadMore={noop}/>)
  fireEvent.click(view.getByRole('checkbox',{name:'周报'}))
  expect(onToggle).toHaveBeenCalledWith('f','v2',true)
  expect(view.getByRole('checkbox',{name:/图片/}).hasAttribute('disabled')).toBe(true)
  fireEvent.click(view.getAllByText('查看')[1]!)
  expect(onPreview).toHaveBeenCalledWith('img','v4',undefined)
  fireEvent.click(view.getByText('取消'))
  expect(onClose).toHaveBeenCalledOnce()
  expect(onRegisterSources).not.toHaveBeenCalled()
})

it('does not apply a completed registration to a picker that has already closed', async () => {
  const source = { rootId: 'root', relativePath: 'one.md', name: 'one.md' }
  const ready = Promise.withResolvers<[]>()
  const onRegisterSources = vi.fn(() => ready.promise)
  const onConfirm = vi.fn()
  const noop = () => undefined
  const view = render(<ResourcePicker open libraryLabel="资料库" title="添加资料" closeLabel="取消选择" confirmLabel="完成选择"
    searchLabel="搜索文件名" emptyLabel="没有找到资料。" sourceErrorLabel="无法添加所选资料" versionLabel="版本"
    locationLabel="位置" originLabel="来源" previewLabel="查看" removeLabel="移除" selectedLabel="份已选" loadMoreLabel="更多"
    scopes={[{ id: 'folders', label: '文件夹' }]} scope="folders"
    roots={[{ rootId: 'root', name: '资料', displayPath: '/fixtures' }]} selectedRootId="root" relativePath=""
    directories={[]} sourceFiles={[source]} relations={[]} searchEnabled hasMore={false} loading={false} query=""
    files={[]} selection={[]} onScopeChange={noop} onRootChange={noop} onRelationChange={noop}
    onOpenDirectory={noop} onParentDirectory={noop} onQueryChange={noop} onToggle={noop} onVersionChange={noop}
    onRequestVersions={noop} onPreview={noop} onClose={noop} onRegisterSources={onRegisterSources}
    onConfirm={onConfirm} onLoadMore={noop} />)
  fireEvent.click(view.getByRole('checkbox', { name: source.name }))
  fireEvent.click(view.getByRole('button', { name: '完成选择' }))
  expect(onRegisterSources).toHaveBeenCalledExactlyOnceWith([source])
  view.unmount()
  await act(async () => { ready.resolve([]) })
  expect(onConfirm).not.toHaveBeenCalled()
})

it('keeps selection independent of version options and preserves an earlier draft version while browsing', async () => {
  const noop = vi.fn()
  const open = vi.fn()
  const preview = vi.fn()
  const confirm = vi.fn()
  const toggle = vi.fn()
  const change = vi.fn()
  const saved = { fileId: 'a', fileName: 'a.md', versionId: 'a1', versionNumber: 1 }
  const props = {
    ...pickerLabels(key => zh[key], 'folders', ''), open: true, title: zh['library.toChat'],
    scopes: [{ id: 'folders', label: zh['library.folders'] }], scope: 'folders',
    roots: [{ rootId: 'r', name: 'Root', displayPath: '/test/root' }], selectedRootId: 'r',
    relativePath: 'one/two/three/four', directories: [], sourceFiles: [], relations: [],
    searchEnabled: true, hasMore: false, loading: false, query: '',
    files: [
      { fileId: 'a', fileName: 'a.md', displayPath: '/test/root/a.md', originPath: '/test/source/a.md',
        currentVersionId: 'a2', versions: [{ versionId: 'a2', versionNumber: 2, readable: true }] },
      { fileId: 'b', fileName: 'b.md', currentVersionId: 'b2', versions: [
        { versionId: 'b1', versionNumber: 1, readable: true }, { versionId: 'b2', versionNumber: 2, readable: true },
      ] },
    ],
    onScopeChange: noop, onRootChange: noop, onRelationChange: noop, onOpenDirectory: open,
    onParentDirectory: noop, onQueryChange: noop, onToggle: toggle, onVersionChange: change,
    onRequestVersions: noop, onPreview: preview, onClose: noop, onRegisterSources: noop, onConfirm: confirm, onLoadMore: noop,
  } as const
  const view = render(<ResourcePicker {...props} selection={[saved]} />)
  expect(view.getAllByRole('article').map(row => row.dataset.selected)).toEqual(['true', 'false'])
  expect(view.getByRole<HTMLSelectElement>('combobox', { name: /a\.md/ }).value).toBe('a1')
  fireEvent.click(view.getByRole('button', { name: /预览.*a\.md/ }))
  expect(preview).toHaveBeenCalledWith('a', 'a1', undefined)
  fireEvent.change(view.getByRole('combobox', { name: /b\.md/ }), { target: { value: 'b1' } })
  expect(change).toHaveBeenCalledWith('b', 'b1')
  expect(toggle).not.toHaveBeenCalled()
  expect(view.getByRole('dialog').textContent).not.toContain('/test/')
  fireEvent.change(view.getByRole('combobox', { name: zh['library.location'] }), { target: { value: 'one/two' } })
  expect(open).toHaveBeenCalledWith('one/two')
  fireEvent.click(view.getByRole('button', { name: 'Root' }))
  expect(open).toHaveBeenLastCalledWith('')
  fireEvent.click(view.getByRole('button', { name: /移除.*a\.md/ }))
  expect(toggle).toHaveBeenCalledWith('a', 'a1', false)
  view.rerender(<ResourcePicker {...props} selection={[]} />)
  await act(async () => { fireEvent.click(view.getByRole('button', { name: props.confirmLabel })) })
  expect(confirm).toHaveBeenCalledWith([])
})

it('explains registration only for empty managed locations, keeping filters and external folders distinct', () => {
  const labels = (kind: 'managed' | 'external', query = '') => pickerLabels(key => zh[key], 'folders', query,
    { selectedRootId: 'r', relativePath: '', roots: [{ rootId: 'r', kind } as never] }).emptyLabel
  expect(labels('managed')).toBe(zh['library.managedWeb'])
  expect(labels('managed', 'x')).toBe(zh['library.noMatches'])
  expect(labels('external')).toBe(zh['library.emptyFiles'])
})
