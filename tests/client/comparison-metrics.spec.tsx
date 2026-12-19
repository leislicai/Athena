// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { comparisonMetricsOf, lazyComparisonMetrics } from '../../client/state/conversation/metrics.ts'
import { ComparisonStats } from '../../client/conversation/comparison-metrics.tsx'
import { comparisonRows, finalReplyIds } from '../../client/conversation/turn-presentation.ts'
import { zh, type AthenaKey } from '../../client/locales.ts'

type Entry = Parameters<typeof comparisonMetricsOf>[0][number]
const t = (key: AthenaKey) => zh[key]
const event = (seq: number, type: string, data = {}, time = seq * 100): Entry =>
  ({type:'event', event:{type, data:{turn:1,step:1,...data}, seq, time}} as unknown as Entry)
const message = (seq: number, usage?: object, step = 1) => event(seq, 'assistant/message', {
  step, usage, stream:[], message:{source:{model:'m',provider:'p'}},
})
const turn = (usage?: object) => [
  event(1,'turn/start'), event(2,'step/start'), message(3,usage), event(4,'step/end'), event(5,'turn/end'),
]
const tokens = { inputTokens:60, outputTokens:10, cacheReadTokens:30, cacheWriteTokens:10, totalTokens:110 }
afterEach(cleanup)

it('combines all steps and overlapping clarification waits once, using input-weighted cache hits', () => {
  const entries = [
    ...turn(tokens).slice(0,3),
    event(4,'tool/call',{callId:'a',name:'ask_user_question'}),
    event(5,'tool/call',{callId:'b',name:'ask_user_question'}),
    event(50,'tool/result',{message:{toolCallId:'a'}}),
    event(64,'tool/result',{message:{toolCallId:'b'}}),
    event(65,'step/end'), event(66,'step/start',{step:2}),
    message(67,{ inputTokens:10, outputTokens:5, totalTokens:305, cacheReadTokens:290, reasoningTokens:3 },2),
    event(68,'step/end',{step:2}), event(69,'turn/end'),
  ]
  const read = lazyComparisonMetrics(entries)
  expect(read(1)).toMatchObject({ timing:{ responseMs:800, questionMs:6000 },
    usage:{totalTokens:415, cacheReadTokens:320, outputTokens:15} })
  expect(read(1)).toBe(read(1))
  render(<ComparisonStats t={t} metrics={read(1)} />)
  const summary = screen.getByText('响应耗时 800 ms').closest('summary')!
  expect(summary.textContent).toContain('Token 消耗 415')
  expect(summary.textContent).toContain('缓存命中率 80%')
  fireEvent.click(summary)
  expect(summary.closest('details')?.open).toBe(true)
  expect(screen.getByText('输入 400')).toBeTruthy()
  expect(screen.getByText('已扣除澄清用时 6 秒')).toBeTruthy()
})

it('counts retries and keeps later turns, transient chunks and incomplete history separate', () => {
  const entries = [
    event(0,'turn/end'),event(1,'turn/start'), event(2,'step/start'),
    event(3,'assistant/attempt',{stream:[{type:'chunk',time:300,chunk:{type:'usage',usage:tokens}}]}),
    event(4,'llm/retry'),event(5,'llm/retry-started'),message(6,tokens),event(7,'step/end'), event(8,'turn/end'),
    event(9,'turn/start'),event(10,'step/start'),
    {type:'transient',event:{}} as Entry, message(11),event(12,'step/end'), event(13,'turn/end'),
    event(14,'turn/start'),event(15,'step/start'),
  ]
  const rows = comparisonMetricsOf(entries)
  expect([...rows.keys()]).toEqual([1,9])
  expect(rows.get(1)?.usage?.totalTokens).toBe(220)
  expect(rows.get(9)).toEqual({timing:{responseMs:400,questionMs:0}})
  expect(comparisonMetricsOf(entries.slice(3,8)).size).toBe(0)
})

it('distinguishes unknown cache usage, explicit zero, invalid totals and zero input', () => {
  const show = (usage:object) => <ComparisonStats t={t} metrics={comparisonMetricsOf(turn(usage)).get(1)} />
  const view = render(show({inputTokens:90,outputTokens:10,totalTokens:100}))
  expect(screen.getByText('Token 消耗 100')).toBeTruthy()
  expect(screen.getByText('缓存命中率 未提供')).toBeTruthy()
  view.rerender(show({...tokens,cacheReadTokens:0,totalTokens:80}))
  expect(screen.getByText('缓存命中率 0%')).toBeTruthy()
  view.rerender(show({inputTokens:0,outputTokens:10,totalTokens:10,cacheReadTokens:0}))
  expect(screen.getByText('缓存命中率 未提供')).toBeTruthy()
  view.rerender(show({...tokens,totalTokens:10}))
  expect(screen.getByText('Token 消耗 未提供')).toBeTruthy()
  expect(screen.getByText('响应耗时 400 ms')).toBeTruthy()
})

it('never guesses response time for a clock reversal or an unfinished question', () => {
  for (const entry of [event(3,'tool/call',{name:'ask_user_question',callId:'a'}), event(3,'step/start',{},10)]) {
    const rows = comparisonMetricsOf([event(1,'turn/start'),entry,event(4,'turn/end')])
    expect(rows.get(1)?.timing).toBeUndefined()
  }
})

it('shows one row per isolated turn only, including failure, without altering copyable text', () => {
  const messages = [
    {role:'assistant',id:'3',text:'a',turnSeq:1}, {role:'assistant',id:'5',text:'b',turnSeq:1},
    {role:'assistant',id:'6',text:'c',turnSeq:1,supplemental:true},
    {role:'reply-failed',id:'8',text:'',turnSeq:7},
  ] as const
  const comparisonMetrics = vi.fn((seq:number)=>({timing:{responseMs:seq,questionMs:0}}))
  const rows = (chat?: {labGroup?:string;labLegacy?:boolean}) =>
    comparisonRows({messages,comparisonMetrics}, finalReplyIds(messages), chat)
  expect(rows()).toBeUndefined()
  expect(rows({})).toBeUndefined()
  expect(rows({labGroup:'A',labLegacy:true})).toBeUndefined()
  expect(comparisonMetrics).not.toHaveBeenCalled()
  const metrics = rows({labGroup:'native'})!
  expect(messages.map(row=>metrics(row)?.timing?.responseMs)).toEqual([undefined,1,undefined,7])
  expect(messages[1].text).toBe('b')
})
