/** New side chats own a DSH session. Keep the original local views accessible. */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { ConversationState, SharedConversation } from './shared-conversation.ts'
import type { LibraryStore, LibraryState } from './library.ts'
import type { AssistantChoice } from './assistants.ts'

type Topic = { id: string; requests: string[] }
export type Draft = {
  text: string
  files: LibraryState['draftResources']
  /** Only set while an unsent companion has no Host session. Never persisted. */
  local?: { number: number; assistant: AssistantChoice | null }
}

function readTopics(key: string): Topic[] {
  try {
    const data: unknown = JSON.parse(localStorage.getItem(key) ?? '[]')
    return Array.isArray(data) ? data.filter((item: unknown): item is Topic =>
      item !== null && typeof item === 'object' && 'id' in item && typeof item.id === 'string'
      && 'requests' in item && Array.isArray(item.requests) && item.requests.every(id => typeof id === 'string')) : []
  } catch { return [] }
}

function lastTopic(key: string, rows: Topic[]): string | null {
  try {
    const id = localStorage.getItem(key + '.selected')
    return id?.startsWith('side:') || rows.some(row => row.id === id) ? id : null
  } catch { return null }
}

function topicMessages(rows: ConversationState['messages'], requests: readonly string[]) {
  const ids = new Set(requests)
  const turns = new Set(rows.flatMap(row =>
    row.role === 'user' && row.requestId !== undefined && ids.has(row.requestId) && row.turnSeq !== undefined ? [row.turnSeq] : []))
  return rows.filter(row => row.role === 'user'
    ? row.requestId !== undefined && ids.has(row.requestId)
    : !row.supplemental && row.turnSeq !== undefined && turns.has(row.turnSeq))
}

/** Project a topic without rewriting history or borrowing an unrelated stream. */
export function topicState(state: ConversationState, requests: readonly string[],
  messages: ConversationState['messages'] = topicMessages(state.messages, requests)): ConversationState {
  const running = state.running && state.activeTurnSeq !== undefined && messages.some(row =>
    row.role === 'user' && row.turnSeq === state.activeTurnSeq)
  return { ...state, messages, running, activeTurnSeq: running ? state.activeTurnSeq : undefined,
    deepSeekThinking: running ? state.deepSeekThinking : undefined,
    streaming: running ? state.streaming : [], thinking: running && !!state.thinking, approvalIssue: running ? state.approvalIssue : undefined }
}

/** Drafts and reading positions are window-local. Names follow the original prompt. */
export function useTopics(state: ConversationState, conversation: SharedConversation, library: LibraryStore) {
  const key = 'athena.topics.' + (state.mainSessionId ?? state.sessionId ?? '')
  const [topics, setTopics] = useState<Topic[]>(() => readTopics(key))
  const [selected, select] = useState<string | null>(() => lastTopic(key, topics))
  const active = useRef(selected)
  const ownerKey = useRef(key)
  const drafts = useRef(new Map<string | null, Draft>())
  const positions = useRef(new Map<string | null, number>())
  useEffect(() => {
    const saved = readTopics(key)
    setTopics(saved)
    const last = lastTopic(key, saved)
    const firstBinding = ownerKey.current === 'athena.topics.'
    const replaced = ownerKey.current !== key && !firstBinding
    ownerKey.current = key
    drafts.current.clear()
    positions.current.clear()
    if (firstBinding && active.current !== last) {
      // The user can type before the host tells us which topic to restore.
      drafts.current.set(active.current, { text: conversation.getSnapshot().draft, files: library.getSnapshot().draftResources })
    }
    if (replaced || active.current !== last) {
      library.switchDraft([])
      conversation.setDraft('')
    }
    active.current = last
    select(last)
    if (last?.startsWith('side:')) conversation.selectSideChat(last.slice(5))
  }, [key, conversation, library])
  const choose = useCallback((id: string | null) => {
    const previous = active.current
    if (previous === id) return true
    if (conversation.getSnapshot().sending) return false
    // A second navigation may run before React commits the first one.
    active.current = id
    drafts.current.set(previous, { text: conversation.getSnapshot().draft, files: library.getSnapshot().draftResources })
    const saved = drafts.current.get(id)
    // Full chat owns the session from now on. Its ordinary draft remains shared.
    if (saved?.local) drafts.current.set(id, { text:saved.text, files:saved.files })
    library.switchDraft(saved?.files ?? [])
    conversation.setDraft(saved?.text ?? '')
    select(id)
    if (id?.startsWith('side:') || previous?.startsWith('side:')) conversation.selectSideChat(id?.startsWith('side:') ? id.slice(5) : null)
    try {
      if (id === null) localStorage.removeItem(key + '.selected')
      else localStorage.setItem(key + '.selected', id)
    } catch { /* Unavailable storage only affects future visits. */ }
    return true
  }, [conversation, key, library])
  const attach = useCallback((id: string, requestId: string) => {
    if (id.startsWith('side:')) return
    setTopics(previous => {
      const existing = previous.find(topic => topic.id === id)
      const requests = [...new Set([...(existing?.requests ?? []), requestId])]
      const next = [{ id, requests }, ...previous.filter(topic => topic.id !== id)]
      try { localStorage.setItem(key, JSON.stringify(next)) } catch { /* In-memory views remain usable. */ }
      return next
    })
  }, [key, conversation])
  const titles = useMemo(() => {
    const prompts = new Map(state.messages.filter(row => row.role === 'user').map(row => [row.requestId, row.text]))
    return topics.flatMap(topic => {
      const prompt = topic.requests.map(id => prompts.get(id)).find(text => text?.trim())
      return prompt === undefined ? [] : [{ id: topic.id, title: [...prompt.trim().replace(/\s+/g, ' ')].slice(0, 32).join('') }]
    })
  }, [state.messages, topics])
  const topic = topics.find(row => row.id === selected)
  // Delta frames change the live text, not the durable message list. Keep its
  // identity stable so a token never triggers a second artifact lookup.
  const entire = selected === null || selected.startsWith('side:')
  const messages = useMemo(() => entire ? state.messages : topicMessages(state.messages, topic?.requests ?? []),
    [entire, state.messages, topic])
  const projected = entire ? state : topicState(state, topic?.requests ?? [], messages)
  return { selected, choose, attach, titles, projected, drafts: drafts.current, positions: positions.current, requests: topic?.requests }
}
