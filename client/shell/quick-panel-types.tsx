import type {
  AthenaAssistantSummary, AthenaContextRequestSnapshotValue, AthenaPlanValue, AthenaTaskSummary,
  AthenaWorkConversationValue
} from '@athena/contracts'
import type { AssistantChoice } from '../state/assistants.ts'
import type { AthenaKey } from '../locales.ts'
import type { PendingApproval } from '../state/approval-queue.ts'
import type { LibraryStore, LibraryDraftResource } from '../state/library.ts'
import { statusLabelKey, workPresentation } from '../state/work-status.ts'
import type { ConversationState, SharedConversation } from '../state/shared-conversation.ts'
import type { PlanRevisionStep, QuickWorkDetail, WorkState, WorkStore } from '../state/work.ts'
import { type QuickActivity } from './chat-activity.tsx'
import css from './quick.module.css'


/** One unsent work prompt, kept apart from other work and the workspace composer. */
export interface QuickWorkDraft {
  readonly text: string
  readonly resources: readonly LibraryDraftResource[]
  readonly assistant: AssistantChoice | null
}

/** Starting values for a work with no unsent prompt. */
export const EMPTY_QUICK_DRAFT: QuickWorkDraft = { text: '', resources: [], assistant: null }

export const NEW_DRAFT = '@new-work'

export type Route = { kind: 'list' | 'new' } | { kind: 'detail' | 'chat'; task: AthenaTaskSummary }
export const NO_BINDINGS: AthenaWorkConversationValue['bindings'] = []

/** Quick panel inputs. */
export interface QuickPanelProps {
  readonly feed: QuickActivity
  readonly t: (key: AthenaKey) => string
  readonly state: ConversationState
  readonly conversation: Pick<SharedConversation, 'send' | 'stop' | 'setDraft' | 'open' | 'loadThrough' | 'getSnapshot' | 'subscribe'>
  readonly records?: Pick<WorkStore, 'loadMessageArtifacts'>
  readonly work: Pick<WorkState, 'today' | 'unreadResultSeq' | 'todayError' | 'error' | 'index' | 'focus' | 'artifactRevision' | 'busy'>
    & Partial<Pick<WorkState, 'recent' | 'messageArtifactsSessionId' | 'messageArtifacts'>>
  readonly pending: PendingApproval | undefined
  readonly assistants: readonly AthenaAssistantSummary[]
  readonly drafts: Readonly<Partial<Record<string, QuickWorkDraft>>>
  readonly onDraftChange: (taskId: string, patch: Partial<QuickWorkDraft> | ((current: QuickWorkDraft) => Partial<QuickWorkDraft>)) => void
  readonly library?: LibraryStore
  readonly onAddResources: (taskId: string) => void
  readonly onSupplement: (taskId: string) => Promise<boolean>
  readonly onResume: (taskId: string) => void
  readonly onReadPlan: (taskId: string, version: number) => Promise<AthenaPlanValue | undefined>
  readonly onApprove: (plan: AthenaPlanValue) => void
  readonly onRevise: (plan: AthenaPlanValue, steps: readonly PlanRevisionStep[], summary: string) => Promise<void>
  readonly onConfirmResult: (taskId: string, executionId: string, accepted: boolean, note?: string) => void
  readonly onReadReceipt: (requestId: string) => Promise<AthenaContextRequestSnapshotValue | null>
  readonly onReadDetail: (taskId: string) => Promise<QuickWorkDetail | undefined>
  readonly onEnterWork: (taskId: string) => Promise<boolean | AthenaTaskSummary>
  readonly onNewRequest?: (topic: string, requestId: string) => void
  readonly onReturnToQuestion?: (() => void) | undefined
  readonly onNewWork: () => Promise<boolean>
  readonly onRefresh: () => void
  readonly onOpenInWorkspace: (taskId: string, select?: boolean) => void
  readonly onOpenFile: (fileId: string, versionId: string, extractionId?: string) => void
}

export function Icon({ name }: { readonly name: 'back' | 'next' | 'work' | 'add' }) {
  const d = name === 'back' ? 'm14 6-6 6 6 6' : name === 'next' ? 'm9 6 6 6-6 6'
    : name === 'add' ? 'M12 5v14M5 12h14'
      : 'M8 7V5a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2M4 7h16v13H4zM4 12a18 18 0 0 0 16 0m-8 0v2'
  return <svg className={css.icon} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={d} /></svg>
}

export function WorkBadge({ task, t }: { readonly task: AthenaTaskSummary; readonly t: QuickPanelProps['t'] }) {
  return <span className={css.status} data-group={task.group}>{t(statusLabelKey(task.status))}</span>
}

export function nextAction(task: AthenaTaskSummary): 'plan' | 'result' | 'materials' | 'resume' | 'none' {
  if (task.status === 'plan_pending') return 'plan'
  if (task.status === 'awaiting_confirm') return 'result'
  if (task.group === 'needs_materials') return 'materials'
  if (task.status === 'paused' || task.status === 'interrupted') return 'resume'
  return 'none'
}

export function primaryLabel(row: AthenaTaskSummary): AthenaKey {
  return row.status === 'running' || row.status === 'planning' ? 'quick.enter' : workPresentation(row).action
}

export function WorkDetails({ detail, t, onOpenFile }: { readonly detail: QuickWorkDetail; readonly t: QuickPanelProps['t']; readonly onOpenFile: QuickPanelProps['onOpenFile'] }) {
  const { task, context, artifacts } = detail
  const reports = task.status === 'awaiting_confirm' ? [] : task.results.slice(-1).filter(result => result.accepted !== false)
  const goal = context?.effective.goal
  const summary = workPresentation(task).summary
  const library = [...new Map([...(context?.effective.libraryRefs ?? []), ...(context?.nextSelection?.fileRefs ?? [])]
    .map(ref => [`${ref.fileId}:${ref.versionId}`, ref])).values()]
  return (
    <>
      {task.status === 'awaiting_confirm' && reports.length === 0 && artifacts?.length === 0 ? null : <section className={css.detailCard}>
        <h3>{t('quick.outputs')}</h3>
        {reports.length === 0 && artifacts?.length === 0 ? <p className={css.secondary}>{t('work.drawer.noResult')}</p> : null}
        {reports.slice().reverse().map(result => <div className={css.result} key={result.executionId}>
          <p>{result.report.summary}</p>
          {result.report.outputs?.length ? <ul className={css.textList}>{result.report.outputs.map((output, index) => <li key={index}>{output}</li>)}</ul> : null}
        </div>)}
        {artifacts === null ? <p className={css.secondary}>{t('library.error')}</p> : <ul className={css.files}>{artifacts.map(file => (
          <li key={`${file.artifactId}:${file.versionId}`}><button type="button" onClick={() => onOpenFile(file.fileId, file.versionId)}>{file.name} · v{file.versionNumber}<Icon name="next" /></button></li>
        ))}</ul>}
      </section>}
      <details className={css.detailCard}>
        <summary>{t('quick.context')}</summary>
        {goal === undefined ? null : <p className={css.linkedGoal}>{t('quick.goal')} · {goal.title}</p>}
        <p>{task.objective}</p>
        {summary.trim() === '' || summary.trim() === task.objective.trim() ? null : <p className={css.secondary}>{summary}</p>}
        {task.requirements.length === 0 ? null : <ul className={css.textList}>{task.requirements.map(req => <li key={req.requirementId}>{req.text}</li>)}</ul>}
        {library.length === 0 ? null : <ul className={css.files}>{library.map(file => (
          <li key={`${file.fileId}:${file.versionId}`}><button type="button" onClick={() => onOpenFile(file.fileId, file.versionId, file.sourceExtractionId)}>{file.fileName}<Icon name="next" /></button></li>
        ))}</ul>}
      </details>
    </>
  )
}
