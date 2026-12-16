import { useState } from 'react'
import type { AthenaAssistantSummary } from '@athena/contracts'
import type { AthenaKey } from '../locales.ts'
import type { WorkStore } from '../state/work.ts'
import type { GoalStore } from '../state/goals.ts'
import { type LibraryDraftResource, type LibraryStore } from '../state/library.ts'
import type { MemoryStore } from '../state/memory.ts'
import type { AssistantChoice } from '../state/assistants.ts'
import type { AthenaMemoryRow } from '@athena/contracts'
import type { ConversationState, SharedConversation } from '../state/shared-conversation.ts'
import css from './conversation.module.css'


/** @param planId - plan identity. @param version - plan version. @returns map key. */
export function planKeyOf(planId: string, version: number): string {
  return `${planId}:v${String(version)}`
}

export const reactionsForChat = ['👍', '❤️', '👏', '😄', '🤔', '👎']

/** Conversation page inputs. */
export interface ConversationPageProps {
  readonly t: (key: AthenaKey) => string
  readonly state: ConversationState
  readonly conversation: SharedConversation
  readonly companion?: {
    records: WorkStore
    files: readonly LibraryDraftResource[]
    onRead: () => void
    setText: (text: string) => void
    setFiles: (files: readonly LibraryDraftResource[]) => void
  }
  readonly work: WorkStore
  readonly goals: GoalStore
  readonly library: LibraryStore
  readonly memory: MemoryStore
  readonly focusTick: number
  readonly topicId: string | null
  readonly positions: Map<string | null, number>
  readonly receiptButtons?: Map<string, HTMLButtonElement>
  readonly onRequest: (id: string, request: string) => void
  readonly topicWorkId: string | null
  readonly blocked: boolean
  readonly onRetry: () => void
  readonly onStartNewWorkFromArtifact: (fileId: string, versionId: string) => void
  readonly onContinueArtifactWork: (taskId: string, executionId: string) => void
  readonly assistantChoice: AssistantChoice | null
  readonly assistants: readonly AthenaAssistantSummary[]
  readonly onAssistantChoice: (choice: AssistantChoice | null) => void
}

export function MemoryProposalActions({ t, row, store }: { t: (key: AthenaKey) => string; row: AthenaMemoryRow; store: MemoryStore }) {
  const [editing, setEditing] = useState(false)
  const [content, setContent] = useState(row.content)
  const busy = store.getSnapshot().busyId !== null
  if (row.state !== 'pending') return null
  return <div className={css.memoryProposal}>
    <span className={css.memoryCategory}>{t(`memory.category.${row.category}`)}</span>
    {editing ? <textarea value={content} aria-label={t('memory.editContent')} onChange={event => setContent(event.target.value)} /> : <p>{row.content}</p>}
    <div className={css.memoryProposalActions}>
      {editing ? <>
        <button type="button" disabled={busy || content.trim() === ''} onClick={() => { void store.editAndConfirm(row, content.trim()).then((saved) => { if (saved) setEditing(false) }) }}>{t('memory.confirm')}</button>
        <button type="button" disabled={busy} onClick={() => setEditing(false)}>{t('memory.cancel')}</button>
      </> : <>
        <button type="button" disabled={busy} onClick={() => { void store.confirm(row) }}>{t('memory.confirm')}</button>
        <button type="button" disabled={busy} onClick={() => setEditing(true)}>{t('memory.editConfirm')}</button>
        <button type="button" disabled={busy} onClick={() => { void store.reject(row) }}>{t('memory.reject')}</button>
      </>}
    </div>
  </div>
}
