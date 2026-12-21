// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, it, expect, vi } from 'vitest'
import type { AthenaMemoryRow, AthenaMemoryListRequest } from '@athena/contracts'
import { MemoryPage } from '../../client/memory/page.tsx'
import { MemoryStore } from '../../client/state/memory.ts'
import { zh, type AthenaKey } from '../../client/locales.ts'

const t = (key: AthenaKey) => zh[key]
const row: AthenaMemoryRow = { memoryId: 'm1', sourceSessionId: 's', category: 'preference', state: 'active', saveOrigin: 'explicit',
  createdAt: '2026-11-17T09:00:00Z', updatedAt: '2026-11-17T09:00:00Z', revision: 1, content: '输出文档时，日期统一使用 YYYY/MM/DD 格式。' }
const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }))
const select = async (name: string) => fireEvent.click(await screen.findByRole('menuitem', { name }))
afterEach(cleanup)
async function setup(item = row) {
  const memoryList = vi.fn(async ({ query, state }: AthenaMemoryListRequest) => ({
    ok: true, value: { items: (!query || item.content.includes(query)) && state === item.state ? [item] : [],
      counts: { active: 0, pending: 0, archived: 0, [item.state]: 1 } },
  }))
  const store = new MemoryStore({ memoryList } as never)
  await store.selectState(item.state)
  const onBack = vi.fn()
  const view = render(<MemoryPage t={t} onBack={onBack} store={store} onOpenTask={vi.fn()} />)
  return { store, onBack, memoryList, dispose: () => { view.unmount(); store.dispose() } }
}

it('gives the memory panel a single heading and puts the saved text before its metadata', async () => {
  const { onBack, dispose } = await setup()
  expect(screen.getAllByRole('heading').map(node => node.textContent)).toEqual(['记忆'])
  expect(screen.queryByText(t('memory.subtitle'))).toBeNull()
  expect(screen.getByRole('article').textContent).toContain(row.content)
  expect(screen.queryByText(/^(偏好|习惯)$/)).toBeNull()
  expect(screen.queryByRole('button', { name: '按分类筛选' })).toBeNull()
  expect(screen.queryByText('个人记忆')).toBeNull()
  expect(screen.queryByText('我明确保存')).toBeNull()
  expect(screen.queryByText('0')).toBeNull()
  expect(screen.queryByRole('combobox')).toBeNull()
  click('添加记忆')
  expect(screen.getByRole('textbox', { name: '记住一件事' })).toBeTruthy()
  expect(screen.queryByRole('combobox')).toBeNull()
  click('取消')
  click('返回')
  expect(onBack).toHaveBeenCalledOnce()
  dispose()
})

it('searches every memory without a category and clears empty results', async () => {
  const { memoryList, dispose } = await setup()
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: '找不到' } })
  expect(await screen.findByText('没有匹配的记忆')).toBeTruthy()
  expect(memoryList).toHaveBeenLastCalledWith({ query: '找不到', state: 'active', limit: 50 })
  click('清除搜索')
  expect(await screen.findByText(row.content)).toBeTruthy()
  dispose()
})

it('keeps edit and archive behind the row menu and never archives on cancel', async () => {
  const { store, dispose } = await setup()
  const archive = vi.spyOn(store, 'archive').mockResolvedValue(true)
  expect(screen.queryByText('编辑')).toBeNull()
  click(t('catalog.more'))
  await select('编辑')
  expect(screen.getByLabelText('编辑记忆内容')).toHaveProperty('value', row.content)
  click('取消')
  expect(archive).not.toHaveBeenCalled()
  click(t('catalog.more'))
  await select('归档')
  expect(archive).toHaveBeenCalledWith(row)
  dispose()
})

it('requires a second confirmation before deleting an archived memory', async () => {
  const { store, dispose } = await setup({ ...row, state: 'archived' })
  const remove = vi.spyOn(store, 'permanentlyDelete').mockResolvedValue(true)
  click(t('catalog.more'))
  await select('永久删除')
  const dialog = within(screen.getByRole('alertdialog'))
  expect(dialog.getByText(row.content)).toBeTruthy()
  expect(document.activeElement).toBe(dialog.getByText('取消'))
  click('取消')
  expect(document.activeElement).toBe(screen.getByRole('button',{name:t('catalog.more')}))
  expect(remove).not.toHaveBeenCalled()
  click(t('catalog.more'))
  await select('永久删除')
  click('确认删除')
  await waitFor(() => expect(remove).toHaveBeenCalledOnce())
  dispose()
})

it('keeps the selected memory visible on failure and blocks dismissal and duplicate deletion during the write', async () => {
  const {store,dispose}=await setup({...row,state:'archived'})
  const result=Promise.withResolvers<boolean>()
  const remove=vi.spyOn(store,'permanentlyDelete').mockReturnValueOnce(result.promise).mockResolvedValue(true)
  click(t('catalog.more'))
  await select('永久删除')
  const dialog=screen.getByRole('alertdialog')
  const cancel=within(dialog).getByText('取消')
  const confirm=within(dialog).getByText('确认删除')
  fireEvent.keyDown(cancel,{key:'Tab',shiftKey:true})
  expect(document.activeElement).toBe(confirm)
  fireEvent.keyDown(confirm,{key:'Tab'})
  expect(document.activeElement).toBe(cancel)
  fireEvent.click(confirm)
  fireEvent.click(confirm)
  fireEvent.keyDown(dialog,{key:'Escape'})
  fireEvent.click(cancel)
  fireEvent.click(dialog.parentElement!)
  expect(screen.getByRole('alertdialog')).toBe(dialog)
  expect(remove).toHaveBeenCalledOnce()
  await act(async()=>{ result.resolve(false) })
  expect(within(dialog).getByRole('alert').textContent).toBe(t('memory.actionError'))
  expect(document.activeElement).toBe(cancel)
  expect(within(dialog).getByText(row.content)).toBeTruthy()
  await act(async()=>{ fireEvent.click(confirm) })
  expect(remove).toHaveBeenCalledTimes(2)
  expect(screen.queryByRole('alertdialog')).toBeNull()
  dispose()
})

it('keeps direct decisions available for pending memories', async () => {
  const { store, dispose } = await setup({ ...row, state: 'pending', memoryRequestId: 'r1' })
  const confirm = vi.spyOn(store, 'confirm').mockResolvedValue(true)
  expect(screen.getByRole('button', { name: '暂不保存' })).toBeTruthy()
  click('确认保存')
  expect(confirm).toHaveBeenCalledOnce()
  dispose()
})

it('submits only the entered text from archive without a category prompt', async () => {
  const { store, dispose } = await setup({ ...row, category: 'habit', state: 'archived' })
  const save = vi.spyOn(store, 'save').mockResolvedValue(true)
  expect(screen.queryByText('习惯')).toBeNull()
  click('添加记忆')
  fireEvent.change(screen.getByLabelText('记住一件事'), { target: { value: ' 发布前先自测。 ' } })
  click('保存记忆')
  await waitFor(() => expect(save).toHaveBeenCalledWith({ content: '发布前先自测。' }))
  dispose()
})
