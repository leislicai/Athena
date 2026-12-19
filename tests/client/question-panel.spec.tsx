// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { draftAnswer } from '../../contracts/clarification.ts'
import { QuestionPanel, QuestionsContext, usePendingQuestion } from '../../client/conversation/question-panel.tsx'
import { en, zh, type AthenaKey } from '../../client/locales.ts'
import { QuestionQueue } from '../../client/state/questions.ts'

const t=(key:AthenaKey)=>zh[key]
const choices=[{label:'α'},{label:'β'}]
const button=(name:string)=>screen.getByRole('button',{name}) as HTMLButtonElement
const proceed=()=>button(t('question.submit'))

afterEach(cleanup)

it('asks for one fact without offering a radio option, draft or default answer',()=>{
  const queue=new QuestionQueue()
  const submit=vi.fn()
  queue.add({session:'s',id:'draft-amount',title:'Φ?',options:[],submit})
  const item=queue.snapshot()[0]!
  render(<QuestionPanel item={item} stop={vi.fn()} t={t}/>)
  expect(screen.queryByRole('radiogroup')).toBeNull()
  expect(screen.queryByRole('radio')).toBeNull()
  for(const key of ['question.other','question.choice','question.draft'] as const)
    expect(screen.queryByText(t(key))).toBeNull()
  const input=screen.getByRole('textbox',{name:'Φ?'})
  expect(proceed().disabled).toBe(true)
  fireEvent.change(input,{target:{value:'  '}})
  fireEvent.submit(screen.getByRole('form'))
  item.submit({custom:' '})
  item.submit({choice:'α'})
  expect(submit).not.toHaveBeenCalled()
  fireEvent.change(input,{target:{value:' 0 '}})
  expect(proceed().disabled).toBe(false)
  fireEvent.click(proceed())
  fireEvent.submit(screen.getByRole('form'))
  expect(submit).toHaveBeenCalledExactlyOnceWith({custom:'0'})
  expect(queue.snapshot()).toHaveLength(0)
})

it.each(['zh','en'] as const)('sends the explicit %s draft instruction once, without choosing a direction',lang=>{
  const dict=lang==='zh' ? zh : en
  const queue=new QuestionQueue()
  const submit=vi.fn()
  queue.add({session:'s',id:'regular',title:'Φ?',options:choices,submit})
  render(<QuestionPanel item={queue.snapshot()[0]!} stop={vi.fn()} t={key=>dict[key]}/>)
  const draft=button(dict['question.draft'])
  expect(draft.title).toBe(draftAnswer[lang])
  expect(button(dict['question.submit']).disabled).toBe(true)
  fireEvent.submit(screen.getByRole('form'))
  expect(submit).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('radio',{name:'β'}))
  fireEvent.click(draft)
  fireEvent.click(draft)
  fireEvent.click(button(dict['question.submit']))
  expect(submit).toHaveBeenCalledExactlyOnceWith({custom:draftAnswer[lang]})
})

it.each(['athena-work-draft-1','athena-work-42',''])('keeps %s choices explicit and accepts a custom response',id=>{
  const queue=new QuestionQueue()
  const submit=vi.fn()
  queue.add({session:'s',id,title:'Φ?',options:choices,submit})
  render(<QuestionPanel item={queue.snapshot()[0]!} stop={vi.fn()} t={t}/>)
  expect(screen.queryByText(t('question.draft'))).toBeNull()
  expect(proceed().disabled).toBe(true)
  fireEvent.click(screen.getByRole('radio',{name:'α'}))
  fireEvent.change(screen.getByRole('textbox'),{target:{value:' Ω '}})
  fireEvent.click(proceed())
  expect(submit).toHaveBeenCalledExactlyOnceWith({custom:'Ω'})
})

it('keeps answers disabled after cancellation succeeds while the old question is visible',async()=>{
  const queue=new QuestionQueue()
  const result=Promise.withResolvers<boolean>()
  const submit=vi.fn(),stop=vi.fn(()=>result.promise)
  const remove=queue.add({session:'s',id:'draft-first',title:'Φ?',options:choices,submit})
  const item=queue.snapshot()[0]!
  render(<QuestionPanel item={item} stop={stop} t={t}/>)
  fireEvent.click(screen.getByRole('radio',{name:'β'}))
  fireEvent.click(button(t('question.stop')))
  fireEvent.click(button(t('question.stop')))
  expect(stop).toHaveBeenCalledTimes(1)
  expect(proceed().disabled).toBe(true)
  await act(async()=>{result.resolve(true);await result.promise})
  expect(button(t('question.stop')).disabled).toBe(true)
  expect(proceed().disabled).toBe(true)
  fireEvent.click(button(t('question.draft')))
  fireEvent.submit(screen.getByRole('form'))
  remove()
  item.submit({choice:'β'})
  expect(submit).not.toHaveBeenCalled()
})

it('restores a selected answer and permits retry when stopping fails',async()=>{
  const queue=new QuestionQueue()
  const submit=vi.fn(),stop=vi.fn(async()=>false).mockRejectedValueOnce(new Error('lost reply'))
  queue.add({session:'s',id:'regular',title:'Φ?',options:choices,submit})
  render(<QuestionPanel item={queue.snapshot()[0]!} stop={stop} t={t}/>)
  fireEvent.click(screen.getByRole('radio',{name:'α'}))
  for(let attempt=1;attempt<=2;attempt++){
    fireEvent.click(button(t('question.stop')))
    expect((await screen.findByRole('alert')).textContent).toBe(t('question.stopFailed'))
    expect(stop).toHaveBeenCalledTimes(attempt)
    expect(button(t('question.stop')).disabled).toBe(false)
    expect(button(t('question.draft')).disabled).toBe(false)
    expect(proceed().disabled).toBe(false)
    expect(submit).not.toHaveBeenCalled()
  }
  fireEvent.click(proceed())
  expect(submit).toHaveBeenCalledExactlyOnceWith({choice:'α'})
})

it('isolates sessions, ignores late answers and resets input when a question ID is reused',()=>{
  const queue=new QuestionQueue()
  const other=vi.fn(),first=vi.fn(),second=vi.fn()
  queue.add({session:'elsewhere',id:'q',title:'Other session',options:choices,submit:other})
  queue.add({session:'s',id:'q',title:'First',options:choices,submit:first})
  queue.add({session:'s',id:'q',title:'Second',options:choices,submit:second})
  const previous=queue.snapshot()[1]!
  function Current(){
    const item=usePendingQuestion('s')
    return item ? <QuestionPanel item={item} t={t} stop={vi.fn()}/> : null
  }
  render(<QuestionsContext.Provider value={queue}><Current/></QuestionsContext.Provider>)
  expect(screen.getByRole('form',{name:'First'})).toBeTruthy()
  fireEvent.change(screen.getByRole('textbox'),{target:{value:'Ω'}})
  fireEvent.click(screen.getByRole('radio',{name:'α'}))
  fireEvent.click(proceed())
  expect(first).toHaveBeenCalledExactlyOnceWith({choice:'α'})
  expect(screen.getByRole('form',{name:'Second'})).toBeTruthy()
  expect(screen.getByRole('textbox')).toHaveProperty('value','')
  expect(screen.queryByRole('radio',{checked:true})).toBeNull()
  expect(proceed().disabled).toBe(true)
  previous.submit({custom:'late'})
  expect(first).toHaveBeenCalledTimes(1)
  expect(second).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('radio',{name:'β'}))
  fireEvent.click(proceed())
  expect(second).toHaveBeenCalledExactlyOnceWith({choice:'β'})
  expect(screen.queryByRole('form')).toBeNull()
  expect(other).not.toHaveBeenCalled()
})
