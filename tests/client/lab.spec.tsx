// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { AthenaLabSettings, AthenaLabUpdate } from '@athena/contracts'
import { zh, type AthenaKey } from '../../client/locales.ts'
import { LabStore } from '../../client/state/lab.ts'
import { LabProvider, QuestionFeedback, QuestionPreferencePanel } from '../../client/conversation/consultation.tsx'
import { QuestionPanel } from '../../client/conversation/question-panel.tsx'
import { QuestionQueue } from '../../client/state/questions.ts'
import { LabPage } from '../../client/settings/lab-page.tsx'

const t=(key:AthenaKey)=>zh[key]
const off = {compare:false,parse:false,audit:false,guide:false,continuity:false}
const ok=(value:AthenaLabSettings)=>({ok:true as const,value})
afterEach(cleanup)

it('writes the correct field for all four switches and reads the host again on return',async()=>{
  let value = {...off,compare:true}
  const get=vi.fn(async()=>ok(value))
  const set=vi.fn(async({key,enabled}:AthenaLabUpdate)=>{
    value={...value,[key]:enabled}
    return ok(value)
  })
  const store=new LabStore({get,set})
  const view=render(<LabPage t={t} store={store}/>)
  await screen.findAllByRole('switch')
  for(const key of ['parse','audit','guide','continuity'] as const) {
    const field=screen.getByRole('switch',{name:t(`lab.${key}`)})
    expect(field.getAttribute('aria-checked')).toBe('false')
    fireEvent.click(field)
    await waitFor(()=>expect(field.getAttribute('aria-checked')).toBe('true'))
    expect(set).toHaveBeenLastCalledWith({key,enabled:true})
  }
  expect(set).toHaveBeenCalledTimes(4)
  view.unmount()
  render(<LabPage store={new LabStore({get,set})} t={t}/>)
  expect(await screen.findAllByRole('switch',{checked:true})).toHaveLength(5)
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

it('sends only the explicit rating and its identifiers and lets the user undo it',async()=>{
  const base={...off,preference:{mode:'auto' as const,effective:'balanced' as const,votes:[]}}
  const preferences=vi.fn(async({value}:{value?:string})=>ok(value==='missed'?{
    ...off,preference:{...base.preference,votes:[{sessionId:'s',requestId:'r',value:'missed'}]}}:base))
  const other={...base,preference:{...base.preference,votes:[{sessionId:'other',requestId:'r',value:'right' as const}]}}
  const store=new LabStore({get:async()=>ok(other),set:async()=>ok(base),preferences})
  render(<LabProvider store={store}><QuestionFeedback t={t} requestId="r" sessionId="s"/>
    <QuestionPreferencePanel t={t}/></LabProvider>)
  const select=await screen.findByRole('combobox') as HTMLSelectElement
  expect(select.value).toBe('')
  fireEvent.change(select,{target:{value:'missed'}})
  await screen.findByText(t('lab.undo'))
  expect(preferences).toHaveBeenCalledExactlyOnceWith({action:'rate',sessionId:'s',requestId:'r',value:'missed'})
  fireEvent.change(select,{target:{value:'undo'}})
  await waitFor(()=>expect(screen.queryByText(t('lab.undo'))).toBeNull())
})

it('shows delivery as a separate preset and restores the baseline controls on return to C',async()=>{
  const base={...off,compare:true,guide:true,continuity:true}
  const get=vi.fn(async()=>ok(base))
  const set=vi.fn(async({key}:AthenaLabUpdate)=>ok(key==='F'?{...base,delivery:true}:base))
  render(<LabPage store={new LabStore({get,set})} t={t}/>)
  const f=await screen.findByRole('button',{name:'F '+t('lab.F')})
  const c=screen.getByRole('button',{name:'C '+t('lab.C')})
  expect(c.getAttribute('aria-pressed')).toBe('true')
  fireEvent.click(f)
  await screen.findByText(t('lab.deliveryDetail'))
  expect(set).toHaveBeenCalledWith({key:'F',enabled:true})
  expect(f.getAttribute('aria-pressed')).toBe('true')
  expect(c.getAttribute('aria-pressed')).toBe('false')
  expect(screen.queryByRole('switch',{name:t('lab.audit')})).toBeNull()
  fireEvent.click(c)
  await screen.findByRole('switch',{name:t('lab.guide')})
  expect(f.getAttribute('aria-pressed')).toBe('false')
  expect(c.getAttribute('aria-pressed')).toBe('true')
})
