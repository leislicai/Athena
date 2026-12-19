import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { isPassage } from '../../contracts/resource-reference.ts'
import type { AthenaKey } from '../locales.ts'
import type { LibraryStore } from '../state/library.ts'
import type { ConversationMessage, ConversationState } from '../state/shared-conversation.ts'
import { submittedLink } from '../state/conversation/submitted-source.ts'
import { useMessageResources } from './use-message-resources.ts'
import { SourceReview, type ReplySource } from './reply-source.tsx'
import css from './reply-copy.module.css'

type Inputs = {
  t: (key: AthenaKey) => string
  message: ConversationMessage
  state: Pick<ConversationState, 'sessionId' | 'messages' | 'submittedSource'>
  library: Pick<LibraryStore, 'messageResourcesBatch'>
  messageResources?: ReturnType<typeof useMessageResources>
}

type ReferenceProps = Inputs & {
  show: (item:Omit<ReplySource,'initial'>, trigger:HTMLButtonElement) => void
  prior?: ConversationMessage | undefined
  historical?: boolean
}

/** Recheck the exact human submission, including when editing an older reply. */
function References({ t, library, message, state, show, prior, historical }: ReferenceProps) {
  const [expanded, setExpanded] = useState(false)
  const group = useId()
  const messages = useMemo(() => [message], [message])
  const source = { sessionId: state.sessionId, messages }
  const links = useMessageResources(library, source)
  const session = state.sessionId
  if (!session) return null
  const submitted = links[message.id]
  if (prior && submitted?.length === 0)
    return <References t={t} library={library} state={state} message={prior} show={show} historical />
  const valid = submitted?.filter(link=>submittedLink(session,message,link))
  if (!valid?.length) return null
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

/** Visible links are only a hint. Never take text or attachments directly from them. */
function precedingSubmission({state, messageResources}: Inputs, inputs: ConversationMessage[]) {
  const users = inputs.filter(row=>row.role==='user')
  const current = users[0]
  if (!state.sessionId || users.length !== 1 || !current?.requestId || current.turnSeq === undefined) return
  const at = state.messages.indexOf(current)
  if (at <= 0) return
  const prior = state.messages.slice(0,at).findLast(row=>row.role==='user')
  if (!prior?.requestId || prior.requestId === current.requestId || prior.turnSeq === undefined ||
    prior.turnSeq >= current.turnSeq) return
  if (messageResources?.[prior.id]?.some(link=>link.targetKind==='message' &&
    link.targetId===state.sessionId+':'+prior.id && link.purpose==='conversation-message')) return prior
}

function earlierInputs({ state, message }: Inputs) {
  if (message.turnSeq === undefined) return []
  const index = state.messages.indexOf(message)
  if (index < 0) return []
  return state.messages.slice(0, index).filter(row => row.turnSeq === message.turnSeq &&
    (row.role === 'user' || (row.role === 'tool' && row.decision)))
}

async function copy(text: string) {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    return false
  }
}

/** Keep the editor and its clipboard state entirely separate from the chat composer. */
function CopyEditor(props: Inputs & { failed: boolean; dismiss: () => void }) {
  const { t, message, failed, dismiss } = props
  const [{inputs,prior}] = useState(() => {
    const inputs = earlierInputs(props)
    return { inputs, prior:precedingSubmission(props,inputs) }
  })
  const [original] = useState(message.text)
  const [draft, setDraft] = useState(original)
  const [selected, setSelected] = useState('')
  const [source, setSource] = useState<ReplySource>()
  const sourceTrigger = useRef<HTMLButtonElement | null>(null)
  const lookup = /[\r\n]/.test(selected.trim()) ? '' : selected.trim()
  const [confirm, setConfirm] = useState(false)
  const [status, setStatus] = useState<'idle' | 'busy' | 'copied' | 'failed'>(failed ? 'failed' : 'idle')
  const panel = useRef<HTMLDialogElement>(null)
  const input = useRef<HTMLTextAreaElement>(null)
  const resume = useRef<HTMLButtonElement>(null)
  const hint = useId()
  const title = useId()
  const changed = draft !== original
  const busy = status === 'busy'

  useLayoutEffect(() => {
    const node = panel.current!
    node.showModal()
    input.current?.focus()
    return () => node.close()
  }, [])
  useLayoutEffect(() => {
    if (confirm) resume.current?.focus()
    else if (status === 'failed') {
      input.current?.focus()
      input.current?.select()
    }
  }, [confirm, status])
  useLayoutEffect(() => {
    if (!source && sourceTrigger.current) {
      const trigger = sourceTrigger.current
      sourceTrigger.current = null
      if (trigger.isConnected) trigger.focus()
      else input.current?.focus()
    }
  }, [source])

  function requestClose() {
    if (confirm) {
      setConfirm(false)
      input.current?.focus()
    } else if (changed && status !== 'copied') setConfirm(true)
    else dismiss()
  }

  function change(value: string) {
    setSelected('')
    setConfirm(false)
    setStatus('idle')
    setDraft(value)
  }

  function selection() {
    const node = input.current
    if (!node) return ''
    return node.value.slice(node.selectionStart, node.selectionEnd)
  }

  async function write() {
    if (!draft.trim() || busy) return
    setStatus('busy')
    setStatus(await copy(draft) ? 'copied' : 'failed')
  }

  return createPortal(<dialog ref={panel} className={css.dialog} aria-labelledby={title} aria-describedby={hint}
    onKeyDown={event => {
      if (event.key !== 'Escape') return
      event.stopPropagation()
      if (source && !confirm && !event.nativeEvent.isComposing) {
        event.preventDefault()
        setSource(undefined)
      }
    }}
    onCancel={event => { event.preventDefault(); if (source && !confirm) setSource(undefined); else requestClose() }}>
    <header>
      <div><h2 id={title}>{t('reply.editCopy')}</h2><p id={hint}>{t('reply.copyHint')}</p></div>
      <button type="button" className={css.close} aria-label={t('reply.close')} onClick={requestClose}>×</button>
    </header>
    <div className={css.body}>
      {inputs.length > 0 && <aside data-reading={!!source}>
        {source && <SourceReview t={t} source={source} selection={lookup} back={()=>setSource(undefined)} />}
        <div hidden={!!source} className={css.context}>
          <h3>{t('reply.copyContext')}</h3>
          {inputs.map(row => row.role === 'user' ? <div key={row.id}>
            <p>{row.text}</p>
            {row.requestId && <References {...props} message={row} prior={prior} show={(item,trigger)=>{
              sourceTrigger.current = trigger
              setSource({...item,initial:lookup})
            }}/>}
          </div> : <div key={row.id}>
            <small>{row.decision?.question}</small><p>{row.decision?.answer}</p>
            {row.decision?.optionDescription && <>
              <small>{t('question.explanation')}</small><p>{row.decision.optionDescription}</p>
            </>}
          </div>)}
        </div>
      </aside>}
      <section>
        <textarea ref={input} aria-label={t('reply.copyText')} value={draft} readOnly={busy}
          onChange={event => change(event.currentTarget.value)}
          onSelect={() => {
            const span=selection()
            setSelected(span.trim() && span !== input.current?.value ? span : '')
          }} />
        <div className={css.actions}>
          <button type="button" disabled={!selected || busy} onClick={() => {
            const span = selection()
            if (span.trim()) change(span)
            input.current?.focus()
          }}>{t('reply.keepSelection')}</button>
          <button type="button" disabled={!changed || busy} onClick={() => {
            change(original)
            input.current?.focus()
          }}>{t('reply.restore')}</button>
        </div>
      </section>
    </div>
    <footer>{confirm ? <>
      <span role="alert">{t('reply.confirmDiscard')}</span>
      <button type="button" className={css.discard} onClick={dismiss}>{t('reply.discard')}</button>
      <button type="button" className={css.primary} ref={resume} onClick={requestClose}>{t('reply.keepEditing')}</button>
    </> : <>
      {status === 'failed' ? <span role="alert">{t('reply.manualCopy')}</span> :
        <span role="status">{status === 'copied' ? t('topics.copied') : ''}</span>}
      <button type="button" className={css.primary} disabled={!draft.trim() || busy}
        onClick={() => void write()}>{t('reply.copyAll')}</button>
    </>}</footer>
  </dialog>, document.body)
}

export function ReplyCopy(props: Inputs) {
  const { t, message } = props
  const [mode, setMode] = useState<'idle' | 'busy' | 'copied' | 'edit' | 'failed'>('idle')
  const original = useRef<HTMLButtonElement>(null)
  const edit = useRef<HTMLButtonElement>(null)
  const copied = mode === 'copied'
  const label = t(copied ? 'topics.copied' : 'topics.copy')
  useEffect(() => {
    if (!copied) return
    const timer = setTimeout(() => setMode('idle'), 2000)
    return () => clearTimeout(timer)
  }, [copied])
  return <>
    <button type="button" ref={original} aria-label={label} title={label} disabled={mode === 'busy'} onClick={async () => {
      setMode('busy')
      setMode(await copy(message.text) ? 'copied' : 'failed')
    }}><svg viewBox="0 0 20 20" aria-hidden="true">{copied ? <path d="m3 10 5 5 9-10"/> :
      <><rect x="7" y="7" width="10" height="10" rx="2"/><path d="M4 13H3V3h10v1"/></>}</svg></button>
    <button type="button" ref={edit} aria-label={t('reply.editCopy')} title={t('reply.editCopy')}
      aria-haspopup="dialog" disabled={mode === 'busy'} onClick={() => setMode('edit')}>
      <svg viewBox="0 0 20 20" aria-hidden="true">
        <path d="M9 4H4a1 1 0 0 0-1 1v11a1 1 0 0 0 1 1h11a1 1 0 0 0 1-1v-5M8 12l.6-3L15 2.6a1.7 1.7 0 0 1 2.4 2.4L11 11.4 8 12ZM14 4l2 2" />
      </svg>
    </button>
    {(mode === 'edit' || mode === 'failed') && <CopyEditor {...props} failed={mode === 'failed'} dismiss={() => {
      const trigger = mode === 'edit' ? edit : original
      setMode('idle')
      trigger.current?.focus()
    }} />}
  </>
}
