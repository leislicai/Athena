/** A second DSH conversation, with independent attachments and stream. */
import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import type { SharedConversation } from './shared-conversation.ts'
import { useConversationView } from './conversation/use-view.ts'
import type { WorkStore } from './work.ts'
import type { Draft } from './topics.ts'
import type { AssistantChoice } from './assistants.ts'

export interface ConversationPane {
  readonly chat: SharedConversation
  readonly records: WorkStore
}

/** Local companions stay separate from hosted side chats and legacy main-session topics. */
export function useAlongside({ chat, records }: ConversationPane, drafts: Map<string | null, Draft>) {
  const state = useConversationView(chat)
  const { index } = useSyncExternalStore(records.subscribe, records.getSnapshot)
  const [id, setId] = useState<string | null>()
  const active = useRef<string | null>()
  const epoch = useRef(0)
  const [files, updateFiles] = useState<Draft['files']>([])
  const [assistant, selectAssistant] = useState<AssistantChoice | null>(null)
  const selected = useRef<AssistantChoice | null>(null)
  const nextNumber = useRef(1)
  const [focusTick,focusComposer] = useState(1)
  const positions = useRef(new Map<string | null, number>())
  const generation = epoch.current

  useEffect(() => {
    if (!id || !state.sessionId || id !== 'side:' + state.sideChatId) return
    const saved = drafts.get(id)
    if (saved?.local) drafts.set(id, { text:saved.text, files:saved.files })
  }, [drafts, id, state.sessionId, state.sideChatId])

  function localDrafts() {
    return Array.from(drafts).flatMap(([key, draft]) =>
      key?.startsWith('side:') && draft.local && (key !== id || !state.sessionId)
        ? [{ id:key, number:draft.local.number, files:draft.files.length }] : [])
      .sort((a,b) => a.number-b.number)
  }

  function choose(next: string | null, newDraft = false) {
    const previous = chat.getSnapshot()
    if (previous.sending) return
    active.current = next
    epoch.current++
    const saved = drafts.get(next)
    setId(next)
    selected.current = newDraft ? saved?.local?.assistant ?? null : null
    selectAssistant(selected.current)
    updateFiles(saved?.files ?? [])
    chat.setDraft(saved?.text ?? '')
    // Full chat may have opened this same ID while the companion was hidden.
    if (next && !newDraft && previous.phase === 'draft' && next === 'side:' + previous.sideChatId) void chat.open()
    else chat.useSession(next?.slice(5) ?? null, newDraft)
  }

  function remember(key: string | null, text: string, entries: Draft['files']) {
    const current = chat.getSnapshot()
    if (key && current.phase === 'draft' && !current.sessionId && key === 'side:' + current.sideChatId) {
      if (!text && !entries.length) { drafts.delete(key); return }
      const number = drafts.get(key)?.local?.number ?? nextNumber.current++
      drafts.set(key, { text, files:entries, local:{ number, assistant:selected.current } })
    } else drafts.set(key, { text, files:entries })
  }

  function setAssistant(choice: AssistantChoice | null, submitted?: AssistantChoice) {
    if (id === undefined || id !== active.current || generation !== epoch.current ||
      (submitted && selected.current !== submitted)) return
    selected.current = choice
    selectAssistant(choice)
    const saved = drafts.get(id)
    if (saved?.local) remember(id, saved.text, saved.files)
  }

  function setFiles(value: Draft['files']) {
    if (id === undefined || id !== active.current || generation !== epoch.current) return
    remember(id, chat.getSnapshot().draft, value)
    updateFiles(value)
  }

  function getFiles(): Draft['files'] {
    return id === undefined ? [] : drafts.get(id)?.files ?? []
  }

  /** Capture the destination before the reader waits for the immutable version. */
  function quoteTarget(fileId: string) {
    const generation = epoch.current
    const initial = getFiles().find(file => file.ref.fileId === fileId)
    return (item: Draft['files'][number]): false | void => {
      if (id === undefined || active.current !== id || generation !== epoch.current || item.ref.fileId !== fileId) return false
      const current = getFiles()
      if (current.find(file => file.ref.fileId === fileId) !== initial) return false
      setFiles([...current.filter(file => file.ref.fileId !== fileId), item])
    }
  }

  function setText(text: string) {
    if (id === undefined || id !== active.current || generation !== epoch.current) return
    remember(id, text, getFiles())
    chat.setDraft(text)
  }

  /** Only a locally created blank side chat may receive the two fields together. */
  function prepareComparison(side:string, value:Draft, protect:()=>boolean) {
    const current=chat.getSnapshot()
    if (generation!==epoch.current || !id || id!=='side:'+side || active.current!==id ||
      current.sideChatId!==side || current.phase!=='draft' || current.sessionId!==null ||
      current.sending || current.running || current.messages.length || current.draft!=='' ||
      getFiles().length || !value.text.trim() || !protect()) return false
    remember(id,value.text,value.files)
    updateFiles(value.files)
    chat.setDraft(value.text)
    focusComposer(n=>n+1)
    return true
  }

  return { id, choose, files, getFiles, setFiles, quoteTarget, setText, prepareComparison, localDrafts, focusTick, assistant, setAssistant, positions: positions.current,
    state, index, chat, records }
}
