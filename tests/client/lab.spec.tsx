// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import type { AthenaLabSettings, AthenaLabUpdate, AthenaQuestionUpdate } from '@athena/contracts'
import { en, zh, type AthenaKey } from '../../client/locales.ts'
import { LabStore } from '../../client/state/lab.ts'
import { ComparisonNote, LabProvider, QuestionFeedback } from '../../client/conversation/consultation.tsx'
import { QuestionPanel, QuestionsContext, usePendingQuestion } from '../../client/conversation/question-panel.tsx'
import { QuestionQueue } from '../../client/state/questions.ts'
import { LabPage } from '../../client/settings/lab-page.tsx'

const t=(key:AthenaKey)=>zh[key]
const off = {mode:'custom' as const,compareMode:'native' as const,compare:false,audit:false,guide:false,agents:false}
const ok=(value:AthenaLabSettings)=>({ok:true as const,value})
afterEach(()=>{cleanup();vi.unstubAllGlobals()})

it('writes the correct field for each feature and reads the host again on return',async()=>{
  let value = {...off,compare:true}
  const get=vi.fn(async()=>ok(value))
  const set=vi.fn(async({key,enabled}:AthenaLabUpdate)=>{
    value={...value,[key]:enabled}
    return ok(value)
  })
  const store=new LabStore({get,set})
  const view=render(<LabPage t={t} store={store}/>)
  expect(await screen.findAllByRole('switch')).toHaveLength(3)
  for(const key of ['audit','guide','agents'] as const) {
    const field=screen.getByRole('switch',{name:t(`lab.${key}`)})
    expect(field.getAttribute('aria-checked')).toBe('false')
    fireEvent.click(field)
    await waitFor(()=>expect(field.getAttribute('aria-checked')).toBe('true'))
    expect(set).toHaveBeenLastCalledWith({key,enabled:true})
  }
  expect(set).toHaveBeenCalledTimes(3)
  view.unmount()
  render(<LabPage store={new LabStore({get,set})} t={t}/>)
  expect(await screen.findAllByRole('switch',{checked:true})).toHaveLength(3)
  fireEvent.click(screen.getByRole('switch',{name:t('lab.agents')}))
  await waitFor(()=>expect(set).toHaveBeenLastCalledWith({key:'agents',enabled:false}))
  expect(get).toHaveBeenCalledTimes(2)
})

it('does not guess disabled defaults while offline, and reconciles a dropped reply with the host',async()=>{
  let value={...off,compare:true}
  const get=vi.fn(async()=>ok(value)).mockRejectedValueOnce(new Error('offline'))
  const set=vi.fn(async()=>{
    value={...value,guide:true}
    throw new Error('response lost after saving')
  })
  render(<LabPage store={new LabStore({get,set})} t={t}/>)
  await screen.findByText(t('lab.readError'))
  expect(screen.queryAllByRole('switch')).toHaveLength(0)
  fireEvent.click(screen.getByRole('button',{name:t('lab.retry')}))
  const field=await screen.findByRole('switch',{name:t('lab.guide')})
  fireEvent.click(field)
  await screen.findByText(t('lab.writeError'))
  expect(field.getAttribute('aria-checked')).toBe('true')
  expect(get).toHaveBeenCalledTimes(3)
  expect(set).toHaveBeenCalledTimes(1)
})

it('never displays a rejected change, ignores double clicks and discards an outdated read',async()=>{
  const wait=Promise.withResolvers<ReturnType<typeof ok>>()
  const save=Promise.withResolvers<ReturnType<typeof ok>>()
  const get=vi.fn(async()=>ok(off))
  const set=vi.fn(()=>save.promise)
  const store=new LabStore({get,set})
  await store.load()
  get.mockReturnValueOnce(wait.promise)
  const pending=store.load()
  const update=store.change('audit')
  await store.change('audit')
  expect(set).toHaveBeenCalledTimes(1)
  expect(store.getSnapshot()).toMatchObject({saving:'audit',value:off})
  save.resolve(ok({...off,audit:true}))
  await update
  wait.resolve(ok(off))
  await pending
  expect(store.getSnapshot().value?.audit).toBe(true)
  set.mockRejectedValueOnce(new Error('write failed'))
  get.mockResolvedValueOnce(ok({...off,audit:true}))
  await store.change('guide')
  expect(store.getSnapshot()).toMatchObject({error:'write',value:{guide:false,audit:true}})
})

it('submits a single explicit answer, never a stale choice or empty custom value',()=>{
  const submit=vi.fn()
  const queue=new QuestionQueue()
  queue.add({session:'s',title:'Φ',options:[{label:'α'},{label:'β'}],submit})
  const item=queue.snapshot()[0]!
  render(<QuestionPanel item={item} stop={vi.fn()} t={t}/>)
  const proceed=screen.getByRole('button',{name:t('question.submit')}) as HTMLButtonElement
  const choices=screen.getAllByRole('radio') as HTMLInputElement[]
  expect(proceed.disabled).toBe(true)
  fireEvent.click(choices[0]!)
  fireEvent.click(choices[1]!)
  expect(choices.map(c=>c.checked)).toEqual([false,true,false])
  fireEvent.change(screen.getByRole('textbox'),{target:{value:' '}})
  expect(proceed.disabled).toBe(true)
  fireEvent.change(screen.getByRole('textbox'),{target:{value:' Ω '}})
  expect(choices.map(c=>c.checked)).toEqual([false,false,true])
  expect(submit).not.toHaveBeenCalled()
  fireEvent.click(proceed)
  fireEvent.click(proceed)
  expect(submit).toHaveBeenCalledExactlyOnceWith({custom:'Ω'})
  expect(queue.snapshot()).toHaveLength(0)
})

it('preserves two pending answers and their pinned modes when comparing is turned off',async()=>{
  const queue=new QuestionQueue()
  const left=vi.fn(), right=vi.fn()
  const question={title:'Φ',options:[{label:'α'},{label:'β'}]}
  queue.add({...question,session:'left',submit:left})
  queue.add({...question,session:'right',submit:right})
  let value:AthenaLabSettings={...off,mode:'smart',guide:true,compare:true}
  const store=new LabStore({get:async()=>ok(value),set:async({key,enabled})=>{
    if(key==='compare')value={...value,compare:enabled}
    return ok(value)
  }})
  function Pane({session}:{session:'left'|'right'}) {
    const item=usePendingQuestion(session)
    const chat={id:session,sessionId:session,title:'Φ',updatedAt:'',tasks:[],
      labInput:'12345678',labCount:0,labGroup:session==='left'?'smart':'native'}
    return <section aria-label={session}>
      <ComparisonNote t={t} chat={chat} empty={false}/>
      {item && <QuestionPanel key={item.token} item={item} t={t} stop={vi.fn()} />}
    </section>
  }
  render(<LabProvider store={store}><QuestionsContext.Provider value={queue}>
    <Pane session="left"/><Pane session="right"/><LabPage store={store} t={t}/>
  </QuestionsContext.Provider></LabProvider>)
  const a=within(screen.getByRole('region',{name:'left'}))
  const b=within(screen.getByRole('region',{name:'right'}))
  fireEvent.click(a.getByRole('radio',{name:'β'}))
  fireEvent.change(b.getByRole('textbox'),{target:{value:' Ω '}})
  fireEvent.click(screen.getByRole('button',{name:t('lab.comparison')}))
  fireEvent.click(await screen.findByRole('switch',{name:t('lab.compare'),checked:true}))
  await screen.findByRole('switch',{name:t('lab.compare'),checked:false})
  expect(a.getByText(/12345678/).textContent).toContain(t('lab.smart'))
  expect(b.getByText(/12345678/).textContent).toContain(t('lab.native'))
  expect(left).not.toHaveBeenCalled()
  expect(right).not.toHaveBeenCalled()
  fireEvent.click(b.getByRole('button',{name:t('question.submit')}))
  expect(right).toHaveBeenCalledExactlyOnceWith({custom:'Ω'})
  expect(a.getByRole('radio',{name:'β'})).toHaveProperty('checked',true)
  fireEvent.click(a.getByRole('button',{name:t('question.submit')}))
  expect(left).toHaveBeenCalledExactlyOnceWith({choice:'β'})
  expect(queue.snapshot()).toHaveLength(0)
})

it('keeps unverified sessions isolated without treating old labels as comparable keys',()=>{
  const chat={id:'one',sessionId:'s',title:'Φ',updatedAt:'',tasks:[],labCount:0,labGroup:'native'}
  const view=render(<ComparisonNote t={t} chat={chat} empty={false}/>)
  expect(view.container.textContent).toContain(t('lab.unverified'))
  expect(view.container.textContent).toContain(t('lab.isolated'))
  expect(view.container.textContent).not.toContain('undefined')
  const labelled={...chat,labInput:'abcdef00'}
  view.rerender(<ComparisonNote t={t} chat={labelled} empty={false}/>)
  expect(view.container.textContent).toContain(t('lab.oldLabel')+' abcdef00')
  const checked={...labelled,labCheck:{requestId:'secret-rpc',digest:'abcdef00'.repeat(8),guide:false}}
  view.rerender(<ComparisonNote t={t} chat={checked} empty={false}/>)
  expect(view.container.textContent).toContain('abcdef00')
  for(const hidden of [checked.labCheck.requestId,checked.labCheck.digest,t('lab.oldLabel')])
    expect(view.container.textContent).not.toContain(hidden)
})

it('sends only the explicit rating and its identifiers and lets the user undo it',async()=>{
  const base={...off,guide:true,preference:{mode:'auto' as const,effective:'balanced' as const,votes:[]}}
  const preferences=vi.fn(async({value}:{value?:string})=>ok(value==='missed'?{
    ...base,preference:{...base.preference,votes:[{sessionId:'s',requestId:'r',value:'missed'}]}}:base))
  const other={...base,preference:{...base.preference,votes:[{sessionId:'other',requestId:'r',value:'right' as const}]}}
  const store=new LabStore({get:async()=>ok(other),set:async()=>ok(base),preferences})
  render(<LabProvider store={store}><QuestionFeedback t={t} requestId="r" sessionId="s"/></LabProvider>)
  const select=await screen.findByRole('combobox') as HTMLSelectElement
  expect(select.value).toBe('')
  fireEvent.change(select,{target:{value:'missed'}})
  await screen.findByText(t('lab.undo'))
  expect(preferences).toHaveBeenCalledExactlyOnceWith({action:'rate',sessionId:'s',requestId:'r',value:'missed'})
  fireEvent.change(select,{target:{value:'undo'}})
  await waitFor(()=>expect(screen.queryByText(t('lab.undo'))).toBeNull())
})

it('nests the shared preference under clarification without unlocking presets or discarding votes',async()=>{
  const initial={mode:'auto' as const,effective:'balanced' as const,votes:[{sessionId:'s',requestId:'r',value:'right' as const}]}
  let value:AthenaLabSettings={...off,mode:'smart',guide:true,preference:initial}
  const preferences=vi.fn(async(request:AthenaQuestionUpdate)=>{
    if(request.action==='set' && request.mode && request.mode!=='auto') {
      value={...value,preference:{...initial,mode:request.mode,effective:request.mode}}
    }
    if(request.action==='forget')value={...value,preference:{...initial,votes:[]}}
    return ok(value)
  })
  const set=vi.fn(async({key,enabled}:AthenaLabUpdate)=>{
    if(key==='custom')value={...value,mode:'custom'}
    if(key==='guide')value={...value,guide:enabled}
    return ok(value)
  })
  render(<LabPage store={new LabStore({get:async()=>ok(value),set,preferences})} t={t}/>)
  const guide=await screen.findByRole('switch',{name:t('lab.guide')})
  expect(guide).toHaveProperty('disabled',true)
  const region=screen.getByRole('region',{name:t('lab.preference')})
  expect(region.querySelector('details')).toBeNull()
  expect(within(region).queryByText(t('lab.preference.auto'))).toBeNull()
  for(const choice of ['auto','fewer','balanced','more'] as const) {
    const button=within(region).getByRole('button',{name:t(`lab.${choice}`)})
    expect(button.getAttribute('aria-description')).toBe(t(`lab.preference.${choice}`))
  }
  expect(screen.getByText(t('lab.effective')+' · '+t('lab.balanced'))).toBeTruthy()
  const fewer=()=>screen.getByRole('button',{name:t('lab.fewer')})
  fireEvent.click(fewer())
  await waitFor(()=>expect(fewer().getAttribute('aria-pressed')).toBe('true'))
  expect(within(region).queryByText(t('lab.preference.fewer'))).toBeNull()
  expect(within(region).queryByText(text=>text.startsWith(t('lab.effective')))).toBeNull()
  expect(preferences).toHaveBeenCalledExactlyOnceWith({action:'set',mode:'fewer'})
  expect(set).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('radio',{name:t('lab.custom')}))
  await waitFor(()=>expect(guide).toHaveProperty('disabled',false))
  fireEvent.click(guide)
  await waitFor(()=>expect(screen.queryByRole('group',{name:t('lab.preference')})).toBeNull())
  fireEvent.click(guide)
  await waitFor(()=>expect(fewer().getAttribute('aria-pressed')).toBe('true'))
  expect(value.preference?.votes).toEqual(initial.votes)
  fireEvent.click(screen.getByRole('button',{name:t('lab.reset')}))
  expect(screen.getByText(t('lab.resetDetail'))).toBeTruthy()
  fireEvent.click(screen.getByRole('button',{name:t('lab.cancel')}))
  expect(screen.queryByText(t('lab.resetDetail'))).toBeNull()
  fireEvent.click(screen.getByRole('button',{name:t('lab.reset')}))
  expect(preferences).toHaveBeenCalledTimes(1)
  fireEvent.click(screen.getByRole('button',{name:t('lab.confirmReset')}))
  await waitFor(()=>expect(screen.queryByText(t('lab.reset'))).toBeNull())
  expect(screen.getByText(t('lab.effective')+' · '+t('lab.balanced'))).toBeTruthy()
  expect(preferences).toHaveBeenLastCalledWith({action:'forget'})
  expect(value.mode).toBe('custom')
})

it('restores only the custom switches and keeps the saved preference and ratings',async()=>{
  const preference={mode:'more' as const,effective:'more' as const,
    votes:[{sessionId:'s',requestId:'r',value:'missed' as const}]}
  const value={...off,audit:true,agents:true,preference}
  const set=vi.fn(async()=>ok({...value,guide:true,audit:false,agents:false}))
  const preferences=vi.fn(async()=>ok(value))
  render(<LabPage t={t} store={new LabStore({get:async()=>ok(value),set,preferences})}/>)
  const restore=await screen.findByRole('button',{name:t('lab.restore')})
  expect(document.getElementById(restore.getAttribute('aria-describedby')!)?.textContent).toBe(t('lab.restoreDetail'))
  const guide=screen.getByRole('switch',{name:t('lab.guide')})
  const detail=()=>document.getElementById(guide.getAttribute('aria-describedby')!)?.textContent
  expect(detail()).toBe(t('lab.guideOff'))
  expect(screen.queryByText(t('lab.guideDetail'))).toBeNull()
  fireEvent.click(restore)
  const more=await screen.findByRole('button',{name:t('lab.more')})
  expect(detail()).toBe(t('lab.guideDetail'))
  expect(screen.queryByText(t('lab.guideOff'))).toBeNull()
  expect(more.getAttribute('aria-pressed')).toBe('true')
  expect(screen.getByText(text=>text.includes(t('lab.missed')+' 1'))).toBeTruthy()
  expect(screen.getByRole('radio',{name:t('lab.custom')})).toHaveProperty('checked',true)
  expect(screen.getByRole('switch',{name:t('lab.guide')}).getAttribute('aria-checked')).toBe('true')
  expect(screen.getByRole('switch',{name:t('lab.audit')}).getAttribute('aria-checked')).toBe('false')
  expect(screen.getByRole('switch',{name:t('lab.agents')}).getAttribute('aria-checked')).toBe('false')
  expect(set).toHaveBeenCalledExactlyOnceWith({key:'reset',enabled:true})
  expect(preferences).not.toHaveBeenCalled()
})

it('distinguishes everyday protections from optional features and comparison limits in English',async()=>{
  const value={...off,mode:'native' as const,compare:true,compareMode:'smart' as const}
  const set=vi.fn(async()=>ok(value))
  render(<LabPage t={key=>en[key]} store={new LabStore({get:async()=>ok(value),set})}/>)
  expect(await screen.findByRole('heading',{name:en['lab.always']})).toBeTruthy()
  expect(screen.getByText(en['lab.note'])).toBeTruthy()
  expect(screen.getByText(en['lab.nativeHint'])).toBeTruthy()
  expect(screen.getByText(en['lab.guideOff'])).toBeTruthy()
  expect(screen.queryByRole('group',{name:en['lab.preference']})).toBeNull()
  expect(screen.getAllByRole('switch',{checked:false})).toHaveLength(3)
  fireEvent.click(screen.getByRole('button',{name:en['lab.comparison']}))
  expect(screen.getByRole('heading',{name:en['lab.isolation']})).toBeTruthy()
  expect(screen.getByText(en['lab.isolationDetail'])).toBeTruthy()
  expect(screen.getByText(en['lab.stepFour'])).toBeTruthy()
  expect(screen.getByText(en['lab.compare.smart'])).toBeTruthy()
  expect(screen.queryByText(en['lab.smartHint'])).toBeNull()
  expect(screen.getByRole('radio',{name:en['lab.smart']})).toHaveProperty('checked',true)
  expect(screen.getByText(en['lab.daily']).textContent).toContain(en['lab.native'])
  expect(set).not.toHaveBeenCalled()
})

it('separates comparison-only preferences, confirms them on the host and hides inactive controls',async()=>{
  const daily={mode:'auto' as const,effective:'fewer' as const,votes:[]}
  let value:AthenaLabSettings={...off,mode:'smart',guide:true,compareMode:'smart',compare:true,
    preference:daily,compareQuestions:{choice:'follow',effective:'fewer'}}
  const preferences=vi.fn()
  const set=vi.fn(async({key}:AthenaLabUpdate)=>{
    if(key==='more')value={...value,compareQuestions:{choice:'more',effective:'more'}}
    if(key==='custom')value={...value,compareMode:key,compareQuestions:{choice:'more',effective:'model'}}
    return ok(value)
  })
  render(<LabPage store={new LabStore({get:async()=>ok(value),set,preferences})} t={t}/>)
  await screen.findByRole('group',{name:t('lab.preference')})
  fireEvent.click(screen.getByRole('button',{name:t('lab.comparison')}))
  const group=within(screen.getByRole('group',{name:t('lab.comparePreference')}))
  expect(group.getByRole('button',{name:t('lab.follow'),pressed:true})).toBeTruthy()
  expect(screen.getByText('当前采用 · 少打断')).toBeTruthy()
  fireEvent.click(group.getByRole('button',{name:t('lab.more')}))
  await group.findByRole('button',{name:t('lab.more'),pressed:true})
  expect(set).toHaveBeenCalledExactlyOnceWith({key:'more',scope:'comparison',enabled:true})
  expect(screen.getByText('当前采用 · 多确认')).toBeTruthy()
  fireEvent.click(screen.getByRole('radio',{name:t('lab.custom')}))
  await screen.findByText(t('lab.compareUnguided'))
  expect(screen.queryByRole('group',{name:t('lab.comparePreference')})).toBeNull()
  fireEvent.click(screen.getByRole('button',{name:t('lab.modes')}))
  expect(screen.getByRole('button',{name:t('lab.auto'),pressed:true})).toBeTruthy()
  expect(screen.getByText('当前采用 · 少打断')).toBeTruthy()
  expect(preferences).not.toHaveBeenCalled()
})

it('keeps presets locked, explains every switch and scopes the next comparison separately',async()=>{
  vi.stubGlobal('ResizeObserver', class {
    constructor(readonly notify:ResizeObserverCallback){}
    observe(target:Element) {
      const box=[{inlineSize:240,blockSize:56}]
      this.notify([{target,borderBoxSize:box,contentBoxSize:box,devicePixelContentBoxSize:box,
        contentRect:new DOMRect(0,0,240,56)}],this)
    }
    unobserve(){}
    disconnect(){}
  })
  let value:AthenaLabSettings={...off,mode:'smart',guide:true}
  const set=vi.fn(async({key,enabled,scope}:AthenaLabUpdate)=>{
    if(key==='native'||key==='smart'||key==='custom'){
      value=scope?{...value,compareMode:key}:{...value,mode:key}
    }else if(key==='compare') value={...value,compare:enabled,compareMode:value.mode}
    return ok(value)
  })
  render(<LabPage store={new LabStore({get:async()=>ok(value),set})} t={t}/>)
  expect(await screen.findByRole('radio',{name:t('lab.smart')})).toHaveProperty('checked',true)
  expect(screen.getAllByRole('radio')).toHaveLength(3)
  for(const sw of screen.getAllByRole('switch'))expect(sw).toHaveProperty('disabled',true)
  const details=screen.getAllByRole('button',{name:/查看说明/})
  expect(details).toHaveLength(3)
  fireEvent.focus(screen.getByRole('button',{name:t('lab.audit')+' · '+t('lab.help')}))
  expect((await screen.findByRole('tooltip')).textContent).toBe(t('lab.auditHint'))
  fireEvent.keyDown(document,{key:'Escape'})
  expect(screen.queryByRole('tooltip')).toBeNull()
  expect(set).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('radio',{name:t('lab.custom')}))
  await screen.findByRole('button',{name:t('lab.restore')})
  expect(screen.getByRole('switch',{name:t('lab.audit')})).toHaveProperty('disabled',false)
  expect(screen.getByRole('switch',{name:t('lab.agents')})).toHaveProperty('disabled',false)
  fireEvent.click(screen.getByRole('button',{name:t('lab.comparison')}))
  expect(screen.queryByRole('switch',{name:t('lab.audit')})).toBeNull()
  expect(screen.queryByRole('switch',{name:t('lab.agents')})).toBeNull()
  fireEvent.pointerEnter(screen.getByRole('button',{name:/查看说明/}))
  expect((await screen.findByRole('tooltip')).textContent).toBe(t('lab.compareHint'))
  fireEvent.click(screen.getByRole('switch',{name:t('lab.compare')}))
  fireEvent.click(await screen.findByRole('radio',{name:t('lab.native')}))
  await waitFor(()=>expect(set).toHaveBeenLastCalledWith({key:'native',enabled:true,scope:'comparison'}))
  fireEvent.click(screen.getByRole('button',{name:t('lab.modes')}))
  expect(screen.getByRole('radio',{name:t('lab.custom')})).toHaveProperty('checked',true)
})

it.each(['saved','unchanged','offline'])('checks a dropped rating only on its own row, %s',async condition=>{
  const base={...off,guide:true,preference:{mode:'auto' as const,effective:'balanced' as const,votes:[]}}
  const saved={...base,preference:{...base.preference,votes:[
    {sessionId:'s',requestId:'r',value:'missed' as const}]}}
  const get=vi.fn(async():Promise<ReturnType<typeof ok>>=>ok(base))
  const preferences=vi.fn(async()=>{throw new Error('lost acknowledgement')})
  const store=new LabStore({get,set:vi.fn(),preferences})
  render(<LabProvider store={store}>{[['s','r'],['second','r'],['s','other']].map(([session,request])=>
    <section key={session+':'+request} aria-label={session+'-'+request}>
      <QuestionFeedback t={t} sessionId={session!} requestId={request!}/>
    </section>)}</LabProvider>)
  const row=within(screen.getByRole('region',{name:'s-r'}))
  const select=await row.findByRole('combobox')
  if(condition==='offline')get.mockRejectedValueOnce(new Error('offline'))
  if(condition==='saved')get.mockResolvedValueOnce(ok(saved))
  fireEvent.change(select,{target:{value:'missed'}})
  await waitFor(()=>expect(get).toHaveBeenCalledTimes(2))
  if(condition==='offline'){
    expect(await row.findByRole('alert')).toBeTruthy()
    expect(screen.getAllByRole('alert')).toHaveLength(1)
    expect(row.queryByRole('combobox')).toBeNull()
    const read=Promise.withResolvers<ReturnType<typeof ok>>()
    get.mockReturnValueOnce(read.promise)
    const reload=row.getByRole('button',{name:t('lab.retry')})
    fireEvent.click(reload)
    fireEvent.click(reload)
    expect(get).toHaveBeenCalledTimes(3)
    read.resolve(ok(saved))
  }
  await waitFor(()=>expect(row.getByRole('combobox')).toHaveProperty('value',condition==='unchanged'?'':'missed'))
  if(condition==='unchanged'){
    expect(await row.findByRole('alert')).toBeTruthy()
    expect(screen.getAllByRole('alert')).toHaveLength(1)
    expect(store.getSnapshot().error).toBeUndefined()
  } else expect(screen.queryByRole('alert')).toBeNull()
  expect(preferences).toHaveBeenCalledTimes(1)
  expect(screen.getAllByRole('combobox').slice(1).every(c=>(c as HTMLSelectElement).value==='')).toBe(true)
})

it.each([true,false])('does not count an unacknowledged undo as a new rating, undo committed %s',async removed=>{
  const vote={sessionId:'s',requestId:'r',value:'missed' as const}
  const second={...vote,sessionId:'another'}
  const base={...off,guide:true,preference:{mode:'auto' as const,effective:'balanced' as const,votes:[vote,second]}}
  const get=vi.fn(async()=>ok(base))
  const preferences=vi.fn(async()=>{throw new Error('lost acknowledgement')})
  const store=new LabStore({get,set:vi.fn(),preferences})
  await store.load()
  if(removed)get.mockResolvedValueOnce(ok({...base,preference:{...base.preference,votes:[second]}}))
  const request={action:'rate' as const,...vote,value:'undo' as const}
  await store.updatePreference(request)
  expect(preferences).toHaveBeenCalledExactlyOnceWith(request)
  expect(get).toHaveBeenCalledTimes(2)
  expect(store.getSnapshot().value?.preference?.votes).toEqual(removed?[second]:[vote,second])
  expect(!!store.getSnapshot().ratingIssue).toBe(!removed)
  expect(store.getSnapshot().error).toBeUndefined()
})
