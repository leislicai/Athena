/** Composer: send a prompt and cancel the running turn. */

import { useCallback, useEffect, useRef, useState } from 'react'
import type { AthenaKey } from '../locales.ts'
import type { AthenaResourceRef } from '@athena/contracts'
import type { ConversationState, SharedConversation } from '../state/shared-conversation.ts'
import type { AssistantChoice } from '../state/assistants.ts'
import type { AthenaAssistantSummary } from '@athena/contracts'
import css from './conversation.module.css'

/** Display-only information for a selected file version card. */
export interface ComposerResourceView {
  readonly fileId: string
  readonly versionId: string
  readonly fileName: string
  readonly versionNumber: number
  readonly excerpt?: string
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
  readonly onDraftChange?: (text: string) => void
  /** Prevent submitting to a different work while the shared conversation is busy. */
  readonly sendBlocked?: boolean
  readonly selectedResources?: readonly ComposerResourceView[]
  readonly resources?: readonly AthenaResourceRef[]
  readonly onAddResources?: () => void
  readonly onRemoveResource?: (fileId: string) => void
  readonly onClearResources?: () => void
  readonly runningResourceNote?: string
  readonly assistantChoice: AssistantChoice | null
  readonly assistants: readonly AthenaAssistantSummary[]
  readonly onAssistantChoice: (choice: AssistantChoice | null) => void
}

const iconPaths = {
  plus: 'M5 12h14M12 5v14',
  attach: 'M9 13.5 14.5 8a2 2 0 0 1 2.8 2.8l-7 7a3.5 3.5 0 0 1-5-5l8-8a5 5 0 0 1 7 7l-8 8',
  chevron: 'm6 9 6 6 6-6',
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
  clearAssistant()
  if (!sent) return false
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
export function Composer({ t, conversation, state, focusTick, compact = false, draft = state.draft, onDraftChange, sendBlocked = false, selectedResources = [], resources = [], onAddResources, onRemoveResource, onClearResources = () => undefined, runningResourceNote = '', assistantChoice, assistants, onAssistantChoice }: ComposerProps) {
  const input = useRef<HTMLTextAreaElement | null>(null)
  const [toolsOpen, setToolsOpen] = useState(false)
  const toolButton = useRef<HTMLButtonElement>(null)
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
  const ready = state.phase === 'subscribed'
  const canSend = ready && !listening && !state.sending && !sendBlocked && draft.trim() !== ''
  const availableAssistants = assistants.filter(item => item.state === 'active')
  const selectedAssistant = availableAssistants.find(item => item.assistantId === assistantChoice?.assistantId)

  useEffect(() => {
    if (focusTick > 0) input.current?.focus()
  }, [focusTick])

  const updateDraft = useCallback((text: string) => {
    if (onDraftChange === undefined) conversation.setDraft(text)
    else onDraftChange(text)
  }, [conversation, onDraftChange])

  const send = useCallback(() => {
    if (!canSend) return
    void sendComposerDraft({ send: (...args) => conversation.send(...args), setDraft: updateDraft },
      draft.trim(), resources, onClearResources, selectedAssistant === undefined ? undefined : {
        assistantId: selectedAssistant.assistantId, versionId: selectedAssistant.headVersionId,
      }, () => onAssistantChoice(null))
  }, [selectedAssistant, canSend, conversation, draft, onAssistantChoice, onClearResources, resources, updateDraft])

  return (
    <div className={css.composer} data-compact={compact}>
      {selectedResources.length === 0 ? null : (
        <div className={css.resourceDrafts}>
          {selectedResources.map(resource => (
            <div key={`${resource.fileId}:${resource.versionId}`} className={css.resourceDraft}>
              <ComposerIcon name="file" />
              <span><strong title={resource.fileName}>{resource.fileName}</strong><small>{t('library.version')} {resource.versionNumber}</small></span>
              <button type="button" aria-label={`${t('library.pickerRemove')}: ${resource.fileName}`} title={t('library.pickerRemove')} onClick={() => onRemoveResource?.(resource.fileId)}>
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
        onChange={event => updateDraft(event.target.value)}
        onKeyDown={(event) => {
          // Enter during IME composition belongs to the candidate list, not to sending.
          if (event.nativeEvent.isComposing || Reflect.get(event.nativeEvent, 'keyCode') === 229) return
          if (event.key === 'Enter' && !event.shiftKey) {
            event.preventDefault()
            send()
          }
        }}
      />
      {state.running && selectedResources.length > 0 && runningResourceNote !== '' ? <p className={css.resourceNext}>{runningResourceNote}</p> : null}
      {voiceError ? <small role="alert">{t('topics.voiceError')}</small> : null}
      <div className={css.composerFoot}>
        <div className={css.toolSlot} onBlur={event => {
          if (!event.currentTarget.contains(event.relatedTarget)) setToolsOpen(false)
        }} onKeyDown={event => {
          if (event.key === 'Escape' && toolsOpen) {
            event.preventDefault()
            setToolsOpen(false)
            toolButton.current?.focus()
          }
        }}>
          {!compact && <button ref={toolButton} type="button" className={css.plus}
            title={t('chat.attach')} aria-label={t('chat.attach')} aria-expanded={toolsOpen}
            onClick={() => setToolsOpen(value => !value)}><ComposerIcon name="plus" /></button>}
          <div className={css.composerTools} data-open={toolsOpen} data-selected={!!selectedAssistant}>
          {onAddResources === undefined ? null : (
            <button type="button" className={css.composerTool} aria-label={t('composer.addResources')} title={t('composer.addResources')} disabled={!ready || state.sending} onClick={() => { setToolsOpen(false); onAddResources() }}>
              <ComposerIcon name="attach" /><span className={css.attachLabel}>{t('composer.addResources')}</span>
            </button>
          )}
          <div className={css.assistantControl} data-default={selectedAssistant === undefined} title={t('assistant.forNextPrompt')}>
            <select
              className={css.assistantChoice}
              aria-label={t('assistant.forNextPrompt')}
              value={selectedAssistant?.assistantId ?? ''}
              disabled={!ready || state.sending}
              onChange={(event) => {
                const selected = availableAssistants.find(item => item.assistantId === event.target.value)
                setToolsOpen(false)
                onAssistantChoice(selected === undefined ? null : { assistantId: selected.assistantId, versionId: selected.headVersionId })
              }}
            >
              <option value="">{t('composer.defaultAssistant')}</option>
              {(['personal', 'default'] as const).map(origin => {
                const group = availableAssistants.filter(item => (item.origin ?? 'personal') === origin)
                return group.length === 0 ? null : (
                  <optgroup key={origin} label={t(origin === 'personal' ? 'composer.personalAssistants' : 'composer.builtInAssistants')}>
                    {group.map(item => <option key={item.assistantId} value={item.assistantId}>{item.name}</option>)}
                  </optgroup>
                )
              })}
            </select>
            <ComposerIcon name="chevron" />
          </div>
        </div>
        </div>
        <div className={css.composerSubmit}>
          {state.running ? (
            <button type="button" className={css.stop} aria-label={t('composer.stop')} title={t('composer.stop')} onClick={() => { void conversation.stop() }}>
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
  )
}
