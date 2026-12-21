// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, it, expect, vi } from 'vitest'
import { IdentityProvider, avatarFromFile } from '../../client/shell/identity.tsx'
import { QuickFlyout } from '../../client/shell/quick-flyout.tsx'
import { QuickBar } from '../../client/shell/quick-bar.tsx'
import { Topbar } from '../../client/shell/topbar.tsx'
import { IdentityStore, DEFAULT_IDENTITY } from '../../client/state/identity.ts'
import { MemoryStore } from '../../client/state/memory.ts'
import { zh, type AthenaKey } from '../../client/locales.ts'
import { modelConnectionsFixture } from './model-connections-fixture.ts'

afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals() })
const t = (key: AthenaKey) => zh[key]
const click = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }))
const change = (key: AthenaKey, value: string) => fireEvent.change(screen.getByLabelText(t(key)), { target: { value } })

async function mount(quick = false, initial = DEFAULT_IDENTITY) {
  const models = modelConnectionsFixture()
  const save = vi.fn(async (value: typeof DEFAULT_IDENTITY) => ({ ok: true as const, value: { ...value, revision: value.revision + 1 } }))
  const store = new IdentityStore({ get: async () => ({ ok: true, value: initial }), save })
  await store.load()
  const memory = new MemoryStore({} as never)
  const load = vi.spyOn(memory, 'load').mockResolvedValue(undefined)
  const onClose = vi.fn()
  const header = { t, models: models.store.getSnapshot(), onModelSettings: vi.fn() }
  const view = render(<IdentityProvider store={store} memory={memory} onOpenTask={vi.fn()}>
    {quick ? <main><QuickBar {...header} onExpand={vi.fn()} onHide={vi.fn()}/></main> :
      <><Topbar {...header} title="chat" onQuick={vi.fn()}/>
        <QuickFlyout {...header} onClose={onClose}><input aria-label="work" defaultValue="draft"/></QuickFlyout></>}
    </IdentityProvider>)
  return { store, save, load, onClose, dispose: () => { view.unmount(); memory.dispose(); models.store.dispose() } }
}

it('updates the flyout and chat identity together, preserving the underlying work draft and style', async () => {
  const { save, dispose } = await mount()
  expect(screen.queryByText('记忆')).toBeNull()
  expect(screen.queryByText('设置')).toBeNull()
  const work = screen.getByLabelText('work')
  click('编辑身份')
  change('identity.name', '   ')
  expect(screen.getByRole('button', { name: '保存' })).toHaveProperty('disabled', true)
  change('identity.name', ' 小雅 ')
  click('简洁直接')
  click('保存')
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  expect(save).toHaveBeenCalledWith({ name: '小雅', style: t('identity.briefText'), avatar: '', revision: 0 })
  expect(screen.getAllByText('小雅')).toHaveLength(2)
  expect(screen.getByLabelText('work')).toBe(work)
  click('编辑身份')
  expect(screen.getByLabelText('沟通风格')).toHaveProperty('value', t('identity.briefText'))
  click('返回')
  dispose()
})

it('opens the existing memory manager inside the compact panel and preserves unsaved changes on return', async () => {
  const { load, save, dispose } = await mount(true)
  click('编辑身份')
  change('identity.style', '用业务用语')
  click(/^记忆/)
  expect(load).toHaveBeenCalledOnce()
  expect(document.activeElement).toBe(screen.getByRole('button',{name:'返回'}))
  expect(within(screen.getByRole('dialog')).getByRole('button', { name: '添加记忆' })).toBeTruthy()
  click('返回')
  expect(document.activeElement).toBe(screen.getByRole('button',{name:/^记忆/}))
  expect(screen.getByLabelText('沟通风格')).toHaveProperty('value', '用业务用语')
  click('返回')
  expect(document.activeElement).toBe(screen.getByRole('button',{name:'继续编辑'}))
  click('继续编辑')
  expect(document.activeElement).toBe(screen.getByLabelText(t('identity.name')))
  expect(screen.getByLabelText('沟通风格')).toHaveProperty('value', '用业务用语')
  click('返回')
  click('放弃更改')
  expect(save).not.toHaveBeenCalled()
  expect(screen.queryByRole('dialog')).toBeNull()
  dispose()
})

it('keeps a failed save editable and restores a custom picture only after a successful save', async () => {
  const avatar = 'data:image/jpeg;base64,/9j/AA=='
  const { store, save, dispose } = await mount(false, { ...DEFAULT_IDENTITY, avatar })
  save.mockRejectedValueOnce(new Error('offline'))
  click('编辑身份')
  click('恢复默认头像')
  click('保存')
  await screen.findByRole('alert')
  expect(store.getSnapshot().value.avatar).toBe(avatar)
  click('保存')
  await waitFor(() => expect(store.getSnapshot().value.avatar).toBe(''))
  dispose()
})

it('closes the identity sheet on Escape without dismissing the parent panel', async () => {
  const { onClose, dispose } = await mount()
  click('编辑身份')
  fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' })
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(onClose).not.toHaveBeenCalled()
  dispose()
})

it('validates picture type and size before decoding, and crops the center to a limited JPEG', async () => {
  const close = vi.fn(), drawImage = vi.fn()
  const bitmap = { width: 400, height: 200, close }
  const decode = vi.fn(async () => bitmap)
  vi.stubGlobal('createImageBitmap', decode)
  await expect(avatarFromFile(new File(['x'], 'x.svg', { type: 'image/svg+xml' }))).rejects.toThrow()
  await expect(avatarFromFile({ type: 'image/png', size: 12 * 1024 * 1024 } as File)).rejects.toThrow()
  expect(decode).not.toHaveBeenCalled()
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ drawImage, fillRect: vi.fn() } as never)
  vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue('data:image/jpeg;base64,/9j/AA==')
  await expect(avatarFromFile(new File(['x'], 'x.png', { type: 'image/png' }))).resolves.toMatch(/^data:image\/jpeg/)
  expect(drawImage).toHaveBeenCalledWith(bitmap, 100, 0, 200, 200, 0, 0, 256, 256)
  expect(close).toHaveBeenCalledOnce()
})
