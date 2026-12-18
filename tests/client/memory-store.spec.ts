import { describe, expect, it } from 'vitest'
import type { RemoteResult } from '@deepseek-ai/dsh-typert-protocol'
import type { AthenaMemoryRow, AthenaMemoryMutationValue } from '@athena/contracts'
import { MemoryStore, type MemoryRemoteFace } from '../../client/state/memory.ts'

function ok<T>(value: T): RemoteResult<T> {
  return { ok: true, value }
}

function proposal(): AthenaMemoryRow {
  return {
    memoryRequestId: 'request-1', category: 'other', content: '候选记忆', state: 'pending', saveOrigin: 'explicit',
    sourceToolCallId: 'tool-call-1', sourceSessionId: 'session-1', createdAt: '2026-11-12T00:00:00.000Z',
    updatedAt: '2026-11-12T00:00:00.000Z', revision: 4,
  }
}

function proposalFor(memoryRequestId: string, sourceToolCallId: string): AthenaMemoryRow {
  return { ...proposal(), memoryRequestId, sourceToolCallId }
}

function terminal(): AthenaMemoryMutationValue {
  return { memoryRequestId: 'request-1', state: 'rejected', revision: 5 }
}

function remoteFace(overrides: Partial<MemoryRemoteFace> = {}): MemoryRemoteFace {
  const emptyList = async () => ok({ items: [], counts: { active: 0, pending: 0, archived: 0 } })
  const emptyMutation = async () => ok({ state: 'active' as const, revision: 1 })
  return {
    memoryList: emptyList,
    memoryGet: async () => ok({ item: proposal(), state: 'pending', revision: 4 }),
    memorySaveFromUser: emptyMutation,
    memoryConfirm: emptyMutation,
    memoryEditPendingAndConfirm: emptyMutation,
    memoryReject: emptyMutation,
    memoryUpdate: emptyMutation,
    memoryArchive: emptyMutation,
    memoryRestore: emptyMutation,
    memoryPermanentlyDelete: emptyMutation,
    ...overrides,
  }
}

describe('Athena memory proposal cache', () => {
  it('hydrates every pending proposal from paged Host results on cold start', async () => {
    const requests: Array<{ state: string; cursor?: string }> = []
    const store = new MemoryStore(remoteFace({
      memoryList: async (request) => {
        requests.push(request)
        if (request.state !== 'pending') return ok({ items: [], counts: { active: 0, pending: 2, archived: 0 } })
        if (request.cursor === undefined) return ok({ items: [proposalFor('role', 'call-role')], nextCursor: 'next', counts: { active: 0, pending: 2, archived: 0 } })
        return ok({ items: [proposalFor('goal', 'call-goal')], counts: { active: 0, pending: 2, archived: 0 } })
      },
    }))

    await store.refreshPendingProposals()
    expect(store.proposalForToolCall('call-role')?.memoryRequestId).toBe('role')
    expect(store.proposalForToolCall('call-goal')?.memoryRequestId).toBe('goal')
    expect(requests.filter(request => request.state === 'pending')).toEqual([
      { state: 'pending', limit: 50 }, { state: 'pending', cursor: 'next', limit: 50 },
    ])
    store.dispose()
  })

  it('does not let a stale cold-start read restore a proposal after terminal mutation', async () => {
    let resolveFirst!: (value: RemoteResult<{ items: readonly AthenaMemoryRow[]; counts: { active: number; pending: number; archived: number } }>) => void
    let pendingCalls = 0
    const store = new MemoryStore(remoteFace({
      memoryList: async (request) => {
        if (request.state !== 'pending') return ok({ items: [], counts: { active: 0, pending: 1, archived: 0 } })
        pendingCalls += 1
        if (pendingCalls === 1) return await new Promise((resolve) => { resolveFirst = resolve })
        return ok({ items: [], counts: { active: 0, pending: 0, archived: 0 } })
      },
      memoryReject: async () => ok(terminal()),
    }))

    const coldRead = store.refreshPendingProposals()
    await Promise.resolve()
    expect(await store.reject(proposal())).toBe(true)
    resolveFirst(ok({ items: [proposal()], counts: { active: 0, pending: 1, archived: 0 } }))
    await coldRead
    expect(store.proposalForToolCall('tool-call-1')).toBeUndefined()
    store.dispose()
  })

  it('removes a rejected conversation proposal while the memory page is on active', async () => {
    const listRequests: Array<{ state: string }> = []
    let pending = true
    const store = new MemoryStore(remoteFace({
      memoryList: async (request) => {
        listRequests.push({ state: request.state })
        return ok({ items: request.state === 'pending' && pending ? [proposal()] : [], counts: { active: 0, pending: pending ? 1 : 0, archived: 0 } })
      },
      memoryReject: async () => { pending = false; return ok(terminal()) },
    }))

    await store.readProposal('request-1')
    expect(store.getSnapshot().state).toBe('active')
    expect(store.proposalForToolCall('tool-call-1')?.memoryRequestId).toBe('request-1')

    expect(await store.reject(proposal())).toBe(true)
    expect(store.proposalForToolCall('tool-call-1')).toBeUndefined()
    expect(listRequests.some(request => request.state === 'pending')).toBe(true)
    expect(listRequests.filter(request => request.state === 'active').length).toBeGreaterThan(0)
    store.dispose()
  })

  it('clears stale proposal cards when an event readback returns a terminal DTO', async () => {
    let getValue: AthenaMemoryMutationValue = { item: proposal(), state: 'pending', revision: 4 }
    const store = new MemoryStore(remoteFace({
      memoryGet: async () => ok(getValue),
      memoryList: async request => ok({ items: request.state === 'pending' && getValue.item?.state === 'pending' ? [getValue.item] : [], counts: { active: 0, pending: getValue.item?.state === 'pending' ? 1 : 0, archived: 0 } }),
    }))
    await store.readProposal('request-1')
    expect(store.proposalForToolCall('tool-call-1')).toBeDefined()

    getValue = terminal()
    await store.handleEvent({ seq: 9, type: 'memory/changed', at: '2026-11-12T00:00:01.000Z', payload: { memoryRequestId: 'request-1', memoryState: 'rejected' } })
    expect(store.proposalForToolCall('tool-call-1')).toBeUndefined()
    store.dispose()
  })
})

it('reveals a newly added memory after saving from a filtered archive', async () => {
  const store = new MemoryStore(remoteFace())
  await store.selectState('archived')
  store.setQuery('旧内容')
  expect(await store.save({ content: '交付前先检查版式' })).toBe(true)
  expect(store.getSnapshot()).toMatchObject({ state: 'active', query: '', notice: 'saved' })
  store.dispose()
})
