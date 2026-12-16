// @vitest-environment jsdom
import { act, cleanup, fireEvent, render } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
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
  fireEvent.click(view.getByRole('checkbox', { name: source.name }))
  expect(onRegisterSources).not.toHaveBeenCalled()
  await act(async () => { fireEvent.click(view.getByRole('button', { name: '完成选择' })) })
  expect(onRegisterSources).toHaveBeenCalledExactlyOnceWith([source])
  expect(onConfirm).toHaveBeenCalledExactlyOnceWith([
    { fileId: 'new', versionId: 'new-v1', fileName: source.name, versionNumber: 1 }, existing,
  ])
})
