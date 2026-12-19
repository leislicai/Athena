// @vitest-environment jsdom
import { afterEach, expect, it } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { DelegationCard } from '../../client/conversation/delegation-card.tsx'
import { en, zh, type AthenaKey } from '../../client/locales.ts'
import { messagesOf } from '../../client/state/shared-conversation.ts'
import { delegationTool, readAgentBatch } from '../../contracts/delegation.ts'

const t = (key:AthenaKey) => zh[key]
const intro = [
  ['turn/start',{turn:1}],
  ['user/message',{source:{kind:'user',rpcId:'r'},content:[{type:'text',text:'分析原文'}]}],
]
const call = ['tool/call',{turn:1,step:1,callId:'a',name:delegationTool,arguments:'隐藏的分派参数'}]
const end = ['turn/end',{turn:1,reason:{kind:'completed'}}]
const stop = ['turn/end',{turn:1,reason:{kind:'aborted'}}]
const message = {toolCallId:'a',isError:false,content:[{type:'text',text:'隐藏的模型报告'}]}
const finding = '<img src=x> [引用](https://example.invalid)'
const report = {version:1,state:'returned',elapsedMs:1210,items:[
  {role:'facts',outcome:'ok',text:finding,tokens:21,elapsedMs:123},
  {role:'risks',outcome:'timeout',elapsedMs:1200},
]}
const result = (extra:object={}) => ['tool/result',{turn:1,step:1,message,meta:{athenaDelegation:report},...extra}]
const project = (...events:unknown[][]) => messagesOf(events.map(([type,data],seq)=>({type:'event',event:{type,data,seq}})) as never)
const rows = (...events:unknown[][]) => project(...intro,call,...events).flatMap(row=>row.delegation ?? [])
afterEach(cleanup)

it('updates one card in place, safely rendering the recorded findings, timing and reported usage',()=>{
  const pending = rows()[0]!
  expect(pending).toBe('pending')
  const ui = render(<DelegationCard t={t} report={pending}/>)
  expect(screen.getByRole('status').textContent).toContain(t('agents.pending'))
  const settled = project(...intro,call,result(),result(),['assistant/message',{message:{content:[{type:'text',text:'核对后的回复'}]}}],end)
  expect(settled.map(row=>row.text)).toEqual(['分析原文','','核对后的回复'])
  expect(settled[1]?.id).toBe('2')
  expect(JSON.stringify(settled)).not.toContain('隐藏')
  ui.rerender(<DelegationCard t={t} report={settled[1]!.delegation!}/>)
  const summary = screen.getByText(t('agents.partial')).closest('summary')!
  expect(summary.textContent).toContain('1/2')
  expect(summary.textContent).toContain('1.21')
  fireEvent.click(summary)
  expect(summary.parentElement?.hasAttribute('open')).toBe(true)
  expect(screen.getAllByRole('listitem')).toHaveLength(2)
  expect(screen.getByText(finding)).toBeTruthy()
  expect(ui.container.querySelector('a, img')).toBeNull()
  expect(screen.getByText(t('agents.outcome.timeout'))).toBeTruthy()
  expect(screen.getAllByText(/Token/)).toHaveLength(1)
  expect(screen.getByText(t('metrics.tokens') + ' 21')).toBeTruthy()
})

it('ignores missing, stale, erroneous and uncorrelated results and marks a stopped turn',()=>{
  for (const extra of [{turn:2},{step:2},{message:{...message,toolCallId:'b'}},{message:{...message,isError:true}},{meta:{}}]) {
    expect(rows(result(extra),end)).toEqual(['unconfirmed'])
  }
  expect(rows(result({error:{code:'UNKNOWN_TOOL'}}),end)).toEqual([])
  expect(rows(['turn/start',{turn:2}],result())).toEqual(['unconfirmed'])
  expect(rows(stop,result())).toEqual(['cancelled'])
  expect(rows(result({message:{...message,isError:true}}),stop)).toEqual(['cancelled'])
  expect(project(...intro,result(),end).some(row=>row.delegation)).toBe(false)
  expect(project(['turn/start',{turn:1}],call,result(),end).some(row=>row.delegation)).toBe(false)
})

it('rejects unsupported reports and never presents a partial or malformed finding as a success',()=>{
  const [first,second]=report.items
  for (const extra of [{version:2},{elapsedMs:-1},{state:'invalid'},{items:[first]},
    {items:[first,{...second,text:'partial'}]},{items:[first,{...second,tokens:0.5}]},
    {items:[first,{...second,outcome:'invented'}]},{items:[second,{...first,text:'字'.repeat(4001)}]}]) {
    expect(readAgentBatch({athenaDelegation:{...report,...extra}})).toBeUndefined()
  }
  for (const state of ['invalid','denied','unavailable'] as const) {
    const [entry] = rows(result({meta:{athenaDelegation:{version:1,state,elapsedMs:2,items:[]}}}),end)
    const ui=render(<DelegationCard t={key=>en[key]} report={entry!}/>)
    expect(screen.getByRole('status').textContent).toContain(en[`agents.${state}`])
    ui.unmount()
  }
})
