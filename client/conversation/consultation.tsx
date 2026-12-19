import { createContext, useContext, useEffect, useSyncExternalStore, type ReactNode } from 'react'
import type { AthenaQuestionUpdate, AthenaSideChat } from '@athena/contracts'
import type { AthenaKey } from '../locales.ts'
import { labInputLabel, labModeName, questionPolicyName, type LabStore } from '../state/lab.ts'
import css from './consultation.module.css'

type Labels = {t:(key:AthenaKey)=>string}
type Lab = {store:LabStore; state:ReturnType<LabStore['getSnapshot']>}
const LabContext=createContext<Lab|undefined>(undefined)
export const useLab = () => useContext(LabContext)
const styles={balanced:'lab.balanced',more:'lab.more',fewer:'lab.fewer',auto:'lab.auto'} as const
const ratings={missed:'lab.missed',right:'lab.right',excess:'lab.excess'} as const
const options=['missed','right','excess'] as const

export function LabProvider({store,children}:{store:LabStore;children:ReactNode}){
  const state=useSyncExternalStore(store.subscribe,store.getSnapshot,store.getSnapshot)
  useEffect(()=>{void store.load()},[store])
  return <LabContext.Provider value={{store,state}}>{children}</LabContext.Provider>
}

export function ComparisonNote({t,chat,empty,prepared}:{chat:AthenaSideChat|undefined;empty:boolean;prepared?:boolean} & Labels){
  const lab=useContext(LabContext)
  if(chat?.labLegacy)return <p className={css.note}>{t('lab.legacy')}</p>
  if(!chat?.labGroup && !(empty && lab?.state.value?.compare))return null
  return <p className={css.note}>{t('lab.isolated')}
    {chat?.labGroup ? <> · {labModeName(t,chat.labGroup)} · {labInputLabel(t,chat)} · {t('lab.files')} {chat.labCount}
      {chat.labStyle && <> · {t(styles[chat.labStyle])}</>}</> :
      lab?.state.value && <> · {labModeName(t,lab.state.value.compareMode)}
        {lab.state.value.compareQuestions && ' · '+questionPolicyName(t,lab.state.value.compareQuestions.effective)}</>}
    {empty && <><br/>{t(prepared?'pair.prepared':'lab.attach')}</>}
  </p>
}

function ReloadSettings({t,lab}:{lab:Lab} & Labels) {
  return <button type="button" disabled={lab.state.reloading} onClick={()=>void lab.store.load()}>
    {t(lab.state.reloading?'lab.loading':'lab.retry')}
  </button>
}

export function ComparisonBlocked({t}:Labels) {
  const lab=useLab()
  if (!lab) return null
  if (lab.state.error) return <div className={css.blocked} role="alert">
    <span>{t('pair.unavailable')}</span><ReloadSettings t={t} lab={lab}/>
  </div>
  if (lab.state.saving || !lab.state.value)
    return <p className={css.blocked} role="status">{t('pair.checking')}</p>
  return <p className={css.blocked} role="alert">{t('pair.paused')}</p>
}

export function QuestionFeedback({t,sessionId,requestId}:Labels & {sessionId:string;requestId:string}){
  const lab=useContext(LabContext)
  const pref=lab?.state.value?.preference
  if (!lab) return null
  const issue=lab.state.ratingIssue
  const own=issue && issue.requestId===requestId && issue.sessionId===sessionId
  if (own && lab.state.error==='read') return <span role="alert" data-rating-notice="">
    {t('lab.ratingUnknown')}{' '}<ReloadSettings lab={lab} t={t}/>
  </span>
  if(!lab.state.value?.guide || !pref)return null
  const vote=pref.votes.find(v=>v.sessionId===sessionId && v.requestId===requestId)?.value
  return <><select className={css.rate} disabled={!!lab.state.saving} aria-label={t('lab.feedback')} title={t('lab.feedback')}
    value={vote??''} onChange={event=>{
      const value=event.currentTarget.value as NonNullable<AthenaQuestionUpdate['value']>
      void lab.store.updatePreference({action:'rate',sessionId,requestId,value})
    }}>
    <option disabled value="">{t('lab.feedback')}</option>
    {options.map(k=><option key={k} value={k}>{t(ratings[k])}</option>)}
    {vote && <option value="undo">{t('lab.undo')}</option>}
  </select>
  {own && <span role="alert" data-rating-notice="">{t('lab.ratingChanged')}</span>}</>
}
