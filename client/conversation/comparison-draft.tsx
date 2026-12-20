import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import type { AthenaLabMode, AthenaQuestionPolicy } from '@athena/contracts'
import { isPassage } from '../../contracts/resource-reference.ts'
import type { AthenaKey } from '../locales.ts'
import type { useAlongside } from '../state/alongside.ts'
import { firstInputOf, type ComparisonPanes, type FirstInput } from '../state/conversation/comparison.ts'
import { labModeName, questionPolicyName, type LabStore } from '../state/lab.ts'
import type { LibraryDraftResource, LibraryStore } from '../state/library.ts'
import { useLab } from './consultation.tsx'
import { fetchSubmission, confirmSubmission } from './use-message-resources.ts'
import css from './first-comparison.module.css'

type Options = {
  t: (key:AthenaKey)=>string
  library: Pick<LibraryStore,'messageResourcesBatch'>
  prepare: ReturnType<typeof useAlongside>['prepareComparison']
}
type Scope = Options & { store:LabStore; mode:AthenaLabMode; input:FirstInput; questions:AthenaQuestionPolicy|undefined }

/** This only prepares text and versioned references. No access to send or select a model. */
export function ComparisonDraft(props: Options & ComparisonPanes & { blank:boolean }) {
  const lab=useLab()
  const setting=lab?.state.value
  const panel=useId()
  if (!props.blank || !lab || !setting?.compare || lab.state.error || lab.state.saving) return null
  const input=firstInputOf(props)
  if (!input || lab.store.requiredMode(input.target)!==undefined) return null
  const questions=setting.compareQuestions?.effective
  return <Preview key={JSON.stringify([input.source,input.digest,input.target,input.prompt.id,input.prompt.requestId,input.count,setting.compareMode,questions])}
    id={panel} t={props.t} mode={setting.compareMode} questions={questions}
    input={input} prepare={props.prepare} library={props.library} store={lab.store}/>
}

function Preview({id,...scope}:Scope & {id:string}) {
  const {t,input,mode,questions}=scope
  const [open,setOpen]=useState(false)
  const [refresh,checkAgain]=useState(0)
  return <section className={css.pair}>
    <button type="button" className={css.prepare} aria-expanded={open} aria-controls={id} onClick={()=>setOpen(!open)}>
      <strong>{t('pair.prepare')}</strong>
      <span>{t('pair.left')} · {labModeName(t,input.group)}{input.questions && ' · '+questionPolicyName(t,input.questions)}</span>
      <span>{t('pair.right')} · {labModeName(t,mode)}{questions && ' · '+questionPolicyName(t,questions)}</span>
      <span>{t('lab.files')} {input.count}</span>
      {questions && input.questions===questions && <span data-warn="true">{t('pair.samePolicy')}</span>}
    </button>
    <div id={id} hidden={!open}>
      {open && <Contents key={refresh} {...scope} retry={()=>checkAgain(n=>n+1)}/>}
    </div>
  </section>
}

function Contents({input,library,...props}:Scope & {retry:()=>void}) {
  const {prompt,count,source}=input
  const [original]=useState(()=>prompt)
  const [files,resolve]=useState<readonly LibraryDraftResource[] | null | undefined>(count ? undefined : [])
  useEffect(()=>{
    if (!count) return
    let active=true
    void fetchSubmission(library,source,original).then(list=>{
      if (active) resolve(list?.length===count ? list : null)
    })
    return ()=>{active=false}
  },[library,source,count,original])
  if (files===undefined) return <p role="status">{props.t('pair.checkFiles')}</p>
  if (!files || original.text!==prompt.text) return <p role="alert">{props.t('pair.sourceChanged')}{' '}
    <button type="button" className={css.recheck} onClick={props.retry}>{props.t('action.retry')}</button></p>
  return <Confirm {...props} library={library} input={input} files={files}/>
}

function Confirm({t,input,mode,questions,library,store,prepare,files,retry}:Scope & {
  files:readonly LibraryDraftResource[]; retry:()=>void
}) {
  const {source,target,prompt}=input
  const [status,update]=useState<'ready'|'checking'|'missing'|'changed'>('ready')
  const attempt=useRef(0)
  useLayoutEffect(()=>()=>{attempt.current++},[prompt.text,source,library,store])
  async function fill() {
    if (status!=='ready') return
    const token=++attempt.current
    update('checking')
    const refs=files.length ? await confirmSubmission(library,source,prompt,files) : []
    if (token!==attempt.current) return
    if (!refs) { update('missing'); return }
    const protect=()=>{
      const setting=store.getSnapshot().value
      return setting?.compareMode===mode && setting.compareQuestions?.effective===questions && store.protectDraft(target)
    }
    if (!prepare(target,{text:prompt.text,files:refs},protect)) update('changed')
  }

  return <>
    <p>{t('pair.prepareHint')}</p>
    <div className={css.sample} role="region" aria-label={t('pair.prepareSource')} tabIndex={0}>
      <p>{prompt.text}</p>
      {files.map(file=><div key={file.ref.fileId}>
        {file.fileName} · v{file.versionNumber} · {t(isPassage(file.ref)?'composer.excerpt':'composer.whole')}
      </div>)}
    </div>
    {status==='missing' || status==='changed' ? <p role="alert">
      {t(status==='missing'?'pair.sourceChanged':'pair.cannotFill')}{' '}
      <button type="button" className={css.recheck} onClick={retry}>{t('action.retry')}</button>
    </p> : <button type="button" className={css.fill} disabled={status==='checking'} onClick={()=>void fill()}>
      {t(status==='checking'?'pair.checkFiles':'pair.fill')}
    </button>}
  </>
}
