import { describe, expect, it, vi } from 'vitest'
import { AssistantStore } from '../../client/state/assistants.ts'

const assistant = { assistantId: 'assistant-a', category: 'general', name: 'General helper', state: 'active', headVersionId: 'version-2', headVersion: 2, createdAt: '2026-11-13T00:00:00.000Z', updatedAt: '2026-11-13T00:00:00.000Z' }
const version = { ...assistant, versionId: 'version-2', version: 2, description: '', role: '', instructions: '', methodSteps: [], inputRequirements: [], deliverableRequirements: [], skillNames: [], toolProfileKey: 'read-only', toolProfileVersion: 'p1', skillSnapshots: [], createdBy: 'user' }
const result = <T>(value: T) => ({ ok: true as const, value })

function createRemote(overrides: Record<string, unknown> = {}) {
  return {
    assistantOptionsGet: vi.fn(async () => result({ skills: [], toolProfiles: [], defaults: [{ category: 'general', assistantId: 'assistant-a', versionId: 'version-2', defaultRevision: 7 }] })),
    assistantsList: vi.fn(async () => result({ items: [assistant] })),
    assistantGet: vi.fn(async () => result({ assistant, head: version, versions: [version] })),
    assistantCreate: vi.fn(async () => result({ assistant, version })),
    assistantVersionSave: vi.fn(async () => result({ assistant, version })),
    assistantStateSet: vi.fn(async () => result({ assistant })),
    assistantClone: vi.fn(async () => result({ assistant: { ...assistant, assistantId: 'assistant-copy', headVersionId: 'version-1', headVersion: 1 }, version: { ...version, assistantId: 'assistant-copy', versionId: 'version-1', version: 1 } })),
    assistantDefaultSet: vi.fn(async () => result({ category: 'general', assistantId: 'assistant-a', versionId: 'version-2', defaultRevision: 8 })),
    assistantRequestSelectionSet: vi.fn(async () => result({})),
    assistantRequestSelectionClear: vi.fn(async () => result({ cleared: true })),
    taskAssistantSelectionGet: vi.fn(async () => result({ taskId: 'task-a', selectionRevision: 4, appliesTo: 'next-execution' })),
    taskAssistantSelectionSet: vi.fn(async () => result({ taskId: 'task-a', assistantId: 'assistant-a', versionId: 'version-2', selectionRevision: 5, appliesTo: 'next-execution' })),
    executionAssistantGet: vi.fn(async () => result({ adoptionStatus: 'not-recorded' })),
    ...overrides,
  }
}

describe('assistant store', () => {
  it('ignores a late detail response after the user switches assistants', async () => {
    let resolveFirst!: (value: ReturnType<typeof result>) => void
    let resolveSecond!: (value: ReturnType<typeof result>) => void
    const remote = createRemote({
      assistantGet: vi.fn(({ assistantId }: { assistantId: string }) => new Promise((resolve) => {
        if (assistantId === 'assistant-a') resolveFirst = resolve as typeof resolveFirst
        else resolveSecond = resolve as typeof resolveSecond
      })),
    })
    const store = new AssistantStore(remote as never)

    const firstRequest = store.loadDetail('assistant-a')
    const secondRequest = store.loadDetail('assistant-b')
    resolveSecond(result({ assistant: { ...assistant, assistantId: 'assistant-b', name: 'Second helper' }, head: version, versions: [version] }))
    await secondRequest
    resolveFirst(result({ assistant, head: version, versions: [version] }))
    await firstRequest

    expect(store.getSnapshot().detail?.assistant.assistantId).toBe('assistant-b')
    expect(store.getSnapshot().detail?.assistant.name).toBe('Second helper')
  })

  it('clones the exact viewed version into an independent first version', async () => {
    const copy = { assistant: { ...assistant, assistantId: 'assistant-copy', headVersionId: 'version-1', headVersion: 1 }, head: { ...version, assistantId: 'assistant-copy', versionId: 'version-1', version: 1 }, versions: [{ ...version, assistantId: 'assistant-copy', versionId: 'version-1', version: 1 }] }
    const remote = createRemote({ assistantGet: vi.fn(async ({ assistantId }: { assistantId: string }) => result(assistantId === 'assistant-copy' ? copy : { assistant, head: version, versions: [version] })) })
    const store = new AssistantStore(remote as never)
    await store.load('session-a')
    const detail = { assistant: assistant as never, head: version as never, versions: [version as never] }

    await expect(store.clone(detail, 'version-1')).resolves.toBe(true)

    expect(remote.assistantClone).toHaveBeenCalledWith({ sourceAssistantId: 'assistant-a', sourceVersionId: 'version-1' })
    expect(store.getSnapshot().detail?.assistant.assistantId).toBe('assistant-copy')
    expect(store.getSnapshot().detail?.head.version).toBe(1)
  })

  it('uses the Host default revision and the task selection revision for their CAS writes', async () => {
    const remote = createRemote()
    const store = new AssistantStore(remote as never)
    await store.load('session-a')

    await expect(store.setDefault('general', 'assistant-a', 'version-2')).resolves.toBe(true)
    await expect(store.setTaskSelection('task-a', { assistantId: 'assistant-a', versionId: 'version-2' })).resolves.toBe(true)

    expect(remote.assistantDefaultSet).toHaveBeenCalledWith({ category: 'general', assistantId: 'assistant-a', versionId: 'version-2', expectedDefaultRevision: 7 })
    expect(remote.taskAssistantSelectionSet).toHaveBeenCalledWith({ taskId: 'task-a', expectedSelectionRevision: 4, assistantId: 'assistant-a', versionId: 'version-2' })
  })

  it('keeps legacy execution adoption explicitly unrecorded', async () => {
    const remote = createRemote()
    const store = new AssistantStore(remote as never)

    await store.loadExecution('execution-old')

    expect(store.getSnapshot().executions['execution-old']).toEqual({ adoptionStatus: 'not-recorded' })
    expect(store.getSnapshot().executions['execution-old']?.assistant).toBeUndefined()
  })

  it('refreshes the catalogue without dropping cached execution adoption pins', async () => {
    const refreshed = { ...assistant, assistantId: 'assistant-new', name: 'New helper', headVersionId: 'version-new', headVersion: 1 }
    const remote = createRemote({
      assistantsList: vi.fn()
        .mockResolvedValueOnce(result({ items: [assistant] }))
        .mockResolvedValueOnce(result({ items: [assistant, refreshed] })),
      executionAssistantGet: vi.fn(async () => result({ adoptionStatus: 'adopted', assistant: version, adoption: {
        executionId: 'execution-pinned', assistantId: 'assistant-a', versionId: 'version-2', version: 2, adoptionStatus: 'adopted',
      } })),
    })
    const store = new AssistantStore(remote as never)
    await store.load('session-a')
    await store.loadExecution('execution-pinned')
    const pinnedAdoption = store.getSnapshot().executions['execution-pinned']

    await store.load('session-a')

    expect(store.getSnapshot().assistants.map(item => item.assistantId)).toEqual(['assistant-a', 'assistant-new'])
    expect(store.getSnapshot().executions['execution-pinned']).toEqual(pinnedAdoption)
  })

  it('uses the latest directory and draft version when two refreshes overlap', async () => {
    const updated = { ...assistant, name: 'Updated helper', headVersionId: 'version-3', headVersion: 3 }
    let resolveOld!: (value: ReturnType<typeof result<{ items: typeof assistant[] }>>) => void
    const remote = createRemote({
      assistantsList: vi.fn()
        .mockResolvedValueOnce(result({ items: [assistant] }))
        .mockImplementationOnce(() => new Promise(resolve => { resolveOld = resolve }))
        .mockResolvedValueOnce(result({ items: [updated] }))
        .mockResolvedValueOnce(result({ items: [] })),
    })
    const store = new AssistantStore(remote as never)
    await store.load('session-a')
    store.setRequestChoice({ assistantId: assistant.assistantId, versionId: assistant.headVersionId })
    const old = store.load()
    await store.load()
    resolveOld(result({ items: [assistant] }))
    await old

    expect(store.getSnapshot().assistants).toEqual([updated])
    expect(store.getSnapshot().requestChoice?.versionId).toBe('version-3')
    await store.load()
    expect(store.getSnapshot().requestChoice).toBeNull()
  })

  it('refreshes a pending current adoption until the applied route is recorded', async () => {
    const pending = { adoptionStatus: 'adopted', assistant: version, adoption: { executionId: 'execution-a', assistantId: 'assistant-a', versionId: 'version-2', version: 2, adoptionStatus: 'adopted' } }
    const actual = { ...pending, adoption: { ...pending.adoption, appliedModel: { label: 'Readable model' } } }
    let executionGetCalls = 0
    const executionGet = vi.fn(async () => {
      executionGetCalls += 1
      return result(executionGetCalls === 1 ? pending : actual)
    })
    const remote = createRemote({
      taskAssistantSelectionGet: vi.fn(async () => result({ taskId: 'task-a', selectionRevision: 4, appliesTo: 'next-execution', currentExecution: pending.adoption })),
      executionAssistantGet: executionGet,
    })
    const store = new AssistantStore(remote as never)

    await store.loadTaskSelection('task-a', { forceExecutionRefresh: true })
    expect(store.getSnapshot().executions['execution-a']?.adoption?.appliedModel).toBeUndefined()
    await store.loadExecution('execution-a', true)

    expect(remote.executionAssistantGet).toHaveBeenCalledTimes(2)
    expect(store.getSnapshot().executions['execution-a']?.adoption?.appliedModel?.label).toBe('Readable model')
  })

  it('reads the new current pin after the next execution changes', async () => {
    const taskSelection = vi.fn()
      .mockResolvedValueOnce(result({ taskId: 'task-a', selectionRevision: 4, appliesTo: 'next-execution', currentExecution: { executionId: 'execution-old' } }))
      .mockResolvedValueOnce(result({ taskId: 'task-a', selectionRevision: 4, appliesTo: 'next-execution', currentExecution: { executionId: 'execution-new' } }))
    const executionGet = vi.fn(async ({ executionId }: { executionId: string }) => result({ adoptionStatus: 'adopted', assistant: version, adoption: {
      executionId, assistantId: 'assistant-a', versionId: 'version-2', version: 2, adoptionStatus: 'adopted', appliedModel: { label: 'Readable model' },
    } }))
    const remote = createRemote({ taskAssistantSelectionGet: taskSelection, executionAssistantGet: executionGet })
    const store = new AssistantStore(remote as never)

    await store.loadTaskSelection('task-a', { forceExecutionRefresh: true })
    await store.loadTaskSelection('task-a', { forceExecutionRefresh: true })

    expect(store.getSnapshot().taskSelections['task-a']?.currentExecution?.executionId).toBe('execution-new')
    expect(store.getSnapshot().executions['execution-new']?.adoption?.executionId).toBe('execution-new')
  })
})
