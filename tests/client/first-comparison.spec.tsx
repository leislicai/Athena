// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { en, zh, type AthenaKey } from '../../client/locales.ts'
import { FirstTurnComparison } from '../../client/conversation/first-comparison.tsx'
import { comparisonOf, firstInputOf, type ComparisonPanes } from '../../client/state/conversation/comparison.ts'
import { ComparisonDraft } from '../../client/conversation/comparison-draft.tsx'
import { ConversationPage } from '../../client/conversation/page.tsx'
import { LibraryStore } from '../../client/state/library.ts'
import { LabProvider } from '../../client/conversation/consultation.tsx'
import { LabStore } from '../../client/state/lab.ts'
import { SharedConversation } from '../../client/state/shared-conversation.ts'
import { useAlongside } from '../../client/state/alongside.ts'
import type { Draft } from '../../client/state/topics.ts'
import { lazyComparisonMetrics } from '../../client/state/conversation/metrics.ts'
import { messagesOf } from '../../client/state/conversation/messages.ts'
import type { AthenaSideChat, AthenaLabSettings } from '@athena/contracts'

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

function fresh():ComparisonPanes {
  const left=pane('a')
  return {leftId:'side:a',rightId:'side:new',chats:[a],left:{...left,messages:[...left.messages,
    {id:'86',role:'user',turnSeq:85,text:'later reply',requestId:'later'}]},
    right:{phase:'draft',sideChatId:'new',sessionId:null,messages:[]}}
}

it('projects only a completed, unambiguous first prompt into a new comparison destination',()=>{
  const input=fresh()
  expect(firstInputOf(input)).toEqual({
    source:'session-a',target:'new',count:0,group:'smart',digest,questions:'balanced',
    prompt:{id:'7',role:'user',requestId:'request-a',text:'private prompt'},
  })
  for(const left of [pane('a',{running:true}),pane('a',{aborted:true}),pane('a',{empty:true}),
    {...input.left,messages:input.left.messages.slice(1)},
    {...input.left,messages:[...input.left.messages,input.left.messages[0]!]}])
    expect(firstInputOf({...input,left})).toBeUndefined()
  for(const right of [{...input.right,sessionId:'already-bound'},{...input.right,phase:'subscribed' as const},
    {...input.right,mainSessionId:'other'},{...input.right,messages:input.left.messages},input.left])
    expect(firstInputOf({...input,right})).toBeUndefined()
  for(const changes of [{archived:true},{labLegacy:true},{labGroup:'F'},{labInput:'01234567'},
    {labCount:1.5},{labCount:-1},{labCount:101},{labCheck:{...a.labCheck!,requestId:'later'}}])
    expect(firstInputOf({...input,chats:[{...a,...changes}]})).toBeUndefined()
  expect(firstInputOf({...input,chats:[a,chat('new',false)]})).toBeUndefined()
  expect(firstInputOf({...input,leftId:null})).toBeUndefined()
})

const original={fileId:'doc',versionId:'v1',purpose:'conversation-message',fileName:'original.txt',
  targetKind:'message',targetId:'session-a:7',submittedRequestId:'request-a',versionNumber:1,excerpt:'chosen',
  submission:{index:0,count:2}}
const second={...original,fileId:'other',fileName:'second.txt',versionId:'v2',versionNumber:2,submission:{index:1,count:2}}
const page={'7':[second,original]}
const openDraft=async()=>fireEvent.click(await screen.findByRole('button',{name:/用左侧首轮做对照/}))
function trial(count=2,enabled=true,withPage=false) {
  const config:AthenaLabSettings & {compare:boolean}={mode:'smart',compareMode:'native',guide:true,audit:false,compare:enabled,
    compareQuestions:{choice:'follow',effective:'model'}}
  const get=vi.fn(async()=>({ok:true as const,value:{...config}}))
  const set=vi.fn()
  const lab=new LabStore({get,set})
  const lookup=vi.fn().mockResolvedValue(page)
  const library=new LibraryStore({} as never)
  library.messageResourcesBatch=lookup
  const send=vi.fn()
  const open=vi.fn()
  const chat=new SharedConversation({lab,sessions:{} as never,remoteSession:{} as never,
    athena:{currentConversation:open,librarySendWithResources:send} as never})
  const stored={index:null,messageArtifacts:{},sideChats:[]}
  const records={subscribe:()=>()=>{},getSnapshot:()=>stored} as never
  const drafts=new Map<string|null,Draft>()
  const input=fresh()
  let pane!:ReturnType<typeof useAlongside>
  function Preview(){
    pane=useAlongside({chat,records},drafts)
    return <LabProvider store={lab}><ComparisonDraft t={t} library={library} {...input} chats={[{...a,labCount:count}]}
      rightId={pane.id??null} right={pane.state} prepare={pane.prepareComparison}
      blank={!pane.state.draft && !pane.files.length}/>
      {withPage && pane.id && <ConversationPage t={t} state={pane.state} conversation={chat} topicId={pane.id}
        topicWorkId={null} assistantChoice={null} onAssistantChoice={vi.fn()} assistants={[]} positions={pane.positions}
        work={records} goals={records} memory={records} library={library} companion={{...pane,onRead:vi.fn()}}
        focusTick={pane.focusTick} onRetry={vi.fn()} onRequest={vi.fn()} blocked={false}
        onContinueArtifactWork={vi.fn()} onStartNewWorkFromArtifact={vi.fn()}/>}
    </LabProvider>
  }
  const shown=render(<Preview/>)
  act(()=>pane.choose('side:new',true))
  return {config,lab,get,set,lookup,send,open,chat,drafts,shown,current:()=>pane,
    change:(patch:Partial<AthenaLabSettings>)=>act(async()=>{Object.assign(config,patch);await lab.load()})}
}

it('does not start a session, reuse assistant answers or transfer model settings when preparing a trial',async()=>{
  const {lookup,send,open,drafts,current,lab}=trial()
  await screen.findByRole('button',{name:/用左侧首轮做对照/})
  expect(lookup).not.toHaveBeenCalled()
  expect(screen.queryByText('private prompt')).toBeNull()
  await openDraft()
  await screen.findByRole('button',{name:t('pair.fill')})
  expect(lookup).toHaveBeenCalledExactlyOnceWith({sessionId:'session-a',messageSeqs:[7],lastRequestId:'request-a'})
  expect(screen.getByText('private prompt')).toBeTruthy()
  expect(screen.queryByText(/private reply|private question|private option|later reply/)).toBeNull()
  expect(screen.getByRole('region').textContent).toMatch(/original\.txt.*v1.*选段.*second\.txt.*v2/)
  const assistant={assistantId:'right-only',versionId:'right-version'}
  act(()=>current().setAssistant(assistant))
  await act(async()=>fireEvent.click(screen.getByRole('button',{name:t('pair.fill')})))
  expect(lookup).toHaveBeenCalledTimes(2)
  expect(current().state.draft).toBe('private prompt')
  expect(current().focusTick).toBe(2)
  expect(current().assistant).toBe(assistant)
  expect(current().files.map(x=>x.ref)).toEqual([
    {fileId:'doc',versionId:'v1',purpose:'conversation-message',excerpt:'chosen'},
    {fileId:'other',versionId:'v2',purpose:'conversation-message',excerpt:'chosen'},
  ])
  expect(drafts.size).toBe(1)
  expect(lab.requiredMode('new')).toBe('native')
  expect(lab.requiredMode('a')).toBeUndefined()
  expect(send).not.toHaveBeenCalled()
  expect(open).not.toHaveBeenCalled()
})

it.each([true,false])('releases a disabled trial only when its text and files are gone, files first %s',async filesFirst=>{
  const {config,lab,send,open}=trial(2,true,true)
  await openDraft()
  fireEvent.click(await screen.findByRole('button',{name:t('pair.fill')}))
  await waitFor(()=>expect(screen.getByRole('textbox')).toHaveProperty('value','private prompt'))
  config.compare=false
  await act(async()=>lab.load())
  const submit=()=>screen.getByRole('button',{name:'发送'})
  expect(submit()).toHaveProperty('disabled',true)
  const type=(value:string)=>fireEvent.change(screen.getByRole('textbox'),{target:{value}})
  const remove=()=>{
    fireEvent.click(screen.getByRole('button',{name:/original\.txt/}))
    expect(lab.requiredMode('new')).toBe(false)
    fireEvent.click(screen.getByRole('button',{name:/second\.txt/}))
  }
  if(filesFirst)remove()
  else type('')
  expect(lab.requiredMode('new')).toBe(false)
  expect(screen.getByText(t('pair.paused'))).toBeTruthy()
  if(filesFirst)type('')
  else remove()
  expect(lab.requiredMode('new')).toBeUndefined()
  expect(screen.queryByText(t('pair.paused'))).toBeNull()
  type('unrelated')
  expect(submit()).toHaveProperty('disabled',false)
  expect(send).not.toHaveBeenCalled()
  expect(open).not.toHaveBeenCalled()
})

it('accepts a text-only trial without any file lookup and hides the action when disabled',async()=>{
  const {lookup,current}=trial(0)
  await openDraft()
  fireEvent.click(screen.getByRole('button',{name:t('pair.fill')}))
  expect(current().state.draft).toBe('private prompt')
  expect(lookup).not.toHaveBeenCalled()
  cleanup()
  const next=trial(0,false)
  await waitFor(()=>expect(next.lab.getSnapshot().value?.compare).toBe(false))
  expect(screen.queryByRole('button')).toBeNull()
})

it('rejects missing links at preview and a withdrawn attachment at confirmation, without partial input',async()=>{
  const {lookup,lab,current}=trial()
  lookup.mockRejectedValueOnce(new Error('read failed')).mockResolvedValueOnce(page).mockResolvedValueOnce({'7':[original]})
  await openDraft()
  await screen.findByText(t('pair.sourceChanged'))
  expect(screen.queryByRole('button',{name:t('pair.fill')})).toBeNull()
  fireEvent.click(screen.getByRole('button',{name:t('action.retry')}))
  fireEvent.click(await screen.findByRole('button',{name:t('pair.fill')}))
  await screen.findByText(t('pair.sourceChanged'))
  expect(lookup).toHaveBeenCalledTimes(3)
  expect(current().state.draft).toBe('')
  expect(current().files).toHaveLength(0)
  expect(lab.requiredMode('new')).toBeUndefined()
})

it('compares the actual question policy in advance instead of relying on unrelated mode names',async()=>{
  const {change}=trial()
  const button=await screen.findByRole('button',{name:/用左侧首轮做对照/})
  expect(button.textContent).toContain('左侧 · 智能协作 · 均衡')
  expect(button.textContent).toContain('右侧 · 原生模式 · 模型自行判断')
  expect(screen.queryByText(t('pair.samePolicy'))).toBeNull()
  await change({compareMode:'custom',compareQuestions:{choice:'follow',effective:'balanced'}})
  expect(screen.getByText(t('pair.samePolicy'))).toBeTruthy()
  await change({compareMode:'smart',compareQuestions:{choice:'fewer',effective:'fewer'}})
  expect(screen.queryByText(t('pair.samePolicy'))).toBeNull()
  expect(screen.getByRole('button').textContent).toContain('右侧 · 智能协作 · 少打断')
})

it.each(['type','file','switch','mode','preference','close','leave'])('ignores a late preparation after %s',async action=>{
  const {lookup,current,lab,config,shown,change}=trial()
  if(action==='preference')await change({compareMode:'smart',compareQuestions:{choice:'follow',effective:'balanced'}})
  const wait=Promise.withResolvers<typeof page>()
  lookup.mockResolvedValueOnce(page).mockReturnValueOnce(wait.promise)
  await openDraft()
  const fill=await screen.findByRole('button',{name:t('pair.fill')})
  fireEvent.click(fill)
  expect(lookup).toHaveBeenCalledTimes(2)
  const replacement={fileName:'new file',versionNumber:2,ref:{fileId:'other',versionId:'2',purpose:'conversation-message'}}
  if(action==='type')act(()=>current().setText('new text'))
  if(action==='file')act(()=>current().setFiles([replacement]))
  if(action==='switch')act(()=>current().choose('side:other',true))
  if(action==='mode'){config.compare=false; await act(async()=>lab.load())}
  if(action==='preference')await change({compareQuestions:{choice:'more',effective:'more'}})
  if(action==='close')await openDraft()
  if(action==='leave')shown.unmount()
  await act(async()=>wait.resolve(page))
  expect(current().state.draft).toBe(action==='type'?'new text':'')
  expect(current().files).toEqual(action==='file'?[replacement]:[])
  expect(lab.requiredMode('new')).toBeUndefined()
})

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

it.each([true,false])('keeps draft, distinguishes saving and disconnected, and only reads on recovery, offline %s',async offline=>{
  const {config,lab,send,open,get,set,current}=trial(2,true,true)
  await openDraft()
  fireEvent.click(await screen.findByRole('button',{name:t('pair.fill')}))
  await waitFor(()=>expect(screen.getByRole('textbox')).toHaveProperty('value','private prompt'))
  const submit=()=>screen.getByRole('button',{name:'发送'})
  const update=Promise.withResolvers<never>()
  set.mockReturnValueOnce(update.promise)
  let pending!:Promise<void>
  act(()=>{pending=lab.change('smart','comparison')})
  expect(lab.requiredMode('new')).toBe(false)
  expect(submit()).toHaveProperty('disabled',true)
  expect(screen.queryByText(t('pair.paused'))).toBeNull()
  expect(screen.queryByRole('button',{name:t('lab.retry')})).toBeNull()
  if(offline)get.mockRejectedValueOnce(new Error('disconnected'))
  await act(async()=>{update.reject(new Error('write not confirmed'));await pending})
  expect(screen.queryByText(t('pair.paused'))).toBeNull()
  expect(lab.requiredMode('new')).toBe(false)
  expect(submit()).toHaveProperty('disabled',true)
  config.compareMode='smart'
  config.compareQuestions={choice:'more',effective:'more'}
  await act(async()=>fireEvent.click(screen.getByRole('button',{name:t('lab.retry')})))
  expect(lab.requiredMode('new')).toBe('smart')
  expect(screen.getByRole('textbox')).toHaveProperty('value','private prompt')
  expect(current().files).toHaveLength(2)
  expect(submit()).toHaveProperty('disabled',false)
  expect(set).toHaveBeenCalledTimes(1)
  expect(open).not.toHaveBeenCalled()
  expect(send).not.toHaveBeenCalled()
})
