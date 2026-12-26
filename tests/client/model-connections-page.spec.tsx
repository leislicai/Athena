// @vitest-environment jsdom
/** Model provider details, edits and shared header navigation. */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { zh } from '../../client/locales.ts'
import { ModelConnectionsPage } from '../../client/settings/model-connections-page.tsx'
import { Topbar } from '../../client/shell/topbar.tsx'
import { QuickBar } from '../../client/shell/quick-bar.tsx'
import { modelConnectionsFixture } from './model-connections-fixture.ts'
import type { ModelConnectionsStore, ModelConnectionsState } from '../../client/state/model-connections.ts'

const stores: ModelConnectionsStore[] = []
afterEach(() => { cleanup(); for (const store of stores.splice(0)) store.dispose() })
const click = (element: HTMLElement): Promise<void> => act(async () => { fireEvent.click(element) })

async function mount() {
  const fixture = modelConnectionsFixture(); stores.push(fixture.store)
  await fixture.store.start()
  render(<ModelConnectionsPage t={key => zh[key]} store={fixture.store} conversation={fixture.conversation as never} />)
  return fixture
}

describe('model connections page', () => {
  it('shows provider status and a masked key', async () => {
    await mount()
    expect(screen.getByText('sk-te••••••••1234')).toBeTruthy()
    expect(screen.getAllByText('可用')).toHaveLength(2)
    expect(screen.getByRole('button', { name: '检查连接' })).toBeTruthy()
    expect(screen.getByText('https://test.example/v1')).toBeTruthy()
  })

  it('validates and replaces a key through existing DSH operations', async () => {
    const fixture = await mount()
    await click(screen.getByRole('button', { name: 'Test · 更多操作' }))
    await click(screen.getByRole('menuitem', { name: '编辑' }))
    fireEvent.change(screen.getByLabelText('API 密钥'), { target: { value: '中文密钥' } })
    await click(screen.getByRole('button', { name: '保存' }))
    expect(screen.getByRole('alert').textContent).toBe('请粘贴有效的 API 密钥')
    expect(fixture.setKey).not.toHaveBeenCalled()
    fireEvent.change(screen.getByLabelText('API 密钥'), { target: { value: 'sk-replacement-value' } })
    await click(screen.getByRole('button', { name: '保存' }))
    expect(fixture.setKey).toHaveBeenCalledWith('TEST_API_KEY', 'sk-replacement-value')
    expect(fixture.check).toHaveBeenCalled()
  })

  it('keeps environment keys in their owning environment', async () => {
    const fixture = modelConnectionsFixture(); stores.push(fixture.store)
    fixture.setHealth({ revision: 0, providers: [{ provider: 'test', status: { state: 'available' },
      key: { ref: 'TEST_API_KEY', masked: 'masked', source: 'env', writable: false } }] })
    await fixture.store.start()
    render(<ModelConnectionsPage t={key => zh[key]} store={fixture.store} conversation={fixture.conversation as never} />)
    await click(screen.getByRole('button', { name: 'Test · 更多操作' }))
    await click(screen.getByRole('menuitem', { name: '编辑' }))
    expect((screen.getByLabelText('API 密钥') as HTMLInputElement).disabled).toBe(true)
    expect(screen.getByText('密钥由运行环境提供，请在环境配置中更换')).toBeTruthy()
  })

  it('checks a connection and selects a default model', async () => {
    const fixture = await mount()
    await click(screen.getByRole('button', { name: '检查连接' }))
    expect(fixture.check).toHaveBeenCalledWith({ provider: 'test' })
    await click(screen.getAllByRole('button', { name: '设为默认' })[1]!)
    expect(fixture.conversation.selectModel).toHaveBeenCalledWith({ provider: 'test', model: 'm2' })
  })

  it('lets the user opt into a lower effort on the current default without changing it on render', async () => {
    const fixture = modelConnectionsFixture()
    stores.push(fixture.store)
    Object.assign(fixture.catalog.groups[0]!.models[0]!, { reasoning: {
      defaultEffort: 'high', efforts: [{ id: 'low', name: 'Low' }, { id: 'high', name: 'High' }],
    } })
    await fixture.store.start()
    render(<ModelConnectionsPage t={key => zh[key]} store={fixture.store} conversation={fixture.conversation as never} />)
    const picker = screen.getByRole('combobox', { name: '推理强度' }) as HTMLSelectElement
    expect(picker.value).toBe('high')
    expect([...picker.options].map(option => option.value)).toEqual(['low', 'high'])
    const apply = screen.getAllByRole('button', { name: '设为默认' })[0] as HTMLButtonElement
    expect(apply.disabled).toBe(true)
    fireEvent.change(picker, { target: { value: 'low' } })
    expect(fixture.conversation.selectModel).not.toHaveBeenCalled()
    expect(apply.disabled).toBe(false)
    await click(apply)
    expect(fixture.conversation.selectModel).toHaveBeenCalledExactlyOnceWith({
      provider: 'test', model: 'm1', reasoningEffort: 'low',
    })
    expect(fixture.check).not.toHaveBeenCalled()
  })

  it('requires confirmation before removing a configured provider', async () => {
    const fixture = await mount()
    await click(screen.getByRole('button', { name: 'Test · 更多操作' }))
    await click(screen.getByRole('menuitem', { name: '删除' }))
    expect(fixture.mutate).not.toHaveBeenCalled()
    expect(screen.getByRole('alertdialog', { name: '删除确认' })).toBeTruthy()
    await click(screen.getByRole('button', { name: '删除' }))
    expect(fixture.mutate).toHaveBeenCalledWith('llm-pi-ai', [{ op: 'unset', path: ['providers', 'test'] }], 1)
  })

  it('edits the endpoint and retains a draft after a settings conflict', async () => {
    const fixture = await mount()
    fixture.mutate.mockResolvedValueOnce({ ok: false, error: { code: 'settings/conflict', message: 'Changed' } } as never)
    await click(screen.getByRole('button', { name: 'Test · 更多操作' }))
    await click(screen.getByRole('menuitem', { name: '编辑' }))
    fireEvent.change(screen.getByLabelText('接口地址'), { target: { value: 'https://changed.example' } })
    await click(screen.getByRole('button', { name: '保存' }))
    expect(screen.getByRole('alert').textContent).toBe('配置已更新，请刷新后重新保存')
    expect((screen.getByLabelText('接口地址') as HTMLInputElement).value).toBe('https://changed.example')
  })

  it('shows only the resolved discussion and opens the corresponding work', () => {
    const fixture = modelConnectionsFixture()
    stores.push(fixture.store)
    const onOpenDiscussion = vi.fn()
    const header = (discussion: { taskId: string; title: string }[]) => <Topbar
      t={key => zh[key]} title="对话" models={fixture.store.getSnapshot()}
      onQuick={() => undefined} onModelSettings={() => undefined} discussion={discussion} onOpenDiscussion={onOpenDiscussion} />
    const scope = { taskId: 'scope', title: '梳理预审首期范围' }
    const review = { taskId: 'review', title: '准备预审需求评审' }
    const view = render(header([scope]))
    fireEvent.click(screen.getByRole('button', { name: '正在讨论 · 梳理预审首期范围' }))
    expect(onOpenDiscussion).toHaveBeenCalledWith('scope')
    view.rerender(header([scope, review]))
    expect(screen.getByText('涉及 2 项工作')).toBeTruthy()
    fireEvent.click(screen.getByText('涉及 2 项工作'))
    fireEvent.click(screen.getByRole('button', { name: '准备预审需求评审' }))
    expect(onOpenDiscussion).toHaveBeenCalledWith('review')
    view.rerender(header([]))
    expect(screen.queryByText(/正在讨论|涉及 2 项工作/)).toBeNull()
  })

  it.each(['available', 'configured', 'checking', 'failed'] as const)('shares %s in both headers', (state) => {
    const fixture = modelConnectionsFixture(); stores.push(fixture.store)
    const models: ModelConnectionsState = { ...fixture.store.getSnapshot(), currentState: state }
    const onModelSettings = vi.fn()
    const view = render(<><Topbar t={key => zh[key]} title="Athena"
      models={models} onQuick={() => undefined} onModelSettings={onModelSettings} />
    <QuickBar t={key => zh[key]}  models={models}
      onExpand={() => undefined} onHide={() => undefined} onModelSettings={onModelSettings} /></>)
    const label = state === 'available' ? '模型可用' : state === 'failed' ? '模型不可用' : state === 'configured' ? '已配置' : '检查模型中'
    expect(view.getAllByText(label)).toHaveLength(2)
    if (state === 'failed') {
      fireEvent.click(view.getAllByRole('button', { name: label })[0]!)
      expect(onModelSettings).toHaveBeenCalledTimes(1)
    }
  })
})
