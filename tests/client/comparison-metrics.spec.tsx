// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { comparisonMetricsOf, lazyComparisonMetrics } from '../../client/state/conversation/metrics.ts'
import { ComparisonStats } from '../../client/conversation/comparison-metrics.tsx'
import { comparisonRows, finalReplyIds } from '../../client/conversation/turn-presentation.ts'
import { en, zh, type AthenaKey } from '../../client/locales.ts'
import { unknownAnswer } from '../../contracts/clarification.ts'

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
  expect(rows.get(9)).toMatchObject({timing:{responseMs:400,questionMs:0},usageWarning:'incomplete'})
  expect(rows.get(9)?.usage).toBeUndefined()
  expect(rows.get(1)?.activity).toMatchObject({steps:1,retries:1,answers:0})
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

const zero={inputTokens:0,outputTokens:0,totalTokens:0}
const stream=(usage:object)=>[{type:'chunk',time:300,chunk:{type:'usage',usage}}]
const content=(usage:object,step=1)=>event(step===1?3:6,'assistant/message',{
  step,usage,stream:[],message:{source:{model:'m',provider:'p'},content:[{type:'text',text:'已完成'}]},
})
it.each(['first','last','positive-input','retry','stream'] as const)('does not present a partial sum for a zero-metered %s response',kind=>{
  const rows=kind==='retry'
    ? [event(1,'turn/start'),event(2,'step/start'),event(3,'assistant/attempt',{stream:stream(zero)}),
      event(4,'llm/retry'),event(5,'llm/retry-started'),message(6,tokens),event(7,'step/end'),event(8,'turn/end')]
    : [event(1,'turn/start'),event(2,'step/start'),content(kind==='first'?zero:tokens),event(4,'step/end'),
      event(5,'step/start',{step:2}),kind==='stream'
        ? event(6,'assistant/message',{step:2,message:{source:{model:'m',provider:'p'}},stream:stream(zero)})
        : content(kind==='positive-input'?{inputTokens:30,totalTokens:30,outputTokens:0}:kind==='last'?zero:tokens,2),
      event(7,'step/end',{step:2}),event(8,'turn/end')]
  const metrics=comparisonMetricsOf(rows).get(1)
  expect(metrics?.usage).toBeUndefined()
  expect(metrics?.usageWarning).toBe('zero')
  expect(metrics?.timing?.responseMs).toBe(700)
  render(<ComparisonStats t={t} metrics={metrics}/>)
  expect(screen.queryByText(/Token 消耗 (110|140)/)).toBeNull()
  expect(screen.getByText(zh['metrics.zero'])).toBeTruthy()
})

it('distinguishes accepted answers from refusals and ordinary tools, and keeps the whole wait separate',()=>{
  const ask={name:'ask_user_question',callId:'reuse',arguments:JSON.stringify({questions:[{id:'a',question:'日期？'}]})}
  const result={toolCallId:'reuse',isError:false,content:[{type:'text',text:JSON.stringify({answers:[{id:'a',selected:[],custom:'周一'}]})}]}
  const rows=[
    event(1,'turn/start'),event(2,'step/start'),message(3,tokens),
    event(4,'tool/call',ask),event(10,'tool/result',{message:result}),event(11,'step/end'),
    event(12,'step/start',{step:2}),message(13,tokens,2),
    event(14,'tool/call',{...ask,step:2}),event(18,'tool/result',{message:{...result,isError:true},step:2}),
    event(19,'tool/call',{...ask,step:2,name:'read'}),event(20,'tool/result',{message:result,step:2}),
    event(21,'step/end',{step:2}),event(22,'turn/end',{reason:{kind:'aborted'}}),
  ]
  const metrics=comparisonMetricsOf(rows).get(1)
  expect(metrics?.activity).toMatchObject({steps:2,retries:0,answers:1,completed:false})
  expect(metrics?.timing).toEqual({responseMs:1100,questionMs:1000})
  expect(metrics?.usage?.totalTokens).toBe(220)
  const view=render(<ComparisonStats t={key=>en[key]} metrics={metrics}/>)
  expect(view.getByText(en['metrics.unfinished'])).toBeTruthy()
  expect(view.getByText(en['metrics.answers']+' 1')).toBeTruthy()
  expect(view.getByText(en['metrics.steps']+' 2')).toBeTruthy()
  expect(view.queryByText('周一')).toBeNull()
})

it('distinguishes successful requests to leave a fact unknown from supplying a value',()=>{
  for (const [custom,deferred] of [[unknownAnswer.zh,1],['暂时不知道。',0],['0',0]] as const) {
    const ask={name:'ask_user_question',callId:'call',arguments:JSON.stringify({questions:[{id:'q',question:'人数？'}]})}
    const result={toolCallId:'call',isError:false,content:[{type:'text',text:JSON.stringify({answers:[{id:'q',selected:[],custom}]})}]}
    const data=comparisonMetricsOf([...turn(tokens).slice(0,3),event(4,'tool/call',ask),
      event(5,'tool/result',{message:result}),event(6,'step/end'),event(7,'turn/end',{reason:{kind:'completed'}})]).get(1)
    expect(data?.activity?.answers).toBe(1)
    expect(data?.activity?.deferred??0).toBe(deferred)
    expect(data?.answerRecords?.()[0]?.form).toBe(deferred?'unknown':'custom')
    const view=render(<ComparisonStats t={t} metrics={data}/>)
    expect(!!view.queryByText(zh['metrics.deferred']+' 1')).toBe(!!deferred)
    expect(view.container.textContent).not.toContain(unknownAnswer.zh)
    view.unmount()
  }
})

it('counts only exact accepted question results, including zero as a user answer',()=>{
  const ask={name:'ask_user_question',callId:'call',arguments:JSON.stringify({questions:[{id:'q',question:'人数？'}]})}
  const result=(id:string,custom:string,step=1,toolCallId='call')=>event(5,'tool/result',{
    step,message:{toolCallId,isError:false,content:[{type:'text',text:JSON.stringify({answers:[{id,selected:[],custom}]})}]},
  })
  for (const [entry,count] of [[result('q','0'),1],[result('bad','1'),0],[result('q','2',2),0],
    [result('q',' '),0],[result('q','3',1,'wrong'),0]] as const) {
    const data=comparisonMetricsOf([...turn(tokens).slice(0,3),event(4,'tool/call',ask),entry,
      event(6,'step/end'),event(7,'turn/end',{reason:{kind:'completed'}})]).get(1)
    expect(data?.activity).toEqual({steps:1,retries:0,questions:1,answers:count,completed:true})
  }
})

it('keeps unrelated clock and usage signals independent when questions overlap under a repeated ID',()=>{
  const ask={name:'ask_user_question',callId:'call'}
  const data=comparisonMetricsOf([...turn(tokens).slice(0,3),event(4,'tool/call',ask),event(5,'tool/call',ask),
    event(6,'tool/result',{message:{toolCallId:'call'}}),event(7,'step/end'),event(8,'turn/end')]).get(1)
  expect(data?.timing).toBeUndefined()
  expect(data?.usage?.totalTokens).toBe(110)
  expect(data?.activity).toMatchObject({questions:2,answers:0})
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
