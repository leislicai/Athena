import { useMemo, useRef, useState, useSyncExternalStore } from 'react'
import type { AthenaPlanValue as PlanValue, AthenaTaskDetail as TaskDetail, AthenaResourceLinkValue } from '@athena/contracts'
import { type LibraryDraftResource, type LibraryStore } from '../state/library.ts'
import { cardsOf } from '../state/work-cards.ts'
import { type ResourcePickerScope, type ResourcePickerSelection } from './resource-picker.tsx'
import { reactionsForChat, type ConversationPageProps } from './page-types.tsx'

type Inputs = { companion: ConversationPageProps['companion'] }
  & Pick<ConversationPageProps, 'state' | 'work' | 'goals' | 'library' | 'conversation' | 'memory'>

/** use chat state. */
export function useChatState({ state, work, companion, goals, library, conversation, memory }: Inputs) {
  const tail = state.streaming.at(-1)
  const workspace = useSyncExternalStore(work.subscribe, work.getSnapshot, work.getSnapshot)
  const records = companion?.records ?? work
  const scoped = useSyncExternalStore(records.subscribe, records.getSnapshot, records.getSnapshot)
  const workState = companion ? { ...workspace, index: scoped.index, messageArtifacts: scoped.messageArtifacts } : workspace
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
  const [plans, setPlans] = useState<ReadonlyMap<string, PlanValue>>(new Map())
  const [details, setDetails] = useState<ReadonlyMap<string, TaskDetail>>(new Map())
  const [editing, setEditing] = useState<PlanValue | null>(null)
  const [pickerOpen, setPickerOpen] = useState(false)
  const [pickerScope, setPickerScope] = useState<ResourcePickerScope>('folders')
  const [pickerRelationId, setPickerRelationId] = useState<string | undefined>()
  const [pickerLinks, setPickerLinks] = useState<readonly AthenaResourceLinkValue[]>([])
  const [pickerLinksCursor, setPickerLinksCursor] = useState<string | undefined>()
  const [pickerSelection, setPickerSelection] = useState<readonly ResourcePickerSelection[]>([])
  const [messageResources, setMessageResources] = useState<Readonly<Record<string, readonly AthenaResourceLinkValue[]>>>({})
  const messageResourcesRequest = useRef(0)
  const handledDraftQuoteRevision = useRef(libraryState.draftQuoteRevision)

  const preview = useMemo(() => library.previewVersion?.bind(library), [library])
  const [copied, setCopied] = useState<string>()
  const [reactionMenu, setReactionMenu] = useState<string>()
  const [reactions, setReactions] = useState<Record<string, string>>(() => {
    try {
      const value: unknown = JSON.parse(localStorage.getItem('athena.reactions.' + state.sessionId) ?? '{}')
      return value && typeof value === 'object' && !Array.isArray(value)
        ? Object.fromEntries(Object.entries(value).filter(([, mark]) => reactionsForChat.includes(String(mark)))) : {}
    } catch { return {} }
  })
  return {
    workState, messageResourcesRequest, setMessageResources, records, tail, handledDraftQuoteRevision,
    libraryState, setPickerOpen, cards, setPlans, setDetails, details, pickerScope, goalState,
    pickerLinks, setPickerScope, setPickerRelationId, setPickerLinks, setPickerLinksCursor,
    setPickerSelection, draftFiles, setDraftFiles, pickerRelationId, pickerLinksCursor, setDraft,
    messageResources, plans, openFile, preview, reactionMenu, reactions, copied, setCopied,
    setReactionMenu, setReactions, actions, setEditing, memoryState, pickerOpen, pickerSelection,
    editing
  }
}
