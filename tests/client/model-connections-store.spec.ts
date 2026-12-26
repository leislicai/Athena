/** Shared provider display states, automatic probes and refresh lifecycle. */
import { afterEach, describe, expect, it } from 'vitest'
import { connectionIndicator, providerDisplayState, type ModelConnectionsStore } from '../../client/state/model-connections.ts'
import { modelConnectionsFixture } from './model-connections-fixture.ts'

const stores: ModelConnectionsStore[] = []
afterEach(() => { for (const store of stores.splice(0)) store.dispose() })

describe('shared model state', () => {
  it.each([
    [null, 'status.modelUnavailable'], ['unconfigured', 'status.modelUnavailable'],
    ['failed', 'status.modelUnavailable'], ['configured', 'connections.configured'],
    ['checking', 'status.modelChecking'], ['available', 'status.modelAvailable'],
  ] as const)('shows the model state %s', (currentState, key) => {
    expect(connectionIndicator({ currentState }).key).toBe(key)
  })

  it('shows model loading while the provider directory is loading', () => {
    expect(connectionIndicator({ currentState: null, loading: true }).key).toBe('status.modelChecking')
    expect(connectionIndicator({ currentState: 'available', loading: true }).key).toBe('status.modelAvailable')
  })

  it.each(['unchecked', 'checking', 'available', 'failed'] as const)('joins configured %s', (state) => {
    expect(providerDisplayState({ credential: { configured: true } } as never, { status: { state } } as never))
      .toBe(state === 'unchecked' ? 'configured' : state)
    expect(providerDisplayState({} as never, { status: { state } } as never)).toBe('unconfigured')
  })

  it('checks the current configured route and follows backend failures without a retry loop', async () => {
    const fixture = modelConnectionsFixture('unchecked'); stores.push(fixture.store)
    await fixture.store.start()
    await new Promise(resolve => setTimeout(resolve, 0))
    expect(fixture.check).toHaveBeenCalledTimes(1)
    fixture.setHealth({ revision: 2, providers: [{ provider: 'test',
      key: { ref: 'TEST_API_KEY', masked: 'masked', source: 'file', writable: true },
      status: { state: 'failed', reason: 'quota' } }] })
    await fixture.store.refresh()
    expect(fixture.store.getSnapshot().currentReason).toBe('quota')
    expect(fixture.check).toHaveBeenCalledTimes(1)
  })

  it('refreshes pushed changes and detaches on disposal', async () => {
    const fixture = modelConnectionsFixture(); stores.push(fixture.store)
    await fixture.store.start()
    const calls = fixture.modelCatalog.mock.calls.length
    fixture.events.get('llm/models-updated')?.()
    await new Promise(resolve => setTimeout(resolve, 0))
    expect(fixture.modelCatalog.mock.calls.length).toBe(calls + 1)
    fixture.store.dispose()
    const snapshot = fixture.store.getSnapshot()
    expect(fixture.events.size).toBe(0)
    await fixture.store.refresh()
    expect(fixture.store.getSnapshot()).toBe(snapshot)
  })

  it('leaves the whole workspace alone for stream updates but still follows model selection', async () => {
    const fixture = modelConnectionsFixture()
    stores.push(fixture.store)
    await fixture.store.start()
    const previous = fixture.store.getSnapshot()
    for (let i = 0; i < 100; i++) fixture.conversation.notify()
    expect(fixture.store.getSnapshot()).toBe(previous)
    Object.assign(fixture.conversation.getSnapshot(), { modelSelection: {
      next: { provider: 'test', model: 'm1', reasoningEffort: 'low' },
    } })
    fixture.conversation.notify()
    expect(fixture.store.getSnapshot().current?.reasoningEffort).toBe('low')
  })
})
