/** Settings directories load before a work session or capability discovery settles. */
import { expect, it, vi } from 'vitest'
import { AssistantStore } from '../../client/state/assistants.ts'

const items = [
  { assistantId: 'default-general', name: '通用助手', origin: 'default' },
  { assistantId: 'personal-general', name: '我的助手', origin: 'personal' },
]

it('loads default and personal assistants without a work session', async () => {
  const remote = {
    assistantsList: vi.fn(async () => ({ ok: true, value: { items } })),
    assistantOptionsGet: vi.fn(async () => ({ ok: true, value: { skills: [], tools: [], toolProfiles: [], defaults: [] } })),
  }
  const store = new AssistantStore(remote as never)
  await store.load()
  expect(remote.assistantsList).toHaveBeenCalledWith({ includeDisabled: true })
  expect(remote.assistantOptionsGet).toHaveBeenCalledWith({})
  expect(store.getSnapshot().sessionId).toBeNull()
  expect(store.getSnapshot().assistants).toEqual(items)
  expect(store.getSnapshot().loading).toBe(false)
  store.dispose()
})

it('shows the directory before capability options finish loading', async () => {
  let finish!: (value: unknown) => void
  const options = new Promise(resolve => { finish = resolve })
  const remote = {
    assistantsList: vi.fn(async () => ({ ok: true, value: { items } })),
    assistantOptionsGet: vi.fn(() => options),
  }
  const store = new AssistantStore(remote as never)
  const loading = store.load()
  await Promise.resolve()
  expect(store.getSnapshot().assistants).toEqual(items)
  expect(store.getSnapshot().loading).toBe(true)
  finish({ ok: true, value: { skills: [], tools: [], toolProfiles: [], defaults: [] } })
  await loading
  expect(store.getSnapshot().loading).toBe(false)
  store.dispose()
})
