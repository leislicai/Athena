/** Business wording for persisted Athena activity types. */

import type { AthenaActivityItem } from '@athena/contracts'
import type { AthenaKey } from '../locales.ts'

/** Activity type → localized heading. */
const TYPE_KEYS: Readonly<Record<AthenaActivityItem['type'], AthenaKey>> = {
  'task.started': 'activity.type.taskStarted',
  'plan.proposed': 'activity.type.planProposed',
  'plan.revised': 'activity.type.planRevised',
  'plan.approved': 'activity.type.planApproved',
  'execution.started': 'activity.type.executionStarted',
  'execution.reported': 'activity.type.executionReported',
  'execution.paused': 'activity.type.executionPaused',
  'execution.resumed': 'activity.type.executionResumed',
  'execution.interrupted': 'activity.type.executionInterrupted',
  'step.updated': 'activity.type.stepUpdated',
  'requirement.met': 'activity.type.requirementMet',
  'task.awaiting_confirm': 'activity.type.awaitingConfirm',
  'task.confirmed': 'activity.type.taskConfirmed',
  'task.changes_requested': 'activity.type.changesRequested',
  'task.cancelled': 'activity.type.taskCancelled',
  'task.pinned': 'activity.type.taskPinned',
  'task.unpinned': 'activity.type.taskUnpinned',
  'requirement.added': 'activity.type.requirementAdded',
  'goal.created': 'activity.type.goalCreated',
  'goal.updated': 'activity.type.goalUpdated',
  'goal.task_linked': 'activity.type.goalTaskLinked',
  'goal.task_unlinked': 'activity.type.goalTaskUnlinked',
  'goal.deleted': 'activity.type.goalDeleted',
  'goal.achieved': 'activity.type.goalAchieved',
  'goal.suggestion_generation.started': 'activity.type.goalSuggestionStarted',
  'goal.suggestion_generation.ready': 'activity.type.goalSuggestionReady',
  'goal.suggestion_generation.failed': 'activity.type.goalSuggestionFailed',
  'goal.suggestion.accepted': 'activity.type.goalSuggestionAccepted',
}

/** @param type - persisted business activity type. @returns locale key. */
export function activityTypeLabelKey(type: AthenaActivityItem['type']): AthenaKey {
  return TYPE_KEYS[type] ?? 'activity.type.unknown'
}
