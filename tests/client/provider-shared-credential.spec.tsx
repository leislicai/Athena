// @vitest-environment jsdom
/** Deleting a provider that shares authentication preserves the other connection. */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import type { ModelConnectionsStore } from '../../client/state/model-connections.ts'
import { ModelConnectionsPage } from '../../client/settings/model-connections-page.tsx'
import { zh } from '../../client/locales.ts'
import { modelConnectionsFixture } from './model-connections-fixture.ts'

afterEach(cleanup)

it('removes only the selected profile and preserves its shared credential', async () => {
  const fixture = modelConnectionsFixture()
  await fixture.store.start()
  try {
    const base = fixture.store.getSnapshot()
    const first = base.providers.find(provider => provider.provider === 'test')!
    const second = { ...first, provider: 'test-copy', models: [], row: { ...first.row,
      entry: { ...first.row.entry, provider: 'test-copy', displayName: 'Empty', settingsPath: ['providers', 'test-copy'] } } }
    const snapshot = { ...base, providers: [first, second] }
    const removeCredential = vi.fn()
    const writeSettings = vi.fn(async () => ({ kind: 'written' }))
    const store = {
      settings: fixture.store.settings, schema: fixture.store.schema,
      operations: { ...fixture.store.operations, removeCredential, writeSettings },
      deriveKeyRef: () => 'TEST_API_KEY', getSnapshot: () => snapshot, subscribe: () => () => undefined,
      refresh: vi.fn(async () => undefined),
    } as unknown as ModelConnectionsStore
    render(<ModelConnectionsPage t={key => zh[key]} store={store} conversation={fixture.conversation as never} />)
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: `Empty · ${zh['catalog.more']}` })) })
    await act(async () => { fireEvent.click(screen.getByRole('menuitem', { name: zh['catalog.delete'] })) })
    expect(writeSettings).not.toHaveBeenCalled()
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: zh['catalog.delete'] })) })
    expect(removeCredential).not.toHaveBeenCalled()
    expect(writeSettings).toHaveBeenCalledWith('llm-pi-ai', [{ op: 'unset', path: ['providers', 'test-copy'] }], 1)
    expect(screen.getByRole('button', { name: /Test.*可用/ })).toBeTruthy()
  } finally { fixture.store.dispose() }
})
