import { describe, expect, it, vi } from 'vitest'
import type { RemoteResult, RemoteStreamHandle } from '@deepseek-ai/dsh-typert-protocol'
import type {
  AthenaActivityItem,
  AthenaActivityListRequest,
  AthenaActivityListValue,
  AthenaTaskQueryRequest,
  AthenaTaskQueryValue,
  AthenaTaskSummary,
  AthenaPlanApproveRequest,
  AthenaPlanValue,
  AthenaWorkStreamFrame,
  AthenaContextPreviewValue,
  AthenaContextExecutionSnapshotValue,
  AthenaContextRequestSnapshotValue,
  AthenaContextSnapshot,
  AthenaArtifactValue,
  AthenaMessageArtifactsBatchGetRequest,
} from '@athena/contracts'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { brandString } from '@deepseek-ai/dsh-brand'
import { WorkStore, type WorkRemoteFace } from '../../client/state/work.ts'
import { recordsForConversation } from '../../client/state/work-cards.ts'

function ok<T>(value: T): RemoteResult<T> {
  return { ok: true, value }
}

function task(taskId: string, pinned = false): AthenaTaskSummary {
  return {
    taskId,
    pinned,
    title: taskId,
    status: 'confirmed',
    complexity: 'simple',
    stepCounts: { total: 0, done: 0 },
    resultCount: 1,
    nextText: '已完成',
    detailRevision: 1,
    summaryText: '',
    summarySourceRevision: 1,
    summaryStatus: 'current',
    lastActivityAt: '2026-11-11T01:00:00.000Z',
    updatedAt: '2026-11-11T01:00:00.000Z',
  }
}

function activity(seq: number): AthenaActivityItem {
  return {
    seq,
    at: `2026-11-11T01:00:${String(seq).padStart(2, '0')}.000Z`,
    type: 'task.confirmed',
    taskId: 'task-a',
    summary: `已确认 ${seq}`,
  }
}

function streamHandle(): RemoteStreamHandle<AthenaWorkStreamFrame, never> {
  return streamHandleWithPush(() => {})
}

function streamHandleWithPush(
  onCreated: (push: (frame: AthenaWorkStreamFrame) => void) => void,
): RemoteStreamHandle<AthenaWorkStreamFrame, never> {
  let pushFrame: (frame: AthenaWorkStreamFrame) => void = () => {}
  const queue: AthenaWorkStreamFrame[] = []
  let wake: (() => void) | undefined
  let ended = false
  pushFrame = (frame) => { queue.push(frame); wake?.(); wake = undefined }
  onCreated(pushFrame)
  return {
    async *[Symbol.asyncIterator]() {
      while (!ended) {
        if (queue.length) { yield queue.shift()!; continue }
        await new Promise<void>((resolve) => { wake = resolve })
      }
    },
    send: () => {},
    end: () => {},
    dispose: () => { ended = true; wake?.() },
  }
}

function remoteFace(options: {
  readonly taskPages?: readonly AthenaTaskQueryValue[]
  readonly activityPages?: readonly AthenaActivityListValue[]
  readonly taskRequests?: AthenaTaskQueryRequest[]
  readonly activityRequests?: AthenaActivityListRequest[]
  readonly planApproveRequests?: AthenaPlanApproveRequest[]
  readonly contextRequestPages?: readonly AthenaContextRequestSnapshotValue[]
  readonly contextExecutionPages?: readonly AthenaContextExecutionSnapshotValue[]
  readonly onWorkEventPush?: (push: (frame: AthenaWorkStreamFrame) => void) => void
} = {}): WorkRemoteFace {
  const taskPages = [...(options.taskPages ?? [])]
  const activityPages = [...(options.activityPages ?? [])]
  const contextRequestPages = [...(options.contextRequestPages ?? [])]
  const contextExecutionPages = [...(options.contextExecutionPages ?? [])]
  return {
    workToday: async () => ok({ groups: { needsYou: [], active: [], needsMaterials: [], needsResume: [] } }),
    workFocusGet: async () => ok({}),
    workConversationGet: async () => ok({ sessionId: 'session-a', tasks: [], bindings: [], plans: [], results: [] }),
    taskGet: async () => { throw new Error('unexpected taskGet') },
    taskSelect: async () => { throw new Error('unexpected taskSelect') },
    planGet: async () => { throw new Error('unexpected planGet') },
    planRevise: async () => { throw new Error('unexpected planRevise') },
    planApprove: async (request) => {
      options.planApproveRequests?.push(request)
      return ok({ focus: {} })
    },
    taskConfirmResult: async () => { throw new Error('unexpected taskConfirmResult') },
    taskCancel: async () => { throw new Error('unexpected taskCancel') },
    taskPause: async () => { throw new Error('unexpected taskPause') },
    taskResume: async () => { throw new Error('unexpected taskResume') },
    taskAddRequirement: async () => { throw new Error('unexpected taskAddRequirement') },
    taskPin: async () => { throw new Error('unexpected taskPin') },
    taskQuery: async (request) => {
      options.taskRequests?.push(request)
      return ok(taskPages.shift() ?? { items: [] })
    },
    activityList: async (request) => {
      options.activityRequests?.push(request)
      return ok(activityPages.shift() ?? { items: [], nextAfterSeq: request.afterSeq ?? 0 })
    },
    contextPreview: async () => ok({
      effective: { requirements: [], libraryRefs: [], memoryRefs: [] },
    } satisfies AthenaContextPreviewValue),
    contextMemorySelectionGet: async request => ok({ taskId: request.taskId, detailRevision: 1, selectionRevision: 1,
      mode: 'automatic', memoryIds: [], excludedMemoryIds: [], effective: [], available: [] }),
    contextMemorySelectionSet: async () => { throw new Error('unexpected contextMemorySelectionSet') },
    contextExecutionSnapshotGet: async () => ok(contextExecutionPages.shift() ?? { requests: [] }),
    contextRequestSnapshotGet: async () => ok(contextRequestPages.shift() ?? { snapshots: [] }),
    workEvents: () => options.onWorkEventPush ? streamHandleWithPush(options.onWorkEventPush) : streamHandle(),
  }
}

function snapshot(snapshotId: string, step: number, requestId = 'request-a', executionId?: string): AthenaContextSnapshot {
  return {
    snapshotId, sessionId: brandString<SessionId>('session-a'), requestId, requestSeries: 1, turn: 1, step,
    ...(executionId === undefined ? {} : { taskId: 'task-a', executionId }),
    createdAt: `2026-11-12T00:00:0${String(step)}.000Z`, fileSelectionRevision: 1, memorySelectionRevision: 1,
    files: [], memories: [], contextText: 'persisted context', effective: { requirements: [] }, requirements: [], planSteps: [],
  }
}

describe('Athena M2B work state', () => {
  it('reads current state on subscription without refreshing the drawer for historical events', async () => {
    let push!: (frame: AthenaWorkStreamFrame) => void
    const taskRequests: AthenaTaskQueryRequest[] = []
    const memoryEvents: string[] = []
    const store = new WorkStore(remoteFace({ taskRequests, onWorkEventPush: (callback) => { push = callback } }))
    store.setMemoryEventHandler((event) => { memoryEvents.push(event.type) })
    store.start()
    push({ type: 'subscribed', lastSeq: 100 })
    await new Promise(resolve => setTimeout(resolve, 0))
    taskRequests.length = 0

    const historicalTypes = ['workspace.ready', 'execution.progress', 'memory/changed'] as const
    for (const [index, type] of historicalTypes.entries()) {
      push({ type: 'event', event: { seq: index + 1, type, at: '2026-11-16T00:00:00.000Z', taskId: 'task-a', payload: {} } })
      await new Promise(resolve => setTimeout(resolve, 0))
    }
    expect(taskRequests).toHaveLength(0)
    expect(store.getSnapshot().artifactRevision).toBe(0)
    expect(store.getSnapshot().assistantAdoptionRevision).toBe(0)
    expect(memoryEvents).toEqual([])

    push({ type: 'event', event: { seq: 101, type: 'execution.progress', at: '2026-11-16T00:00:01.000Z', taskId: 'task-a', payload: {} } })
    await new Promise(resolve => setTimeout(resolve, 0))
    expect(taskRequests).toHaveLength(2)
    expect(store.getSnapshot().assistantAdoptionRevision).toBe(1)
    store.dispose()
  })

  it('advances assistant adoption revision for execution lifecycle events', async () => {
    let push!: (frame: AthenaWorkStreamFrame) => void
    const store = new WorkStore(remoteFace({ onWorkEventPush: (callback) => { push = callback } }))
    store.start()
    const eventTypes = ['plan.approved', 'execution.started', 'execution.progress'] as const
    for (const [index, type] of eventTypes.entries()) {
      push({ type: 'event', event: { seq: index + 1, type, at: '2026-11-13T00:00:00.000Z', taskId: 'task-a', payload: {} } })
      await new Promise(resolve => setTimeout(resolve, 0))
      expect(store.getSnapshot().assistantAdoptionRevision).toBe(index + 1)
    }
    store.dispose()
  })

  it('follows the latest request step until a history step is explicitly selected', async () => {
    const first = snapshot('request-step-1', 1)
    const second = snapshot('request-step-2', 2)
    const third = snapshot('request-step-3', 3)
    const store = new WorkStore(remoteFace({ contextRequestPages: [
      { latest: first, snapshots: [first] },
      { latest: second, snapshots: [first, second] },
      { latest: third, snapshots: [first, second, third] },
    ] }))

    await store.loadRequestContext('request-a')
    expect(store.getSnapshot().selectedRequestSnapshotId).toBeNull()
    await store.loadRequestContext('request-a')
    expect(store.getSnapshot().requestContext?.latest?.snapshotId).toBe('request-step-2')
    expect(store.getSnapshot().selectedRequestSnapshotId).toBeNull()

    store.selectRequestSnapshot(first.snapshotId)
    await store.loadRequestContext('request-a')
    expect(store.getSnapshot().selectedRequestSnapshotId).toBe(first.snapshotId)
    expect(store.getSnapshot().requestContext?.latest?.snapshotId).toBe('request-step-3')
    store.selectRequestSnapshot(null)
    expect(store.getSnapshot().selectedRequestSnapshotId).toBeNull()
  })

  it('follows the latest execution step unless the user pins a history step', async () => {
    const first = snapshot('execution-step-1', 1, 'request-a', 'execution-a')
    const second = snapshot('execution-step-2', 2, 'request-a', 'execution-a')
    const third = snapshot('execution-step-3', 3, 'request-a', 'execution-a')
    const store = new WorkStore(remoteFace({ contextExecutionPages: [
      { latestRequest: first, requests: [first] },
      { latestRequest: second, requests: [first, second] },
      { latestRequest: third, requests: [first, second, third] },
    ] }))

    await store.loadContext('task-a', 'execution-a')
    expect(store.getSnapshot().selectedContextSnapshotId).toBeNull()
    await store.loadContext('task-a', 'execution-a')
    expect(store.getSnapshot().executionContext?.latestRequest?.snapshotId).toBe('execution-step-2')
    expect(store.getSnapshot().selectedContextSnapshotId).toBeNull()

    store.selectContextSnapshot(first.snapshotId)
    await store.loadContext('task-a', 'execution-a')
    expect(store.getSnapshot().selectedContextSnapshotId).toBe(first.snapshotId)
    expect(store.getSnapshot().executionContext?.latestRequest?.snapshotId).toBe('execution-step-3')
    store.selectContextSnapshot(null)
    expect(store.getSnapshot().selectedContextSnapshotId).toBeNull()
  })

  it('loads all-work pages with the Host cursor and deduplicates task rows', async () => {
    const requests: AthenaTaskQueryRequest[] = []
    const store = new WorkStore(remoteFace({
      taskRequests: requests,
      taskPages: [
        { items: [task('task-a'), task('task-b')], nextCursor: 'cursor-a' },
        { items: [task('task-b'), task('task-c')] },
      ],
    }))

    await store.loadTaskList('all')
    await store.loadTaskList('all', true)

    expect(requests).toEqual([{ scope: 'all' }, { scope: 'all', cursor: 'cursor-a' }])
    expect(store.getSnapshot().taskList?.map(item => item.taskId)).toEqual(['task-a', 'task-b', 'task-c'])
  })

  it('sends the input selection revision shown with a plan when approving', async () => {
    const requests: AthenaPlanApproveRequest[] = []
    const store = new WorkStore(remoteFace({ planApproveRequests: requests }))
    const plan: AthenaPlanValue = {
      planId: 'plan-a', taskId: 'task-a', version: 3, status: 'proposed', summary: 'Use selected material', steps: [],
      inputSelectionRevision: 7, inputRefs: [], createdAt: '2026-11-11T01:00:00.000Z',
    }

    await store.approvePlan(plan)

    expect(requests).toEqual([{ planId: 'plan-a', expectedVersion: 3, expectedInputRevision: 7 }])
  })

  it('refreshes message artifact versions when switching sessions', async () => {
    const artifact: AthenaArtifactValue = { artifactId: 'artifact-a', kind: 'deliverable', fileId: 'file-a',
      versionId: 'file-a-v1', name: 'report.docx', mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      sha256: 'sha-v1', taskId: 'task-a', executionId: 'execution-a', createdAt: '2026-11-12T00:00:00.000Z', description: 'First version' }
    const requests: AthenaMessageArtifactsBatchGetRequest[] = []
    const face = remoteFace() as WorkRemoteFace
    face.messageArtifactsBatchGet = async (request) => {
      requests.push(request)
      return ok({ items: [{ messageSeq: 42, artifacts: [request.sessionId === 'session-a' ? artifact : { ...artifact, versionId: 'file-a-v2' }] }] })
    }
    face.artifactGet = async () => { throw new Error('message association must not resolve latest artifact version') }
    const store = new WorkStore(face)

    await store.loadMessageArtifacts({ sessionId: brandString<SessionId>('session-a'), messageSeqs: [42] })

    expect(requests).toHaveLength(1)
    expect(store.getSnapshot().messageArtifacts['42']?.[0]?.versionId).toBe('file-a-v1')
    await store.loadMessageArtifacts({ sessionId: brandString<SessionId>('session-b'), messageSeqs: [42] })
    expect(store.getSnapshot().messageArtifacts['42']?.[0]?.versionId).toBe('file-a-v2')
  })

  it('scopes card and file projections independently while a pane changes conversations', () => {
    const index={sessionId:'A',tasks:[],bindings:[],plans:[],results:[]}
    const records={index,messageArtifactsSessionId:'B',messageArtifacts:{'42':[]}}
    expect(recordsForConversation(records,'A')).toEqual({index,messageArtifactsSessionId:null,messageArtifacts:{}})
    expect(recordsForConversation(records,'B')).toEqual({...records,index:null})
    expect(recordsForConversation(records,null)).toEqual({index:null,messageArtifactsSessionId:null,messageArtifacts:{}})
  })

  it('batches long transcripts from the newest end and ignores unrequested or misplaced version links', async () => {
    const requests:AthenaMessageArtifactsBatchGetRequest[]=[]
    const face=remoteFace() as WorkRemoteFace
    const sessionId=brandString<SessionId>('long')
    const artifact:AthenaArtifactValue={
      artifactId:'a',kind:'deliverable',fileId:'f',versionId:'v1',versionNumber:1,name:'draft.md',
      mimeType:'text/markdown',sha256:'1',taskId:'t',executionId:'ex',createdAt:'2026-11-12T00:00:00Z',description:'Draft',
    }
    face.messageArtifactsBatchGet=async request=>{
      requests.push(request)
      if(request.messageSeqs.length>200)throw Error('too many message sequences')
      return ok({items:[
        ...request.messageSeqs.map(messageSeq=>({messageSeq,artifacts:[
          {...artifact,messageSeq},{...artifact,messageSeq:999,versionId:'wrong'},
        ]})),{messageSeq:999,artifacts:[{...artifact,messageSeq:999}]},
      ]})
    }
    const store=new WorkStore(face)
    await store.loadMessageArtifacts({sessionId,messageSeqs:[-3,0.2, ...Array.from({length:405},(_,i)=>i+1),405,4]})
    expect(requests.map(r=>[r.messageSeqs[0],r.messageSeqs.at(-1)])).toEqual([[206,405],[6,205],[1,5]])
    const {messageArtifacts,messageArtifactsSessionId}=store.getSnapshot()
    expect(messageArtifactsSessionId).toBe(sessionId)
    expect(Object.keys(messageArtifacts)).toHaveLength(405)
    for(const id of [1,150,405])expect(messageArtifacts[id]).toEqual([{...artifact,messageSeq:id}])
    expect(messageArtifacts[999]).toBeUndefined()
  })

  it('stops reading old pages and rejects both stale responses and late starts after changing sessions', async () => {
    const requests:string[]=[]
    let unblock!:()=>void
    const waiting=new Promise<void>(resolve=>{unblock=resolve})
    const face=remoteFace() as WorkRemoteFace
    face.workConversationGet=async request=>ok({sessionId:String(request.sessionId),tasks:[],bindings:[],plans:[],results:[]})
    face.messageArtifactsBatchGet=async request=>{
      requests.push(String(request.sessionId))
      if(request.sessionId==='old')await waiting
      return ok({items:request.messageSeqs.map(messageSeq=>({messageSeq,artifacts:[]}))})
    }
    const store=new WorkStore(face)
    const old=brandString<SessionId>('old')
    const current=brandString<SessionId>('new')
    store.followSession(old)
    const previous=store.loadMessageArtifacts({sessionId:old,messageSeqs:Array.from({length:201},(_,i)=>i+1)})
    store.followSession(current)
    await store.loadMessageArtifacts({sessionId:current,messageSeqs:[42]})
    unblock()
    await previous
    await store.loadMessageArtifacts({sessionId:old,messageSeqs:[4]})
    expect(requests).toEqual(['old','new'])
    expect(store.getSnapshot().messageArtifactsSessionId).toBe(current)
    expect(store.getSnapshot().messageArtifacts).toEqual({'42':[]})
    store.followSession(null)
    await store.loadMessageArtifacts({sessionId:current,messageSeqs:[42]})
    expect(requests).toEqual(['old','new'])
    expect(store.getSnapshot().messageArtifacts).toEqual({})
  })

  it('ignores a delayed relation artifact read after switching the selected target', async () => {
    const artifact = (taskId: string): AthenaArtifactValue => ({ artifactId: `artifact-${taskId}`, kind: 'deliverable',
      fileId: `file-${taskId}`, versionId: `version-${taskId}`, name: `${taskId}.docx`, mimeType: 'application/docx',
      sha256: taskId, taskId, executionId: `execution-${taskId}`, createdAt: '2026-11-12T00:00:00.000Z', description: taskId })
    const face = remoteFace() as WorkRemoteFace
    let resolveOld!: (result: RemoteResult<{ items: readonly AthenaArtifactValue[]; nextCursor?: string }>) => void
    face.taskArtifactsList = async ({ taskId }) => taskId === 'old-task'
      ? await new Promise((resolve) => { resolveOld = resolve })
      : ok({ items: [artifact(taskId)] })
    const store = new WorkStore(face)

    const oldRead = store.loadRelationArtifacts(['old-task'])
    await store.loadRelationArtifacts(['new-task'])
    resolveOld(ok({ items: [artifact('old-task')] }))
    await oldRead

    expect(store.getSnapshot().relationArtifacts.map(item => item.taskId)).toEqual(['new-task'])
  })

  it('keeps the exact historical version returned for a message artifact instead of resolving the current version', async () => {
    const artifact: AthenaArtifactValue = { artifactId: 'artifact-a', kind: 'deliverable', fileId: 'file-a',
      versionId: 'file-a-v1', name: 'report.docx', mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      sha256: 'sha-v1', taskId: 'task-a', executionId: 'execution-a', createdAt: '2026-11-12T00:00:00.000Z', description: 'First version' }
    const requests: AthenaMessageArtifactsBatchGetRequest[] = []
    const face = remoteFace() as WorkRemoteFace
    face.messageArtifactsBatchGet = async (request) => {
      requests.push(request)
      return ok({ items: [{ messageSeq: 42, artifacts: [artifact] }] })
    }
    face.artifactGet = async () => { throw new Error('message association must not resolve latest artifact version') }
    const store = new WorkStore(face)

    await store.loadMessageArtifacts({ sessionId: brandString<SessionId>('session-a'), messageSeqs: [42] })

    expect(requests).toHaveLength(1)
    expect(store.getSnapshot().messageArtifacts['42']?.[0]?.versionId).toBe('file-a-v1')
  })

  it('keeps older-history and newer-activity cursors independent', async () => {
    const requests: AthenaActivityListRequest[] = []
    const store = new WorkStore(remoteFace({
      activityRequests: requests,
      activityPages: [
        { items: [activity(8), activity(9)], nextBeforeSeq: 8, nextAfterSeq: 9 },
        { items: [activity(6), activity(7)], nextBeforeSeq: 6 },
        { items: [activity(9), activity(10)], nextAfterSeq: 10 },
      ],
    }))

    await store.loadActivity()
    await store.loadActivity(true)
    await store.loadNewActivity()

    expect(requests).toEqual([{}, { beforeSeq: 8 }, { afterSeq: 9 }])
    expect(store.getSnapshot().activities?.map(item => item.seq)).toEqual([6, 7, 8, 9, 10])
    expect(store.getSnapshot().activityBeforeSeq).toBe(6)
    expect(store.getSnapshot().activityAfterSeq).toBe(10)
  })

  it('clears the history cursor at the final page and does not request it again', async () => {
    const requests: AthenaActivityListRequest[] = []
    const store = new WorkStore(remoteFace({
      activityRequests: requests,
      activityPages: [
        { items: [activity(8), activity(9)], nextBeforeSeq: 8, nextAfterSeq: 9 },
        { items: [activity(6), activity(7)] },
        { items: [activity(8), activity(9)], nextBeforeSeq: 8, nextAfterSeq: 9 },
      ],
    }))

    await store.loadActivity()
    await store.loadActivity(true)
    expect(store.getSnapshot().activityBeforeSeq).toBeUndefined()
    await store.loadActivity()
    expect(store.getSnapshot().activityBeforeSeq).toBeUndefined()
    await store.loadActivity(true)

    expect(requests).toEqual([{}, { beforeSeq: 8 }, {}])
    expect(store.getSnapshot().activities?.map(item => item.seq)).toEqual([6, 7, 8, 9])
  })

  it('keeps day queries and failed history reads separate from global activity watermarks', async () => {
    const remote=remoteFace({activityPages:[{items:[activity(12)],nextBeforeSeq:12,nextAfterSeq:12},{items:[activity(1)]}]})
    const store=new WorkStore(remote)
    await store.loadActivity()
    expect((await store.readActivityArchive({day:'2026-12-01'})).items).toHaveLength(1)
    remote.activityList=async()=>{throw new Error('offline')}
    await store.loadActivity(true)
    expect(store.getSnapshot()).toMatchObject({activityError:'older',activityBeforeSeq:12,activityAfterSeq:12,activities:[activity(12)]})
    remote.activityList=async()=>ok({items:[activity(11)]})
    await store.loadActivity(true)
    expect(store.getSnapshot().activityError).toBeNull()
    expect(store.getSnapshot().activities?.map(row=>row.seq)).toEqual([11,12])
  })

  it('keeps activity events and watermarks when delayed reads finish out of order', async () => {
    const remote = remoteFace({ activityPages: [{ items: [activity(7)], nextBeforeSeq: 7, nextAfterSeq: 7 }] })
    const store = new WorkStore(remote)
    await store.loadActivity()

    let resolveInitial!: (value: RemoteResult<AthenaActivityListValue>) => void
    const resolveIncrements: Array<(value: RemoteResult<AthenaActivityListValue>) => void> = []
    remote.activityList = request => new Promise((resolve) => {
      if (request.afterSeq === undefined) resolveInitial = resolve
      else resolveIncrements.push(resolve)
    })

    const initial = store.loadActivity()
    const olderIncrement = store.loadNewActivity()
    const newerIncrement = store.loadNewActivity()
    resolveIncrements[1]?.(ok({ items: [activity(9)], nextAfterSeq: 9 }))
    await newerIncrement
    resolveIncrements[0]?.(ok({ items: [activity(8)], nextAfterSeq: 8 }))
    await olderIncrement
    resolveInitial(ok({ items: [activity(7)], nextBeforeSeq: 7, nextAfterSeq: 7 }))
    await initial

    expect(store.getSnapshot().activityAfterSeq).toBe(9)
    expect(store.getSnapshot().activities?.map(item => item.seq)).toEqual([7, 8, 9])

    let resolveDisposed!: (value: RemoteResult<AthenaActivityListValue>) => void
    remote.activityList = () => new Promise((resolve) => { resolveDisposed = resolve })
    const pendingAfterDispose = store.loadNewActivity()
    const beforeDispose = store.getSnapshot()
    store.dispose()
    resolveDisposed(ok({ items: [activity(10)], nextAfterSeq: 10 }))
    await pendingAfterDispose
    expect(store.getSnapshot()).toBe(beforeDispose)
  })
})

describe('cross-entry updates', () => {
  for (const previous of ['select', 'clear'] as const) {
    it('does not report an obsolete ' + previous + ' as ready for a new draft', async () => {
      const gate = Promise.withResolvers<void>()
      const store = new WorkStore({ ...remoteFace(), taskSelect: async ({ taskId }) => {
        if (taskId !== 'next') await gate.promise
        return ok({ focus: taskId ? { selectedTaskId: taskId } : {} })
      } })
      const stale = previous === 'select' ? store.selectDiscussionTask('old') : store.clearDiscussion()
      expect(await store.selectDiscussionTask('next')).toBe(true)
      gate.resolve()
      expect(await stale).toBe(false)
      expect(store.getSnapshot()).toMatchObject({ focus: { selectedTaskId: 'next' }, error: null, busy: false })
    })
  }

  const detail = (id: string) => ({ ...task(id), objective: id, requirements: [], plans: [], executions: [], results: [], bindings: [] })
  const artifact = (artifactId: string, taskId = 'A'): AthenaArtifactValue => ({
    artifactId, taskId, kind: 'deliverable', fileId: artifactId, versionId: artifactId + '-v1', versionNumber: 1,
    mimeType: 'text/plain', name: artifactId, description: '', createdAt: '2026', sha256: 'sha', executionId: 'e',
  })

  it('reads as far as the pinned review file, without loading unrelated later pages or losing expanded pages', async () => {
    const calls: (string | undefined)[] = []
    const store = new WorkStore({
      ...remoteFace(), taskGet: async ({ taskId }) => ok({ ...detail(taskId), status: 'awaiting_confirm', results: [{
        executionId: 'e', messageSeq: 1, messageId: '1', at: '2026', report: { status: 'done', summary: 'done',
          artifactVersions: [{ artifactId: 'report', versionId: 'report-v1' }] },
      }] }),
      taskWorkspaceGet: async ({ taskId }) => ok({ taskId, state: 'ready', rootId: 'test', relativePath: taskId,
        displayPath: taskId, folders: { input: 'in', process: 'tmp', deliverable: 'out' } }),
      taskArtifactsList: async ({ cursor }) => {
        calls.push(cursor)
        if (cursor === 'more') return ok({ items: [artifact('end')] })
        if (cursor === 'second') return ok({ items: [artifact('report')], nextCursor: 'more' })
        return ok({ items: [artifact('prep')], nextCursor: 'second' })
      },
    })
    await store.openTask('A', false)
    expect(calls).toEqual([undefined, 'second'])
    expect(store.getSnapshot().artifacts.map(item => item.name)).toEqual(['prep', 'report'])
    await store.loadTaskArtifacts('A', 'more')
    expect(store.getSnapshot().artifacts).toHaveLength(3)
    await store.refresh()
    expect(store.getSnapshot().artifacts.map(item => item.name)).toEqual(['prep', 'report', 'end'])
    expect(calls).toEqual([undefined, 'second', 'more', undefined, 'second', 'more'])
    store.dispose()
  })

  it('never caches another artifact or endlessly follows a duplicate cursor, and retries after failure', async () => {
    const versions = vi.fn<WorkRemoteFace['artifactVersionsGet']>()
      .mockResolvedValueOnce(ok({ items: [artifact('other')] }))
      .mockResolvedValueOnce(ok({ items: [artifact('report')], nextCursor: 'loop' }))
      .mockResolvedValueOnce(ok({ items: [artifact('report')], nextCursor: 'loop' }))
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce(ok({ items: [artifact('report')] }))
    const store = new WorkStore({ ...remoteFace(), artifactVersionsGet: versions })
    try {
      for (let n = 0; n < 3; n++) expect(await store.loadArtifactVersions('report')).toEqual([])
      expect(store.getSnapshot().artifactVersionsById).toEqual({})
      expect(await store.loadArtifactVersions('report')).toEqual([artifact('report')])
      expect(await store.loadArtifactVersions('report')).toEqual([artifact('report')])
      expect(versions).toHaveBeenCalledTimes(5)
    } finally { store.dispose() }
  })

  it('bounds relation reads and stops requesting every later page once the user switches target', async () => {
    const gate = Promise.withResolvers<void>()
    const requested: string[] = []
    const store = new WorkStore({ ...remoteFace(), taskArtifactsList: async ({ taskId, cursor }) => {
      requested.push(taskId)
      if (taskId === 'new') return ok({ items: [artifact('document', taskId)] })
      await gate.promise
      return ok({ items: [artifact(taskId, taskId)], ...(cursor ? {} : { nextCursor: 'next' }) })
    } })
    const previous = store.loadRelationArtifacts(Array.from({ length: 50 }, (_, i) => String(i)))
    const firstWave = requested.length
    await store.loadRelationArtifacts(['new'])
    gate.resolve()
    await previous
    expect(firstWave).toBeGreaterThan(0)
    expect(firstWave).toBeLessThanOrEqual(6)
    expect(requested).toHaveLength(firstWave + 1)
    expect(store.getSnapshot().relationArtifacts).toEqual([artifact('document', 'new')])
    store.dispose()
  })

  it('invalidates only the changed version history and ignores a stale in-flight page', async () => {
    let push!: (frame: AthenaWorkStreamFrame) => void
    const gate = Promise.withResolvers<void>()
    let latest = 1
    const read = vi.fn<WorkRemoteFace['artifactVersionsGet']>(async ({ artifactId }) => {
      const versionNumber = latest
      if (artifactId === 'slow' && versionNumber === 1) await gate.promise
      return ok({ items: [{ ...artifact(artifactId), versionNumber, versionId: artifactId + versionNumber }] })
    })
    const store = new WorkStore({ ...remoteFace({ onWorkEventPush: callback => { push = callback } }), artifactVersionsGet: read })
    store.start()
    await store.loadArtifactVersions('report')
    const keep = await store.loadArtifactVersions('notes')
    const slow = store.loadArtifactVersions('slow')
    latest++
    for (const [i, artifactId] of ['report', 'slow'].entries()) {
      push({ type: 'event', event: { seq: i + 1, type: 'artifact.registered', at: '2026', payload: { artifactId } } })
    }
    await new Promise(resolve => setTimeout(resolve, 0))
    gate.resolve()
    expect(await slow).toEqual([])
    expect(store.getSnapshot().artifactVersionsById).toEqual({ notes: keep })
    expect(await store.loadArtifactVersions('notes')).toBe(keep)
    expect((await store.loadArtifactVersions('report'))[0]?.versionNumber).toBe(2)
    expect((await store.loadArtifactVersions('slow'))[0]?.versionNumber).toBe(2)
    expect(read).toHaveBeenCalledTimes(5)
    store.dispose()
  })

  it('keeps good snapshots on an isolated transport failure and recovers without exposing diagnostics', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    let round = 0
    const offline = () => { throw new Error('/private/unavailable') }
    const store = new WorkStore({ ...remoteFace(),
      workToday: async () => round === 1 ? offline() : ok({ groups: {
        needsYou: [task('queue-' + round)], active: [], needsResume: [], needsMaterials: [],
      } }),
      taskQuery: async ({ scope }) => scope === 'pinned' && round === 1 ? offline() : ok({ items: [task(scope + round)] }),
      workFocusGet: () => round === 1 ? offline() : Promise.resolve(ok({ selectedTaskId: 'focus-' + round })),
    })
    try {
      await store.refresh()
      const first = store.getSnapshot()
      round++
      await store.refresh()
      expect(store.getSnapshot()).toMatchObject({ error: null, todayError: true,
        recent: [task('recent1')], focus: first.focus, today: first.today, pinned: first.pinned })
      expect(warn).toHaveBeenCalledTimes(3)
      expect(JSON.stringify(warn.mock.calls)).not.toContain('/private/')
      round++
      await store.refresh()
      expect(store.getSnapshot()).toMatchObject({ todayError: false, focus: { selectedTaskId: 'focus-2' },
        pinned: [task('pinned2')], today: { needsYou: [task('queue-2')] } })
    } finally { store.dispose(); warn.mockRestore() }
  })

  it('keeps a completed decision distinct from a failed readback and retires stale review controls', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    let offline = false
    const check = () => { if (offline) throw new Error('disconnected') }
    const confirm = vi.fn(async () => { offline = true; return ok({ focus: {} }) })
    const store = new WorkStore({
      ...remoteFace(), taskConfirmResult: confirm,
      taskGet: async ({ taskId }) => {
        check()
        return ok({ ...detail(taskId), status: confirm.mock.calls.length ? 'confirmed' : 'awaiting_confirm' })
      },
      workToday: async () => { check(); return ok({ groups: { needsYou: [], active: [], needsResume: [], needsMaterials: [] } }) },
      taskArtifactsList: async () => { check(); return ok({ items: [] }) },
      taskWorkspaceGet: async ({ taskId }) => {
        check()
        return ok({ taskId, state: 'ready', rootId: 'test', relativePath: taskId,
          displayPath: taskId, folders: { input: 'in', process: 'tmp', deliverable: 'out' } })
      },
    })
    try {
      await store.openTask('A', false)
      expect(store.getSnapshot().detail?.status).toBe('awaiting_confirm')
      await store.confirmResult('A', 'execution', true)
      expect(store.getSnapshot()).toMatchObject({ busy: false, todayError: true, error: 'load', drawerTaskId: 'A',
        detail: null, artifactsLoading: false, workspaceLoading: false })
      offline = false
      await store.refresh()
      expect(store.getSnapshot()).toMatchObject({ error: null, todayError: false, detail: { status: 'confirmed' } })
      expect(confirm).toHaveBeenCalledOnce()
    } finally { store.dispose(); warn.mockRestore() }
  })

  it('discards late failures after a successful refresh and marks a full outage as a load error', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const late = Promise.withResolvers<void>()
    let round = 0
    const remote = remoteFace()
    const failure = async () => { throw new Error('offline') }
    const face = { ...remote, workToday: async () => {
      if (round === 0) { await late.promise; return failure() }
      return remote.workToday({})
    } }
    const store = new WorkStore(face)
    try {
      const old = store.refresh()
      round++
      await store.refresh()
      const current = store.getSnapshot()
      late.resolve()
      await old
      expect(store.getSnapshot()).toBe(current)
      expect(warn).not.toHaveBeenCalled()
      Object.assign(face, { workToday: failure, workFocusGet: failure, workConversationGet: failure, taskQuery: failure })
      await store.refresh()
      expect(store.getSnapshot()).toMatchObject({ todayError: true, error: 'load', today: current.today })
    } finally { store.dispose(); warn.mockRestore() }
  })

  it('ignores a late detail refresh after switching and after closing a drawer', async () => {
    const late = Promise.withResolvers<void>()
    const started = Promise.withResolvers<void>()
    let delay = false
    const store = new WorkStore({
      ...remoteFace(),
      taskGet: async ({ taskId }) => {
        if (delay && taskId === 'A') { started.resolve(); await late.promise }
        return ok(detail(taskId))
      },
      taskArtifactsList: async () => ok({ items: [] }),
      taskWorkspaceGet: async ({ taskId }) => ok({ taskId, state: 'ready' as const, rootId: 'test',
        relativePath: taskId, displayPath: taskId, folders: { input: 'in', process: 'tmp', deliverable: 'out' } }),
    })
    await store.openTask('A', false)
    delay = true
    const refresh = store.refresh()
    await started.promise
    await store.openTask('B', false)
    late.resolve()
    await refresh
    expect(store.getSnapshot().detail?.taskId).toBe('B')
    expect(store.getSnapshot().workspace?.taskId).toBe('B')
    const opening = store.openTask('A', false)
    store.closeDrawer()
    await opening
    expect(store.getSnapshot().detail).toBeNull()
    expect(store.getSnapshot().error).toBeNull()
    store.dispose()
  })
  it('keeps the newer work list when an earlier query settles last', async () => {
    const gate = Promise.withResolvers<void>()
    let n = 0
    const store = new WorkStore({ ...remoteFace(), workToday: async () => {
      const first = ++n === 1
      if (first) await gate.promise
      return ok({ groups: { needsYou: first ? [task('old')] : [], active: [], needsResume: [], needsMaterials: [] } })
    } })
    const old = store.refresh()
    await store.refresh()
    gate.resolve()
    await old
    expect(store.getSnapshot().today?.needsYou).toEqual([])
    store.dispose()
  })
  it('sends one confirmation and refreshes both the index and today after it settles', async () => {
    const gate = Promise.withResolvers<void>()
    let n = 0
    const store = new WorkStore({ ...remoteFace(),
      taskConfirmResult: async () => { n++; await gate.promise; return ok({ focus: {} }) },
      workConversationGet: async () => ok({ sessionId: 's', tasks: [task('B')], bindings: [], plans: [], results: [] }),
    })
    const first = store.confirmResult('B', 'v2', true)
    await store.confirmResult('B', 'v2', true)
    expect(n).toBe(1)
    expect(store.getSnapshot().busy).toBe(true)
    gate.resolve()
    await first
    expect(store.getSnapshot().today?.needsYou).toEqual([])
    expect(store.getSnapshot().index?.tasks[0]?.status).toBe('confirmed')
    expect(store.getSnapshot().busy).toBe(false)
    store.dispose()
  })
})

it('drops a late secondary index and keeps the workspace message namespace isolated', async () => {
  let release!: () => void
  const pending = new Promise<void>(resolve => { release = resolve })
  const remote = remoteFace()
  const pane = new WorkStore({ ...remote, workConversationGet: async request => {
    const sessionId = String(request.sessionId)
    if (sessionId === 'slow') await pending
    return ok({ sessionId, tasks: [], bindings: [], plans: [], results: [] })
  } })
  pane.followSession('slow')
  pane.followSession('other')
  await Promise.resolve()
  expect(pane.getSnapshot().index?.sessionId).toBe('other')
  release()
  await new Promise(resolve => setTimeout(resolve, 0))
  expect(pane.getSnapshot().index?.sessionId).toBe('other')
  pane.followSession(null)
  expect(pane.getSnapshot().index).toBeNull()
  pane.dispose()
})
