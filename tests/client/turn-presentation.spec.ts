import { expect, it } from 'vitest'
import { createToolResultMessage, ToolCallId } from '@deepseek-ai/dsh-llm'
import { SessionSeq } from '@deepseek-ai/dsh-session/types'
import type { SessionEventLikeEntry } from '@deepseek-ai/dsh-api-session-controller/client'
import { finalReplyIds } from '../../client/conversation/turn-presentation.ts'
import type { ConversationMessage } from '../../client/state/shared-conversation.ts'
import { turnWorkOf } from '../../client/state/turn-work.ts'

it('replaces progress narration with only the final business reply', () => {
  const messages: ConversationMessage[] = [
    { id: '3', role: 'assistant', text: '我先查看资料。', turnSeq: 1, intermediate: true },
    { id: '6', role: 'assistant', text: '拜访纪要已整理，待确认跟进人。', turnSeq: 1 },
  ]
  expect([...finalReplyIds(messages, 1)]).toEqual([])
  expect([...finalReplyIds(messages)]).toEqual(['6'])
})

it('keeps the ordinary answer before a later work receipt in the same turn', () => {
  const messages: ConversationMessage[] = [
    { id: '400', role: 'user', text: '照片排序', turnSeq: 393 },
    { id: '406', role: 'assistant', text: '按时间排序', turnSeq: 393, settled: true },
    { id: '417', role: 'assistant', text: '清单待确认', turnSeq: 393, settled: true, supplemental: true },
  ]
  expect([...finalReplyIds(messages, 393)]).toEqual(['406', '417'])
  expect([...finalReplyIds(messages)]).toEqual(['406', '417'])
})

it('only credits completed successful work, scoped to the actual turn', () => {
  const tool = (seq: number, call: string, path: string): SessionEventLikeEntry => ({ type: 'event', event: {
    type: 'tool/call', seq: SessionSeq(seq), time: seq, data: { turn: 1, step: 1, callId: ToolCallId(call), name: 'read',
      arguments: JSON.stringify({ file_path: path }) },
  } })
  const answer = (seq: number, call: string, isError: boolean): SessionEventLikeEntry => ({ type: 'event', event: {
    type: 'tool/result', seq: SessionSeq(seq), time: seq, data: { turn: 1, step: 1,
      message: createToolResultMessage({ callId: ToolCallId(call), isError, content: [] }) },
  } })
  const events: SessionEventLikeEntry[] = [{ type: 'event', event: { type: 'turn/start', seq: SessionSeq(1), time: 1, data: { turn: 1 } } },
    tool(2, 'read-good', '/work/上次拜访记录.md'), tool(3, 'read-failed', '/work/错误资料.md')]
  expect(turnWorkOf(events).get(1)).toEqual({ pending: 'read', pendingFile: '错误资料.md', actions: [] })
  const trace = turnWorkOf([...events, answer(4, 'read-good', false), answer(5, 'read-failed', true)])
  expect(trace.get(1)).toEqual({ actions: [{ kind: 'read', name: '上次拜访记录.md' }] })
})
