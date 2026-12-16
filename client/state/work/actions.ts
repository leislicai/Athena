import type { AthenaPlanReviseRequest, AthenaPlanValue as PlanValue } from '@athena/contracts'
import type { WorkStoreAccess } from '../work.ts'
import { type PlanRevisionStep } from './contracts.ts'

type Access = Pick<WorkStoreAccess, 'actionFailed' | 'disposed' | 'patch' | 'refresh' | 'remote' | 'run' | 'state'>

/**
 * Confirm a proposed plan.
 * @param plan - proposed plan.
 */
export async function approvePlan(ctx: Access, plan: PlanValue): Promise<void> {
  await ctx.run(async () => {
    const result = await ctx.remote.planApprove({ planId: plan.planId, expectedVersion: plan.version,
      ...(plan.inputSelectionRevision === undefined ? {} : { expectedInputRevision: plan.inputSelectionRevision }) })
    if (!result.ok) return ctx.actionFailed(result.error.code)
    await ctx.refresh()
    return true
  })
}

/**
 * Submit a revised proposed plan.
 * @param plan - current proposed plan.
 * @param steps - revised step list.
 * @param summary - optional new summary.
 */
export async function revisePlan(ctx: Access, plan: PlanValue, steps: readonly PlanRevisionStep[], summary?: string): Promise<void> {
  await ctx.run(async () => {
    const request: AthenaPlanReviseRequest = {
      planId: plan.planId,
      expectedVersion: plan.version,
      steps,
      ...(plan.projectScope === undefined ? {} : { projectScope: plan.projectScope }),
      ...summary === undefined || summary.trim() === '' ? {} : { summary: summary.trim() },
    }
    const result = await ctx.remote.planRevise(request)
    if (!result.ok) return ctx.actionFailed(result.error.code)
    await ctx.refresh()
    return true
  })
}

/**
 * Accept or send back a result of one execution.
 * @param taskId - owning task.
 * @param executionId - execution whose result is reviewed.
 * @param accepted - confirm or request changes.
 * @param note - change request text.
 */
export async function confirmResult(ctx: Access, taskId: string, executionId: string, accepted: boolean, note?: string): Promise<void> {
  if (ctx.state.busy || ctx.disposed) return
  const success = await ctx.run(async () => {
    const result = await ctx.remote.taskConfirmResult({
      taskId,
      executionId,
      accepted,
      ...note === undefined || note.trim() === '' ? {} : { note: note.trim() },
    })
    if (!result.ok) return ctx.actionFailed(result.error.code)
    await ctx.refresh()
    return true
  })
  if (!success && accepted) ctx.patch({ error: 'review' })
}

/**
 * End a task explicitly.
 * @param taskId - task to end.
 * @param reason - optional note.
 */
export async function cancelTask(ctx: Access, taskId: string, reason?: string): Promise<void> {
  await ctx.run(async () => {
    const result = await ctx.remote.taskCancel({
      taskId,
      ...reason === undefined || reason.trim() === '' ? {} : { reason: reason.trim() },
    })
    if (!result.ok) return ctx.actionFailed(result.error.code)
    await ctx.refresh()
    return true
  })
}

/** Pause the current execution for one task. */
export async function pauseTask(ctx: Access, taskId: string): Promise<void> {
  await ctx.run(async () => {
    const result = await ctx.remote.taskPause({ taskId })
    if (!result.ok) return ctx.actionFailed(result.error.code)
    await ctx.refresh()
    return true
  })
}

/** Resume paused, interrupted, or blocked work using the Host's task semantics. */
export async function resumeTask(ctx: Access, taskId: string): Promise<void> {
  await ctx.run(async () => {
    const result = await ctx.remote.taskResume({ taskId })
    if (!result.ok) return ctx.actionFailed(result.error.code)
    await ctx.refresh()
    return true
  })
}

/** Add a requirement once; the Host steers only when the task is running. */
export async function addRequirement(ctx: Access, taskId: string, text: string): Promise<boolean> {
  const trimmed = text.trim()
  if (trimmed === '') return false
  return ctx.run(async () => {
    const result = await ctx.remote.taskAddRequirement({ taskId, text: trimmed })
    if (!result.ok) return ctx.actionFailed(result.error.code)
    await ctx.refresh()
    return true
  })
}

/** Set pin state and refresh every list using that task. */
export async function setPinned(ctx: Access, taskId: string, pinned: boolean): Promise<void> {
  await ctx.run(async () => {
    const result = await ctx.remote.taskPin({ taskId, pinned })
    if (!result.ok) return ctx.actionFailed(result.error.code)
    await ctx.refresh()
    return true
  })
}
