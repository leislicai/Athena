import type {
  AthenaPlanValue as PlanValue, AthenaAssistantSummary, AthenaAssistantOptionsValue,
  AthenaTaskAssistantSelectionValue, AthenaExecutionAssistantGetValue
} from '@athena/contracts'
import type { AthenaKey } from '../locales.ts'
import type { PlanRevisionStep, WorkState, WorkStore } from '../state/work.ts'
import { type LibraryStore } from '../state/library.ts'
import type { AssistantChoice } from '../state/assistants.ts'


/** Step state labels. */
export const STEP_KEYS: Readonly<Record<string, AthenaKey>> = {
  pending: 'work.step.pending',
  in_progress: 'work.step.in_progress',
  completed: 'work.step.completed',
  blocked: 'work.step.blocked',
}

/** Drawer inputs. */
export interface TaskDrawerProps {
  readonly t: (key: AthenaKey) => string
  readonly state: WorkState
  readonly work: WorkStore
  readonly library: LibraryStore
  readonly assistants: readonly AthenaAssistantSummary[]
  readonly assistantSelection: AthenaTaskAssistantSelectionValue | null
  readonly executionAssistants: Readonly<Record<string, AthenaExecutionAssistantGetValue>>
  readonly assistantProfiles: AthenaAssistantOptionsValue['toolProfiles']
  readonly assistantBusy: boolean
  readonly assistantError: 'load' | 'action' | null
  readonly onSetAssistantSelection: (taskId: string, choice: AssistantChoice) => void
  readonly onLoadExecutionAssistant: (executionId: string) => void
  readonly onRetryAssistantSelection: (taskId: string) => void
  readonly modal: boolean
  readonly onClose: () => void
  readonly onApprove: (plan: PlanValue) => void
  readonly onRevise: (plan: PlanValue, steps: readonly PlanRevisionStep[], summary: string) => void
  readonly onReadPlan: (taskId: string, version: number) => Promise<PlanValue | undefined>
  readonly onConfirmResult: (taskId: string, executionId: string, accepted: boolean, note?: string) => void
  readonly onCancel: (taskId: string) => void
  readonly onPause: (taskId: string) => void
  readonly onResume: (taskId: string) => void
  readonly onAddRequirement: (taskId: string, text: string) => Promise<boolean>
  readonly onLocate: (seq: number) => void
  readonly onStartDraft: (taskId: string, draft: string) => void
  readonly onReloadContext: (taskId: string, executionId?: string) => void
  readonly onSetMemorySelection: (mode: 'automatic' | 'custom', memoryIds: readonly string[], excludedMemoryIds: readonly string[]) => void
  readonly onSelectContextSnapshot: (snapshotId: string | null) => void
  readonly onOpenTask: (taskId: string) => void
  readonly onStartNewWorkFromArtifact: (fileId: string, versionId: string) => void
  readonly continueArtifact: { readonly taskId: string; readonly executionId: string; readonly actionId: number } | null
}
