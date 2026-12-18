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

it('publishes the first public delta immediately and does not replay queued frames after settlement', async () => {
  const events = new MutableSessionEventSource()
  events.replace(start, false)
  const binding = {
    sessionId: 'stream',
    eventSource: events,
    session: {
      getSnapshot: () => ({ openState: 'open', running: true }),
      subscribe: (listener: () => void) => events.subscribe(listener),
      projections: { faceOf: () => ({ getSnapshot: () => undefined, subscribe: () => () => undefined }) },
    },
  }
  const chat = new SharedConversation({
    sessions: { retain: () => ({ ready: Promise.resolve(binding), release: () => {} }), refresh: async () => {} } as never,
    athena: { currentConversation: async () => ({ ok: true, value: { sessionId: 'stream' } }) } as never,
    remoteSession: {} as never,
  })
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
    events.append(delta('段'))
    events.append(delta('。'))
    expect(frames.size).toBe(1)
    frames.get(1)!(10)
    frames.clear()
    expect(chat.getSnapshot().streaming[0]?.text).toBe('首段。')
    expect(chat.getSnapshot().messages).toBe(history)
    events.append(delta('末段'))
    events.append(settle(406, '首段。末段'))
    expect(frames.size).toBe(0)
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
