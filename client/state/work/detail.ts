import type { AthenaPlanValue as PlanValue, AthenaTaskDetail as TaskDetail, AthenaTaskWorkspaceActionRequest } from '@athena/contracts'
import type { WorkStoreAccess } from '../work.ts'
import { readRemote } from '../read-remote.ts'
import { type QuickWorkDetail } from './contracts.ts'

type Access = Pick<WorkStoreAccess, 'actionFailed' | 'artifactRequestId' | 'closeDrawer' | 'contextRequestId' | 'detailRequestId' | 'disposed' | 'drawerId' | 'loadProjectExecution' | 'loadTaskArtifacts' | 'loadWorkspace' | 'patch' | 'readDetail' | 'remote' | 'run' | 'selectionId' | 'state' | 'workspaceRequestId'>

/**
 * Open one task in the drawer and make it the discussion work.
 * @param taskId - task to inspect.
 * @param select - whether opening the drawer also switches the discussion.
 */
export async function openTask(ctx: Access, taskId: string, select = true): Promise<void> {
  const drawer = ++ctx.drawerId
  const selection = select ? ++ctx.selectionId : ctx.selectionId
  ctx.contextRequestId += 1
  ctx.detailRequestId += 1
  ctx.workspaceRequestId += 1
  ctx.artifactRequestId += 1
  ctx.patch({ drawerTaskId: taskId, detail: null, workspace: null, workspaceLoading: false, artifacts: [], artifactCursor: undefined,
    artifactsLoading: false, contextLoading: false, artifactVersionsById: {}, contextPreview: null, memorySelection: null, executionContext: null,
    contextError: false, error: null })
  await ctx.run(async () => {
    const selected = select ? await ctx.remote.taskSelect({ taskId }) : undefined
    if (ctx.disposed || drawer !== ctx.drawerId) return true
    if (selected?.ok === false) return false
    if (selected?.ok && selection === ctx.selectionId) ctx.patch({ focus: selected.value.focus })
    const requestId = ++ctx.detailRequestId
    const detail = await readRemote(() => ctx.remote.taskGet({ taskId }))
    if (ctx.disposed || drawer !== ctx.drawerId || requestId !== ctx.detailRequestId) return true
    if (!detail.ok || detail.value.taskId !== taskId) {
      ctx.patch({ error: 'load' })
      return true
    }
    ctx.patch({ detail: detail.value })
    await Promise.all([
      ctx.loadWorkspace(taskId), ctx.loadTaskArtifacts(taskId),
      ...detail.value.executions.map(item => ctx.loadProjectExecution(item.executionId)),
    ])
    return true
  })
}

/** Read project scope, actual diffs and command results for one execution. */
export async function loadProjectExecution(ctx: Access, executionId: string): Promise<void> {
  const result = await readRemote(() => ctx.remote.executionProjectGet({ executionId }))
  if (!result.ok || ctx.disposed) return
  ctx.patch({ projectExecutions: { ...ctx.state.projectExecutions, [executionId]: result.value.projectExecution ?? null } })
}

/** Set or clear the current discussion without opening the drawer. */
export async function selectDiscussionTask(ctx: Access, taskId: string | null): Promise<boolean> {
  const selection = ++ctx.selectionId
  const ok = await ctx.run(async () => {
    const selected = await ctx.remote.taskSelect({ taskId })
    if (ctx.disposed || selection !== ctx.selectionId) return true
    if (!selected.ok) return ctx.actionFailed(selected.error.code)
    ctx.closeDrawer()
    ctx.patch({ focus: selected.value.focus })
    return true
  })
  // Superseded selections should neither show a failure nor allow the caller to start a draft.
  return ok && !ctx.disposed && selection === ctx.selectionId
}

/** Close the drawer without changing the discussion pointer. */
export function closeDrawer(ctx: Access): void {
  ctx.drawerId += 1
  ctx.contextRequestId += 1
  ctx.detailRequestId += 1
  ctx.workspaceRequestId += 1
  ctx.artifactRequestId += 1
  ctx.patch({ drawerTaskId: null, detail: null, workspace: null, workspaceLoading: false, artifacts: [], artifactCursor: undefined,
    artifactsLoading: false, contextLoading: false, contextPreview: null, memorySelection: null, executionContext: null, selectedContextSnapshotId: null })
}

/** Read the persisted per-task workspace projection. */
export async function loadWorkspace(ctx: Access, taskId = ctx.state.drawerTaskId): Promise<void> {
  if (taskId === null) return
  const requestId = ++ctx.workspaceRequestId
  ctx.patch({ workspaceLoading: true })
  const result = await readRemote(() => ctx.remote.taskWorkspaceGet({ taskId }))
  if (requestId !== ctx.workspaceRequestId || ctx.state.drawerTaskId !== taskId || ctx.disposed) return
  if (!result.ok || result.value.taskId !== taskId) {
    console.warn('[athena-client] taskWorkspaceGet rejected', result.ok ? 'task-mismatch' : result.error.code)
    ctx.patch({ workspace: null, workspaceLoading: false, error: 'load' })
    return
  }
  ctx.patch({ workspace: result.value, workspaceLoading: false })
}

/** Open or reveal the task directory through the Host validated action. */
export async function workspaceAction(ctx: Access, taskId: string, action: AthenaTaskWorkspaceActionRequest['action']): Promise<boolean> {
  const result = await ctx.remote.taskWorkspaceAction({ taskId, action })
  if (!result.ok) return ctx.actionFailed(result.error.code)
  if (result.value.status === 'unavailable') ctx.patch({ error: 'action' })
  return result.value.status !== 'unavailable'
}

/**
 * Exit the current discussion (no new chat) and clear the drawer.
 * @returns resolves after the Host accepted.
 */
export async function clearDiscussion(ctx: Access): Promise<boolean> {
  const selection = ++ctx.selectionId
  const ok = await ctx.run(async () => {
    const result = await ctx.remote.taskSelect({ taskId: null })
    if (ctx.disposed || selection !== ctx.selectionId) return true
    if (!result.ok) return false
    ctx.patch({ focus: result.value.focus })
    return true
  })
  return ok && !ctx.disposed && selection === ctx.selectionId
}

/**
 * Read one task detail without changing the discussion pointer.
 * @param taskId - task to read.
 * @returns the detail when available.
 */
export async function readDetail(ctx: Access, taskId: string): Promise<TaskDetail | undefined> {
  const result = await readRemote(() => ctx.remote.taskGet({ taskId }))
  if (!result.ok || result.value.taskId !== taskId) {
    console.warn('[athena-client] taskGet rejected', result.ok ? 'task-mismatch' : result.error.code)
    return undefined
  }
  return result.value
}

/** @param taskId - Work to preview. @returns Work and its related materials without changing the discussion pointer. */
export async function readQuickDetail(ctx: Access, taskId: string): Promise<QuickWorkDetail | undefined> {
  const [task, context, artifacts] = await Promise.all([
    ctx.readDetail(taskId),
    readRemote(() => ctx.remote.contextPreview({ taskId })),
    readRemote(() => ctx.remote.taskArtifactsList({ taskId, limit: 50 })),
  ])
  if (task === undefined) return undefined
  return { task, context: context.ok ? context.value : null, artifacts: artifacts.ok ? artifacts.value.items : null }
}

/**
 * Read one plan version for the drawer's history view.
 * @param taskId - owning task.
 * @param planVersion - exact version.
 * @returns the plan when available.
 */
export async function readPlan(ctx: Access, taskId: string, planVersion: number): Promise<PlanValue | undefined> {
  const result = await readRemote(() => ctx.remote.planGet({ taskId, planVersion }))
  if (!result.ok) {
    console.warn('[athena-client] planGet rejected', result.error.code)
    return undefined
  }
  const plan = result.value.plan
  if (plan === undefined) return undefined
  if (plan.status !== 'proposed') return plan
  return { ...plan,
    ...(result.value.selectionRevision === undefined ? {} : { inputSelectionRevision: result.value.selectionRevision }),
    ...(result.value.inputRefs === undefined ? {} : { inputRefs: result.value.inputRefs }),
  }
}

/** Re-read the open drawer detail, if any. */
export async function reloadDetail(ctx: Access): Promise<void> {
  const taskId = ctx.state.drawerTaskId
  if (taskId === null) return
  const requestId = ++ctx.detailRequestId
  const detail = await readRemote(() => ctx.remote.taskGet({ taskId }))
  if (ctx.disposed || requestId !== ctx.detailRequestId || ctx.state.drawerTaskId !== taskId) return
  if (!detail.ok || detail.value.taskId !== taskId) {
    // Retire the previous decision controls until the user can read the exact current task again.
    ctx.patch({ detail: null, error: 'load' })
    return
  }
  ctx.patch({ detail: detail.value })
}
