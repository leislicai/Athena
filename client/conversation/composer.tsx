/** Composer: send a prompt and cancel the running turn. */

import { QuestionPanel, usePendingQuestion } from './question-panel.tsx'
import { isPassage } from '../../contracts/resource-reference.ts'
import { assistantName } from '../state/assistants/presentation.ts'
import { useCallback, useEffect, useId, useRef, useState } from 'react'
import type { AthenaKey } from '../locales.ts'
import type { AthenaResourceRef } from '@athena/contracts'
import type { ConversationState, SharedConversation } from '../state/shared-conversation.ts'
import type { AssistantChoice } from '../state/assistants.ts'
import type { AthenaAssistantSummary } from '@athena/contracts'
import { useWorkAssistant } from './work-assistant.tsx'
import { useMentions } from './use-mentions.ts'
import { useChatFiles } from './use-chat-files.ts'
import type { LibraryDraftResource, LibraryStore } from '../state/library.ts'
import css from './conversation.module.css'

/** Display-only information for a selected file version card. */
export interface ComposerResourceView extends Pick<AthenaResourceRef,'excerpt'|'location'|'blockIds'> {
  readonly fileId: string
  readonly versionId: string
  readonly fileName: string
  readonly versionNumber: number
}

/** Composer inputs. */
export interface ComposerProps {
  readonly t: (key: AthenaKey) => string
  readonly conversation: Pick<SharedConversation, 'send' | 'stop' | 'setDraft'>
  readonly state: ConversationState
  /** Increment to request focus (new-work entry). */
  readonly focusTick: number
  /** Compact spacing for the floating shortcut panel. */
  readonly compact?: boolean
  /** A work-specific draft can override the workspace conversation draft. */
  readonly draft?: string
  /** An accepted submission clears its text only if this value is still current. */
  readonly onDraftChange?: (text: string, submitted?: string) => void
  /** Prevent submitting to a different work while the shared conversation is busy. */
  readonly sendBlocked?: boolean
  /** Filtered views may share the session without owning the pending turn. */
  readonly questionOwner?: boolean
  readonly selectedResources?: readonly ComposerResourceView[]
  /** Original versions and passages verified against this chat's last submitted message. */
  readonly previousResources?: readonly LibraryDraftResource[]
  readonly resources?: readonly AthenaResourceRef[]
  readonly library?: Pick<LibraryStore,'catalog'|'importChatFile'> & Partial<Pick<LibraryStore,'messageResourcesBatch'>>
  readonly onAttach?: (resource:LibraryDraftResource) => void
  readonly onAddResources?: () => void
  readonly onRemoveResource?: (fileId: string) => void
  readonly onClearResources?: () => void
  readonly runningResourceNote?: string
  readonly assistantTaskId?: string | null
  readonly assistantChoice: AssistantChoice | null
  readonly assistants: readonly AthenaAssistantSummary[]
  readonly onAssistantChoice: (choice: AssistantChoice | null, submitted?: AssistantChoice) => void
}

const iconPaths = {
  plus: 'M5 12h14M12 5v14',
  attach: 'M9 13.5 14.5 8a2 2 0 0 1 2.8 2.8l-7 7a3.5 3.5 0 0 1-5-5l8-8a5 5 0 0 1 7 7l-8 8',
  library: 'M4 4v16m4-16v16m4-16v16m3-15 5 14',
  star: 'M12 2Q13 11 22 12Q13 13 12 22Q11 13 2 12Q11 11 12 2Z',
  next: 'm9 6 6 6-6 6',
  send: 'M12 19V5m-6 6 6-6 6 6',
  stop: 'M8 8h8v8H8z',
  close: 'm7 7 10 10M17 7 7 17',
  mic: 'M9 6a3 3 0 0 1 6 0v5a3 3 0 0 1-6 0zM5 10v1a7 7 0 0 0 14 0v-1M12 18v3',
  file: 'M7 3h7l4 4v14H7zm7 0v5h4M10 12h5m-5 4h5',
} as const

function ComposerIcon({ name }: { readonly name: keyof typeof iconPaths }) {
  return (
    <svg className={css.composerIcon} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"
      strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={iconPaths[name]} />
    </svg>
  )
}

/** Send once, clearing user drafts only after the Host accepts the message. */
export async function sendComposerDraft(
  conversation: Pick<SharedConversation, 'send' | 'setDraft'>,
  text: string,
  resources: readonly AthenaResourceRef[],
  clearResources: () => void,
  assistant?: AssistantChoice,
  clearAssistant: () => void = () => undefined,
): Promise<boolean> {
  const sent = await conversation.send(text, resources, assistant)
  if (!sent) return false
  clearAssistant()
  conversation.setDraft('')
  clearResources()
  return true
}

interface LocalDictation {
  lang: string
  processLocally: boolean
  start(): void
  abort(): void
  stop(): void
  onend: (() => void) | null
  onerror: (() => void) | null
  onresult: ((event: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null
}
type SpeechAPI = { new(): LocalDictation; available?: (options: { langs: string[]; processLocally: true }) => Promise<string> }

/** Conversation input surface with the owning view’s draft and send controls. */
export function Composer(props: ComposerProps) {
  const question=usePendingQuestion(props.questionOwner === false ? null : props.state.sessionId)
  if(question)return <QuestionPanel key={question.token} item={question} t={props.t}
    state={props.state} library={props.library} stop={()=>props.conversation.stop(question.session)} />
  return <MessageComposer {...props}/>
}

function MessageComposer(props: ComposerProps) {
  const { t, conversation, state, focusTick, compact = false, draft = state.draft, onDraftChange, sendBlocked = false, selectedResources = [], resources = [], onAddResources, onRemoveResource, onClearResources = () => undefined, runningResourceNote = '', assistantChoice, assistants, onAssistantChoice } = props
  const input = useRef<HTMLTextAreaElement | null>(null)
  const files = useChatFiles(props)
  const fixed = useWorkAssistant(props.assistantTaskId ?? null)
  const workAssistant = assistants.find(a=>a.assistantId===fixed.assistantId)
  const toolButton = useRef<HTMLButtonElement>(null)
  const firstPrevious = useRef<HTMLButtonElement>(null)
  const previousTrigger = useRef<HTMLButtonElement | null>(null)
  const fileMenuId = useId()
  useEffect(() => {
    if (!files.open || !previousTrigger.current) return
    const target = firstPrevious.current ?? toolButton.current
    target?.focus()
  }, [files.open])
  const [dictation, setDictation] = useState<LocalDictation>()
  const [listening, setListening] = useState(false)
  const [voiceError, setVoiceError] = useState(false)
  const lang = t('topics.search') === '搜索' ? 'zh-CN' : 'en-US'
  useEffect(() => {
    const speech = (window as Window & { SpeechRecognition?: SpeechAPI }).SpeechRecognition
    if (!speech?.available || !('processLocally' in speech.prototype)) return
    let active = true
    let instance: LocalDictation | undefined
    // Never download a language pack, record, or fall back to cloud dictation implicitly.
    void speech.available({ langs: [lang], processLocally: true }).then(status => {
      if (!active || status !== 'available') return
      instance = new speech()
      instance.lang = lang
      instance.processLocally = true
      setDictation(instance)
    }).catch(() => undefined)
    return () => {
      active = false
      if (instance) {
        instance.onend = instance.onresult = instance.onerror = null
        instance.abort()
      }
    }
  }, [lang])
  const ready = state.phase === 'subscribed' || state.phase === 'draft'
  const availableAssistants = assistants.filter(item => item.state === 'active')
  const selectedAssistant = availableAssistants.find(item => item.assistantId === assistantChoice?.assistantId)

  useEffect(() => {
    if (focusTick > 0) input.current?.focus()
  }, [focusTick])

  // Identical text can be typed again while the previous submission is pending.
  const editNumber = useRef(0)
  const updateDraft = useCallback((text: string, submitted?: string) => {
    editNumber.current++
    if (onDraftChange === undefined) conversation.setDraft(text)
    else onDraftChange(text, submitted)
  }, [conversation, onDraftChange])

  const mention = useMentions(input, props, updateDraft, () => files.show(false))
  const canSend = ready && !files.busy && !mention.open && !listening && !state.sending && !sendBlocked &&
    draft.trim() !== '' && (!assistantChoice || (!!selectedAssistant && !state.running))

  const send = useCallback(() => {
    if (!canSend) return
    const sendingEdit = editNumber.current
    const selection = selectedAssistant && {
      assistantId: selectedAssistant.assistantId, versionId: selectedAssistant.headVersionId,
    }
    void sendComposerDraft({
      send: (...args) => conversation.send(...args),
      setDraft: () => {
        if (sendingEdit === editNumber.current) updateDraft('', draft)
      },
    }, draft.trim(), resources, onClearResources, selection, () => {
      if (assistantChoice) onAssistantChoice(null, assistantChoice)
    })
  }, [selectedAssistant, canSend, conversation, draft, assistantChoice, onAssistantChoice, onClearResources, resources, updateDraft])

  const originals = props.previousResources ?? []
  const previous = props.onAttach && !compact && state.phase==='subscribed' && !sendBlocked && !state.running && !state.sending && !files.busy
    ? originals.filter(item => !resources.some(r=>r.fileId===item.ref.fileId)) : []
  // The recent picker follows the current pointer. It must not present a
  // different version or a whole file under the same name as a prior passage.
  const recent = files.recent.filter(item=>!originals.some(prev=>prev.ref.fileId===item.ref.fileId))
  const describe = (version:number, ref:Parameters<typeof isPassage>[0]) =>
    `v${version} · ${t(isPassage(ref) ? 'composer.excerpt' : 'composer.whole')}`
  const addFile = (item:LibraryDraftResource) => {
    if (state.sending || files.busy || resources.some(ref=>ref.fileId===item.ref.fileId)) return
    props.onAttach?.(item)
    files.show(false)
    input.current?.focus()
  }
  const single = previous.length===1 ? previous[0] : undefined
  return (<>
    {previous.length>0 && !resources.length && !mention.open && <div className={css.reuseBar}>
      <button type="button" title={single ? t('composer.reuseHint') : undefined}
        {...single ? {} : {'aria-expanded':files.open,'aria-controls':fileMenuId}}
        onClick={event=>{
          if (single) { addFile(single); return }
          previousTrigger.current=event.currentTarget
          files.show(true)
        }}>
        <ComposerIcon name={single?'plus':'attach'}/>
        {single ? <>{t('composer.reuse')} <span>{single.fileName}</span>
          <small>{describe(single.versionNumber,single.ref)}</small></>
          : <><span>{t('composer.choosePrevious').replace('{n}',String(previous.length))}</span><ComposerIcon name="next"/></>}
      </button>
    </div>}
    <div className={css.composer} data-compact={compact}>
      {!assistantChoice && !fixed.assistantId && selectedResources.length === 0 ? null : (
        <div className={css.resourceDrafts}>
          {!assistantChoice && fixed.assistantId && <div className={css.assistantTag}>
            <ComposerIcon name="star"/>
            <span>{workAssistant ? assistantName(workAssistant, t) : t('assistant.state.disabled')}</span>
            <small>{t('composer.forWork')}</small>
            <button type="button" disabled={state.sending} aria-label={t('composer.resetWork')} title={t('composer.resetWork')}
              onClick={fixed.reset}><ComposerIcon name="close"/></button>
          </div>}
          {assistantChoice && <div className={css.assistantTag}>
            <ComposerIcon name="star" />
            <span>{selectedAssistant ? assistantName(selectedAssistant, t) : t('composer.missingAssistant')}</span>
            {selectedAssistant && <small>{t('composer.once')}</small>}
            <button type="button" aria-label={t('composer.removeAssistant')} disabled={state.sending}
              onClick={()=>{onAssistantChoice(null); input.current?.focus()}}><ComposerIcon name="close"/></button>
          </div>}
          {selectedResources.map(resource => (
            <div key={`${resource.fileId}:${resource.versionId}`} className={css.resourceDraft}>
              <ComposerIcon name="file" />
              <span><strong title={resource.fileName}>{resource.fileName}</strong>
                <small title={resource.excerpt}>{describe(resource.versionNumber,resource)}</small></span>
              <button type="button" disabled={state.sending} aria-label={`${t('library.pickerRemove')}: ${resource.fileName}`} title={t('library.pickerRemove')} onClick={() => onRemoveResource?.(resource.fileId)}>
                <ComposerIcon name="close" />
              </button>
            </div>
          ))}
        </div>
      )}
      <textarea
        ref={input}
        className={css.textarea}
        rows={1}
        value={draft}
        placeholder={t(compact ? 'composer.placeholder' : 'chat.message')}
        aria-label={t('composer.placeholder')}
        aria-autocomplete="list"
        aria-controls={mention.open ? mention.listId : undefined}
        aria-activedescendant={mention.options.length ? mention.listId+'-'+mention.index : undefined}
        onBlur={mention.close}
        onClick={mention.close}
        onCompositionStart={()=>{mention.composing.current=true;mention.close()}}
        onCompositionEnd={e=>{mention.composing.current=false;mention.track(e.currentTarget)}}
        onChange={event => {updateDraft(event.target.value);mention.track(event.target)}}
        onKeyDown={(event) => {
          // Enter during IME composition belongs to the candidate list, not to sending.
          if (event.nativeEvent.isComposing || Reflect.get(event.nativeEvent, 'keyCode') === 229) return
          if (mention.composing.current || mention.key(event)) return
          if (event.key === 'Enter' && !event.shiftKey) {
            event.preventDefault()
            send()
          }
        }}
      />
      {state.running && selectedResources.length > 0 && runningResourceNote !== '' ? <p className={css.resourceNext}>{runningResourceNote}</p> : null}
      {voiceError ? <small role="alert">{t('topics.voiceError')}</small> : null}
      {files.error && <small role="alert">{t(files.error)}</small>}
      {files.busy && <small role="status">{t('composer.importing')}</small>}
      {assistantChoice && state.running && <small role="status">{t('composer.runningAssistant')}</small>}
      {mention.open && <div className={css.pickMenu} id={mention.listId} role="listbox" aria-label={t('composer.mention')}>
        <div className={css.pickTitle}>{t('composer.mention')}</div>
        {mention.options.length === 0 && <div className={css.pickTitle}>
          {t(state.running?'composer.runningAssistant':'composer.noAssistant')}</div>}
        {mention.options.map((item,i)=><button type="button" role="option" tabIndex={-1}
          key={item.assistantId} id={mention.listId+'-'+i} aria-selected={i===mention.index}
          onMouseDown={e=>e.preventDefault()} onClick={()=>mention.choose(i)}>
          <ComposerIcon name="star"/><span>{item.name}
          <small>{t(`assistant.category.${item.category}`)} · {t(item.origin==='default'?'composer.builtInAssistants':'composer.personalAssistants')}</small></span>
        </button>)}
      </div>}
      <div className={css.composerFoot}>
        <div className={css.toolSlot} onBlur={event => {
          if (!event.currentTarget.contains(event.relatedTarget)) files.show(false)
        }} onKeyDown={event => {
          if (event.key === 'Escape' && files.open) {
            event.preventDefault()
            event.stopPropagation()
            files.show(false)
            const origin = previousTrigger.current
            if (origin?.isConnected) origin.focus()
            else toolButton.current?.focus()
          }
        }}>
          <button ref={toolButton} type="button" className={css.plus}
            aria-label={t('chat.attach')} aria-expanded={files.open} aria-controls={fileMenuId} disabled={files.busy || state.sending || !ready}
            onClick={() => { previousTrigger.current=null; mention.close(); files.clearError(); files.show(!files.open) }}><ComposerIcon name="plus" /></button>
          <div className={css.pickMenu} id={fileMenuId} hidden={!files.open}>
            {props.onAttach && <button type="button" onClick={()=>void files.pick()}>
              <ComposerIcon name="attach"/><span>{t('composer.computer')}</span>
            </button>}
            {onAddResources && <button type="button" onClick={() => { files.show(false); onAddResources() }}>
              <ComposerIcon name="library"/><span>{t('composer.addResources')}</span><ComposerIcon name="next"/>
            </button>}
            {previous.length>0 && <div role="group" aria-label={t('composer.previous')}>
              <div className={css.recentTitle}>{t('composer.previous')}</div>
              {previous.map((item,i)=><button type="button" key={item.ref.fileId+':'+item.ref.versionId}
                ref={i===0 ? firstPrevious : undefined} title={item.ref.excerpt ?? item.fileName} onClick={()=>addFile(item)}>
                <ComposerIcon name="file"/><span>{item.fileName}<small>{describe(item.versionNumber,item.ref)}</small></span>
              </button>)}
            </div>}
            {recent.length>0 && <div className={css.recentTitle}>{t('composer.recent')}</div>}
            {recent.map(item=><button type="button" key={item.ref.fileId}
              disabled={state.sending || resources.some(r=>r.fileId===item.ref.fileId)}
              onClick={()=>addFile(item)}>
              <ComposerIcon name="file"/><span>{item.fileName}<small>{describe(item.versionNumber,item.ref)}</small></span>
            </button>)}
          </div>
        </div>
        <div className={css.composerSubmit}>
          {state.running ? (
            <button type="button" className={css.stop} aria-label={t('composer.stop')} title={t('composer.stop')} onClick={() => { if (state.sessionId) void conversation.stop(state.sessionId) }}>
              <ComposerIcon name="stop" />
            </button>
          ) : null}
          {!state.running && dictation && (listening || draft === '') ? (
            <button type="button" className={css.composerTool} aria-pressed={listening} aria-label={t(listening ? 'topics.stopListen' : 'topics.listen')}
              disabled={!ready || state.sending || sendBlocked} onClick={() => {
                if (listening) { dictation.stop(); return }
                setVoiceError(false)
                dictation.onend = () => setListening(false)
                dictation.onerror = () => { setListening(false); setVoiceError(true) }
                dictation.onresult = event => {
                  updateDraft((input.current?.value ?? '') + (event.results[0]?.[0]?.transcript ?? ''))
                  input.current?.focus()
                }
                try { dictation.start(); setListening(true) } catch { setVoiceError(true) }
              }}><ComposerIcon name={listening ? 'stop' : 'mic'} /></button>
          ) : null}
          <button type="button" className={css.send} hidden={draft.trim() === ''} aria-label={t('composer.send')} disabled={!canSend} onClick={send} title={ready ? t('composer.hint') : t('composer.waiting')}>
            <ComposerIcon name="send" />
          </button>
        </div>
      </div>
    </div>
  </>)
}
