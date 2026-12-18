import type {
  AthenaArtifactValue,
  AthenaGoalAnalysis,
  AthenaGoalOverview,
  AthenaResourceLinkValue,
  AthenaGoalAcceptSuggestionRequest,
  AthenaGoalConfirmAchievedRequest,
  AthenaGoalDeleteRequest,
  AthenaGoalCreateRequest,
  AthenaGoalLinkTaskRequest,
  AthenaGoalSuggestionGenerationValue,
  AthenaGoalSuggestionValue,
  AthenaGoalUpdateRequest,
  AthenaGoalValue,
  AthenaTaskSummary,
} from '@athena/contracts'
import type { AthenaKey } from '../locales.ts'
/** Host-backed inputs and actions for the goals page. */
export interface GoalsPageProps {
  readonly analysis?: AthenaGoalAnalysis | undefined
  readonly acceptedFiles?: readonly AthenaArtifactValue[]
  readonly materials?: readonly AthenaResourceLinkValue[]
  readonly onChooseMaterials?: (goalId: string) => void
  readonly onOpenMaterial?: (fileId: string, versionId: string) => void
  readonly onRemoveMaterial?: (linkId: string) => void
  readonly t: (key: AthenaKey) => string
  readonly goals: readonly AthenaGoalValue[] | null
  readonly selectedGoalId: string | null
  readonly overview?: AthenaGoalOverview | undefined
  readonly linkedTasks: readonly AthenaTaskSummary[]
  readonly linkedTaskCursor?: string
  readonly taskChoices: readonly AthenaTaskSummary[]
  readonly taskChoicesCursor?: string
  readonly suggestions: readonly AthenaGoalSuggestionValue[]
  readonly generations: readonly AthenaGoalSuggestionGenerationValue[]
  readonly loading: boolean
  readonly busy: boolean
  readonly error: boolean
  readonly onSelectGoal: (goalId: string) => void
  readonly onCreateGoal: (request: AthenaGoalCreateRequest) => void
  readonly onUpdateGoal: (request: AthenaGoalUpdateRequest) => void
  readonly onDeleteGoal: (request: AthenaGoalDeleteRequest) => Promise<boolean>
  readonly onUnlinkTask: (request: AthenaGoalLinkTaskRequest) => Promise<boolean>
  readonly onLinkTask: (request: AthenaGoalLinkTaskRequest) => void
  readonly onLoadMoreLinkedTasks: () => void
  readonly onLoadMoreTaskChoices: () => void
  readonly onSuggest: (goalId: string) => void
  readonly onAccept: (request: AthenaGoalAcceptSuggestionRequest) => void
  readonly onConfirmAchieved: (request: AthenaGoalConfirmAchievedRequest) => void
  readonly onOpenTask: (taskId: string) => void
  readonly onStartDraft: (taskId: string, draft: string) => void
  readonly onRetry: () => void
}


export type GoalContent = GoalsPageProps & { goal: AthenaGoalValue }
export type GoalOverlay = 'details' | 'analysis' | 'link' | 'edit' | { suggestionId: string }
