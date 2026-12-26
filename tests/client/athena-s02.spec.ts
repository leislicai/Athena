import { describe, expect, it, vi } from 'vitest'
import { MutableSessionEventSource, type SessionEventLikeEntry } from '@deepseek-ai/dsh-api-session-controller/client'
import type { AthenaTaskStatus, AthenaTaskSummary } from '@athena/contracts'
import { SharedConversation, approvalIssueOf, messagesOf, streamingOf } from '../../client/state/shared-conversation.ts'
import { workPresentation } from '../../client/state/work-status.ts'
import { finalReplyIds } from '../../client/conversation/turn-presentation.ts'
import { quickWorkMessages } from '../../client/shell/quick-work.ts'

// Compact replay of the two durable settlements in the S01 photography turn.
function event(seq: number, type: string, data: object): SessionEventLikeEntry {
  return { type: 'event', event: { seq, time: seq, type, data } } as SessionEventLikeEntry
}
const start = [event(393, 'turn/start', { turn: 6 }), event(400, 'user/message', {
  source: { kind: 'user', rpcId: 'q' }, content: [{ type: 'text', text: '照片排序' }],
})]
function delta(text: string, attemptId = 'first', type = 'text-delta'): SessionEventLikeEntry {
  return { type: 'transient', event: { type: 'assistant/live-chunk', time: 1, seq: 401, data: {
    attemptId, turn: 6, step: 1, chunk: { type, text, index: 0 },
  } } } as SessionEventLikeEntry
}
const settle = (seq: number, text: string) => event(seq, 'assistant/message', {
  turn: 6, step: 1, message: { content: [{ type: 'text', text }] }, stream: [],
})
const end = (kind: string) => event(419, 'turn/end', { turn: 6, reason: { kind } })
const provider = (name = 'deepseek-official') => event(401, 'request/header', {
  header: { config: { provider: name, model: 'deepseek-flash' } },
})
const spoken = (name = 'deepseek-official') => event(406, 'assistant/message', {
  turn: 6, step: 1, message: { source: { kind: 'model', provider: name }, content: [
    { type: 'reasoning', text: '示例思考' }, { type: 'text', text: '四段正文' },
  ] }, stream: [
    { type: 'reasoning-chunks', time0: 200, texts: ['示例', '思考'], dt: [40], index: 0 },
    { type: 'text-chunks', time0: 350, texts: ['四段正文'], dt: [], index: 1 },
  ],
})

function streamFixture(running = true, selection?: { lastUsed: { provider: string }; next: { provider: string } }) {
  const events = new MutableSessionEventSource()
  events.replace(start, false)
  let openState: 'open' | 'error' | 'connecting' = 'open'
  const controls = new Set<() => void>()
  const binding = {
    sessionId: 'stream',
    eventSource: events,
    session: {
      getSnapshot: () => ({ openState, running }),
      subscribe: (listener: () => void) => {
        controls.add(listener)
        const off = events.subscribe(listener)
        return () => { off(); controls.delete(listener) }
      },
      projections: { faceOf: () => ({ getSnapshot: () => selection, subscribe: () => () => undefined }) },
    },
  }
  const chat = new SharedConversation({
    sessions: { retain: () => ({ ready: Promise.resolve(binding), release: () => {} }), refresh: async () => {} } as never,
    athena: { currentConversation: async () => ({ ok: true, value: { sessionId: 'stream' } }) } as never,
    remoteSession: {} as never,
  })
  return { chat, events, report(value: boolean, phase: typeof openState = 'open') {
    running = value
    openState = phase
    for (const listener of controls) listener()
  } }
}

it('streams only native DeepSeek thinking separately, then publishes the first answer immediately', async () => {
  const { chat, events } = streamFixture(false)
  vi.useFakeTimers()
  try {
    await chat.open()
    events.append(provider())
    events.append(delta('示例', 'first', 'reasoning-delta'))
    const initial = chat.getViewSnapshot()
    expect(initial.deepSeekThinking?.read()).toBe('示例')
    expect(initial.streaming).toEqual([])
    expect(initial.running).toBe(true)
    events.append(delta('思考', 'first', 'reasoning-delta'))
    expect(chat.getSnapshot()).toBe(initial)
    vi.advanceTimersByTime(100)
    expect(chat.getViewSnapshot()).toBe(initial)
    expect(initial.deepSeekThinking?.read()).toBe('示例')
    expect(chat.getSnapshot().deepSeekThinking?.read()).toBe('示例思考')
    events.append(delta('。', 'first', 'reasoning-delta'))
    events.append(delta('四'))
    expect(chat.getViewSnapshot().deepSeekThinking?.read()).toBe('示例思考。')
    expect(chat.getViewSnapshot().streaming).toEqual([{ attemptId: 'first', text: '四' }])
    expect(vi.getTimerCount()).toBe(0)
    events.append(spoken())
    events.append(end('completed'))
    const result = chat.getSnapshot()
    expect(result.deepSeekThinking).toBeUndefined()
    expect(result.messages.at(-1)?.deepSeekThinking?.read()).toBe('示例思考')
    expect(result.messages.at(-1)?.text).toBe('四段正文')
    expect(JSON.stringify(result)).not.toContain('示例思考')
  } finally {
    await chat.dispose()
    vi.useRealTimers()
  }
})

it('restores a live thinking block and never carries one across a retry, disconnect or provider change', async () => {
  const { chat, events, report } = streamFixture()
  vi.useFakeTimers()
  try {
    events.replace([...start, provider('deepseek-account'), delta('最早', 'a', 'reasoning-delta'),
      delta('增量', 'a', 'reasoning-delta')], false)
    await chat.open()
    expect(chat.getSnapshot().deepSeekThinking?.read()).toBe('最早增量')
    events.append(delta('暂存', 'a', 'reasoning-delta'))
    events.append(delta('新尝试', 'b', 'reasoning-delta'))
    expect(chat.getSnapshot().deepSeekThinking?.read()).toBe('新尝试')
    events.append(delta('不可见', 'b', 'reasoning-delta'))
    report(false, 'connecting')
    vi.advanceTimersByTime(500)
    expect(chat.getSnapshot().deepSeekThinking).toBeUndefined()
    events.replace([...start, provider('other'), delta('不公开', 'c', 'reasoning-delta')], false)
    report(true)
    expect(chat.getSnapshot().thinking).toBe(true)
    expect(chat.getSnapshot().deepSeekThinking).toBeUndefined()
  } finally {
    await chat.dispose()
    vi.useRealTimers()
  }
})

it('restores a paged turn from its last request route, never a queued model selection', async () => {
  const live = delta('分页样例', 'a', 'reasoning-delta')
  for (const [lastUsed, next, visible] of [
    ['deepseek-official', 'other', true], ['other', 'deepseek-official', false],
  ] as const) {
    const { chat, events } = streamFixture(true, { lastUsed: { provider: lastUsed }, next: { provider: next } })
    try {
      events.replace([...start, live], true)
      await chat.open()
      expect(chat.getSnapshot().deepSeekThinking?.read()).toBe(visible ? '分页样例' : undefined)
      events.replace([...start, provider('other'), live], true)
      expect(chat.getSnapshot().deepSeekThinking).toBeUndefined()
      events.replace([...start, event(402, 'request/context', { provider: 'deepseek-account' }), live], true)
      expect(chat.getSnapshot().deepSeekThinking?.read()).toBe('分页样例')
      events.replace([...start, live], false)
      expect(chat.getSnapshot().deepSeekThinking).toBeUndefined()
    } finally {
      await chat.dispose()
    }
  }
})

it('only attaches thinking to the visible answer in its own human turn', () => {
  const answer = messagesOf([...start, spoken(), end('completed')]).at(-1)!
  expect(answer.deepSeekThinking?.read()).toBe('示例思考')
  expect(answer.deepSeekThinking).toMatchObject({ startedAt: 200, endedAt: 350 })
  expect(messagesOf([...start, spoken('other')]).at(-1)?.deepSeekThinking).toBeUndefined()
  expect(messagesOf([start[0]!, spoken()]).at(-1)?.deepSeekThinking).toBeUndefined()
  expect(messagesOf([...start, settle(402, '回答'), spoken()]).at(-1)?.deepSeekThinking).toBeUndefined()
})

it.each([
  { reviewDraft: true },
  { summaryReceipt: { confirmed: '已发送', unknown: '未知', omitted: '未发送' } },
])('keeps checked drafts and directed summaries out of both thinking panels', async hint => {
  const { chat, events } = streamFixture()
  const context = event(399, 'user/message', {
    source: { kind: 'plugin:athena-work', requestId: 'q', ...hint }, content: [],
  })
  try {
    events.replace([start[0]!, context, start[1]!, provider()], false)
    await chat.open()
    events.append(delta('受限样例', 'a', 'reasoning-delta'))
    events.append(delta('受限正文', 'a'))
    expect(chat.getSnapshot().deepSeekThinking).toBeUndefined()
    expect(chat.getSnapshot().streaming).toEqual([])
    events.append(spoken())
    events.append(end('completed'))
    expect(chat.getSnapshot().messages.some(row => row.deepSeekThinking)).toBe(false)
    expect(chat.getSnapshot().messages.some(row => row.text === '四段正文')).toBe(false)
  } finally {
    await chat.dispose()
  }
})

it('scopes a prose reading preference to the immediate human answer', () => {
  const request = event(400, 'user/message', {
    source: { kind: 'user', rpcId: 'q' }, content: [{ type: 'text', text: '请写一篇短文，分四段。' }],
  })
  const messages = messagesOf([start[0]!, request, spoken(), settle(410, '工作回执'), end('completed'),
    ...start, settle(412, '另一条回复')])
  expect(messages.filter(message => message.paragraphCount).map(message => [message.id, message.paragraphCount]))
    .toEqual([['406', 4]])
})

it('renders an open human attempt even if the control channel lags or goes idle first', async () => {
  const { chat, events, report } = streamFixture(false)
  try {
    await chat.open()
    expect(chat.getSnapshot().running).toBe(false)
    events.append(delta('not public', 'first', 'tool-call-delta'))
    expect(chat.getSnapshot().running).toBe(false)
    events.append(delta('先到'))
    const first = chat.getSnapshot()
    expect(first).toMatchObject({ running: true, activeTurnSeq: 393, streaming: [{ text: '先到' }] })
    report(true)
    report(false)
    expect(chat.getSnapshot().streaming).toEqual(first.streaming)
    events.append(settle(406, '先到后到'))
    expect(chat.getSnapshot()).toMatchObject({ running: false, streaming: [], thinking: false })
    events.append(end('completed'))
    events.append(delta('迟到的片段'))
    expect(chat.getSnapshot().running).toBe(false)
    expect(chat.getSnapshot().messages.at(-1)?.text).toBe('先到后到')
    expect(chat.getSnapshot().streaming).toEqual([])
  } finally {
    await chat.dispose()
  }
})

it('restores only public text from an in-flight reconnect before the next control update', async () => {
  const { chat, events } = streamFixture(false)
  try {
    events.replace([...start, delta('private', 'first', 'reasoning-delta'), delta('已收到')], false)
    await chat.open()
    expect(chat.getSnapshot()).toMatchObject({ running: true, activeTurnSeq: 393, streaming: [{ text: '已收到' }] })
    expect(JSON.stringify(chat.getSnapshot())).not.toContain('private')
    events.replace([...start, end('aborted')], false)
    expect(chat.getSnapshot()).toMatchObject({ running: false, streaming: [], thinking: false })
  } finally {
    await chat.dispose()
  }
})

it.each(['connecting', 'error'] as const)('drops pending live updates while the session is %s', async phase => {
  const { chat, events, report } = streamFixture(false)
  vi.useFakeTimers()
  vi.stubGlobal('requestAnimationFrame', () => 42)
  const cancel = vi.fn()
  vi.stubGlobal('cancelAnimationFrame', cancel)
  try {
    await chat.open()
    events.append(delta('已到达'))
    events.append(delta('等待刷新'))
    report(false, phase)
    expect(cancel).toHaveBeenCalledWith(42)
    vi.advanceTimersByTime(100)
    expect(chat.getSnapshot()).toMatchObject({
      phase: phase === 'error' ? 'failed' : 'connecting', streaming: [], thinking: false,
      running: false, activeTurnSeq: undefined,
    })
    report(false)
    expect(chat.getSnapshot()).toMatchObject({
      running: true, activeTurnSeq: 393, streaming: [{ text: '已到达等待刷新' }],
    })
    expect(vi.getTimerCount()).toBe(0)
  } finally {
    await chat.dispose()
    vi.unstubAllGlobals()
    vi.useRealTimers()
  }
})

it('keeps updating from received deltas when the desktop throttles animation frames', async () => {
  const { chat, events } = streamFixture()
  vi.useFakeTimers()
  vi.stubGlobal('requestAnimationFrame', () => 10)
  const cancel = vi.fn()
  vi.stubGlobal('cancelAnimationFrame', cancel)
  try {
    await chat.open()
    events.append(delta('第一段'))
    events.append(delta('第二段'))
    vi.advanceTimersByTime(100)
    expect(chat.getSnapshot().streaming[0]?.text).toBe('第一段第二段')
    expect(cancel).toHaveBeenCalledWith(10)
    events.append(delta('结束'))
    events.append(settle(406, '第一段第二段结束'))
    const settled = chat.getSnapshot()
    vi.advanceTimersByTime(100)
    expect(chat.getSnapshot()).toBe(settled)
    expect(settled.streaming).toEqual([])
    expect(vi.getTimerCount()).toBe(0)
  } finally {
    await chat.dispose()
    vi.unstubAllGlobals()
    vi.useRealTimers()
  }
})

it('publishes the first public delta immediately and does not replay queued frames after settlement', async () => {
  const { chat, events } = streamFixture()
  const frames = new Map<number, FrameRequestCallback>()
  vi.stubGlobal('requestAnimationFrame', (fn: FrameRequestCallback) => { frames.set(1, fn); return 1 })
  vi.stubGlobal('cancelAnimationFrame', (id: number) => frames.delete(id))
  try {
    await chat.open()
    const history = chat.getSnapshot().messages
    events.append(delta('private', 'first', 'reasoning-delta'))
    const thinking = chat.getSnapshot()
    expect(thinking).toMatchObject({ thinking: true, streaming: [] })
    expect(JSON.stringify(thinking)).not.toContain('private')
    events.append(delta('private', 'first', 'reasoning-delta'))
    expect(chat.getSnapshot()).toBe(thinking)
    events.append(delta('首'))
    expect(chat.getSnapshot()).toMatchObject({ thinking: false, streaming: [{ text: '首' }] })
    const shell = chat.getViewSnapshot()
    events.append(delta('段'))
    events.append(delta('。'))
    expect(frames.size).toBe(1)
    frames.get(1)!(10)
    frames.clear()
    expect(chat.getSnapshot().streaming[0]?.text).toBe('首段。')
    expect(chat.getViewSnapshot()).toBe(shell)
    expect(chat.getSnapshot().messages).toBe(history)
    events.append(delta('末段'))
    events.append(settle(406, '首段。末段'))
    expect(frames.size).toBe(0)
    expect(chat.getViewSnapshot()).toBe(chat.getSnapshot())
    expect(chat.getSnapshot().streaming).toEqual([])
    expect(chat.getSnapshot().messages.filter(row => row.role === 'assistant').map(row => row.text))
      .toEqual(['首段。末段'])
  } finally {
    await chat.dispose()
    vi.unstubAllGlobals()
  }
})

it('publishes each new segment without waiting for completion and hides other data', () => {
  const frames = [...start, delta('secret', 'first', 'reasoning-delta'), delta('args', 'first', 'tool-call-delta')]
  for (const [part, full] of [['一', '一'], ['二', '一二'], ['三', '一二三']] as const) {
    frames.push(delta(part))
    expect(streamingOf(frames)).toEqual([{ attemptId: 'first', text: full }])
  }
  frames.push(settle(406, '一二三'))
  expect(streamingOf(frames)).toEqual([])
  frames.push(event(411, 'user/message', { source: { kind: 'working-directory' }, content: [] }), delta('旧任务', 'second'))
  expect(streamingOf(frames)).toEqual([])
  frames.push(settle(417, '清单已提交'), end('completed'))
  const rows = messagesOf(frames)
  expect([...finalReplyIds(rows)]).toEqual(['406', '417'])
  expect(rows.at(-1)?.supplemental).toBe(true)
  expect(quickWorkMessages(rows, [{ taskId: 'photo', requestId: 'q', origin: 'human', turnSeq: 6 }])
    .filter(row => row.role === 'assistant').map(row => row.id)).toEqual(['406'])
  expect(quickWorkMessages(rows, [{ taskId: 'other', requestId: 'other', origin: 'human', turnSeq: 5 }])).toEqual([])
})
it.each(['aborted', 'error', 'interrupted'])('retains only visible partial text after %s and ignores late frames', kind => {
  const partial = event(405, 'assistant/attempt', { stream: [{ type: 'reasoning-chunks', texts: ['hidden'] }, { type: 'text-chunks', texts: ['收到', '一段'] }] })
  const frames = [...start, partial, end(kind), delta('later')]
  expect(streamingOf(frames)).toEqual([])
  expect(messagesOf(frames).at(-1)).toMatchObject({ role: 'reply-failed', text: '收到一段' })
  expect(streamingOf([...start, partial, delta('重试', 'second')])).toEqual([{ attemptId: 'second', text: '重试' }])
})
it('clears answered requests and shows unavailable approval without a grant action', () => {
  const ask = event(71, 'approval/asked', { id: 'a', toolName: 'write', reason: 'file' })
  const done = (outcome: string) => event(72, 'approval/decided', { id: 'a', outcome })
  expect(approvalIssueOf([...start, ask])?.unavailable).toBe(false)
  expect(approvalIssueOf([...start, ask, done('rejected')])).toBeUndefined()
  expect(approvalIssueOf([...start, ask, done('unavailable')])?.unavailable).toBe(true)
  expect(approvalIssueOf([...start, ask, done('unavailable'), end('aborted')])).toBeUndefined()
})
describe('ten work states', () => {
  const actions: Record<AthenaTaskStatus, string> = {
    awaiting_start: 'start', planning: 'progress', plan_pending: 'plan', running: 'progress', blocked: 'blocked',
    paused: 'resume', interrupted: 'resume', awaiting_confirm: 'result', confirmed: 'output', cancelled: 'record',
  }
  for (const [status, action] of Object.entries(actions)) it(status, () => {
    const row = { status, summaryStatus: 'current', summaryText: '仍在生成', detailRevision: 9, summarySourceRevision: 8 } as AthenaTaskSummary
    const view = workPresentation(row)
    expect(view.action.split('.').at(-1)).toBe(action)
    expect(view.summary).toBe('')
  })
})
