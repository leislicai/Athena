import { createContext, useContext, useEffect, useState, useSyncExternalStore, type ReactNode } from 'react'
import type { AthenaQuestionUpdate, AthenaSideChat } from '@athena/contracts'
import type { AthenaKey } from '../locales.ts'
import { labModeName, type LabStore } from '../state/lab.ts'
import css from './consultation.module.css'

type Labels = {t:(key:AthenaKey)=>string}
type Lab = {store:LabStore; state:ReturnType<LabStore['getSnapshot']>}
const LabContext=createContext<Lab|undefined>(undefined)
const styles={balanced:'lab.balanced',more:'lab.more',fewer:'lab.fewer',auto:'lab.auto'} as const
const ratings={missed:'lab.missed',right:'lab.right',excess:'lab.excess'} as const
const options=['missed','right','excess'] as const

export function LabProvider({store,children}:{store:LabStore;children:ReactNode}){
  const state=useSyncExternalStore(store.subscribe,store.getSnapshot,store.getSnapshot)
  useEffect(()=>{void store.load()},[store])
  return <LabContext.Provider value={{store,state}}>{children}</LabContext.Provider>
}

export function ComparisonNote({t,chat,empty}:{chat:AthenaSideChat|undefined;empty:boolean} & Labels){
  const lab=useContext(LabContext)
  if(chat?.labLegacy)return <p className={css.note}>{t('lab.legacy')}</p>
  if(!chat?.labGroup && !(empty && lab?.state.value?.compare))return null
  return <p className={css.note}>{t('lab.isolated')}
    {chat?.labGroup ? <> · {labModeName(t,chat.labGroup)} · {chat.labInput} · {t('lab.files')} {chat.labCount}
      {chat.labStyle && <> · {t(styles[chat.labStyle])}</>}</> :
      lab?.state.value && <> · {labModeName(t,lab.state.value.compareMode)}</>}
    {empty && <><br/>{t('lab.attach')}</>}
  </p>
}

export function QuestionFeedback({t,sessionId,requestId}:Labels & {sessionId:string;requestId:string}){
  const lab=useContext(LabContext)
  const pref=lab?.state.value?.preference
  if(!lab?.state.value?.personalize || !pref)return null
  const vote=pref.votes.find(v=>v.sessionId===sessionId && v.requestId===requestId)?.value
  return <select className={css.rate} disabled={!!lab.state.saving} aria-label={t('lab.feedback')} title={t('lab.feedback')}
    value={vote??''} onChange={event=>{
      const value=event.currentTarget.value as NonNullable<AthenaQuestionUpdate['value']>
      void lab.store.updatePreference({action:'rate',sessionId,requestId,value})
    }}>
    <option disabled value="">{t('lab.feedback')}</option>
    {options.map(k=><option key={k} value={k}>{t(ratings[k])}</option>)}
    {vote && <option value="undo">{t('lab.undo')}</option>}
  </select>
}

export function QuestionPreferencePanel({t}:Labels) {
  const lab=useContext(LabContext)
  const [confirm,setConfirm]=useState(false)
  const pref=lab?.state.value?.preference
  if(!lab?.state.value?.personalize || !pref)return null
  const {store,state}=lab
  return <section className={css.panel} aria-label={t('lab.preference')} aria-busy={!!state.saving}>
    <header><strong>{t('lab.preference')}</strong><span>{t('lab.effective')} · {t(styles[pref.effective])}</span></header>
    <div role="group" aria-label={t('lab.preference')}>
      {(['auto','fewer','balanced','more'] as const).map(mode=>
        <button key={mode} type="button" disabled={!!state.saving} aria-pressed={pref.mode===mode}
          onClick={()=>{setConfirm(false);void store.updatePreference({action:'set',mode})}}>{t(styles[mode])}</button>)}
    </div>
    <p>{t('lab.how')}</p>
    <footer>
      <span>{options.map(k=>t(ratings[k])+' '+String(pref.votes.filter(v=>v.value===k).length)).join(' · ')}</span>
      {(pref.votes.length>0 || pref.mode!=='auto') && <div>
        {confirm && <button type="button" onClick={()=>setConfirm(false)}>{t('lab.cancel')}</button>}
        <button type="button" disabled={!!state.saving} onClick={()=>{
          if(confirm)void store.updatePreference({action:'forget'})
          setConfirm(!confirm)
        }}>{t(confirm?'lab.confirmReset':'lab.reset')}</button>
      </div>}
    </footer>
    {state.error && <p role="alert">{t(state.error==='read'?'lab.readError':'lab.writeError')}</p>}
  </section>
}
