// @vitest-environment jsdom
/** Catalog and custom provider creation through the existing DSH operations. */
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { AddProvider } from '../../client/settings/add-provider.tsx'
import { zh } from '../../client/locales.ts'
import { modelConnectionsFixture } from './model-connections-fixture.ts'
import type { ModelConnectionsStore } from '../../client/state/model-connections.ts'

const stores: ModelConnectionsStore[] = []
afterEach(() => { cleanup(); for (const store of stores.splice(0)) store.dispose() })
const click = (element: HTMLElement): Promise<void> => act(async () => { fireEvent.click(element) })

async function mount() {
  const fixture = modelConnectionsFixture(); stores.push(fixture.store)
  await fixture.store.start()
  const onAdded = vi.fn()
  const onClose = vi.fn()
  render(<AddProvider t={key => zh[key]} store={fixture.store} onAdded={onAdded} onClose={onClose} />)
  return { ...fixture, onAdded, onClose }
}

async function customDraft() {
  const fixture = await mount()
  await click(screen.getByRole('button', { name: '自定义服务商' }))
  fireEvent.change(screen.getByLabelText('服务商名称'), { target: { value: 'My provider' } })
  fireEvent.change(screen.getByLabelText('服务商标识'), { target: { value: 'my-provider' } })
  fireEvent.change(screen.getByLabelText('接口地址'), { target: { value: 'https://example.com/v1' } })
  fireEvent.change(screen.getByLabelText('API 密钥'), { target: { value: 'sk-test-key' } })
  return fixture
}

describe('add provider', () => {
  it('saves a provider from the catalog and checks it', async () => {
    const fixture = await mount()
    fireEvent.change(screen.getByLabelText('服务商'), { target: { value: 'new' } })
    fireEvent.change(screen.getByLabelText('API 密钥'), { target: { value: 'sk-test-key' } })
    await click(screen.getByRole('button', { name: '保存' }))
    expect(fixture.mutate).toHaveBeenCalledWith('llm-pi-ai', [
      { op: 'set', path: ['providers', 'new', 'apiKeyEnv'], value: 'NEW_API_KEY' },
    ], 1)
    expect(fixture.setKey).toHaveBeenCalledWith('NEW_API_KEY', 'sk-test-key')
    expect(fixture.onAdded).toHaveBeenCalledWith('new')
    expect(fixture.check).toHaveBeenCalledWith({ provider: 'new' })
  })

  it('discovers and selects custom models before saving', async () => {
    const fixture = await customDraft()
    await click(screen.getByRole('button', { name: '获取模型列表' }))
    expect(screen.getByRole('checkbox', { name: 'new-model' })).toBeTruthy()
    await click(screen.getByRole('button', { name: '保存' }))
    expect(fixture.mutate).toHaveBeenCalledWith('llm-pi-ai', [expect.objectContaining({
      path: ['providers', 'my-provider'], value: expect.objectContaining({ displayName: 'My provider',
        models: [{ id: 'new-model' }], api: 'openai-completions', apiKeyEnv: 'MY_PROVIDER_API_KEY' }),
    })], 1)
    expect(fixture.onAdded).toHaveBeenCalledWith('my-provider')
  })

  it('retains custom fields after discovery failure', async () => {
    const fixture = await customDraft()
    fixture.discover.mockResolvedValueOnce({ ok: false, error: { message: 'Unavailable' } } as never)
    await click(screen.getByRole('button', { name: '获取模型列表' }))
    expect(screen.getByRole('alert').textContent).toBe('模型列表获取失败，请检查地址和密钥')
    expect((screen.getByLabelText('服务商名称') as HTMLInputElement).value).toBe('My provider')
    expect(fixture.mutate).not.toHaveBeenCalled()
  })

  it('validates keys and retains a catalog draft after a conflict', async () => {
    const fixture = await mount()
    fireEvent.change(screen.getByLabelText('服务商'), { target: { value: 'new' } })
    fireEvent.change(screen.getByLabelText('API 密钥'), { target: { value: '中文' } })
    await click(screen.getByRole('button', { name: '保存' }))
    expect(fixture.mutate).not.toHaveBeenCalled()
    fixture.mutate.mockResolvedValueOnce({ ok: false, error: { code: 'settings/conflict', message: 'Changed' } } as never)
    fireEvent.change(screen.getByLabelText('API 密钥'), { target: { value: 'sk-test-key' } })
    await click(screen.getByRole('button', { name: '保存' }))
    expect(within(screen.getByRole('dialog')).getByRole('alert').textContent).toBe('配置已更新，请刷新后重新保存')
    expect((screen.getByLabelText('API 密钥') as HTMLInputElement).value).toBe('sk-test-key')
    expect(fixture.onAdded).not.toHaveBeenCalled()
  })

  it('closes on Escape', async () => {
    const fixture = await mount()
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' })
    expect(fixture.onClose).toHaveBeenCalledTimes(1)
  })
})
