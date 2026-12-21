import { useId, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { AthenaKey } from '../locales.ts'
import type { reviewQuestion } from '../state/conversation/active-question.ts'
import type { ConversationState } from '../state/shared-conversation.ts'
import type { LibraryStore } from '../state/library.ts'
import { References } from './submitted-references.tsx'
import { SourceReview, type ReplySource } from './reply-source.tsx'
import css from './reply-copy.module.css'
import modal from '../theme/modal.module.css'
import panel from './question-panel.module.css'

export type ReviewInputs={
  t:(key:AthenaKey)=>string
  state:ConversationState
  library?:Partial<Pick<LibraryStore,'messageResourcesBatch'>> | undefined
  context:NonNullable<ReturnType<typeof reviewQuestion>>
  title:string
}

/** Read-only. No reference to the answer draft, submit callback, composer or model. */
export function QuestionReview(props:ReviewInputs){
  const [open,setOpen]=useState(false)
  return <>
    <button type="button" aria-haspopup="dialog" className={panel.look}
      onClick={()=>setOpen(true)}>{props.t('question.review')}</button>
    {open && <ReviewDialog {...props} close={()=>setOpen(false)}/>}
  </>
}

function ReviewDialog({t,state,library,context,title,close}:ReviewInputs & {close:()=>void}){
  const dialog=useRef<HTMLDialogElement>(null)
  const exit=useRef<HTMLButtonElement>(null)
  const from=useRef<HTMLButtonElement|null>(null)
  const heading=useId()
  const [source,show]=useState<ReplySource>()
  useLayoutEffect(()=>{
    const node=dialog.current!
    node.showModal()
    exit.current?.focus()
    return ()=>node.close()
  },[])
  useLayoutEffect(()=>{
    if(!source && from.current){
      const previous=from.current
      from.current=null
      if(previous.isConnected) previous.focus()
      else exit.current?.focus()
    }
  },[source])
  return createPortal(<dialog ref={dialog} className={[modal.native,css.dialog,css.questionReview].join(' ')} aria-labelledby={heading}
    onKeyDown={event=>{
      event.stopPropagation()
      if(event.key==='Escape' && event.repeat) event.preventDefault()
      if(event.key==='Escape' && source && !event.repeat && !event.nativeEvent.isComposing && event.keyCode!==229){
        event.preventDefault()
        show(undefined)
      }
    }}
    onCancel={event=>{
      event.preventDefault()
      if(source) show(undefined)
      else close()
    }}>
    <header>
      <h2 id={heading}>{t('question.review')}</h2>
      <button type="button" className={css.backToQuestion} ref={exit} onClick={close}>{t('question.back')}</button>
    </header>
    <div className={css.reviewScroll}>
      {source && <SourceReview t={t} source={source} back={()=>show(undefined)}/>}
      <div hidden={!!source} className={css.questionContext}>
        <h3>{t('question.pending')}</h3>
        <p>{title}</p>
        <h3>{t('question.submitted')}</h3>
        <p>{context.prompt.text}</p>
        <References t={t} state={state} library={library} message={context.prompt} show={(item,button)=>{
          from.current=button
          show({...item,initial:''})
        }}/>
        {context.answers.length>0 && <h3>{t('question.confirmed')}</h3>}
        {context.answers.map(({decision,id})=>decision && <div className={css.answered} key={id}>
          <p>{decision.question}</p>
          <p><small>{t('question.result')}</small>{decision.answer}</p>
          {decision.optionDescription && <p><small>{t('question.explanation')}</small>{decision.optionDescription}</p>}
        </div>)}
      </div>
    </div>
  </dialog>,document.body)
}
