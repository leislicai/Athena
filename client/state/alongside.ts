/** A second DSH conversation, with independent attachments and stream. */
import { useRef, useState, useSyncExternalStore } from 'react'
import type { SharedConversation } from './shared-conversation.ts'
import type { WorkStore } from './work.ts'
import type { Draft } from './topics.ts'
import type { AssistantChoice } from './assistants.ts'

export interface ConversationPane {
  readonly chat: SharedConversation
  readonly records: WorkStore
}

/** The selector uses host side-chat IDs only. Legacy topics share a main session. */
export function useAlongside({ chat, records }: ConversationPane, drafts: Map<string | null, Draft>) {
  const state = useSyncExternalStore(chat.subscribe, chat.getSnapshot)
  const { index } = useSyncExternalStore(records.subscribe, records.getSnapshot)
  const [id, setId] = useState<string | null>()
  const active = useRef<string | null>()
  const epoch = useRef(0)
  const [files, updateFiles] = useState<Draft['files']>([])
  const [assistant, setAssistant] = useState<AssistantChoice | null>(null)
  const [focusTick,focusComposer] = useState(1)
  const positions = useRef(new Map<string | null, number>())
  const generation = epoch.current

  function choose(next: string | null, newDraft = false) {
    if (chat.getSnapshot().sending) return
    active.current = next
    epoch.current++
    const saved = drafts.get(next)
    setId(next)
    setAssistant(null)
    updateFiles(saved?.files ?? [])
    chat.setDraft(saved?.text ?? '')
    chat.useSession(next?.slice(5) ?? null, newDraft)
  }

  function setFiles(value: Draft['files']) {
    if (id === undefined || id !== active.current) return
    drafts.set(id, { text: chat.getSnapshot().draft, files: value })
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
    if (id === undefined || id !== active.current) return
    drafts.set(id, { text, files: drafts.get(id)?.files ?? [] })
    chat.setDraft(text)
  }

  /** Only a locally created blank side chat may receive the two fields together. */
  function prepareComparison(side:string, value:Draft, protect:()=>boolean) {
    const current=chat.getSnapshot()
    if (generation!==epoch.current || !id || id!=='side:'+side || active.current!==id ||
      current.sideChatId!==side || current.phase!=='draft' || current.sessionId!==null ||
      current.sending || current.running || current.messages.length || current.draft!=='' ||
      getFiles().length || !value.text.trim() || !protect()) return false
    drafts.set(id,value)
    updateFiles(value.files)
    chat.setDraft(value.text)
    focusComposer(n=>n+1)
    return true
  }

  return { id, choose, files, getFiles, setFiles, quoteTarget, setText, prepareComparison, focusTick, assistant, setAssistant, positions: positions.current,
    state, index, chat, records }
}
