import { createContext, useContext, useId, useState, useSyncExternalStore } from 'react'
import { canDraft } from '../../contracts/clarification.ts'
import type { AthenaKey } from '../locales.ts'
import { QuestionQueue, type PendingQuestion } from '../state/questions.ts'
import css from './question-panel.module.css'

export const QuestionsContext=createContext(new QuestionQueue())
export function usePendingQuestion(session:string|null|undefined){
  const queue=useContext(QuestionsContext)
  return useSyncExternalStore(queue.subscribe,queue.snapshot,queue.snapshot).find(q=>q.session===session)
}

type QuestionPanelProps = {item:PendingQuestion;t:(key:AthenaKey)=>string;stop:()=>Promise<boolean>}

export function QuestionPanel(props:QuestionPanelProps){
  // A model may reuse a question ID. Each queued request needs its own input.
  return <QuestionForm key={props.item.token} {...props}/>
}

function QuestionForm({item,t,stop}:QuestionPanelProps){
  const id=useId()
  const hasChoices=item.options.length>0
  const [picked,select]=useState<number|'custom'|null>(null)
  const [custom,edit]=useState('')
  const [cancel,setCancel]=useState<'ready'|'stopping'|'failed'>('ready')
  const stopping=cancel==='stopping'
  async function requestStop(){
    if(stopping)return
    setCancel('stopping')
    try {
      if(await stop())return
    } catch {
      // A dropped cancellation reply doesn't settle the pending question.
    }
    setCancel('failed')
  }
  const choice=typeof picked==='number' ? item.options[picked] : undefined
  const typed=!hasChoices || picked==='custom' ? custom.trim() : ''
  const valid=!stopping && !!(choice?.label.trim() || typed)
  const input=<input className={hasChoices ? css.input : css.openInput}
    aria-label={hasChoices ? t('question.input') : item.title}
    placeholder={t(hasChoices ? 'question.input' : 'question.openInput')}
    value={custom} disabled={stopping} maxLength={2000} autoComplete="off"
    onFocus={()=>select('custom')}
    onChange={e=>{select('custom');edit(e.target.value)}}
    onKeyDown={e=>{if(e.key==='Enter' && e.nativeEvent.isComposing)e.preventDefault()}}/>
  return <form className={css.panel} aria-labelledby={id} onSubmit={e=>{
    e.preventDefault()
    if(valid)item.submit(choice ? {choice:choice.label} : {custom:typed})
  }}>
    <div className={css.body}>
      <header><strong id={id}>{item.title}</strong>{hasChoices && <small>{t('question.choice')}</small>}</header>
      {item.detail && <p>{item.detail}</p>}
      {hasChoices ? <div role="radiogroup" aria-labelledby={id}>
        {item.options.map((option,i)=><label key={i} className={css.row} data-selected={picked===i}>
          <input type="radio" name={id} disabled={stopping} checked={picked===i} onChange={()=>select(i)} />
          <span>{option.label}{option.description && <small>{option.description}</small>}</span>
        </label>)}
        <div className={css.row} data-selected={picked==='custom'}>
          <label className={css.other}>
            <input type="radio" name={id} disabled={stopping} checked={picked==='custom'} onChange={()=>select('custom')} />
            {t('question.other')}
          </label>
          {input}
        </div>
      </div> : input}
      {cancel==='failed' && <p role="alert">{t('question.stopFailed')}</p>}
    </div>
    <footer>
      <button type="button" className={css.stop} disabled={stopping} onClick={requestStop}>{t('question.stop')}</button>
      {canDraft(item.id,item.options.length) &&
        <button type="button" className={css.draft} disabled={stopping} title={t('question.draftAnswer')}
          onClick={()=>item.submit({custom:t('question.draftAnswer')})}>{t('question.draft')}</button>}
      <button type="submit" className={css.submit} disabled={!valid}>{t('question.submit')} <span aria-hidden="true">↑</span></button>
    </footer>
  </form>
}
