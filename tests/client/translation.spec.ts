import { expect, it } from 'vitest'
import { messagesOf } from '../../client/state/shared-conversation.ts'

it('displays the host work answer only once for a successful matching continuation call', () => {
  const choice = { id: 'athena-work-123', question: '继续哪一项？', answer: '财务部试点' }
  function replay({ name = 'athena_conversation_work', action = 'continue', toolCallId = 'k',
    value = choice, isError = false, reset = false } = {}) {
    const result = { message: {toolCallId, isError, content:[{type:'text',text:'办公室试点'}]}, meta: {athenaWorkChoice:value} }
    const events = [
      ['turn/start', {turn:1}],
      ['tool/call', {callId:'k', name, arguments:JSON.stringify({action})}],
      ...(reset ? [['turn/start',{turn:2}]] : []),
      ['tool/result', result],
      ['tool/result', result],
    ]
    return messagesOf(events.map(([type, data], seq) => ({type:'event',event:{type,data,seq}})) as never)
      .flatMap(row => row.decision ? [row.decision] : [])
  }
  expect(replay()).toEqual([{question:choice.question,answer:choice.answer}])
  expect(replay({name:'other'})).toEqual([])
  expect(replay({action:'summary'})).toEqual([])
  expect(replay({toolCallId:'other'})).toEqual([])
  expect(replay({isError:true})).toEqual([])
  expect(replay({value:{...choice,answer:'   '}})).toEqual([])
  expect(replay({value:{...choice,id:'other'}})).toEqual([])
  expect(replay({reset:true})).toEqual([])
})

it('offers shortcuts only for the matching visible question on the originating request', () => {
  const project = (rpcId: string, text: string, kind = 'plugin:athena-work') => {
    const events = [
      ['turn/start', { turn: 1 }],
      ['user/message', { source: { kind, requestId: 'first', clarification: { question: '哪种汇报？', options: ['先给一版'] } }, content: [] }],
      ['user/message', { source: { kind: 'user', rpcId }, content: [{ type: 'text', text: '做个汇报' }] }],
      ['assistant/message', { message: { content: [{ type: 'text', text }] } }],
      ['turn/end', { reason: { kind: 'completed' } }],
    ]
    return messagesOf(events.map(([type, data], idx) => ({ type: 'event', event: { type, seq: idx + 1, data } })) as never)
  }
  expect(project('first', '哪种汇报？').at(-1)?.clarificationOptions).toEqual(['先给一版'])
  expect(project('other', '哪种汇报？').at(-1)?.clarificationOptions).toBeUndefined()
  expect(project('first', '这是第一版。').at(-1)?.clarificationOptions).toBeUndefined()
  expect(project('first', '哪种汇报？', 'plugin:athena-library').at(-1)?.clarificationOptions).toBeUndefined()
})

it('holds only a bound summary stream and ignores a result with a different call id', async () => {
  const { streamingOf } = await import('../../client/state/conversation/messages.ts')
  const receipt = { confirmed: 'ok', unknown: 'unknown', omitted: 'omitted' }
  const entry = (type: string, data: unknown) => ({ type: 'event', event: { type, seq: 1, data } })
  const entries = [
    entry('turn/start', { turn: 1 }),
    entry('user/message', { source: { kind: 'plugin:athena-work', requestId: 'r', summaryReceipt: receipt } }),
    entry('user/message', { source: { kind: 'user', rpcId: 'r' }, content: [] }),
    { type: 'transient', event: { data: { turn: 1, attemptId: 'a', chunk: { type: 'text-delta', index: 0, text: '已读' } } } },
  ]
  expect(streamingOf(entries as never)).toEqual([])
  const unrelated = entry('user/message', { source: { kind: 'user', rpcId: 's' }, content: [] })
  expect(streamingOf([...entries.slice(0, 2), unrelated, entries[3]] as never)).toEqual([{attemptId: 'a', text: '已读'}])
  expect(messagesOf([...entries, entry('tool/call', { name: 'athena_send_to_main', callId: 'c' }),
    entry('tool/result', { message: { toolCallId: 'other' } }), entry('turn/end', { reason: { kind: 'completed' } })] as never)
    .at(-1)?.text).toBe('unknown')
})

it.each([
  ['success', '汇总已送达主聊。'],
  ['omitted', '这次没有向主聊发送汇总。'],
  ['error', '暂时无法确认主聊是否收到本次汇总。'],
  ['incomplete', '暂时无法确认主聊是否收到本次汇总。'],
])('renders one receipt for %s even if the model claimed delivery twice', (outcome, expected) => {
  const summaryReceipt = {
    confirmed: '汇总已送达主聊。', omitted: '这次没有向主聊发送汇总。', unknown: '暂时无法确认主聊是否收到本次汇总。',
  }
  const claim = ['assistant/message', { message: { content: [{ type: 'text', text: '已经送达并已读。' }] } }]
  const events = [
    ['turn/start', { turn: 1 }],
    ['user/message', { source: { kind: 'plugin:athena-work', requestId: 'r', summaryReceipt } }],
    ['user/message', { source: { kind: 'user', rpcId: 'r' }, content: [{ type: 'text', text: '发到主聊' }] }],
    claim,
    ...(outcome === 'omitted' ? [] : [
      ['tool/call', { name: 'athena_send_to_main', callId: 'c' }],
      ['tool/result', { message: { toolCallId: 'c', isError: outcome === 'incomplete' ? undefined : outcome === 'error' } }],
    ]),
    claim, ['turn/end', { reason: { kind: 'completed' } }],
  ]
  const messages = messagesOf(events.map(([type, data], index) => ({ type: 'event', event: { type, seq: index + 1, data } })) as never)
  expect(messages.filter(row => row.role === 'assistant').map(row => row.text)).toEqual([expected])
})

it('projects a verified host check in place of a contradictory model reply, never using unrelated metadata', async () => {
  const { streamingOf } = await import('../../client/state/conversation/messages.ts')
  const entry = (type: string, data: unknown) => ({type:'event',event:{type,seq:1,data}})
  const start = [entry('turn/start',{turn:1}),entry('user/message',{source:{kind:'user',rpcId:'audit'},content:[]}),
    entry('tool/call',{callId:'report',name:'athena_work_report'})]
  const checked = '要求 2 页，实际 3 页。已保留草稿。'
  const result = (toolCallId:string,text:string)=>entry('tool/result',{message:{toolCallId,isError:false,content:[]},meta:{athenaDeliveryCheck:text}})
  const streaming = {type:'transient',event:{data:{turn:1,attemptId:'a',chunk:{type:'text-delta',index:0,text:'全部完成。'}}}}
  const end = [entry('assistant/message',{message:{content:[{type:'text',text:'全部完成。'}]}}),entry('turn/end',{reason:{kind:'completed'}})]
  expect(streamingOf([...start,result('report',checked),streaming] as never)).toEqual([])
  expect(messagesOf([...start,result('report',checked),...end] as never).at(-1)?.text).toBe(checked)
  expect(messagesOf([...start,result('stale',checked),...end] as never).at(-1)?.text).toBe('全部完成。')
  expect(messagesOf([...start,result('report',checked),entry('tool/call',{callId:'fix',name:'athena_work_report'}),
    result('fix','已回读 2 页，均未隐藏。'),...end] as never).at(-1)?.text).toBe('已回读 2 页，均未隐藏。')
})

it('does not flash a false approval during streaming, correction, interruption, replay or a mismatched verdict',async()=>{
  const {streamingOf} = await import('../../client/state/conversation/messages.ts')
  const event=(seq:number,type:string,data:unknown)=>({type:'event',event:{seq,type,data}})
  const snapshot=(seq:number, fields:object,requestId='p')=>event(seq,'user/message',{source:{kind:'plugin:athena-work',requestId,...fields},content:[]})
  const assistant=(seq:number,text:string)=>event(seq,'assistant/message',{message:{content:[{type:'text',text}]}})
  const lead=[event(1,'turn/start',{turn:1}),snapshot(2,{reviewDraft:true}),
    event(3,'user/message',{source:{kind:'user',rpcId:'p'},content:[{type:'text',text:'汇报'}]})]
  const transient={type:'transient',event:{data:{turn:1,attemptId:'a',chunk:{type:'text-delta',index:0,text:'已经获批。'}}}}
  expect(streamingOf([...lead,transient] as never)).toEqual([])
  const before=[...lead,assistant(4,'已获批。'),snapshot(5,{}),assistant(6,'申请试点。')]
  const end=event(8,'turn/end',{reason:{kind:'completed'}})
  const replies=(tail:unknown[])=>messagesOf([...before,...tail] as never).filter(m=>m.role==='assistant').map(m=>m.text)
  expect(replies([])).toEqual([])
  expect(replies([snapshot(7,{draftResult:{messageSeq:4}}),end])).toEqual([])
  expect(replies([snapshot(7,{draftResult:{messageSeq:6}},'another'),end])).toEqual([])
  expect(replies([snapshot(7,{draftResult:{messageSeq:6}}),end])).toEqual(['申请试点。'])
  expect(replies([snapshot(7,{draftResult:{messageSeq:6,issue:'没有获批的依据。'}}),end])).toEqual(['没有获批的依据。'])
  const failed = messagesOf([...lead,event(4,'assistant/attempt',{stream:[{type:'text-chunks',texts:['已获批。']}]}),
    event(5,'turn/end',{reason:{kind:'aborted'}})] as never)
  expect(failed.at(-1)).toMatchObject({role:'reply-failed',text:''})
})

it('projects a delivery once, only for the final matching host receipt',()=>{
  const event=(seq:number,type:string,data:unknown)=>({type:'event',event:{seq,type,data}})
  const host=(seq:number,fields:object)=>event(seq,'user/message',{source:{kind:'plugin:athena-work',requestId:'p',...fields},content:[]})
  const lead=[event(1,'turn/start',{turn:1}),host(2,{reviewDraft:true}),
    event(3,'user/message',{source:{kind:'user',rpcId:'p'},content:[{type:'text',text:'α'}]}),
    event(4,'assistant/message',{message:{content:[{type:'text',text:'β'},{type:'tool-call',name:'athena_submit_reply',id:'k',arguments:{body:'γ'}}]}})]
  const receipt=(seq:number,callId:string)=>host(seq,{draftResult:{messageSeq:4,submission:{callId,text:'Ω'}}})
  const replies=(tail:unknown[])=>messagesOf([...lead,...tail] as never).filter(m=>m.role==='assistant').map(m=>m.text)
  expect(replies([])).toEqual([])
  expect(replies([receipt(5,'x')])).toEqual([])
  expect(replies([receipt(5,'k'),receipt(6,'k')])).toEqual(['Ω'])
})

it('keeps a successful file check separate from the final model reply',()=>{
  const events=[
    ['turn/start',{turn:1}],
    ['user/message',{source:{kind:'user',rpcId:'q'},content:[]}],
    ['tool/call',{callId:'k',name:'athena_work_report'}],
    ['tool/result',{message:{toolCallId:'k',isError:false,content:[]},meta:{athenaFileCheck:'Δ'}}],
    ['assistant/message',{message:{content:[{type:'text',text:'Ω'}]}}],
    ['turn/end',{reason:{kind:'completed'}}],
  ]
  expect(messagesOf(events.map(([type,data],seq)=>({type:'event',event:{type,data,seq}})) as never).at(-1))
    .toMatchObject({text:'Ω',labReview:{outcome:'file',detail:'Δ'}})
})

it('retains an explicit choice explanation without inferring one from custom text or a reused call ID',()=>{
  const replay=(answer:object,interruption?:[string,object])=>{
    const args={questions:[{id:'q',question:'渠道？',options:[
      {label:'A',description:'微信'},{label:'B',description:'  邮件  '},
    ]}]}
    const rows=[
      ['turn/start',{turn:1}],
      ['tool/call',{callId:'q',name:'ask_user_question',arguments:JSON.stringify(args)}],
      ...(interruption?[interruption]:[]),
      ['tool/result',{message:{toolCallId:'q',isError:false,content:[{type:'text',text:JSON.stringify({answers:[{id:'q',...answer}]})}]}}],
    ]
    return messagesOf(rows.map(([type,data],seq)=>({type:'event',event:{type,data,seq}})) as never).at(-1)?.decision
  }
  const reply={selected:['B']}
  expect(replay(reply)).toEqual({question:'渠道？',answer:'B',optionDescription:'邮件'})
  expect(replay({selected:[],custom:'B'})).toEqual({question:'渠道？',answer:'B'})
  expect(replay({selected:['B'],custom:'A'})).toBeUndefined()
  expect(replay(reply,['tool/call',{callId:'q',name:'read',arguments:'{}'}])).toBeUndefined()
  expect(replay(reply,['assistant/message',{message:{content:[{type:'tool-call',id:'q',name:'read',arguments:'{}'}]}}])).toBeUndefined()
  expect(replay(reply,['turn/end',{reason:{kind:'completed'}}])).toBeUndefined()
})

it('replays a single open answer only on the matching successful call',()=>{
  const replay=(id='value',custom=' 0 ',isError=false,selected:string[]=[])=>{
    const events=[
      ['turn/start',{turn:1}],
      ['tool/call',{callId:'q',name:'ask_user_question',arguments:JSON.stringify({questions:[{id:'value',question:'数量？'}]})}],
      ['tool/result',{message:{toolCallId:'q',isError,content:[{type:'text',text:JSON.stringify({answers:[{id,custom,selected}]})}]}}],
    ]
    return messagesOf(events.map(([type,data],seq)=>({type:'event',event:{type,data,seq}})) as never).at(-1)?.decision
  }
  expect(replay()).toEqual({question:'数量？',answer:'0'})
  expect(replay('other')).toBeUndefined()
  expect(replay('value',' ')).toBeUndefined()
  expect(replay('value','0',true)).toBeUndefined()
  expect(replay('value','',false,['0'])).toBeUndefined()
})
