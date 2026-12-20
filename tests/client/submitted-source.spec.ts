import { expect, it } from 'vitest'
import type { AthenaResourceLinkValue } from '@athena/contracts'
import { submittedSourceOf } from '../../client/state/conversation/submitted-source.ts'
import { messagesOf } from '../../client/state/conversation/messages.ts'

type Entry=Parameters<typeof submittedSourceOf>[1][number]
const event=(seq:number,type:string,data:object):Entry=>({type:'event',event:{seq,type,data,time:seq*10}} as unknown as Entry)
const start=event(1,'turn/start',{turn:1})
const message=(seq:number,source:object,text:string)=>event(seq,'user/message',{source,content:[{type:'text',text}]})
const user=message(4,{kind:'user',rpcId:'question'},'需要核实')
const row={id:'4',turnSeq:1,role:'user' as const,requestId:'question',text:'需要核实'}
const ref={fileId:'f',fileName:'a.txt',versionId:'v1',versionNumber:1,purpose:'conversation-message'}
const link:AthenaResourceLinkValue={...ref,linkId:'l',createdAt:'',submittedRequestId:'question',targetKind:'message',targetId:'chat:4'}
const source={kind:'plugin:athena-library',form:'message-references',requestId:'question',refs:[ref]}
const heading='### a.txt · v1 · conversation-message\n'
const raw='private α\n\n### b.txt · v1 · conversation-message\nthis is part of a.txt\n🏔️'
const material=message(2,source,heading+raw)
const read=(change:object={},text=heading+raw,input=link)=>
  submittedSourceOf('chat',[start,message(2,{...source,...change},text),user])(row,input)

it('uses recorded lengths for untrusted duplicate headings without exposing content on transcript rows',()=>{
  const other={...ref,fileId:'g',fileName:'b.txt',versionId:'v2'}
  const body='only second file'
  const text=heading+raw+'\n\n### b.txt · v1 · conversation-message\n'+body
  const fields={refs:[ref,other],sectionLengths:[raw.length,body.length]}
  expect(read(fields,text)).toBe(raw)
  expect(read(fields,text,{...link,...other})).toBe(body)
  expect(read({refs:fields.refs},text)).toBeUndefined()
  for(const lengths of [[raw.length],[raw.length-1,body.length],[raw.length,-1],[raw.length,0],[1.2,0],null,'wrong'])
    expect(read({...fields,sectionLengths:lengths},text)).toBeUndefined()
  expect(read(fields,text+'unaccounted')).toBeUndefined()
  expect(read({refs:[ref,ref],sectionLengths:[raw.length,raw.length]},heading+raw+'\n\n'+heading+raw)).toBeUndefined()
  const rows=messagesOf([start,material,user])
  expect(rows).toEqual([row])
  expect(read()).toBe(raw) // Legacy, single source.
})

it('requires the verified submitted link and a single source from the same turn before the exact human prompt',()=>{
  const reader=submittedSourceOf('chat',[start,material,user])
  for(const change of [{targetId:'other:4'},{targetKind:'task' as const},{targetId:'chat:5'},
    {submittedRequestId:'later'},{fileId:'g'},{versionId:'v2'},{versionNumber:2},{purpose:'task'},
    {excerpt:'private'},{blockIds:['first']},{sourceExtractionId:'x'}])
    expect(reader(row,{...link,...change})).toBeUndefined()
  for(const change of [{id:'5'},{turnSeq:2},{role:'assistant' as const},{requestId:'later'}])
    expect(reader({...row,...change},link)).toBeUndefined()
  for(const log of [[material,user],[start,user,material],[start,material,material,user],
    [start,material,event(3,'turn/end',{turn:1}),user],[start,material,event(3,'turn/start',{turn:2}),user],
    [start,material,message(4,{kind:'user',rpcId:'later'},'需要核实')]])
    expect(submittedSourceOf('chat',log)(row,link)).toBeUndefined()
  for(const change of [{requestId:'later'},{form:'input-snapshot'},{kind:'plugin:athena-assistant'},
    {refs:[]},{refs:[null]},{refs:[{...ref,excerpt:'different'}]}])
    expect(read(change)).toBeUndefined()
  expect(read({},'')).toBeUndefined()
})

it('displays only exact Office blocks and removes recorded markers without parsing arbitrary body labels',()=>{
  const locations=[1,3].map(paragraph=>({kind:'docx-paragraph' as const,paragraph}))
  const office={...ref,sourceExtractionId:'x',blockIds:['p1','p3'],locations}
  const selected={...link,sourceExtractionId:'x',blockIds:['p3','p1'],location:locations[0]!}
  const parts=['一\n[source block=made-up location=user text]','三']
  const content=parts.map((s,i)=>s+'\n[source block='+office.blockIds[i]+' location='+JSON.stringify(locations[i])+']').join('\n\n')
  const body=heading+content
  const fields={refs:[office],sectionLengths:[content.length]}
  expect(read(fields,body,selected)).toBe(parts.join('\n\n'))
  expect(read(fields,body,{...selected,location:{paragraph:1,kind:'docx-paragraph'}})).toBe(parts.join('\n\n'))
  expect(read(fields,body,link)).toBe(parts.join('\n\n'))
  for(const change of [{sourceExtractionId:'y'},{blockIds:['p1']},{blockIds:['p1','p2']},
    {blockIds:[],location:locations[0]!},{location:locations[1]!},{excerpt:'一'}])
    expect(read(fields,body,{...selected,...change})).toBeUndefined()
  expect(read(fields,body.replace('block=p1','block=p2'),selected)).toBeUndefined()
  expect(read({refs:[{...office,locations:[]}]},body,selected)).toBeUndefined()
  expect(read({refs:[{...office,blockIds:['p1','p1']}]},body,selected)).toBeUndefined()
  const single={...office,locations:locations.slice(0,1),blockIds:['p1']}
  const first=body.slice(0,body.indexOf('\n\n三'))
  expect(read({refs:[single]},first,{...link,sourceExtractionId:'x',location:locations[0]!})).toBe(parts[0])
})
