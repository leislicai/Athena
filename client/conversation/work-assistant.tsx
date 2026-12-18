import { createContext, useContext, useEffect, useSyncExternalStore } from 'react'
import type { AssistantStore } from '../state/assistants.ts'

export const WorkAssistantContext = createContext<AssistantStore | null>(null)
const inert = () => () => undefined

/** Read only the work being discussed in this pane. Never bind the next work from the drawer. */
export function useWorkAssistant(taskId: string | null) {
  const store = useContext(WorkAssistantContext)
  const snapshot = () => taskId ? store?.getSnapshot().taskSelections[taskId] : undefined
  const selection = useSyncExternalStore(store?.subscribe ?? inert, snapshot, snapshot)
  useEffect(() => {
    if (store && taskId && !selection) void store.loadTaskSelection(taskId)
  }, [store, taskId, selection])
  return {
    assistantId: selection?.assistantId,
    reset: () => { if (store && taskId) void store.setTaskSelection(taskId, null) },
  }
}
