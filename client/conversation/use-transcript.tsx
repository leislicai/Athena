import { useEffect, useLayoutEffect, useMemo } from 'react'
import { brandString } from '@athena/platform/brand'
import type { SessionId } from '@athena/platform/session/types'
import { finalReplyIds, requestByTurn } from './turn-presentation.ts'
import { type ConversationPageProps } from './page-types.tsx'
import type { useTranscriptScroll } from './use-transcript-scroll.tsx'
import type { useChatState } from './use-chat-state.tsx'

type Inputs = Pick<ConversationPageProps, 'state' | 'library'>
  & Pick<ReturnType<typeof useTranscriptScroll>, 'scroll' | 'stick'>
  & Pick<ReturnType<typeof useChatState>, 'workState' | 'messageResourcesRequest' | 'setMessageResources' | 'records' | 'tail'>

/** use transcript. */
export function useTranscript({
  state, workState, messageResourcesRequest, setMessageResources, library, records, scroll, stick,
  tail
}: Inputs) {
  const firstTime = state.messages.find(message => message.role === 'user' || message.summaryFiles !== undefined)?.id
  const startedAt = !state.messages[0]?.scheduleNotice && firstTime && state.messageTimes?.get(firstTime)
  const quote = state.draft.match(/^(?:> [^\n]*\n)+\n/u)?.[0]
  const showWorking = state.running || state.sending
  const activeTurn = state.running ? state.activeTurnSeq : undefined
  const finalReplies = useMemo(() => finalReplyIds(state.messages, activeTurn), [state.messages, activeTurn])
  const finalTurns = useMemo(() => new Set(state.messages.flatMap(message => message.turnSeq !== undefined && finalReplies.has(message.id) ? [message.turnSeq] : [])), [state.messages, finalReplies])
  const shownOutputs = useMemo(() => new Set(Object.values(workState.messageArtifacts).flat().map(file => `${file.fileId}:${file.versionId}`)), [workState.messageArtifacts])
  // A tool settlement and its final reply may both point to the same version.
  const attachmentOwners = useMemo(() => {
    const owners = new Map<string, string>()
    for (const row of state.messages) {
      if (row.role !== 'assistant') continue
      for (const file of workState.messageArtifacts[row.id] ?? []) {
        owners.set([file.taskId, file.fileId, file.versionId].join(':'), row.id)
      }
    }
    return owners
  }, [state.messages, workState.messageArtifacts])
  const requestIds = useMemo(() => requestByTurn(state.messages), [state.messages])
  const indexedTurns = useMemo(() => new Map(workState.index?.bindings.flatMap(binding => binding.turnSeq === undefined ? [] : [[binding.turnSeq, binding] as const])), [workState.index])
  const currentWork = activeTurn === undefined ? undefined : indexedTurns.get(activeTurn)
  const hasTranscript = state.messages.length > 0 || state.streaming.length > 0 || showWorking
  const count = state.messages.length + Number(showWorking)

  useEffect(() => {
    const sessionId = state.sessionId
    const messageSeqs = state.messages.filter(message => message.role === 'user')
      .map(message => Number(message.id)).filter(seq => Number.isSafeInteger(seq) && seq > 0)
    const requestId = ++messageResourcesRequest.current
    if (sessionId === null || messageSeqs.length === 0) {
      setMessageResources({})
      return
    }
    let cancelled = false
    void library.messageResourcesBatch({ sessionId: brandString<SessionId>(sessionId), messageSeqs }).then((result) => {
      if (cancelled || requestId !== messageResourcesRequest.current || result === null) return
      setMessageResources(result)
    })
    return () => { cancelled = true }
  }, [library, state.messages, state.sessionId])
  useEffect(() => {
    const sessionId = state.sessionId
    const messageSeqs = state.messages.filter(message => message.role === 'assistant' && message.summaryFiles === undefined)
      .map(message => Number(message.id)).filter(seq => Number.isSafeInteger(seq) && seq > 0)
    if (sessionId === null || messageSeqs.length === 0) return
    void records.loadMessageArtifacts({ sessionId: brandString<SessionId>(sessionId), messageSeqs })
  }, [records, state.messages, state.sessionId, workState.artifactRevision])
  useEffect(() => {
    const element = scroll.current
    if (element !== null && stick.current) element.scrollTop = element.scrollHeight
  }, [count, tail?.text, state.messages.at(-1)?.id])
  // Version previews and receipts can change height after the last token arrives.
  useLayoutEffect(() => {
    const node = scroll.current
    const transcript = node?.firstElementChild
    if (!hasTranscript || !node || !transcript || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(() => {
      if (stick.current) node.scrollTop = node.scrollHeight
    })
    observer.observe(transcript)
    return () => observer.disconnect()
  }, [hasTranscript])
  return {
    attachmentOwners, finalReplies, requestIds, indexedTurns, finalTurns, shownOutputs, hasTranscript,
    quote, startedAt, showWorking, activeTurn, currentWork
  }
}
