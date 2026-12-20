// @vitest-environment jsdom
import { afterEach, expect, it } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { en, zh } from '../../client/locales.ts'
import { FirstTurnComparison } from '../../client/conversation/first-comparison.tsx'
import { messagesOf } from '../../client/state/conversation/messages.ts'
import { lazyComparisonMetrics } from '../../client/state/conversation/metrics.ts'
import { comparisonOf, type ComparisonPanes } from '../../client/state/conversation/comparison.ts'
import { FirstRequest } from '../../client/state/conversation/first-request.ts'

afterEach(cleanup)
type Entry=Parameters<typeof messagesOf>[0][number]
const file={fileId:'private-file',versionId:'v1',excerpt:'private-excerpt'}
const second={fileId:'private-second',versionId:'v1',excerpt:'private-second-excerpt'}
type Change={
  prompt?:string; refs?:object[]; material?:string; method?:string; assistant?:string; config?:object
  tools?:object[]; later?:boolean; drop?:string; noHeader?:boolean; multiple?:boolean; mixed?:boolean
  exchanges?:{title?:string;label?:string;description?:string;typed?:boolean;answer?:string}[]
}
function conversation(id:string,c:Change={}){
  const data:Entry[]=[]
  const requestId='private-request-'+id
  const add=(type:string,details:object={})=>{
    const seq=data.length+1
    data.push({type:'event',event:{seq,time:seq*100,type,data:{turn:1,step:1,...details}}} as unknown as Entry)
  }
  const message=(source:object,text:string)=>add('user/message',{source,content:[{type:'text',text}]})
  add('turn/start')
  add('step/start')
  if(c.drop!=='source') message({kind:'plugin:athena-library',form:'message-references',
    refs:c.refs??[file,second],requestId:c.mixed?'another':requestId},c.material??'private-material')
  message({kind:'plugin:athena-work',requestId},'private-policy-'+id)
  message({kind:'user',rpcId:requestId},c.prompt??'private-prompt')
  if(c.multiple)message({kind:'user',rpcId:requestId+'-duplicate'},'other')
  if(c.drop!=='method')message({kind:'plugin:athena-assistant',requestId,assistantId:c.assistant??'private-assistant',
    assistantVersionId:'private-revision'},c.method??'private-method')
  const header={config:{provider:'private-provider',model:'private-model',reasoningEffort:'high',temperature:0.3,
    maxTokens:2048,stop:['private-stop'],...c.config},tools:c.tools??[{name:'ask_user_question'}]}
  if(!c.noHeader)add('request/header',{reason:'initial',header})
  for(const [i,q] of (c.exchanges??[]).entries()){
    const name='ask_user_question',callId='call-'+i
    const options=[{label:q.label??'A',description:q.description??'private-one'},{label:'B'}]
    add('tool/call',{name,callId,arguments:JSON.stringify({questions:[{id:callId,question:q.title??'private-question',options}]})})
    const answer=q.answer??'B'
    const result={answers:[{id:callId,...(q.typed?{selected:[],custom:answer}:{selected:[answer]})}]}
    add('tool/result',{message:{toolCallId:callId,isError:false,content:[{type:'text',text:JSON.stringify(result)}]}})
  }
  if(c.later)add('request/header',{reason:'change',header:{...header,config:{...header.config,temperature:0.8}}})
  add('assistant/message',{stream:[],message:{source:{},content:[{type:'text',text:'private-draft'}]}})
  add('step/end')
  add('turn/end',{reason:{kind:'completed'}})
  const sessionId='private-session-'+id
  const digest='12345678'+(id==='left'?'a':'b').repeat(56)
  return {pane:{sessionId,phase:'subscribed' as const,sideChatId:id,mainSessionId:'main',
    messages:messagesOf(data),comparisonMetrics:lazyComparisonMetrics(data)},
    chat:{id,sessionId,title:'private-chat',tasks:[],updatedAt:'',labGroup:'native',labCount:c.refs?.length??2,
      labInput:digest.slice(0,8),labCheck:{digest,requestId,guide:false}}}
}
function both(c:Change={},base:Change={}):ComparisonPanes {
  const a=conversation('left',base),b=conversation('right',c)
  return {chats:[a.chat,b.chat],left:a.pane,right:b.pane,leftId:'side:left',rightId:'side:right'}
}
it.each([
  ['prompt',{prompt:'other'}],['files',{refs:[{...file,versionId:'v2'},second]}],
  ['files',{refs:[file]}],['order',{refs:[second,file]}],['material',{material:'new body'}],
  ['material',{refs:[{...file,excerpt:'different'},second]}],['assistant',{assistant:'new'}],
  ['assistant',{method:'changed'}],['model',{config:{provider:'other'}}],['model',{config:{model:'other'}}],
  ['reasoning',{config:{reasoningEffort:'low'}}],['temperature',{config:{temperature:0}}],
  ['limit',{config:{maxTokens:4096}}],['stop',{config:{stop:[]}}],['tools',{tools:[]}],
] as [string,Change][])('reports the actual %s difference without returning source material, %j',(field,change)=>{
  const props=both(change)
  const pair=comparisonOf(props)
  expect(pair?.differences).toEqual([field])
  expect(JSON.stringify([pair,props.left.comparisonMetrics!(1),props.right.comparisonMetrics!(1)])).not.toContain('private')
})

it('leaves partial and contradictory histories unexplained, and does not change the verified match',()=>{
  for(const c of [{later:true},{multiple:true},{mixed:true},{noHeader:true},{drop:'source'},{drop:'method'},{}]){
    const pair=comparisonOf(both(c))
    expect(pair?.input).toBe('different')
    expect(pair?.differences).toBeUndefined()
  }
  const props=both({prompt:'other'})
  const [one,two]=props.chats
  const same={...two!,labCheck:{...two!.labCheck!,digest:one!.labCheck!.digest}}
  expect(comparisonOf({...props,chats:[one!,same]})).toMatchObject({input:'matched',differences:undefined})
  const noDetails=render(<FirstTurnComparison {...both({noHeader:true})} t={k=>zh[k]}/>)
  expect(noDetails.container.textContent).toContain(zh['pair.hint.different'])
  expect(noDetails.container.textContent).not.toContain(zh['pair.observed'])
})

it('does not read a damaged event as a first request or lose metrics for the rest of the turn',()=>{
  const source={kind:'user',rpcId:'private-request'}
  const config={provider:'private-provider',model:'private-model'}
  const message={source,content:[{type:'text',text:'private-prompt'}]}
  const header={reason:'initial',header:{config}}
  const initial=(data:unknown,h:unknown=header)=>FirstRequest.from([
    {type:'user/message',data},{type:'request/header',data:h},
  ] as unknown as Parameters<typeof FirstRequest.from>[0])
  for(const data of [null,{}, {source},{...message,source:undefined},
    {source,content:[null]},{source,content:[{type:'text'}]},{source,content:[{type:'text',text:5}]}])
    expect(initial(data)).toBeUndefined()
  for(const h of [null,{}, {reason:'initial',header:{config:{...config,stop:'stop'}}},
    {reason:'initial',header:{config,tools:[null]}}]) expect(initial(message,h)).toBeUndefined()
  const metrics=lazyComparisonMetrics([
    {type:'event',event:{type:'turn/start',time:1,seq:1,data:{turn:1}}},
    {type:'event',event:{type:'user/message',time:2,seq:2,data:{source}}},
    {type:'event',event:{type:'turn/end',time:3,seq:3,data:{turn:1,reason:{kind:'completed'}}}},
  ] as unknown as Entry[])(1)
  expect(metrics?.initial).toBeUndefined()
  expect(metrics?.activity?.completed).toBe(true)
  expect(metrics?.timing?.responseMs).toBe(2)
})

it.each([
  ['question',{title:'other'}],['options',{label:'X'}],['descriptions',{description:'other'}],
  ['form',{typed:true}],['answer',{answer:'A'}],
] as [string,NonNullable<Change['exchanges']>[number]][])('finds the first exchange difference in %s', (field,change)=>{
  const pair=comparisonOf(both({exchanges:[{},change,{title:'last'}]},{exchanges:[{},{},{}]}))
  expect(pair?.questions).toBe('different')
  expect(pair?.firstDifference).toEqual({number:2,field})
  expect(JSON.stringify(pair)).not.toContain('private')
})

it('shows only observed field names and the first unmatched exchange in English and Chinese',()=>{
  const props=both({prompt:'other',config:{temperature:0,maxTokens:4096},exchanges:[{},{}]},{exchanges:[{}]})
  const view=render(<FirstTurnComparison {...props} t={k=>zh[k]}/>)
  fireEvent.click(screen.getByText(zh['pair.title']))
  for(const lang of [zh,en]){
    view.rerender(<FirstTurnComparison {...props} t={k=>lang[k]}/>)
    for(const label of ['pair.field.prompt','pair.field.temperature','pair.field.limit','pair.exchange.right'] as const)
      expect(screen.getByText(lang[label])).toBeTruthy()
    expect(screen.getByText(lang['pair.firstDifference'].replace('{n}','2'))).toBeTruthy()
    expect(view.container.innerHTML).not.toContain('private')
    expect(view.container.innerHTML).not.toContain('4096')
  }
})
