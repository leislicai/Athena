/** Model-facing Athena work tools. */

import { holds, outputBasis } from '../../../../service/translation/collaboration.ts'
import { checkDelivery } from '../translation/audit.ts'
import type { Context } from '@deepseek-ai/cordis'
import { defineTool } from '@deepseek-ai/dsh-tools'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type { ToolExecution } from '@deepseek-ai/dsh-tools'
import type { TaskRow, WorkStore } from '../../../../service/work/store.ts'
import type { WorkRuntime } from './runtime.ts'
import type { AthenaTaskStatus } from '../../../../contracts/types.ts'
import type { LibraryStore } from '../../../../service/library/store.ts'
import { isAbsolute, relative, resolve, sep } from 'node:path'
import { normalizeProjectScope } from '../../../../service/work/project-path.ts'

const OPEN: ReadonlySet<AthenaTaskStatus> = new Set(['awaiting_start', 'planning', 'plan_pending', 'running', 'paused', 'blocked', 'interrupted', 'awaiting_confirm'])

/**
 * Register the work lifecycle tools on the Host.
 * @param ctx - Host context receiving the tool registrations.
 * @param store - work persistence the tools read and mutate.
 * @param runtime - work runtime that owns session bindings and execution dispatch.
 * @param library - library store that freezes and reads execution inputs.
 */
export function installWorkTools(ctx: Context, store: WorkStore, runtime: WorkRuntime, library: LibraryStore, python?: () => Promise<string>): void {
  ctx.tools.register(defineTool({
    name: 'athena_work_start',
    description: 'Register the work being performed in this turn before changing files or running commands. Simple work executes directly; complex multi-step work must submit a plan and wait for confirmation. In a turn bound to an accepted goal task in awaiting_start, reuse that task and its recorded complexity; otherwise, an open bound task is reused unless startsNew is true.',
    parameters: {
      title: { type: 'string', required: true, description: 'Short business title of the work.' },
      objective: { type: 'string', required: true, description: 'What outcome this work must deliver.' },
      complex: { type: 'boolean', required: true, description: 'true when the work needs several steps and a user-confirmed plan.' },
      startsNew: { type: 'boolean', description: 'Start a separate new task instead of reusing the open task in this turn.' },
    },
    output: {
      schema: { type: 'object', additionalProperties: false, properties: {
        taskId: { type: 'string', required: true }, reused: { type: 'boolean', required: true }, nextText: { type: 'string', required: true },
        workspaceState: { type: 'string', required: true, enum: ['pending_first_admission', 'ready'] },
      } },
      render: (_args, value) => [{ type: 'text', text: value.reused ? `Work already registered: ${value.nextText}` : `Work registered: ${value.nextText}` }],
    },
    async execute(args, exec) {
      const sessionId = sessionOf(exec.agent)
      const binding = mustBinding(runtime, sessionId)
      const projectSelection = store.projectSelection(binding.request_id)
      if (projectSelection !== undefined && args.complex !== true) throw new Error('athena-work: selected project work requires a confirmed multi-step plan')
      const bound = binding.task_id === null ? undefined : store.task(binding.task_id)
      if (bound && !store.canDiscuss(sessionId, bound)) throw new Error('athena: invalid work context')
      if (bound && args.startsNew !== true) {
        const active = store.runningForTask(bound.task_id)
        if (active && active.session_id !== sessionId) throw new Error('该工作正在其他对话中执行，请先查看进度。')
      }
      if (bound?.status === 'awaiting_start') {
        if (args.startsNew === true) throw new Error('athena-work: an accepted goal task must be started in place')
        if ((bound.complexity === 'complex') !== args.complex) throw new Error('athena-work: follow the accepted task complexity shown in the work context')
        const running = store.runningExecution(sessionId)
        if (running !== undefined && running.task_id !== bound.task_id) throw new Error('athena-work: another task is already running in this conversation')
        let executionId: string | undefined
        if (binding.origin === 'human') store.setFocus(bound.task_id)
        if (bound.complexity === 'simple') {
          store.updateTask(bound.task_id, { status: 'running' })
          store.append('task.status', { taskId: bound.task_id, payload: { status: 'running' } })
          executionId = (await runtime.createExecution({ taskId: bound.task_id, sessionId,
            anchorUserSeq: binding.user_seq ?? undefined, anchorTurnSeq: binding.turn_seq ?? undefined }, binding.request_id)).execution_id
        } else {
          store.updateTask(bound.task_id, { status: 'planning' })
          store.append('task.status', { taskId: bound.task_id, payload: { status: 'planning' } })
        }
        const updatedBinding = store.upsertBinding({ requestId: binding.request_id, sessionId, taskId: bound.task_id,
          executionId, origin: binding.origin, turnSeq: binding.turn_seq ?? undefined, userSeq: binding.user_seq ?? undefined })
        runtime.remember(updatedBinding)
        await runtime.prepareTaskWorkspace(exec.agent!, bound.task_id, bound.title)
        if (projectSelection !== undefined) { store.associateProjectSelection(binding.request_id, sessionId, bound.task_id); await ctx.workingDirectory.set(exec.agent!, projectSelection.source_path, exec.signal) }
        if (executionId !== undefined) runtime.onExecutionStarted(updatedBinding)
        return { taskId: bound.task_id, reused: true, nextText: store.summary(store.task(bound.task_id)!).nextText,
          workspaceState: store.taskWorkspaceState(bound.task_id) === 'ready' ? 'ready' as const : 'pending_first_admission' as const }
      }
      if (bound !== undefined && args.startsNew !== true && OPEN.has(bound.status)) {
        store.updateTask(bound.task_id, { title: args.title, objective: args.objective })
        const execution = store.latestExecution(bound.task_id)
        runtime.remember(store.upsertBinding({ requestId: binding.request_id, sessionId, taskId: bound.task_id, executionId: execution?.execution_id, origin: binding.origin, turnSeq: binding.turn_seq ?? undefined, userSeq: binding.user_seq ?? undefined }))
        await runtime.prepareTaskWorkspace(exec.agent!, bound.task_id, bound.title)
        if (projectSelection !== undefined) { store.associateProjectSelection(binding.request_id, sessionId, bound.task_id); await ctx.workingDirectory.set(exec.agent!, projectSelection.source_path, exec.signal) }
        return { taskId: bound.task_id, reused: true, nextText: store.summary(store.task(bound.task_id)!).nextText,
          workspaceState: store.taskWorkspaceState(bound.task_id) === 'ready' ? 'ready' as const : 'pending_first_admission' as const }
      }
      const running = store.runningExecution(sessionId)
      if (running !== undefined) throw new Error('athena-work: another task is already running in this conversation')
      const task = store.atomic(() => {
        const created = store.createTask({ title: args.title, objective: args.objective, complex: args.complex, sessionId, originUserSeq: binding.user_seq ?? undefined })
        if (binding.origin === 'human' && binding.task_id === null) store.translation.attachTask(sessionId, created.task_id, binding.request_id)
        return created
      })
      // Freeze the accepted versions for this same request, including after a blocking question.
      if (binding.origin==='human' && binding.task_id===null) library.adoptRequestToTask(sessionId,binding.request_id,task.task_id)
      if (projectSelection !== undefined) store.associateProjectSelection(binding.request_id, sessionId, task.task_id)
      await runtime.prepareTaskWorkspace(exec.agent!, task.task_id, task.title)
      if (projectSelection !== undefined) await ctx.workingDirectory.set(exec.agent!, projectSelection.source_path, exec.signal)
      if (binding.origin === 'human') store.setFocus(task.task_id)
      let executionId: string | undefined
      if (!args.complex) executionId = (await runtime.createExecution({ taskId: task.task_id, sessionId,
        anchorUserSeq: binding.user_seq ?? undefined, anchorTurnSeq: binding.turn_seq ?? undefined }, binding.request_id)).execution_id
      const updatedBinding = store.upsertBinding({ requestId: binding.request_id, sessionId, taskId: task.task_id, executionId,
        origin: binding.origin, turnSeq: binding.turn_seq ?? undefined, userSeq: binding.user_seq ?? undefined })
      runtime.remember(updatedBinding)
      if (executionId !== undefined) runtime.onExecutionStarted(updatedBinding)
      const next = store.task(task.task_id)!
      return { taskId: task.task_id, reused: false, nextText: store.summary(next).nextText, workspaceState: 'pending_first_admission' as const }
    },
  }))

  ctx.tools.register(defineTool({
    name: 'athena_artifact_register',
    description: 'Register a process artifact or deliverable by its source-relative path. source=task (the default) resolves under the saved taskRoot in 02_过程 or 03_成果, even while the project directory is active; source=project resolves under the approved project root and only accepts a path in the approved scope. The Host records the exact immutable file version and execution provenance.',
    parameters: {
      relativePath: { type: 'string', required: true, description: 'Path relative to taskRoot for source=task, or projectRoot for source=project.' },
      source: { type: 'string', enum: ['task', 'project'], description: 'Use project only for a file explicitly listed in the approved project scope.' },
      kind: { type: 'string', required: true, enum: ['process', 'deliverable'] },
      description: { type: 'string', required: true },
      stepId: { type: 'string', description: 'Approved plan step that produced this artifact.' },
      actionId: { type:'string',description:'For a multi-goal work, use the action ID from the current instructions.' },
      actionBasis: { type:'string',description:'Exact actionBasis in those instructions, required with actionId.' },
    },
    output: { schema: { type: 'object', additionalProperties: false, properties: {
      artifactId: { type: 'string', required: true }, fileId: { type: 'string', required: true }, versionId: { type: 'string', required: true },
      versionNumber: { type: 'integer', required: true }, sha256: { type: 'string', required: true }, mimeType: { type: 'string', required: true },
      executionId: { type: 'string', required: true }, workspaceRelativePath: { type: 'string', required: true },
    } }, render: (_args, value) => [{ type: 'text', text: `Registered ${value.workspaceRelativePath}. artifactId=${value.artifactId} sha256=${value.sha256}` }] },
    async execute(args, exec) {
      const agent = exec.agent
      const sessionId = sessionOf(agent)
      const task = taskOf(runtime, sessionId)
      const binding = mustBinding(runtime, sessionId)
      const execution = runtime.executionOf(sessionId)
      if (execution === undefined || execution.status !== 'running' || execution.task_id !== task.task_id) throw new Error('athena-work: artifacts require this task’s active execution')
      const messageSeq = agent && exec.callId === exec.rootCallId
        ? runtime.registrationMessage(agent, binding, exec.callId) : undefined
      if (!args.description.trim()) throw new Error('athena-work: artifact description is required')
      if (args.stepId !== undefined) {
        const plan = execution.plan_id === null ? undefined : store.plan(execution.plan_id)
        if (plan === undefined || plan.status !== 'approved' || plan.version !== execution.plan_version || plan.task_id !== task.task_id
          || !store.steps(plan.plan_id).some(step => step.step_id === args.stepId)) {
          throw new Error('athena-work: artifact stepId must belong to this execution’s approved plan version')
        }
      }
      const workspaceRelativePath = store.taskWorkspacePath(task.task_id)
      if (workspaceRelativePath === undefined || store.taskWorkspaceState(task.task_id) !== 'ready') throw new Error('athena-work: task workspace has not been admitted')
      const project = store.projectBinding(execution.execution_id)
      const isProject = args.source === 'project'
      const workspace = isProject ? project === undefined ? undefined : resolve(project.project_root) : resolve(runtime.workspaceRootPath(), workspaceRelativePath)
      if (workspace === undefined) throw new Error('athena-project: project artifacts require this execution’s approved project binding')
      if (isAbsolute(args.relativePath)) throw new Error('athena-work: artifact path must be relative')
      const absolute = resolve(workspace, args.relativePath)
      const rel = relative(workspace, absolute)
      const expectedFolder = args.kind === 'process' ? '02_过程' : '03_成果'
      const outside = rel === '' || rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel)
      const approvedPath = project?.scope_json === undefined ? undefined : (JSON.parse(project.scope_json) as { paths: string[] }).paths.includes(rel)
      if (outside || (isProject ? !approvedPath : rel.split(sep)[0] !== expectedFolder)) {
        throw new Error(`athena-work: ${args.kind} artifacts must be inside ${expectedFolder}`)
      }
      const owner=store.instructionSession(sessionId,task.task_id)
      const ledger=store.translation.ledger
      const state=ledger.state(owner,task.task_id)
      const action=state.actions.find(a=>a.id===args.actionId)
      if (args.kind==='deliverable' && state.actions.some(a=>a.requires.length) && !args.actionId)
        throw new Error('这份成果涉及多个步骤，请指定对应动作和本次要求版本。')
      if (args.actionId!==undefined || args.actionBasis!==undefined) {
        if (!action || !args.actionBasis || holds(state,action).length || outputBasis(state,action)!==args.actionBasis)
          throw new Error('目标或依赖已变化，请先核对当前要求。')
        if (action.requires.includes('baseVersion')) {
          const frozen=store.executionBaseline(execution.execution_id)
          if (!frozen || frozen.files.length!==1 || frozen.fileSelectionRevision!==library.selection(task.task_id).revision ||
            !state.selected || state.selected.value.toLowerCase()!=='v'+String(frozen.files[0]!.versionNumber))
            throw new Error('基准稿尚未和唯一的文件版本对应，先保留原稿。')
        }
      }
      const fetchedBasis=ledger.basis(owner,task.task_id)
      const imported = await library.importFile(absolute)
      exec.signal.throwIfAborted()
      if (fetchedBasis!==ledger.basis(owner,task.task_id) || ledger.blocked(sessionId,owner,task.task_id,'write',args) ||
          store.execution(execution.execution_id)?.status!=='running') throw new Error('导入期间要求已变化，本次不更新当前成果。')
      const snapshot = store.contextSnapshotsForRequest(binding.request_id).at(-1)
      const baseline = store.executionBaseline(execution.execution_id)
      const artifactId = store.atomic(()=>{
        if (action && args.actionBasis && !ledger.recordOutput(owner,task.task_id,action.id,args.actionBasis,
            imported.version.versionId,state.outputs[action.produces]?.version)) throw new Error('该成果已过期或已经登记。')
        const id = store.registerArtifact({ taskId: task.task_id, kind: args.kind, fileId: imported.file.fileId,
          versionId: imported.version.versionId, description: args.description, executionId: execution.execution_id,
          ...(task.plan_id === null ? {} : { planId: task.plan_id }), ...(task.plan_version === null ? {} : { planVersion: task.plan_version }),
          ...(args.stepId === undefined ? {} : { stepId: args.stepId }), requestId: binding.request_id,
          ...(snapshot === undefined ? {} : { requestSeries: snapshot.requestSeries, requestSnapshotId: snapshot.snapshotId }),
          ...(baseline === undefined ? {} : { baselineId: baseline.snapshotId }),
          toolCallId: exec.callId,
        })
        if (messageSeq !== undefined) store.recordToolCallMessages(sessionId, messageSeq, [{
          callId: exec.callId, artifactId: id, versionId: imported.version.versionId, executionId: execution.execution_id,
        }])
        return id
      })
      const purpose = `artifact:${args.kind}`
      library.link({ fileId: imported.file.fileId, versionId: imported.version.versionId, purpose, targetKind: 'task', targetId: task.task_id })
      if (task.goal_id !== null) library.link({ fileId: imported.file.fileId, versionId: imported.version.versionId, purpose, targetKind: 'goal', targetId: task.goal_id })
      return { artifactId, fileId: imported.file.fileId, versionId: imported.version.versionId, versionNumber: imported.version.versionNumber,
        sha256: imported.version.sha256, mimeType: imported.version.mimeType, executionId: execution.execution_id,
        workspaceRelativePath: rel }
    },
  }))

  ctx.tools.register(defineTool({
    name: 'athena_work_plan',
    description: 'Submit a plan for the complex work registered in this turn. The plan stays unconfirmed until the user approves it; while it waits, file-changing tools are blocked.',
    parameters: {
      summary: { type: 'string', required: true, description: 'One paragraph describing the approach.' },
      steps: {
        type: 'array', required: true, description: 'Ordered concrete steps.',
        items: {
          type: 'object', additionalProperties: false, properties: {
            title: { type: 'string', required: true },
            detail: { type: 'string' },
            expectedOutput: { type: 'string' },
          },
        },
      },
      projectScope: { type: 'object', additionalProperties: false, description: 'User-visible files, actions and planned commands for the selected project.', properties: {
        summary: { type: 'string', required: true }, paths: { type: 'array', required: true, items: { type: 'string' } },
        actions: { type: 'array', required: true, items: { type: 'string' } }, commands: { type: 'array', required: true, items: { type: 'string' } },
      } },
    },
    output: {
      schema: { type: 'object', additionalProperties: false, properties: {
        planId: { type: 'string', required: true }, version: { type: 'integer', required: true },
        stepIds: { type: 'array', required: true, items: { type: 'string' } },
      } },
      render: (args, value) => {
        const renderArgs = args as { steps: readonly { title: string }[] }
        return [{
          type: 'text',
          text: [
            `Plan v${String(value.version)} submitted for confirmation (not yet approved).`,
            `planId: ${value.planId}`,
            `planVersion: ${String(value.version)}`,
            'steps:',
            ...renderArgs.steps.map((step, index) => `${String(index + 1)}. ${step.title} -> stepId: ${value.stepIds[index] ?? ''}`),
            'After the user approves, call athena_step_update with this planId, planVersion, and the matching stepId.',
          ].join('\n'),
        }]
      },
    },
    async execute(args, exec) {
      const sessionId = sessionOf(exec.agent)
      const binding = mustBinding(runtime, sessionId)
      const task = binding.task_id === null ? undefined : store.task(binding.task_id)
      if (task === undefined) throw new Error('athena-work: register the work with athena_work_start first')
      if (task.complexity !== 'complex') throw new Error('athena-work: simple work does not take a plan')
      if (task.status === 'cancelled' || task.status === 'confirmed') throw new Error('athena-work: this task is closed')
      const selected = store.projectSelection(binding.request_id)
      if (selected !== undefined && args.projectScope === undefined) throw new Error('athena-project: include the project files, actions and planned commands in projectScope')
      const suppliedScope = args.projectScope as { summary: string; paths: string[]; actions: string[]; commands: string[] } | undefined
      const projectScope = selected === undefined ? undefined : normalizeProjectScope(selected.source_path,
        { ...suppliedScope!, displayPath: selected.display_path })
      const plan = store.createPlan(task.task_id, args.summary, args.steps, binding.user_seq ?? undefined, projectScope, sessionId)
      return { planId: plan.plan_id, version: plan.version, stepIds: store.steps(plan.plan_id).map(step => step.step_id) }
    },
  }))

  ctx.tools.register(defineTool({
    name: 'athena_step_update',
    description: 'Update one step of the approved plan by its stable stepId. Only the approved plan version accepts updates; todo lists are process notes, not step state.',
    parameters: {
      planId: { type: 'string', required: true },
      planVersion: { type: 'integer', required: true },
      stepId: { type: 'string', required: true },
      status: { type: 'string', required: true, enum: ['pending', 'in_progress', 'completed', 'blocked'] },
      note: { type: 'string' },
    },
    output: {
      schema: { type: 'object', additionalProperties: false, properties: { updated: { type: 'boolean', required: true } } },
      render: (_args, value) => [{ type: 'text', text: value.updated ? 'Step updated.' : 'Step not updated.' }],
    },
    async execute(args, exec) {
      const sessionId = sessionOf(exec.agent)
      const task = taskOf(runtime, sessionId)
      if (task.status !== 'running') throw new Error('athena-work: only a running task accepts step updates')
      const approved = store.approvedPlan(task.task_id)
      if (approved === undefined || approved.plan_id !== args.planId || approved.version !== args.planVersion) throw new Error('athena-work: step updates require the approved plan id and version')
      store.updateStep(args.planId, args.planVersion, args.stepId, args.status, args.note)
      return { updated: true }
    },
  }))

  ctx.tools.register(defineTool({
    name: 'athena_work_report',
    description: 'Report the real result of the current execution. done moves the task to awaiting user confirmation; blocked records what material or decision is missing.',
    parameters: {
      status: { type: 'string', required: true, enum: ['done', 'blocked'] },
      summary: { type: 'string', required: true },
      outputs: { type: 'array', items: { type: 'string' } },
      artifactIds: { type: 'array', items: { type: 'string' }, description: 'Optional artifactId values returned by athena_artifact_register. Never use a SHA-256 digest, path or fileId. Omit to include the latest version of every deliverable.' },
      reasonKind: { type: 'string', enum: ['materials', 'decision'] },
    },
    output: {
      schema: { type: 'object', additionalProperties: false, properties: {
        accepted: { type: 'boolean', required: true }, nextText: { type: 'string', required: true }, checkText: { type: 'string' },
      } },
      render: (_args, value) => [{ type: 'text', text: value.nextText }],
      presentationMeta: (_args, value) => value.checkText
        ? (value.accepted ? { athenaFileCheck: value.checkText } : { athenaDeliveryCheck: value.checkText }) : null,
    },
    async execute(args, exec) {
      const sessionId = sessionOf(exec.agent)
      const binding = mustBinding(runtime, sessionId)
      const execution = runtime.executionOf(sessionId)
      if (execution === undefined || execution.status !== 'running') throw new Error('athena-work: no running execution for this turn')
      if (execution.result_ref_json !== null || (execution.report_json && store.translation.hasRequiredCheck(execution.execution_id))) throw new Error('athena-work: this execution already reported a result')
      if (args.status === 'blocked' && args.reasonKind === undefined) throw new Error('athena-work: blocked reports must include reasonKind')
      const artifactVersions = args.status === 'done'
        ? store.resolveReportArtifactVersions(execution.execution_id, args.artifactIds)
        : undefined
      const owner=store.instructionSession(sessionId,execution.task_id)
      const checkDependencies=()=>{
        if (args.status!=='done') return
        const ledger=store.translation.ledger
        const work=ledger.state(owner,execution.task_id)
        if (ledger.blocked(sessionId,owner,execution.task_id,'write')) throw new Error('有新的限制，先保留当前成果。')
        for (const action of work.actions.filter(a=>a.requires.length)) {
          const fact=work.outputs[action.produces]
          if (!fact || holds(work,action).length || fact.basis!==outputBasis(work,action) ||
              !artifactVersions?.some(v=>v.versionId===fact.version))
            throw new Error('关联步骤或基准稿尚未核实，不能把整个工作报为完成。')
        }
      }
      checkDependencies()
      let checkedSummary: string | undefined
      const enhanced = !!artifactVersions && store.translation.lab.get(sessionId,binding.request_id).audit
      // Always verify the exact deliverables in a completed report. The lab switch only adds checks.
      const deliverables = artifactVersions?.filter(ref => {
        const file = store.artifactRecord(ref.artifactId)
        return file?.kind !== 'process' || file.version_id !== ref.versionId
      }) ?? []
      // Only legacy tasks can have an explicit requirement for a missing deliverable.
      const required = enhanced && !deliverables.length ? store.translation.intent(owner,execution.task_id) : undefined
      if (deliverables.length || required?.active.pages || required?.active.lockFirst ||
          (artifactVersions && store.translation.hasRequiredCheck(execution.execution_id))) {
        const basis = store.deliveryBasis(sessionId, execution.task_id)
        const audit = await checkDelivery(store, library, execution.execution_id, deliverables,
          python ?? (async () => { throw new Error('无法读取文件。') }), exec.signal, enhanced)
        exec.signal.throwIfAborted()
        if (runtime.bindingOf(sessionId)?.request_id !== binding.request_id ||
          store.execution(execution.execution_id)?.status !== 'running' || store.execution(execution.execution_id)?.report_json)
          throw new Error('执行已变化，不能用旧结果交付。')
        store.translation.requireCheck(execution.execution_id,basis)
        if (basis !== store.deliveryBasis(sessionId, execution.task_id) || deliverables.some(ref =>
          store.artifactRecord(ref.artifactId)?.version_id !== ref.versionId)) {
          const stale = '核对期间要求或文件已变化，已保留旧稿，请重新核对。'
          return {accepted:false, checkText:stale, nextText:stale}
        }
        const failures = store.translation.noteCheck(execution.execution_id, audit.ok, audit.summary,
          basis, audit.evidence)
        if (!audit.ok) {
          if (failures === 1 && !audit.hold) return { accepted:false, checkText: audit.summary, nextText: audit.summary + '请仅在原授权范围内修正一次，再提交新版本。' }
          const summary = audit.hold ? audit.summary : audit.summary + '已停止自动修正。请确认下一步如何取舍。'
          store.report(execution.execution_id, {status:'blocked',summary,reasonKind:'decision'}, binding.turn_seq ?? undefined)
          await runtime.freezeProjectExecution(execution.execution_id)
          return {accepted:false,nextText:summary,checkText:summary}
        }
        checkedSummary = audit.summary
      }
      checkDependencies()
      // A basic integrity receipt is separate from the model's work summary and output descriptions.
      const verifiedReport = enhanced && checkedSummary
      store.report(execution.execution_id, {
        status: args.status, summary: verifiedReport || args.summary,
        ...(verifiedReport ? {outputs:deliverables.map(ref=>store.artifactRecord(ref.artifactId)!.name)}
          : args.outputs === undefined ? {} : { outputs: args.outputs }),
        ...(artifactVersions === undefined ? {} : { artifactIds: artifactVersions.map(ref => ref.artifactId), artifactVersions }),
        ...(args.reasonKind === undefined ? {} : { reasonKind: args.reasonKind }),
      }, binding.turn_seq ?? undefined)
      await runtime.freezeProjectExecution(execution.execution_id)
      return { accepted: true, nextText: checkedSummary ?? store.summary(store.task(execution.task_id)!).nextText,
        ...(checkedSummary ? { checkText: checkedSummary } : {}) }
    },
  }))
}

function sessionOf(agent: Agent | undefined): string {
  if (agent === undefined) throw new Error('athena-work: this tool requires an agent session')
  return agent.session.id
}

function mustBinding(runtime: WorkRuntime, sessionId: string) {
  const binding = runtime.bindingOf(sessionId)
  if (binding === undefined) throw new Error('athena-work: the turn has no binding; ask the user for the work in a normal message first')
  return binding
}

function taskOf(runtime: WorkRuntime, sessionId: string): TaskRow {
  const task = runtime.taskOf(sessionId)
  if (task === undefined) throw new Error('athena-work: register the work with athena_work_start first')
  return task
}

export type { ToolExecution }
