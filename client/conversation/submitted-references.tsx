import { useEffect, useId, useState } from 'react'
import { isPassage } from '../../contracts/resource-reference.ts'
import type { AthenaKey } from '../locales.ts'
import type { LibraryStore } from '../state/library.ts'
import type { ConversationMessage, ConversationState } from '../state/shared-conversation.ts'
import { submittedLink } from '../state/conversation/submitted-source.ts'
import { submissionLinks } from './use-message-resources.ts'
import type { ReplySource } from './reply-source.tsx'
import css from './reply-copy.module.css'

type ReferenceProps = {
  t:(key:AthenaKey)=>string
  state:Pick<ConversationState,'sessionId'|'submittedSource'>
  library?:Partial<Pick<LibraryStore,'messageResourcesBatch'>> | undefined
  message:ConversationMessage
  show: (item:Omit<ReplySource,'initial'>, trigger:HTMLButtonElement) => void
  prior?: ConversationMessage | undefined
  historical?: boolean
}

/** Recheck the exact human submission, including when editing an older reply. */
export function References(props: ReferenceProps) {
  const {message,library,state:{sessionId}}=props
  if(!sessionId || !message.requestId || !library?.messageResourcesBatch) return null
  return <Checked key={JSON.stringify([sessionId,message.id,message.requestId])} {...props}
    session={sessionId} requestId={message.requestId} library={library}/>
}

function Checked({t,library,message,state,show,prior,historical,session,requestId}:ReferenceProps & {
  session:string; requestId:string; library:NonNullable<ReferenceProps['library']>
}){
  const {id}=message
  const [expanded,setExpanded]=useState(false)
  const group=useId()
  const [attempt,retry]=useState(0)
  const [submitted,resolve]=useState<Awaited<ReturnType<typeof submissionLinks>>|null>()
  useEffect(()=>{
    let active=true
    void submissionLinks(library,session,{id,requestId}).then(list=>{ if(active) resolve(list??null) })
    return ()=>{active=false}
  },[library,session,id,requestId,attempt])
  if(submitted===undefined) return <small role="status">{t('reply.checkingSources')}</small>
  if(submitted===null) return <p role="alert">{t('reply.linksUnavailable')}{' '}
    <button type="button" onClick={()=>{resolve(undefined);retry(n=>n+1)}}>{t('action.retry')}</button>
  </p>
  if (prior && submitted.length === 0)
    return <References t={t} library={library} state={state} message={prior} show={show} historical />
  const valid = submitted.filter(link=>submittedLink(session,message,link))
  if (!valid.length) return null
  const label = t(historical ? 'reply.readPrevious' : 'reply.readSource')
  const files = valid.map(link => (
    <div key={JSON.stringify([link.fileId,link.versionId])} className={css.file}>
      <strong>{link.fileName}</strong> <small>v{link.versionNumber} · {t(isPassage(link) ? 'composer.excerpt' : 'composer.whole')}</small>
      {!historical && link.excerpt && <p>{link.excerpt}</p>}
      <button type="button" aria-label={label+' · '+link.fileName} onClick={event=>show({
        fileName: link.fileName, versionNumber: link.versionNumber, passage: isPassage(link),
        text: link.excerpt ?? state.submittedSource?.(message, link), historical: !!historical,
      },event.currentTarget)}>{label} ›</button>
    </div>
  ))
  if (!historical) return <>{files}</>
  return <div className={css.previous}>
    <button type="button" aria-expanded={expanded} aria-controls={group} onClick={()=>setExpanded(!expanded)}>
      {t('reply.previousContext')}<span aria-hidden>{expanded ? '⌃' : '⌄'}</span>
    </button>
    <div id={group} hidden={!expanded}>
      {expanded && <>
        <small>{t('reply.previousOnly')}</small>
        <p>{message.text}</p>
        {files}
      </>}
    </div>
  </div>
}
