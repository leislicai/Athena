// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { draftAnswer, unknownAnswer } from '../../contracts/clarification.ts'
import { QuestionPanel, QuestionRecap, QuestionsContext, usePendingQuestion } from '../../client/conversation/question-panel.tsx'
import { en, zh, type AthenaKey } from '../../client/locales.ts'
import { QuestionQueue } from '../../client/state/questions.ts'

const t=(key:AthenaKey)=>zh[key]
const choices=[{label:'α'},{label:'β'}]
const button=(name:string)=>screen.getByRole('button',{name}) as HTMLButtonElement
const proceed=()=>button(t('question.submit'))

afterEach(cleanup)

it.each(['fact','choice','other'] as const)('retains only the current pending %s while checking another view',kind=>{
  const queue=new QuestionQueue()
  const submit=vi.fn()
  const base={id:'repeat',title:'哪一个',options:kind==='fact'?[]:choices,submit}
  const remove=queue.add({...base,session:'s'})
  queue.add({...base,session:'another'})
  function Current({session}:{session:string}){
    const item=usePendingQuestion(session)
    return item ? <QuestionPanel item={item} t={t} stop={vi.fn()}/> : null
  }
  const view=(session:string)=><QuestionsContext.Provider value={queue}><Current session={session}/></QuestionsContext.Provider>
  const {rerender}=render(view('s'))
  fireEvent.change(screen.getByRole('textbox'),{target:{value:' 核对中 Ω '}})
  if(kind==='choice')fireEvent.click(screen.getByRole('radio',{name:'β'}))
  rerender(view('catalog'))
  expect(screen.queryByRole('form')).toBeNull()
  rerender(view('another'))
  expect(screen.getByRole('textbox')).toHaveProperty('value','')
  expect(proceed().disabled).toBe(true)
  rerender(view('s'))
  expect(proceed().disabled).toBe(false)
  expect(screen.getByRole('textbox')).toHaveProperty('value',' 核对中 Ω ')
  if(kind==='choice')expect(screen.getByRole('radio',{name:'β'})).toHaveProperty('checked',true)
  expect(submit).not.toHaveBeenCalled()
  act(()=>{remove();queue.add({...base,session:'s'})})
  expect(screen.getByRole('textbox')).toHaveProperty('value','')
  expect(proceed().disabled).toBe(true)
})

it('prevents an answer from another pane while the same cancellation is pending',async()=>{
  const queue=new QuestionQueue()
  const result=Promise.withResolvers<boolean>()
  const stop=vi.fn(()=>result.promise),submit=vi.fn()
  queue.add({session:'s',id:'x',title:'Which?',options:choices,submit})
  const item=queue.snapshot()[0]!
  const view=(key:number)=><QuestionPanel key={key} item={item} stop={stop} t={t}/>
  const {rerender}=render(view(1))
  fireEvent.click(screen.getByRole('radio',{name:'α'}))
  fireEvent.click(button(t('question.stop')))
  rerender(view(2))
  expect(button(t('question.stop')).disabled).toBe(true)
  fireEvent.click(button(t('question.draft')))
  item.submit({choice:'β'})
  expect(submit).not.toHaveBeenCalled()
  await act(async()=>{result.resolve(false);await result.promise})
  expect(await screen.findByRole('alert')).toBeTruthy()
  fireEvent.click(proceed())
  expect(submit).toHaveBeenCalledExactlyOnceWith({choice:'α'})
})

it('synchronizes both views and erases the draft before delivering one response',()=>{
  const queue=new QuestionQueue()
  const submit=vi.fn()
  queue.add({session:'s',id:'x',title:'Which?',options:choices,submit})
  const item=queue.snapshot()[0]!
  render(<>{['left','right'].map(side=><QuestionPanel key={side} item={item} t={t} stop={vi.fn()}/>)}</>)
  const [first,second]=screen.getAllByRole('textbox')
  fireEvent.change(first!,{target:{value:'alpha'}})
  expect(second).toHaveProperty('value','alpha')
  fireEvent.click(screen.getAllByRole('radio',{name:'β'})[1]!)
  expect(screen.getAllByRole('radio',{name:'β',checked:true})).toHaveLength(2)
  const buttons=screen.getAllByRole('button',{name:t('question.submit')})
  for(const action of buttons)fireEvent.click(action)
  expect(submit).toHaveBeenCalledExactlyOnceWith({choice:'β'})
  expect(first).toHaveProperty('value','')
  expect(second).toHaveProperty('disabled',true)
  item.draft.select('custom','late')
  expect(item.draft.snapshot()).toEqual({picked:null,custom:'',status:'closed'})
})

it('a late failed cancellation cannot unlock a withdrawn question or change its replacement',async()=>{
  const queue=new QuestionQueue()
  const result=Promise.withResolvers<boolean>()
  const submit=vi.fn()
  const question={session:'s',id:'same',title:'Which?',options:choices,submit}
  const remove=queue.add(question)
  const old=queue.snapshot()[0]!
  old.draft.select('custom','old')
  const pending=old.draft.cancel(()=>result.promise)
  remove()
  queue.add(question)
  const fresh=queue.snapshot()[0]!
  fresh.draft.select('custom','fresh')
  result.resolve(false)
  await pending
  expect(fresh.draft.snapshot()).toEqual({picked:'custom',custom:'fresh',status:'ready'})
  expect(old.draft.snapshot()).toEqual({picked:null,custom:'',status:'closed'})
  old.submit({choice:'β'})
  expect(submit).not.toHaveBeenCalled()
})

it.each([true,false])('preserves line breaks and only submits on a deliberate Enter, choices=%s',hasChoices=>{
  const queue=new QuestionQueue()
  const submit=vi.fn()
  queue.add({session:'s',id:'layout',title:'Which?',options:hasChoices?choices:[],submit})
  render(<QuestionPanel item={queue.snapshot()[0]!} t={t} stop={vi.fn()}/>)
  const input=screen.getByRole('textbox')
  const text='Monday 10:00\n  Tuesday 14:00'
  fireEvent.change(input,{target:{value:text}})
  expect(input).toHaveProperty('value',text)
  fireEvent.keyDown(input,{key:'Enter',shiftKey:true})
  fireEvent.keyDown(input,{key:'Enter',isComposing:true})
  fireEvent.keyDown(input,{key:'Enter',keyCode:229})
  fireEvent.compositionStart(input)
  fireEvent.keyDown(input,{key:'Enter'})
  fireEvent.compositionEnd(input)
  fireEvent.keyDown(input,{key:'Enter',repeat:true})
  expect(submit).not.toHaveBeenCalled()
  fireEvent.keyDown(input,{key:'Enter'})
  expect(submit).toHaveBeenCalledExactlyOnceWith({custom:text})
})

it.each(['zh','en'] as const)('keeps overflowing text editable, explains the limit in %s and never submits a partial answer',lang=>{
  const queue=new QuestionQueue()
  const submit=vi.fn()
  queue.add({session:'s',id:'fact',title:'Which?',options:[],submit})
  const item=queue.snapshot()[0]!
  const dict=lang==='zh'?zh:en
  render(<QuestionPanel item={item} t={key=>dict[key]} stop={vi.fn()}/>)
  const input=screen.getByRole('textbox')
  const exact='🔵'.repeat(2000)
  const pasted=exact+'Ω'
  expect(input.hasAttribute('maxlength')).toBe(false)
  fireEvent.change(input,{target:{value:pasted}})
  expect(input).toHaveProperty('value',pasted)
  expect(input.getAttribute('aria-invalid')).toBe('true')
  const alert=screen.getByRole('alert')
  expect(alert.id).toBe(input.getAttribute('aria-describedby'))
  expect(alert.textContent).toContain('2000')
  expect(button(dict['question.submit']).disabled).toBe(true)
  fireEvent.submit(screen.getByRole('form'))
  item.submit({custom:pasted})
  expect(submit).not.toHaveBeenCalled()
  fireEvent.change(input,{target:{value:exact}})
  expect(screen.queryByRole('alert')).toBeNull()
  fireEvent.click(button(dict['question.submit']))
  expect(submit).toHaveBeenCalledExactlyOnceWith({custom:exact})
})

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

it.each(['zh','en'] as const)('can explicitly leave a fact unknown in %s, but never replace a typed answer',lang=>{
  const dict=lang==='zh'?zh:en
  const queue=new QuestionQueue()
  const submit=vi.fn()
  queue.add({session:'s',id:'count',title:'Actual?',options:[],submit})
  const item=queue.snapshot()[0]!
  const view=render(<QuestionPanel item={item} stop={vi.fn()} t={key=>dict[key]}/>)
  const unknown=button(dict['question.unknown'])
  const input=screen.getByRole('textbox')
  expect(unknown.title).toBe(unknownAnswer[lang])
  expect(screen.getByText(dict['question.unknownHint'])).toBeTruthy()
  expect(button(dict['question.submit']).disabled).toBe(true)
  fireEvent.keyDown(input,{key:'Enter'})
  expect(submit).not.toHaveBeenCalled()
  fireEvent.change(input,{target:{value:' 0 '}})
  expect(unknown.disabled).toBe(true)
  expect(screen.getByText(dict['question.unknownHint']).getAttribute('aria-hidden')).toBe('true')
  expect(screen.getByText(dict['question.clearFirst']).getAttribute('aria-hidden')).toBe('false')
  expect(button(dict['question.submit']).disabled).toBe(false)
  fireEvent.click(unknown)
  expect(submit).not.toHaveBeenCalled()
  expect(item.draft.snapshot().custom).toBe(' 0 ')
  fireEvent.change(input,{target:{value:''}})
  expect(unknown.disabled).toBe(false)
  fireEvent.click(unknown)
  fireEvent.click(unknown)
  expect(submit).toHaveBeenCalledExactlyOnceWith({custom:unknownAnswer[lang]})
  expect(queue.snapshot()).toHaveLength(0)
  view.rerender(<QuestionRecap decision={{question:'Actual?',answer:unknownAnswer[lang],chatOnly:'unknown'}}
    t={key=>dict[key]}/>)
  expect(screen.getByText(dict['question.unconfirmed'])).toBeTruthy()
  expect(screen.queryByText(dict['question.result'])).toBeNull()
})

it.each(['','  ','athena-work-1',' athena-work-2'])('never offers the unknown action without an ordinary open question: %s',id=>{
  const queue=new QuestionQueue()
  queue.add({session:'s',id,title:'乙?',options:[],submit:vi.fn()})
  render(<QuestionPanel item={queue.snapshot()[0]!} stop={vi.fn()} t={t}/>)
  expect(screen.queryByText(t('question.unknown'))).toBeNull()
  expect(screen.queryByText(t('question.unknownHint'))).toBeNull()
})

it.each(['zh','en'] as const)('sends the explicit %s draft instruction once, without choosing a direction',lang=>{
  const dict=lang==='zh' ? zh : en
  const queue=new QuestionQueue()
  const submit=vi.fn()
  queue.add({session:'s',id:'regular',title:'Φ?',options:choices,submit})
  render(<QuestionPanel item={queue.snapshot()[0]!} stop={vi.fn()} t={key=>dict[key]}/>)
  const draft=button(dict['question.draft'])
  expect(screen.queryByText(dict['question.unknown'])).toBeNull()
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
