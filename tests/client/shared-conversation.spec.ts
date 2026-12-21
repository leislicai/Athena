import { describe, expect, it, vi } from 'vitest'
import { createAssistantMessage, createUserMessage, ToolCallId } from '@deepseek-ai/dsh-llm'
import { SessionSeq } from '@deepseek-ai/dsh-session/types'
import type { SessionBinding, SessionEventLikeEntry } from '@deepseek-ai/dsh-api-session-controller/client'
import { SharedConversation, messagesOf, type ConversationState } from '../../client/state/shared-conversation.ts'
import { LabStore } from '../../client/state/lab.ts'
import type { AssistantChoice } from '../../client/state/assistants.ts'
import type { AthenaResourceRef } from '@athena/contracts'
import { hasVisibleAssistantContent } from '../../client/conversation/message-visibility.ts'

it('requests search coverage without passing session ids and also accepts the old array response', async () => {
  const signal = new AbortController().signal
  const partial = { ids: ['chat'], partial: true, truncated: false }
  const conversationSearch = vi.fn().mockResolvedValueOnce({ ok: true, value: partial })
    .mockResolvedValueOnce({ ok: true, value: ['old-host'] })
  const store = new SharedConversation({ athena: { conversationSearch } } as never)
  await expect(store.searchSessions('summary', signal)).resolves.toEqual(partial)
  expect(conversationSearch).toHaveBeenCalledExactlyOnceWith({ query: 'summary', withCoverage: true }, signal)
  await expect(store.searchSessions('text', signal)).resolves.toEqual(['old-host'])
})

describe('artifact-only assistant transcript messages', () => {
  it('keeps the real assistant seq without exposing tool-call content', () => {
    const entry: SessionEventLikeEntry = {
      type: 'event',
      event: {
        type: 'assistant/message',
        seq: SessionSeq(1731),
        time: 1,
        data: {
          turn: 1,
          step: 4,
          message: createAssistantMessage({
            content: [{ type: 'tool-call', id: ToolCallId('call-1731'), name: 'athena_work_artifact_register', arguments: '{"private":"tool payload"}' }],
            source: { provider: 'test', model: 'test' },
          }),
          stream: [],
        },
        surfaceOp: 'append',
      },
    }

    expect(messagesOf([entry])).toEqual([{ id: '1731', role: 'assistant', text: '', intermediate: true }])
  })

  it('shows an empty assistant row only when it has a visible card', () => {
    expect(hasVisibleAssistantContent('', 2, 0)).toBe(true)
    expect(hasVisibleAssistantContent('', 0, 0)).toBe(false)
    expect(hasVisibleAssistantContent('Report complete', 0, 0)).toBe(true)
  })
})

it('shows an unfinished reply only for turns with a human message', () => {
  const entries: SessionEventLikeEntry[] = [
    { type: 'event', event: { type: 'turn/end', seq: SessionSeq(1), time: 1, data: { turn: 1, reason: { kind: 'interrupted' } } } },
    { type: 'event', event: { type: 'turn/start', seq: SessionSeq(2), time: 2, data: { turn: 2 } } },
    { type: 'event', event: { type: 'user/message', seq: SessionSeq(3), time: 3,
      data: createUserMessage({ content: [{ type: 'text', text: '整理调研材料' }], source: { kind: 'user', rpcId: 'request-1' } }) } },
  ]
  const end = { type: 'event' as const, event: { type: 'turn/end' as const, seq: SessionSeq(4), time: 4,
    data: { turn: 2, reason: { kind: 'interrupted' as const } } } }
  expect(messagesOf([...entries, end])).toEqual([
    { id: '3', role: 'user', text: '整理调研材料', requestId: 'request-1', turnSeq: 2 },
    { id: '4', role: 'reply-failed', text: '', turnSeq: 2 },
  ])
  expect(messagesOf([...entries, { ...end, event: { ...end.event, data: { turn: 2, reason: { kind: 'completed' } } } }])).toHaveLength(1)
})

describe('assistant selection on resource prompts', () => {
  it.each([true, false])('uses one identity and the protected send path, resources=%s', async withResources => {
    const requestId = 'request-42'
    const selection: AssistantChoice = { assistantId: 'assistant-a', versionId: 'version-3' }
    const refs: readonly AthenaResourceRef[] = withResources ? [{ fileId: 'file-a', versionId: 'version-2', purpose: 'conversation-message' }] : []
    const beginSubmission = vi.fn(() => ({ requestId: requestId as never, abandon: vi.fn() }))
    const prompt = vi.fn(async () => ({ ok: true as const, value: { accepted: true as const } }))
    const assistantRequestSelectionSet = vi.fn(async () => ({ ok: true as const, value: {} as never }))
    const librarySendWithResources = vi.fn(async () => ({ ok: true as const, value: { accepted: true as const } }))
    const session = { beginSubmission, prompt }
    const conversation = new SharedConversation({
      sessions: {} as never,
      athena: {
        currentConversation: vi.fn(), librarySendWithResources,
        assistantRequestSelectionSet, assistantRequestSelectionClear: vi.fn(),
      } as never,
      remoteSession: {} as never,
    })
    const mutable = conversation as unknown as { state: ConversationState; binding: SessionBinding }
    mutable.state = { ...conversation.getSnapshot(), phase: 'subscribed', sessionId: 'session-a' }
    mutable.binding = { sessionId: 'session-a' } as SessionBinding
    Object.defineProperty(mutable.binding, 'session', { value: session })

    const sent = await conversation.send('use this source', refs, selection)

    expect(sent).toBe(true)
    expect(beginSubmission).toHaveBeenCalledOnce()
    expect(assistantRequestSelectionSet).toHaveBeenCalledWith({
      sessionId: 'session-a', requestId, assistantId: selection.assistantId, versionId: selection.versionId,
    })
    expect(librarySendWithResources).toHaveBeenCalledWith(expect.objectContaining({ sessionId: 'session-a', requestId, text: 'use this source', refs, elapsedMs: expect.any(Number) }))
    expect(prompt).not.toHaveBeenCalled()
  })
})

it('keeps the comparison requirement until acceptance and never downgrades during a settings change',async()=>{
  const config={mode:'smart' as const,compareMode:'native' as const,compare:true,guide:true,audit:false,
    compareQuestions:{choice:'follow' as const,effective:'model' as const}}
  const lab=new LabStore({get:async()=>({ok:true,value:{...config}}),set:vi.fn()})
  await lab.load()
  expect(lab.protectDraft('side')).toBe(true)
  const abandon=vi.fn()
  const beginSubmission=vi.fn(()=>({requestId:'try',abandon}))
  const send=vi.fn().mockResolvedValueOnce({ok:false,error:{code:'changed'}}).mockResolvedValue({ok:true})
  const conversation=new SharedConversation({lab,sessions:{} as never,remoteSession:{} as never,
    athena:{librarySendWithResources:send} as never})
  const mutable=conversation as unknown as {state:ConversationState;binding:SessionBinding}
  mutable.state={...conversation.getSnapshot(),draft:'prepared',phase:'subscribed',sessionId:'chat',sideChatId:'side'}
  mutable.binding={sessionId:'chat',session:{beginSubmission}} as unknown as SessionBinding
  config.compare=false
  await lab.load()
  expect(await conversation.send('prepared')).toBe(false)
  expect(beginSubmission).not.toHaveBeenCalled()
  expect(lab.requiredMode('side')).toBe(false)
  config.compare=true
  await lab.load()
  config.compare=false
  expect(await conversation.send('prepared')).toBe(false)
  expect(send).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({expectedComparison:'native',expectedQuestions:'model',text:'prepared'}))
  expect(abandon).toHaveBeenCalledOnce()
  expect(conversation.getSnapshot().draft).toBe('prepared')
  expect(lab.requiredMode('side')).toBe(false)
  config.compare=true
  await lab.load()
  expect(await conversation.send('prepared')).toBe(true)
  expect(lab.requiredMode('side')).toBeUndefined()
  expect(send.mock.calls[1]![0].expectedComparison).toBe('native')
  expect(send.mock.calls[1]![0].expectedQuestions).toBe('model')
  await conversation.send('later')
  expect(send.mock.calls[2]![0]).not.toHaveProperty('expectedComparison')
  expect(send.mock.calls[2]![0]).not.toHaveProperty('expectedQuestions')
})

it('never stops the replacement session when a question control outlives its chat', async () => {
  const cancel = vi.fn(async () => ({ ok: true }))
  const conversation = new SharedConversation({} as never)
  const mutable = conversation as unknown as { binding: SessionBinding }
  expect(await conversation.stop('first')).toBe(false)
  mutable.binding = { sessionId: 'second', session: { cancel } } as unknown as SessionBinding
  expect(await conversation.stop('first')).toBe(false)
  expect(cancel).not.toHaveBeenCalled()
  expect(await conversation.stop('second')).toBe(true)
  expect(await conversation.stop()).toBe(true)
  expect(cancel).toHaveBeenCalledTimes(2)
})

it('reconnects the same conversation after its history stream fails, keeping history and draft', async () => {
  vi.useFakeTimers()
  const sessionId = 'session-a'
  const entry: SessionEventLikeEntry = {
    type: 'event', event: { type: 'user/message', seq: SessionSeq(1), time: 1,
      data: createUserMessage({ content: [{ type: 'text', text: '之前的消息' }], source: { kind: 'user', rpcId: 'request-1' } }) },
  }
  const watch = new Set<() => void>()
  let openState: 'open' | 'error' = 'open'
  const release = vi.fn()
  const prompt = vi.fn()
  const binding = {
    sessionId,
    session: {
      getSnapshot: () => ({ openState, running: false }),
      subscribe: (listener: () => void) => { watch.add(listener); return () => watch.delete(listener) },
      projections: { faceOf: () => ({ getSnapshot: () => undefined, subscribe: () => () => undefined }) },
      prompt,
    },
    eventSource: { getSnapshot: () => ({ entries: [entry] }), subscribe: () => () => undefined },
  } as unknown as SessionBinding
  const retain = vi.fn(() => {
    openState = 'open'
    return { ready: Promise.resolve(binding), release }
  })
  const conversation = new SharedConversation({
    sessions: { retain, refresh: async () => undefined } as never,
    athena: { currentConversation: async () => ({ ok: true, value: { sessionId } }) } as never,
    remoteSession: {} as never,
  })
  try {
    await conversation.open()
    conversation.setDraft('还没发出的草稿')
    const disconnect = (): void => { openState = 'error'; for (const listener of watch) listener() }
    disconnect()
    expect(conversation.getSnapshot()).toMatchObject({ phase: 'failed', draft: '还没发出的草稿', messages: [{ text: '之前的消息' }] })
    await vi.advanceTimersByTimeAsync(500)
    expect(conversation.getSnapshot()).toMatchObject({ phase: 'subscribed', sessionId, draft: '还没发出的草稿', messages: [{ text: '之前的消息' }] })
    expect(retain.mock.calls).toEqual([
      [sessionId, { source: 'athenaConversation' }],
      [sessionId, { source: 'athenaConversation' }],
    ])
    expect(release).toHaveBeenCalledOnce()
    expect(prompt).not.toHaveBeenCalled()
    disconnect()
    await conversation.dispose()
    await vi.advanceTimersByTimeAsync(8000)
    expect(retain).toHaveBeenCalledTimes(2)
  } finally {
    await conversation.dispose()
    vi.useRealTimers()
  }
})

it('retains only the last side chat on a rapid switch and restores the main session on return', async () => {
  const requests: Array<string | undefined> = []
  let finishA!: () => void
  const slow = new Promise<void>(resolve => { finishA = resolve })
  const retain = vi.fn((sessionId: string) => {
    const binding = {
      sessionId, session: {
        getSnapshot: () => ({ openState: 'open', running: false }),
        subscribe: () => () => undefined, projections: { faceOf: () => ({ getSnapshot: () => undefined, subscribe: () => () => undefined }) },
      },
      eventSource: { getSnapshot: () => ({ entries: [] }), subscribe: () => () => undefined },
    }
    return { ready: Promise.resolve(binding), release: vi.fn() }
  })
  const store = new SharedConversation({
    sessions: { retain, refresh: async () => undefined } as never,
    athena: { currentConversation: async ({ sideChatId }: { sideChatId?: string }) => {
      requests.push(sideChatId)
      if (sideChatId === 'a') await slow
      return { ok: true, value: { sessionId: sideChatId ?? 'main' } }
    } } as never,
    remoteSession: {} as never,
  })
  await store.open()
  expect(store.getSnapshot().mainSessionId).toBe('main')
  store.selectSideChat('a')
  expect(store.getSnapshot().phase).toBe('connecting')
  const abandoned = store.whenReady()
  store.selectSideChat('b')
  finishA()
  expect(await abandoned).toBe(false)
  expect(await store.whenReady()).toBe(true)
  expect(store.getSnapshot()).toMatchObject({ sessionId: 'b', mainSessionId: 'main', sideChatId: 'b' })
  store.selectSideChat(null)
  expect(await store.whenReady()).toBe(true)
  expect(store.getSnapshot().sessionId).toBe('main')
  expect(requests).toEqual([undefined, 'a', 'b', undefined])
  expect(retain.mock.calls.map(row => row[0])).toEqual(['main', 'b', 'main'])
  await store.dispose()
})

it('drops submitted source text across switches and when a replacement history opens empty', async () => {
  const ref = { fileId: 'f', versionId: 'v', fileName: 'a.txt', versionNumber: 1, purpose: 'conversation-message' }
  const link = { ...ref, linkId: 'l', createdAt: '', submittedRequestId: 'r', targetKind: 'message' as const, targetId: 'main:3' }
  const entries = (session: string) => [
    { type: 'turn/start', data: { turn: 1 } },
    { type: 'user/message', data: { role: 'user',
      source: { kind: 'plugin:athena-library', form: 'message-references', requestId: 'r', refs: [ref] },
      content: [{ type: 'text', text: '### a.txt · v1 · conversation-message\n' + session }] } },
    { type: 'user/message', data: createUserMessage({ source: { kind: 'user', rpcId: 'r' },
      content: [{ type: 'text', text: 'Review' }] }) },
  ].map((event,index) => ({ type: 'event', event: { ...event, seq: index + 1, time: index } }))
  let empty = false
  const retain = (sessionId: string) => ({
    ready: Promise.resolve({
      sessionId, session: {
        getSnapshot: () => ({ openState: 'open', running: false }),
        subscribe: () => () => undefined, projections: { faceOf: () => ({ getSnapshot: () => undefined, subscribe: () => () => undefined }) },
      },
      eventSource: { getSnapshot: () => ({ entries: empty ? [] : entries(sessionId) }), subscribe: () => () => undefined },
    }),
    release: vi.fn(),
  })
  const store = new SharedConversation({
    sessions: { retain, refresh: async () => undefined } as never,
    athena: { currentConversation: async ({ sideChatId }: { sideChatId?: string }) =>
      ({ ok: true, value: { sessionId: sideChatId ?? 'main' } }) } as never,
    remoteSession: {} as never,
  })
  try {
    await store.open()
    const main = store.getSnapshot()
    expect(main.submittedSource?.(main.messages[0]!, link)).toBe('main')
    store.setDraft('unsent')
    empty = true
    await store.open()
    expect(store.getSnapshot().draft).toBe('unsent')
    expect(store.getSnapshot().messages).toEqual([])
    expect(store.getSnapshot().submittedSource?.(main.messages[0]!, link)).toBeUndefined()
    empty = false
    await store.open()
    expect(store.getSnapshot().submittedSource?.(main.messages[0]!, link)).toBe('main')
    store.selectSideChat('other')
    expect(store.getSnapshot().submittedSource).toBeUndefined()
    expect(await store.whenReady()).toBe(true)
    const other = store.getSnapshot()
    const sideLink = { ...link, targetId: 'other:3' }
    expect(other.submittedSource?.(other.messages[0]!, link)).toBeUndefined()
    expect(other.submittedSource?.(other.messages[0]!, sideLink)).toBe('other')
  } finally {
    await store.dispose()
  }
})

it('shows a delivered side summary once at inbox insertion, before or after model admission', () => {
  const summary = createUserMessage({ content: [{ type: 'text', text: '这是「拜访」旁聊的汇总。\n\n周五回访。' }],
    source: { kind: 'plugin:athena-side-summary', side: 'visit', requestId: 'request', files: [] } })
  const entries: SessionEventLikeEntry[] = [
    { type: 'event', event: { type: 'agent/inbox/spliced', seq: SessionSeq(3), time: 1,
      data: { target: 'next-step', start: 0, inserted: [summary] } } },
  ]
  const visible = [{ id: '3', role: 'assistant', text: '这是「拜访」旁聊的汇总。\n\n周五回访。', settled: true, summaryFiles: [] }]
  expect(messagesOf(entries)).toEqual(visible)
  entries.push({ type: 'event', event: { type: 'user/message', seq: SessionSeq(7), time: 2, data: summary, surfaceOp: 'append' } })
  expect(messagesOf(entries)).toEqual(visible)
})

it('renders a proactive task reminder once on an empty main chat, including after admission', () => {
  const reminder = createUserMessage({ content: [{ type: 'text', text: '定时任务「伸展」已执行完毕。' }],
    source: { kind: 'plugin:athena-schedule-notice', deliveryId: 'one' } })
  const entries: SessionEventLikeEntry[] = [
    { type: 'event', event: { type: 'agent/inbox/spliced', seq: SessionSeq(2), time: 1,
      data: { target: 'next-step', start: 0, inserted: [reminder] } } },
  ]
  const expected = [{ id: '2', role: 'assistant', text: '定时任务「伸展」已执行完毕。', settled: true, scheduleNotice: true, summaryFiles: [] }]
  expect(messagesOf(entries)).toEqual(expected)
  entries.push({ type: 'event', event: { type: 'user/message', seq: SessionSeq(5), time: 3, data: reminder, surfaceOp: 'append' } })
  expect(messagesOf(entries)).toEqual(expected)
})

it('only attaches a successful schedule creation card to its own final answer', () => {
  const item = {id:'schedule-1',title:'日报',timing:'daily',scheduledAt:'2026-12-17T10:00:00Z',destination:'main'}
  const output = JSON.stringify({action:'create',items:[item]})
  function render(name:string,isError:boolean) {
    const events = [
      {type:'turn/start',data:{}},
      {type:'assistant/message',data:{message:{content:[{type:'tool-call',name,id:'call'}]}}},
      {type:'tool/result',data:{message:{toolCallId:'call',isError,content:[{type:'text',text:output}]}}},
      {type:'assistant/message',data:{message:{content:[{type:'text',text:'已设置'}]}}},
    ]
    return messagesOf(events.map((e,i)=>({type:'event',event:{...e,seq:i}})) as never)
  }
  expect(render('athena_schedule',false).at(-1)?.scheduleCards).toEqual([item])
  expect(render('athena_schedule',true).at(-1)?.scheduleCards).toBeUndefined()
  expect(render('other',false).at(-1)?.scheduleCards).toBeUndefined()
})

it('retains the full report and pinned file when a scheduled message enters model history',()=>{
  const file={name:'日报.md',fileId:'f',versionId:'v1'}
  const message=createUserMessage({content:[{type:'text',text:'## 日报\n\n合计 10 个'}],
    source:{kind:'plugin:athena-schedule-notice',deliveryId:'abc',file}})
  const rows=messagesOf([
    {type:'event',event:{type:'agent/inbox/spliced',seq:SessionSeq(2),time:1,data:{target:'next-step',start:0,inserted:[message]}}},
    {type:'event',event:{type:'user/message',seq:SessionSeq(3),time:2,data:message,surfaceOp:'append'}},
  ])
  expect(rows).toHaveLength(1)
  expect(rows[0]).toMatchObject({role:'assistant',text:'## 日报\n\n合计 10 个',scheduleFile:file})
})

it('keeps empty companion drafts local and subscribes once on the first real send', async () => {
  const currentConversation = vi.fn(async () => ({ ok: true, value: { sessionId: 'host' } }))
  const librarySendWithResources = vi.fn(async () => ({ ok: true }))
  const binding = {
    sessionId: 'host', session: {
      beginSubmission: () => ({ requestId: 'r', abandon: vi.fn() }),
      getSnapshot: () => ({ openState: 'open', running: false }),
      subscribe: () => () => undefined, projections: { faceOf: () => ({ getSnapshot: () => undefined, subscribe: () => () => undefined }) },
    },
    eventSource: { getSnapshot: () => ({ entries: [] }), subscribe: () => () => undefined },
  }
  const store = new SharedConversation({
    sessions: { retain: () => ({ ready: Promise.resolve(binding), release: vi.fn() }), refresh: async () => undefined } as never,
    athena: { currentConversation, librarySendWithResources } as never, remoteSession: {} as never,
  })
  for (const id of ['a', 'b', 'c']) store.useSession(id, true)
  store.useSession('c')
  store.setDraft('draft')
  expect(await store.send(' ')).toBe(false)
  expect(store.getSnapshot()).toMatchObject({ phase: 'draft', sessionId: null, draft: 'draft' })
  expect(currentConversation).not.toHaveBeenCalled()
  const refs: AthenaResourceRef[] = [{ fileId: 'f', versionId: 'v', purpose: 'conversation-message' }]
  expect(await Promise.all([store.send('draft', refs), store.send('draft', refs)])).toEqual([true, false])
  expect(currentConversation).toHaveBeenCalledExactlyOnceWith({ sideChatId: 'c' })
  expect(librarySendWithResources).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ sessionId: 'host', refs }))
  await store.dispose()
})
