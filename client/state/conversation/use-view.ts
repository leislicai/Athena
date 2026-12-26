import { useSyncExternalStore } from 'react'
import type { ConversationStore } from './contracts.ts'

/** Subscribe the workspace to structural changes. StreamingReply owns the growing Markdown. */
export function useConversationView(chat: ConversationStore) {
  const read = chat.getViewSnapshot ?? chat.getSnapshot
  return useSyncExternalStore(chat.subscribe, read, read)
}
