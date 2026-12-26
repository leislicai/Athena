import { useMessageResources } from './use-message-resources.ts'
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import type { AthenaPlanValue as PlanValue, AthenaResourceLinkValue } from '@athena/contracts'
import { type LibraryDraftResource, type LibraryStore } from '../state/library.ts'
import { cardsOf, recordsForConversation } from '../state/work-cards.ts'
import { type ResourcePickerScope, type ResourcePickerSelection } from './resource-picker.tsx'
import { reactionsForChat, type ConversationPageProps } from './page-types.tsx'

type Inputs = { companion: ConversationPageProps['companion'] }
  & Pick<ConversationPageProps, 'state' | 'work' | 'goals' | 'library' | 'conversation' | 'memory'>

/** use chat state. */
export function useChatState({ state, work, companion, goals, library, conversation, memory }: Inputs) {
  const workspace = useSyncExternalStore(work.subscribe, work.getSnapshot, work.getSnapshot)
  const records = companion?.records ?? work
  const scoped = useSyncExternalStore(records.subscribe, records.getSnapshot, records.getSnapshot)
  const workState = useMemo(() => ({ ...workspace, ...recordsForConversation(scoped, state.sessionId) }),
    [workspace, scoped, state.sessionId])
  const goalState = useSyncExternalStore(goals.subscribe, goals.getSnapshot, goals.getSnapshot)
  const libraryState = useSyncExternalStore(library.subscribe, library.getSnapshot, library.getSnapshot)
  const setDraft = companion?.setText ?? ((text: string) => conversation.setDraft(text))
  const openFile = (...args: Parameters<LibraryStore['openFile']>) => {
    companion?.onRead()
    return library.openFile(...args)
  }
  const draftFiles = companion?.files ?? libraryState.draftResources
  const setDraftFiles = companion?.setFiles ?? ((files: readonly LibraryDraftResource[]) => library.setDraftResources(files))
  const memoryState = useSyncExternalStore(memory.subscribe, memory.getSnapshot, memory.getSnapshot)
  const cards = useMemo(() => cardsOf(workState.index), [workState.index])
  const actions = useMemo(() => {
    const grouped = new Map<string, NonNullable<NonNullable<typeof workState.index>['actions']>[number][]>()
    for (const action of workState.index?.actions ?? []) {
      const list = grouped.get(action.sourceRequestId)
      if (list === undefined) grouped.set(action.sourceRequestId, [action])
      else list.push(action)
    }
    return grouped
  }, [workState.index])
  const [editing, setEditing] = useState<PlanValue | null>(null)
  const [pickerOpen, setPickerOpen] = useState(false)
  const [pickerScope, setPickerScope] = useState<ResourcePickerScope>('folders')
  const [pickerRelationId, setPickerRelationId] = useState<string | undefined>()
  const [pickerLinks, setPickerLinks] = useState<readonly AthenaResourceLinkValue[]>([])
  const [pickerLinksCursor, setPickerLinksCursor] = useState<string | undefined>()
  const [pickerSelection, setPickerSelection] = useState<readonly ResourcePickerSelection[]>([])
  const messageResources = useMessageResources(library,state)
  // A reader quote is already in the draft. An older staging selection must not overwrite it.
  const handledDraftQuoteRevision = useRef(libraryState.draftQuoteRevision)
  useEffect(() => {
    if (handledDraftQuoteRevision.current === libraryState.draftQuoteRevision) return
    handledDraftQuoteRevision.current = libraryState.draftQuoteRevision
    setPickerOpen(false)
  }, [libraryState.draftQuoteRevision])

  const preview = useMemo(() => library.previewVersion?.bind(library), [library])
  const [reactionMenu, setReactionMenu] = useState<string>()
  const [reactions, setReactions] = useState<Record<string, string>>(() => {
    try {
      const value: unknown = JSON.parse(localStorage.getItem('athena.reactions.' + state.sessionId) ?? '{}')
      return value && typeof value === 'object' && !Array.isArray(value)
        ? Object.fromEntries(Object.entries(value).filter(([, mark]) => reactionsForChat.includes(String(mark)))) : {}
    } catch { return {} }
  })
  return {
    workState, records,
    libraryState, setPickerOpen, cards, pickerScope, goalState,
    pickerLinks, setPickerScope, setPickerRelationId, setPickerLinks, setPickerLinksCursor,
    setPickerSelection, draftFiles, setDraftFiles, pickerRelationId, pickerLinksCursor, setDraft,
    messageResources, openFile, preview, reactionMenu, reactions,
    setReactionMenu, setReactions, actions, setEditing, memoryState, pickerOpen, pickerSelection,
    editing
  }
}
