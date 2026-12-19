// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { en, zh, type AthenaKey } from '../../client/locales.ts'
import { FirstTurnComparison } from '../../client/conversation/first-comparison.tsx'
import { comparisonOf, type ComparisonPanes } from '../../client/state/conversation/comparison.ts'
import { lazyComparisonMetrics } from '../../client/state/conversation/metrics.ts'
import { messagesOf } from '../../client/state/conversation/messages.ts'
import type { AthenaSideChat } from '@athena/contracts'

afterEach(cleanup)
const t=(k:AthenaKey)=>zh[k]
const digest='abcdef00'.repeat(8)
const chat=(id:string,guide:boolean):AthenaSideChat=>({
  id,sessionId:'session-'+id,title:'private title',tasks:[],updatedAt:'',
  labGroup:guide?'smart':'native',...(guide && {labStyle:'balanced'}),
  labInput:digest.slice(0,8),labCheck:{digest,requestId:'request-'+id,guide},labCount:0,
})
const a=chat('a',true), b=chat('b',false)
type Entry=Parameters<typeof lazyComparisonMetrics>[0][number]
type Config={
  question?:string;description?:string;answer?:string;custom?:boolean;reverse?:boolean;free?:boolean;other?:string
  error?:boolean;none?:boolean;changed?:boolean;aborted?:boolean;zero?:boolean;running?:boolean;empty?:boolean
}
function pane(id:string,config:Config={}):ComparisonPanes['left'] {
  const {question='private question',description='private option',answer='B',custom=false,reverse=false,free=false,
    error=false,none=false,changed=false,aborted=false,zero=false,running=false,empty=false,other='A'}=config
  const list:Entry[]=[]
  const start=id==='a'?5:31
  let step=1
  const push=(type:string,data:object={})=>{
    const seq=start+list.length
    list.push({type:'event',event:{seq,type,data:{turn:1,step,...data},time:seq*100}} as unknown as Entry)
  }
  const usage=zero?{inputTokens:0,outputTokens:0,totalTokens:0}
    :{inputTokens:35,outputTokens:10,cacheReadTokens:25,totalTokens:70}
  const assistant=(content:object[])=>push('assistant/message',{usage,stream:[],message:{source:{model:'model',provider:'provider'},content}})
  push('turn/start')
  push('step/start')
  push('user/message',{source:{kind:'user',rpcId:'request-'+id},content:[{type:'text',text:'private prompt'}]})
  push('request/header',{reason:'initial'})
  if(!none){
    const options=[{label:other},{label:'B',description}]
    const args=JSON.stringify({questions:[{id,question,...(!free && {options:reverse?options.reverse():options})}]})
    const body={name:'ask_user_question',arguments:args}
    assistant([{type:'tool-call',id,...body}])
    push('tool/call',{callId:id,...body})
    const result={answers:[{id,...(custom||free?{custom:answer,selected:[]}:{selected:[answer]})}]}
    push('tool/result',{message:{toolCallId:id,isError:error,content:[{type:'text',text:JSON.stringify(result)}]}})
    push('step/end')
    step++
    push('step/start')
  }
  if(changed)push('request/header',{reason:'change'})
  if(!running){
    if(!empty)assistant([{type:'text',text:'private reply'}])
    push('step/end')
    push('turn/end',{reason:{kind:aborted?'aborted':'completed'}})
  }
  return {sessionId:'session-'+id,phase:'subscribed',sideChatId:id,mainSessionId:'main',messages:messagesOf(list),
    comparisonMetrics:lazyComparisonMetrics(list),...(running && {activeTurnSeq:start})}
}
function both(left:Config={},right:Config={}):ComparisonPanes {
  return {leftId:'side:a',rightId:'side:b',chats:[a,b],left:pane('a',left),right:pane('b',right)}
}

it('checks the actual first exchanges without putting their contents or keys in the view',()=>{
  const props=both()
  const pair=comparisonOf(props)!
  expect(pair).toMatchObject({input:'matched',samePolicy:false,questions:'matched',later:false,
    left:{calls:1,replies:1,status:'ended',total:140,input:120,read:50},right:{status:'ended'}})
  const view=render(<FirstTurnComparison t={t} {...props}/>)
  const trigger=screen.getByText(t('pair.title'))
  fireEvent.click(trigger)
  expect(trigger.closest('details')!.open).toBe(true)
  const table=screen.getByRole('table',{name:t('pair.title')})
  expect(within(table).getAllByText('140')).toHaveLength(2)
  expect(within(table).getAllByText('41.7%')).toHaveLength(2)
  expect(within(table).getAllByRole('rowheader')).toHaveLength(2)
  expect(view.container.textContent).toContain(t('pair.changedPolicy'))
  expect(view.container.textContent).toContain(t('pair.questions.matched'))
  for(const hidden of ['private','session-a','request-a',digest,'provider']){
    expect(view.container.innerHTML).not.toContain(hidden)
    expect(JSON.stringify(pair)).not.toContain(hidden)
  }
  expect(JSON.stringify(props.left.comparisonMetrics!(5))).not.toContain('private')
  fireEvent.click(trigger)
  expect(trigger.closest('details')!.open).toBe(false)
})

it.each([
  {question:'different'}, {description:'different'}, {answer:'A'}, {custom:true,description:''},
  {reverse:true},{other:'C'},{none:true},{free:true},
])('compares the question, all choices and answer form even if the visible answer is B, %j',change=>{
  const left=change.custom?{description:''}:{}
  expect(comparisonOf(both(left,change))?.questions).toBe('different')
})

it('uses actual question settings independently of the mode label',()=>{
  const props=both()
  const custom={...chat('b',true),labGroup:'custom'}
  expect(comparisonOf({...props,chats:[a,custom]})?.samePolicy).toBe(true)
  expect(comparisonOf({...props,chats:[a,{...custom,labStyle:'more'}]})?.samePolicy).toBe(false)
  expect(comparisonOf({...props,chats:[{...chat('a',false),labGroup:'custom'},b]})?.samePolicy).toBe(true)
})

it('never relies on the eight-character label, absent or pre-upgrade records',()=>{
  const props=both()
  const {labCheck:_,...old}=b
  const key={...b.labCheck!,digest:digest.slice(0,8)+'f'.repeat(56)}
  expect(comparisonOf({...props,chats:[a,{...b,labCheck:key}]})?.input).toBe('different')
  const read=vi.fn()
  const left={...props.left,comparisonMetrics:read}
  expect(comparisonOf({...props,left,chats:[a,old]})).toEqual({input:'previous'})
  expect(comparisonOf({...props,left,chats:[a,{...b,labLegacy:true}]})).toEqual({input:'previous'})
  expect(comparisonOf({...props,left,chats:[a,{...b,labCheck:{...key,digest:'abcdef00'}}]})).toEqual({input:'unverified'})
  expect(comparisonOf({...props,left,chats:[a,{...b,labCheck:a.labCheck!}]})).toEqual({input:'unverified'})
  expect(read).not.toHaveBeenCalled()
})

it('skips hidden, ordinary, ambiguous, stale or cross-workspace sessions before reading any data',()=>{
  const props=both()
  const read=vi.fn()
  const left={...props.left,comparisonMetrics:read}
  const {labGroup:_,...ordinary}=b
  for(const patch of [
    {rightId:null},{rightId:'side:a'},{rightId:'side:next'},{right:{...props.right,phase:'connecting' as const}},
    {chats:[a,ordinary]},{chats:[a,{...b,archived:true}]},{chats:[a,b,b]},{chats:[a,{...b,id:'wrong'}]},
    {right:{...props.right,sessionId:left.sessionId}},{right:{...props.right,sideChatId:'other'}},
    {right:{...props.right,mainSessionId:'other'}},{chats:[]},
  ]) expect(comparisonOf({...props,left,...patch})).toBeUndefined()
  expect(read).not.toHaveBeenCalled()
})

it('never substitutes later turns, partial logs or duplicate user requests',()=>{
  const props=both()
  const read=vi.fn(props.left.comparisonMetrics!)
  const more={id:'99',turnSeq:95,requestId:'other',role:'user' as const,text:'private follow-up'}
  for(const messages of [[],[more],[{...more,requestId:'request-a'},...props.left.messages],
    [...props.left.messages,{...more,turnSeq:5}]]){
    const pair=comparisonOf({...props,left:{...props.left,messages,comparisonMetrics:read}})
    expect(pair?.left?.status).toBe('missing')
    expect(pair?.questions).toBe('unknown')
  }
  expect(read).not.toHaveBeenCalled()
  const later=comparisonOf({...props,left:{...props.left,messages:[...props.left.messages,more],comparisonMetrics:read}})
  expect(later).toMatchObject({later:true,questions:'matched',left:{total:140}})
  expect(read).toHaveBeenCalledExactlyOnceWith(5)
})

it('distinguishes absent questions from rejected answers, a running turn, an empty reply and a stopped turn',()=>{
  expect(comparisonOf(both({none:true},{none:true}))?.questions).toBe('none')
  expect(comparisonOf(both({error:true}))?.questions).toBe('partial')
  expect(comparisonOf(both({running:true}))).toMatchObject({questions:'unknown',left:{status:'running'}})
  expect(comparisonOf(both({aborted:true}))).toMatchObject({questions:'unknown',left:{status:'incomplete'}})
  expect(comparisonOf(both({empty:true}))?.left?.status).toBe('empty')
  const props=both({changed:true},{zero:true})
  const view=render(<FirstTurnComparison t={k=>en[k]} {...props}/>)
  expect(view.container.textContent).toContain(en['pair.changedHeader'])
  expect(view.getAllByLabelText(en['metrics.unknown'])).toHaveLength(2)
  expect(view.container.textContent).not.toContain('NaN')
  expect(view.container.textContent).not.toContain('undefined')
  const trigger=screen.getByText(en['pair.title'])
  fireEvent.click(trigger)
  expect(trigger.closest('details')!.open).toBe(true)
  view.rerender(<FirstTurnComparison t={t} {...props} rightId="side:c" right={pane('c')} chats={[a,chat('c',true)]}/>)
  expect(screen.getByText(t('pair.title')).closest('details')!.open).toBe(false)
  expect(screen.getByText(t('pair.sameHint'))).toBeTruthy()
  view.rerender(<FirstTurnComparison t={t} {...props} rightId={null}/>)
  expect(view.container.innerHTML).toBe('')
})
