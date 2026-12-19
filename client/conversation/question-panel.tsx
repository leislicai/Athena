import { createContext, useContext, useId, useMemo, useRef, useSyncExternalStore } from 'react'
import { canDeferFact, canDraft, type QuestionDecision } from '../../contracts/clarification.ts'
import type { AthenaKey } from '../locales.ts'
import { answerLimit, answerTooLong, QuestionQueue, type PendingQuestion } from '../state/questions.ts'
import { reviewQuestion } from '../state/conversation/active-question.ts'
import { QuestionReview, type ReviewInputs } from './question-review.tsx'
import css from './question-panel.module.css'

export const QuestionsContext=createContext(new QuestionQueue())
export function usePendingQuestion(session:string|null|undefined){
  const queue=useContext(QuestionsContext)
  return useSyncExternalStore(queue.subscribe,queue.snapshot,queue.snapshot).find(q=>q.session===session)
}

type QuestionPanelProps = {
  item:PendingQuestion; t:(key:AthenaKey)=>string; stop:()=>Promise<boolean>
  state?:ReviewInputs['state']; library?:ReviewInputs['library']
}

export function QuestionRecap({decision,t,compact=false}:{
  decision:QuestionDecision; t:QuestionPanelProps['t']; compact?:boolean
}){
  return <aside className={css.recap} data-compact={compact}>
    <span>{decision.question}</span>
    <div><small>{t(decision.chatOnly==='unknown'?'question.unconfirmed':decision.chatOnly?'question.undecided':'question.result')}</small>{decision.answer}</div>
    {decision.optionDescription && <div><small>{t('question.explanation')}</small>{decision.optionDescription}</div>}
  </aside>
}

export function QuestionPanel(props:QuestionPanelProps){
  // A model may reuse a question ID. Each queued request needs its own input.
  return <QuestionForm key={props.item.token} {...props}/>
}

function QuestionForm({item,t,stop,state,library}:QuestionPanelProps){
  const id=useId()
  const composing=useRef(false)
  const hasChoices=item.options.length>0
  const {draft}=item
  const {picked,custom,status}=useSyncExternalStore(draft.subscribe,draft.snapshot,draft.snapshot)
  const stopping=status==='stopping'||status==='closed'
  const context=useMemo(()=>!stopping && state ? reviewQuestion(state,item) : undefined,[stopping,state,item])
  const choice=typeof picked==='number' ? item.options[picked] : undefined
  const typed=!hasChoices || picked==='custom' ? custom.trim() : ''
  const defer=canDeferFact(item.id,item.options.length)
  const overflow=answerTooLong(typed)
  const valid=!stopping && !overflow && !!(choice?.label.trim() || typed)
  const input=<textarea className={hasChoices ? css.input : css.openInput}
    aria-label={hasChoices ? t('question.input') : item.title}
    aria-invalid={overflow} aria-describedby={overflow ? id+'-limit' : undefined}
    placeholder={t(hasChoices ? 'question.input' : 'question.openInput')}
    value={custom} disabled={stopping} rows={1} autoComplete="off"
    onFocus={()=>draft.select('custom')}
    onChange={e=>draft.select('custom',e.target.value)}
    onCompositionStart={()=>{composing.current=true}}
    onCompositionEnd={()=>{composing.current=false}}
    onKeyDown={event=>{
      if(event.key!=='Enter' || event.shiftKey || composing.current ||
        event.nativeEvent.isComposing || event.nativeEvent.keyCode===229)return
      event.preventDefault()
      if(!event.repeat && valid)event.currentTarget.form?.requestSubmit()
    }}/>
  return <form className={css.panel} data-question-panel="" aria-labelledby={id} onSubmit={e=>{
    e.preventDefault()
    if(valid)item.submit(choice ? {choice:choice.label} : {custom:typed})
  }}>
    <div className={css.body}>
      <header>
        <strong id={id}>{item.title}</strong>
        {(hasChoices || context) && <div className={css.tools}>
          {hasChoices && <small>{t('question.choice')}</small>}
          {state && context && <QuestionReview key={context.key} t={t} state={state}
            library={library} context={context} title={item.title}/>}
        </div>}
      </header>
      {item.detail && <p>{item.detail}</p>}
      {hasChoices ? <div role="radiogroup" aria-labelledby={id}>
        {item.options.map((option,i)=><label key={i} className={css.row} data-selected={picked===i}>
          <input type="radio" name={id} disabled={stopping} checked={picked===i} onChange={()=>draft.select(i)} />
          <span>{option.label}{option.description && <small>{option.description}</small>}</span>
        </label>)}
        <div className={css.row} data-selected={picked==='custom'}>
          <label className={css.other}>
            <input type="radio" name={id} disabled={stopping} checked={picked==='custom'} onChange={()=>draft.select('custom')} />
            {t('question.other')}
          </label>
          {input}
        </div>
      </div> : input}
      {defer && <p className={css.hint} id={id+'-defer'}>
        <span aria-hidden={!!typed}>{t('question.unknownHint')}</span>
        <span aria-hidden={!typed}>{t('question.clearFirst')}</span>
      </p>}
    </div>
    {(overflow || status==='failed') && <div className={css.notices}>
      {overflow && <p role="alert" id={id+'-limit'}>{t('question.limit').replace('{n}',String(answerLimit))}</p>}
      {status==='failed' && <p role="alert">{t('question.stopFailed')}</p>}
    </div>}
    <footer>
      <button type="button" className={css.stop} disabled={stopping} onClick={()=>void draft.cancel(stop)}>{t('question.stop')}</button>
      {defer && <button type="button" className={css.draft} disabled={stopping || !!typed}
        aria-describedby={id+'-defer'} title={t(typed?'question.clearFirst':'question.unknownAnswer')}
        onClick={()=>{
          if(!composing.current && !draft.snapshot().custom.trim())item.submit({custom:t('question.unknownAnswer')})
        }}>{t('question.unknown')}</button>}
      {canDraft(item.id,item.options.length) &&
        <button type="button" className={css.draft} disabled={stopping} title={t('question.draftAnswer')}
          onClick={()=>item.submit({custom:t('question.draftAnswer')})}>{t('question.draft')}</button>}
      <button type="submit" className={css.submit} disabled={!valid}>{t('question.submit')} <span aria-hidden="true">↑</span></button>
    </footer>
  </form>
}
