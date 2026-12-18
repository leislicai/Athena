import { createContext, useContext, useId, useState, useSyncExternalStore } from 'react'
import type { AthenaKey } from '../locales.ts'
import { QuestionQueue, type PendingQuestion } from '../state/questions.ts'
import css from './question-panel.module.css'

export const QuestionsContext=createContext(new QuestionQueue())
export function usePendingQuestion(session:string|null|undefined){
  const queue=useContext(QuestionsContext)
  return useSyncExternalStore(queue.subscribe,queue.snapshot,queue.snapshot).find(q=>q.session===session)
}

export function QuestionPanel({item,t,stop}:{item:PendingQuestion;t:(key:AthenaKey)=>string;stop:()=>void}){
  const id=useId()
  const [picked,select]=useState<number|null>(item.options.length ? null : -1)
  const [custom,edit]=useState('')
  const choice=picked==null ? undefined : item.options[picked]
  const valid=!!choice || (picked===-1 && !!custom.trim())
  return <form className={css.panel} aria-labelledby={id} onSubmit={e=>{
    e.preventDefault()
    if(valid)item.submit(choice ? {choice:choice.label} : {custom:custom.trim()})
  }}>
    <div className={css.body}>
      <header><strong id={id}>{item.title}</strong><small>{t('question.choice')}</small></header>
      {item.detail && <p>{item.detail}</p>}
      <div role="radiogroup" aria-labelledby={id}>
        {item.options.map((option,i)=><label key={i} className={css.row} data-selected={picked===i}>
          <input type="radio" name={id} checked={picked===i} onChange={()=>select(i)} />
          <span>{option.label}{option.description && <small>{option.description}</small>}</span>
        </label>)}
        <div className={css.row} data-selected={picked===-1}>
          <label className={css.other}>
            <input type="radio" name={id} checked={picked===-1} onChange={()=>select(-1)} />
            {t('question.other')}
          </label>
          <input className={css.input} aria-label={t('question.input')} placeholder={t('question.input')}
            value={custom} maxLength={2000} onFocus={()=>select(-1)}
            onChange={e=>{select(-1);edit(e.target.value)}} onKeyDown={e=>{if(e.key==='Enter' && e.nativeEvent.isComposing)e.preventDefault()}}/>
        </div>
      </div>
    </div>
    <footer>
      <button type="button" className={css.stop} onClick={stop}>{t('question.stop')}</button>
      <button type="submit" className={css.submit} disabled={!valid}>{t('question.submit')} <span aria-hidden="true">↑</span></button>
    </footer>
  </form>
}
