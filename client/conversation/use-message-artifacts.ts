import { useEffect, useMemo } from 'react'
import { brandString } from '@athena/platform/brand'
import type { SessionId } from '@athena/platform/session/types'
import type { ConversationMessage } from '../state/shared-conversation.ts'
import type { WorkStore } from '../state/work.ts'

/** Streaming and panel renders can recreate arrays without changing the committed rows. */
export function useMessageArtifacts(
  records: Pick<WorkStore, 'loadMessageArtifacts'> | undefined,
  sessionId: string | null,
  messages: readonly ConversationMessage[],
  revision: number,
) {
  const ids = useMemo(() => messages.flatMap(row => {
    if (row.role !== 'assistant' || row.summaryFiles !== undefined) return []
    const seq = Number(row.id)
    return Number.isSafeInteger(seq) && seq >= 0 && String(seq) === row.id ? [seq] : []
  }).join(','), [messages])
  useEffect(() => {
    if (!records || !sessionId || !ids) return
    void records.loadMessageArtifacts({ sessionId: brandString<SessionId>(sessionId), messageSeqs: ids.split(',').map(Number) })
  }, [records, sessionId, ids, revision])
}
