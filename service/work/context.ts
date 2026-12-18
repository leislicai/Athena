import { relevantPreferences } from '../translation/preferences.ts'
import { randomUUID } from 'node:crypto'
import type { ModelSelection, PreStepDecision } from '@athena/platform/agent'
import { BlockAssembler, createUserMessage, type GenerateOptions, type LlmRuntime, type UserMessage } from '@athena/platform/llm'
import type { SessionId } from '@athena/platform/session/types'
import type { AthenaAssistantRequestBindingSnapshot, AthenaContextEffectiveFacts, AthenaContextExecutionSnapshotValue, AthenaContextPreviewRequest, AthenaContextPreviewValue, AthenaContextRequestSnapshotValue, AthenaContextSnapshot, AthenaExecutionAssistant, AthenaExecutionContextBaseline, AthenaMemoryRow, AthenaMemorySelectionSetRequest, AthenaMemorySelectionValue, AthenaResourceRef } from '../../contracts/types.ts'
import type { GoalStore } from '../goal/store.ts'
import type { LibraryStore } from '../library/store.ts'
import type { BindingRow, ExecutionRow, WorkStore } from './store.ts'
import { deadline } from '@athena/platform/timeout'

const SUMMARY_TIMEOUT_MS = 60_000
const SUMMARY_MAX_TOKENS = 4_096
const SUMMARY_PURPOSE = 'context-summary'

declare module '@athena/platform/llm/types' { interface LlmRequestPurposeMap { 'context-summary': true } }
declare module '@athena/platform/llm' {
  interface MessageSourceMap {
    'plugin:athena-context': { readonly kind: 'plugin:athena-context'; readonly form: 'memory-snapshot' | 'overview' | 'input-snapshot'; readonly snapshotId?: string; readonly taskId?: string; readonly requestId?: string; readonly requestSeries?: number; readonly executionId?: string }
    'plugin:athena-context-summary': { readonly kind: 'plugin:athena-context-summary' }
  }
}

type MemoryService = {
  listPage(request: { state: 'active' | 'pending' | 'archived'; query?: string; category?: string; limit?: number }): Promise<{ items: AthenaMemoryRow[] }>
  contextRows(session: { id?: string }): AthenaMemoryRow[]
  availableRows(): AthenaMemoryRow[]
  markContextRows?(session: { id?: string }, memoryIds: readonly string[]): void
  get(request: { memoryId?: string; memoryRequestId?: string }): Promise<{ item?: AthenaMemoryRow }>
}

export class ContextRuntime {
  constructor(private readonly llm: LlmRuntime, private readonly store: WorkStore, private readonly goals: GoalStore,
    private readonly library: LibraryStore, private readonly memory: MemoryService,
    private readonly adoptAssistant?: (executionId: string, sessionId: string, taskId: string, requestId?: string) => AthenaExecutionAssistant | undefined,
    private readonly assistantForRequest?: (sessionId: string, requestId: string) => AthenaAssistantRequestBindingSnapshot | undefined,
    private readonly scopedMemory = false) {}

  async createExecution(input: { taskId: string; sessionId: string; planId?: string | undefined; planVersion?: number | undefined; anchorUserSeq?: number | undefined; anchorTurnSeq?: number | undefined }, sourceRequestId?: string): Promise<ExecutionRow> {
    const task = this.store.task(input.taskId); if (!task) throw new Error('athena-context: unknown task')
    const detailRevision = task.detail_revision
    const fileSelection = this.library.selection(task.task_id)
    const memorySelection = this.store.memorySelection(task.task_id)
    const selected = this.memorySelectionGet(task.task_id).effective
    const files: AthenaExecutionContextBaseline['files'][number][] = []
    const frozenRefs: AthenaResourceRef[] = []
    for (const ref of fileSelection.refs) {
      const version = this.library.versionValueFor(ref.fileId, ref.versionId)
      const file = this.library.file(ref.fileId)
      const source = await this.library.readAllContent(ref.fileId, ref.versionId, ref)
      frozenRefs.push({ ...ref, ...(source.extractionId === undefined ? {} : { sourceExtractionId: source.extractionId }),
        ...(source.blockIds === undefined ? {} : { blockIds: source.blockIds }), ...(source.locations?.[0] === undefined ? {} : { location: source.locations[0] }),
        ...(source.excerptSha256 === undefined ? {} : { excerptSha256: source.excerptSha256 }) })
      files.push({ fileId: ref.fileId, versionId: ref.versionId, sha256: version.sha256, name: file.name,
        versionNumber: version.versionNumber, purpose: ref.purpose, ...(ref.excerpt ? { excerpt: ref.excerpt } : {}), content: source.content,
        ...(source.extractionId === undefined ? {} : { sourceExtractionId: source.extractionId }),
        ...(source.extractorName === undefined ? {} : { extractorName: source.extractorName }),
        ...(source.extractorVersion === undefined ? {} : { extractorVersion: source.extractorVersion }),
        ...(source.blockIds === undefined ? {} : { blockIds: source.blockIds }), ...(source.locations === undefined ? {} : { locations: source.locations }),
        ...(source.excerptSha256 === undefined ? {} : { excerptSha256: source.excerptSha256 }) })
    }
    const goal = task.goal_id ? this.goals.get(task.goal_id) : undefined
    const detail = this.store.detail(task)
    const summarySourceRevision = task.summary_status === 'current' && task.summary_source_revision === detailRevision ? task.summary_source_revision : undefined
    const effective = effectiveFacts(task, detail, goal, summarySourceRevision === undefined ? undefined : task.summary_text)
    const effectiveText = formatEffectiveFacts(effective)
    return this.store.atomic(() => {
      const current = this.store.task(task.task_id)!
      if (current.detail_revision !== detailRevision || this.library.selection(task.task_id).revision !== fileSelection.revision
        || this.store.memorySelection(task.task_id).revision !== memorySelection.revision) throw new Error('athena-context: task selection changed while preparing execution')
      const execution = this.store.startExecution(input)
      this.library.freezeExecutionInTransaction(execution.execution_id, task.task_id, sourceRequestId, frozenRefs)
      const assistant = this.adoptAssistant?.(execution.execution_id, input.sessionId, task.task_id, sourceRequestId)
      const baseline: AthenaExecutionContextBaseline = {
        executionId: execution.execution_id, taskId: task.task_id, snapshotId: randomUUID(), createdAt: new Date().toISOString(),
        taskDetailRevision: detailRevision, ...(goal ? { goalRevision: goal.revision } : {}), ...(input.planId ? { planId: input.planId } : {}),
        ...(input.planVersion === undefined ? {} : { planVersion: input.planVersion }), ...(summarySourceRevision === undefined ? {} : { summarySourceRevision }),
        fileSelectionRevision: fileSelection.revision, memorySelectionRevision: memorySelection.revision,
        files, memories: selected, effectiveText, ...(assistant === undefined ? {} : { assistant }),
        effective,
        ...(summarySourceRevision === undefined ? {} : { summaryText: task.summary_text }),
        requirements: detail.requirements,
        planSteps: detail.plans.flatMap(plan => plan.steps.map(step => ({ stepId: step.stepId, title: step.title, status: step.status }))),
      }
      this.store.saveExecutionBaseline(baseline)
      return execution
    })
  }

  memorySelectionGet(taskId: string): AthenaMemorySelectionValue {
    const task = this.store.task(taskId); if (!task) throw new Error('athena-context: unknown task')
    const current = this.store.memorySelection(taskId)
    const available = this.memory.availableRows().filter(isPersonalDefault)
    const effective = this.personalDefaults(task.session_id, current, available, '', task.title + ' ' + task.objective)
    return { taskId, detailRevision: task.detail_revision, selectionRevision: current.revision, mode: current.mode,
      memoryIds: current.memoryIds, excludedMemoryIds: current.excludedMemoryIds, effective, available }
  }

  memorySelectionSet(request: AthenaMemorySelectionSetRequest): AthenaMemorySelectionValue {
    const task = this.store.task(request.taskId); if (!task) throw new Error('athena-context: unknown task')
    if (task.detail_revision !== request.expectedDetailRevision) throw new Error('athena-context: task detail revision conflict')
    const effectiveAvailable = this.memory.availableRows().filter(isPersonalDefault)
    const valid = new Set(effectiveAvailable.map(row => row.memoryId))
    if (request.memoryIds.some(id => !valid.has(id)) || request.excludedMemoryIds.some(id => !valid.has(id))) throw new Error('athena-context: selected memory is not active or readable')
    this.store.atomic(() => {
      const current = this.store.task(request.taskId)
      if (current?.detail_revision !== request.expectedDetailRevision) throw new Error('athena-context: task detail revision conflict')
      this.store.setMemorySelection(request.taskId, request.expectedSelectionRevision, request.mode, request.memoryIds, request.excludedMemoryIds)
    })
    return this.memorySelectionGet(request.taskId)
  }

  /** Remove a deleted memory from durable task selections.
   * @param memoryId - memory identifier.
   */
  removeMemoryId(memoryId: string): void {
    this.store.atomic(() => this.store.removeMemoryId(memoryId))
  }

  async preview(request: AthenaContextPreviewRequest): Promise<AthenaContextPreviewValue> {
    if (request.taskId && request.requestId) throw new Error('athena-context: choose taskId or requestId')
    const task = request.taskId ? this.store.task(request.taskId) : undefined
    if (request.taskId && !task) throw new Error('athena-context: unknown task')
    const files = task ? this.library.selection(task.task_id) : undefined
    const memory = task ? this.memorySelectionGet(task.task_id) : undefined
    const detail = task ? this.store.detail(task) : undefined
    const goal = task?.goal_id ? this.goals.get(task.goal_id) : undefined
    const approved = detail?.plans.find(plan => plan.status === 'approved')
    return {
      ...(task ? { taskId: task.task_id, detailRevision: task.detail_revision,
        summary: { text: task.summary_text, sourceRevision: task.summary_source_revision,
          ...(task.summary_generated_at ? { generatedAt: task.summary_generated_at } : {}), status: task.summary_status } } : {}),
      ...(request.requestId ? { requestId: request.requestId } : {}),
      effective: { ...(goal ? { goal: { goalId: goal.goal_id, revision: goal.revision, title: goal.title, ...(goal.expected_outcome ? { expectedOutcome: goal.expected_outcome } : {}), ...(goal.completion_condition ? { completionCondition: goal.completion_condition } : {}) } } : {}),
        requirements: detail?.requirements ?? [], ...(approved ? { plan: { planId: approved.planId, version: approved.version, summary: approved.summary, steps: approved.steps.map(step => ({ stepId: step.stepId, title: step.title, status: step.status })) } } : {}),
        libraryRefs: files?.refs ?? [], memoryRefs: memory?.effective ?? this.personalDefaults(undefined) },
      ...(task && files && memory ? { nextSelection: { fileSelectionRevision: files.revision, fileRefs: files.refs, memorySelectionRevision: memory.selectionRevision,
        memoryMode: memory.mode, memoryIds: memory.memoryIds, excludedMemoryIds: memory.excludedMemoryIds, effectiveMemoryRefs: memory.effective } } : {}),
    }
  }

  async augmentContext(binding: BindingRow, decision: PreStepDecision, input: { modelSelection: Readonly<ModelSelection>; signal: AbortSignal; turn: number; step: number }): Promise<PreStepDecision> {
    if (decision.kind !== 'enter') return decision
    const messagesWithoutPriorSnapshots = decision.messages.filter(message => message.source?.kind !== 'plugin:athena-context')
    const session = binding.session_id
    let task = binding.task_id === null ? undefined : this.store.task(binding.task_id)
    let detailRevision: number | undefined
    let summarySourceRevision: number | undefined
    let summaryText = ''
    let detail: ReturnType<WorkStore['detail']> | undefined
    let goal: ReturnType<GoalStore['get']>
    let memorySelection: ReturnType<WorkStore['memorySelection']> | undefined
    let selectedFilesRevision = 0
    if (task) {
      let captured = false
      for (let attempt = 0; attempt < 2; attempt += 1) {
        const summary = await this.ensureOverview(task.task_id, input.modelSelection, input.signal)
        const candidate = this.store.task(task.task_id)
        if (candidate === undefined) throw new Error('athena-context: task disappeared')
        if (candidate.detail_revision !== summary.detailRevision || summary.summarySourceRevision !== summary.detailRevision
          || candidate.summary_source_revision !== summary.summarySourceRevision || candidate.summary_status !== 'current') continue
        task = candidate
        detailRevision = candidate.detail_revision
        summarySourceRevision = summary.summarySourceRevision
        summaryText = summary.summaryText
        detail = this.store.detail(candidate)
        goal = candidate.goal_id === null ? undefined : this.goals.get(candidate.goal_id)
        memorySelection = this.store.memorySelection(candidate.task_id)
        selectedFilesRevision = this.library.selection(candidate.task_id).revision
        captured = true
        break
      }
      if (!captured) throw new Error('athena-context: task changed while capturing request context')
    }
    const baseline = binding.execution_id ? this.store.executionBaseline(binding.execution_id) : undefined
    const latest = messagesWithoutPriorSnapshots[findLatestHuman(messagesWithoutPriorSnapshots)]
    const memories = this.personalDefaults(session, memorySelection, undefined, latest ? messageText(latest) : '',
      task ? task.title + ' ' + task.objective : '')
    const memoryText = formatPersonalDefaults(memories)
    const effective: AthenaContextEffectiveFacts = task && detail !== undefined ? effectiveFacts(task, detail, goal, summaryText) : { requirements: [] }
    const effectiveText = task ? `任务上下文（detail revision ${detailRevision}，summary source revision ${summarySourceRevision}）：\n${formatEffectiveFacts(effective)}` : ''
    const contextMessageText = [effectiveText, memoryText].filter(Boolean).join('\n\n')
    const snapshotId = randomUUID()
    const fileRefs = this.library.workRefsForContext(binding)
    const files = await this.readFiles(fileRefs)
    const contextText = [...messagesWithoutPriorSnapshots.filter(isAthenaContextMessage).map(messageText), ...(contextMessageText ? [contextMessageText] : [])].join('\n\n')
    const assistantBinding = this.assistantForRequest?.(session, binding.request_id)
    const snapshot = this.store.atomic(() => {
      const requestSeries = this.store.nextRequestSeries(session, binding.request_id)
      const value: AthenaContextSnapshot = {
        snapshotId, sessionId: session as AthenaContextSnapshot['sessionId'], requestId: binding.request_id, requestSeries,
        turn: input.turn, step: input.step, ...(task ? { taskId: task.task_id } : {}), ...(binding.execution_id ? { executionId: binding.execution_id } : {}),
        ...(assistantBinding === undefined ? {} : { assistant: assistantBinding }),
        createdAt: new Date().toISOString(), ...(task ? { taskDetailRevision: detailRevision!, summarySourceRevision: summarySourceRevision! } : {}),
        ...(goal ? { goalRevision: goal.revision } : {}), ...(task?.plan_id ? { planId: task.plan_id, ...(task.plan_version === null ? {} : { planVersion: task.plan_version }) } : {}),
        fileSelectionRevision: baseline?.fileSelectionRevision ?? selectedFilesRevision,
        memorySelectionRevision: memorySelection?.revision ?? 0,
        files, memories, contextText, effective,
        ...(task ? { summaryText, requirements: detail?.requirements ?? [], planSteps: effective.plan?.steps ?? [] } : { requirements: [], planSteps: [] }),
      }
      this.store.saveContextSnapshot(value)
      return value
    })
    const usedMemoryIds = memories.flatMap(row => row.memoryId === undefined ? [] : [row.memoryId])
    this.memory.markContextRows?.({ id: session }, usedMemoryIds)
    if (!contextMessageText) return { ...decision, messages: messagesWithoutPriorSnapshots }
    const message = createUserMessage({ content: [{ type: 'text', text: contextMessageText }], source: {
      kind: 'plugin:athena-context', form: 'memory-snapshot', snapshotId, ...(task ? { taskId: task.task_id } : {}), requestId: binding.request_id, requestSeries: snapshot.requestSeries,
      ...(binding.execution_id ? { executionId: binding.execution_id } : {}),
    } })
    const latestHuman = findLatestHuman(messagesWithoutPriorSnapshots)
    const messages = [...messagesWithoutPriorSnapshots]; messages.splice(latestHuman < 0 ? messages.length : latestHuman, 0, message)
    return { ...decision, messages }
  }

  private personalDefaults(sessionId: string | undefined, selection?: ReturnType<WorkStore['memorySelection']>, available?: AthenaMemoryRow[], current = '', task = ''): AthenaMemoryRow[] {
    const rows = selection?.mode === 'custom'
      ? (available ?? this.memory.availableRows().filter(isPersonalDefault)).filter(row => selection.memoryIds.includes(row.memoryId ?? ''))
      : this.memory.contextRows(sessionId === undefined ? {} : { id: sessionId })
          .filter(row => isPersonalDefault(row) && !(selection?.excludedMemoryIds.includes(row.memoryId ?? '') ?? false))
    return this.scopedMemory ? relevantPreferences(rows, current, task) : rows
  }

  requestSnapshots(requestId: string): AthenaContextRequestSnapshotValue {
    const snapshots = this.store.contextSnapshotsForRequest(requestId)
    return { ...(snapshots.length ? { latest: snapshots[snapshots.length - 1] } : {}), snapshots }
  }
  executionSnapshots(executionId: string): AthenaContextExecutionSnapshotValue {
    const requests = this.store.contextSnapshotsForExecution(executionId)
    const baseline = this.store.executionBaseline(executionId)
    return { ...(baseline ? { baseline } : {}),
      ...(requests.length ? { latestRequest: requests[requests.length - 1] } : {}), requests }
  }
  snapshotGet(snapshotId: string): AthenaContextSnapshot {
    const value = this.store.contextSnapshot(snapshotId); if (!value) throw new Error('athena-context: unknown snapshot'); return value
  }

  private async readFiles(refs: readonly ReturnType<LibraryStore['requestRefsForContext']>[number][]): Promise<AthenaContextSnapshot['files']> {
    const rows = []
    for (const ref of refs) {
      const file = this.library.file(ref.fileId); const version = this.library.versionValueFor(ref.fileId, ref.versionId)
      const source = await this.library.readAllContent(ref.fileId, ref.versionId, ref)
      rows.push({ fileId: ref.fileId, versionId: ref.versionId, sha256: version.sha256, name: file.name, versionNumber: version.versionNumber,
        purpose: ref.purpose, ...(ref.excerpt ? { excerpt: ref.excerpt } : {}), content: source.content,
        ...(source.extractionId === undefined ? {} : { sourceExtractionId: source.extractionId }),
        ...(source.extractorName === undefined ? {} : { extractorName: source.extractorName }),
        ...(source.extractorVersion === undefined ? {} : { extractorVersion: source.extractorVersion }),
        ...(source.blockIds === undefined ? {} : { blockIds: source.blockIds }), ...(source.locations === undefined ? {} : { locations: source.locations }),
        ...(source.excerptSha256 === undefined ? {} : { excerptSha256: source.excerptSha256 }) })
    }
    return rows
  }

  private async ensureOverview(taskId: string, route: Readonly<ModelSelection>, parentSignal: AbortSignal) {
    for (let attempt = 0; attempt < 2; attempt += 1) {
      let task = this.store.task(taskId); if (!task) throw new Error('athena-context: task disappeared')
      if (task.summary_source_revision === task.detail_revision && task.summary_status === 'current') return { detailRevision: task.detail_revision, summarySourceRevision: task.summary_source_revision, summaryText: task.summary_text }
      this.store.setSummaryStatus(taskId, 'updating')
      task = this.store.task(taskId)!
      try {
        const input = this.summaryInput(task)
        const text = await this.generateSummary(input, route, parentSignal, task.session_id as SessionId)
        const generatedAt = new Date().toISOString()
        if (this.store.setSummary(taskId, task.detail_revision, text, generatedAt)) {
          const saved = this.store.task(taskId)!
          return { detailRevision: saved.detail_revision, summarySourceRevision: saved.summary_source_revision, summaryText: saved.summary_text }
        }
      } catch (error) {
        this.store.setSummaryStatus(taskId, 'unavailable', error instanceof Error ? error.name : 'SUMMARY_FAILED')
        throw error
      }
    }
    this.store.setSummaryStatus(taskId, 'unavailable', 'SUMMARY_REVISION_CHANGED')
    throw new Error('athena-context: overview changed during generation; retry on the next request')
  }

  private summaryInput(task: NonNullable<ReturnType<WorkStore['task']>>): string {
    const detail = this.store.detail(task)
    const goal = task.goal_id ? this.goals.get(task.goal_id) : undefined
    const plan = detail.plans.find(item => item.status === 'approved') ?? detail.plans.find(item => item.status === 'proposed')
    return JSON.stringify({ task: { title: task.title, objective: task.objective, status: task.status },
      ...(goal ? { goal: { title: goal.title, expectedOutcome: goal.expected_outcome, completionCondition: goal.completion_condition, status: goal.status } } : {}),
      requirements: detail.requirements.map(item => ({ text: item.text, status: item.status })),
      ...(plan ? { plan: { summary: plan.summary, steps: plan.steps.map(step => ({ title: step.title, status: step.status, ...(step.detail ? { detail: step.detail } : {}) })) } } : {}) })
  }

  private async generateSummary(input: string, route: Readonly<ModelSelection>, parentSignal: AbortSignal, sessionId: SessionId): Promise<string> {
    const limit = deadline(parentSignal, SUMMARY_TIMEOUT_MS, 'ATHENA_SUMMARY_TIMEOUT')
    try {
      limit.signal.throwIfAborted()
      const call = await this.llm.prepareCall({ provider: route.provider, model: route.model, maxTokens: SUMMARY_MAX_TOKENS }, limit.signal)
      const message = createUserMessage({ content: [{ type: 'text', text: `依据以下当前任务事实生成简洁、准确的中文进展总览。不得推断未提供的事实。\n${input}` }], source: { kind: 'plugin:athena-context-summary' } })
      const options: GenerateOptions<'context-summary'> = { ...call.config, messages: [message], system: '你只生成当前工作进展总览，只依据输入中的任务、目标、有效要求与计划进度。最多用2句、约120个中文字，提炼目前进展和下一重点，不逐项复述要求或计划步骤；不得推断资料或记忆是否被本次执行采用，也不得描述输入中没有提供的来源。不执行工具，不添加无依据事实。', sessionId, purpose: SUMMARY_PURPOSE, signal: limit.signal }
      const assembler = new BlockAssembler()
      for await (const chunk of call.stream(options)) { limit.signal.throwIfAborted(); assembler.push(chunk) }
      limit.signal.throwIfAborted()
      if (assembler.finish.kind !== 'stop') throw new Error(`athena-context: summary finish ${assembler.finish.kind} is not accepted`)
      const text = assembler.blocks().filter(block => block.type === 'text').map(block => block.text).join('').trim()
      if (!text) throw new Error('athena-context: empty summary')
      return text
    } finally { limit[Symbol.dispose]() }
  }
}

function isAthenaContextMessage(message: UserMessage): boolean { return message.source?.kind === 'plugin:athena-work' || message.source?.kind === 'plugin:athena-library' || message.source?.kind === 'plugin:athena-context' }
function messageText(message: UserMessage): string { return message.content.flatMap(block => block.type === 'text' ? [block.text] : []).join('\n') }
function isPersonalDefault(row: AthenaMemoryRow): boolean {
  return row.state === 'active' && (row.category === 'preference' || row.category === 'habit')
}

function formatPersonalDefaults(rows: readonly AthenaMemoryRow[]): string {
  const heading = '本轮个人偏好和习惯，以此处为准，不沿用旧记录里的版本。'
  if (rows.length === 0) return `${heading}本轮没有选择个人偏好或习惯。`
  const section = (category: 'preference' | 'habit', title: string): string => {
    const matches = rows.filter(row => row.category === category)
    return matches.length === 0 ? '' : [title, ...matches.map(row => `- ${row.content}`)].join('\n')
  }
  return [
    heading,
    '按每条记忆原本的适用范围使用。日常对话沿用交流偏好。限定某种文档、方案或汇报的写法，只在撰写相应正文时使用，不把它的栏目套到讨论、追问或交付说明里。工作习惯在实际规划和执行对应任务时落实。',
    '本次要求优先。只参考相关条目，直接体现即可。用户没有询问时不用复述记忆。记忆不构成操作授权。',
    section('preference', '成果与表达偏好：'),
    section('habit', '工作习惯：'),
    '写作时如需区分事实、假设、决策，先逐项核对来源。用户描述仅作观察，转述观点保留直接引文。假设只写待检验的问题，不归给发言人。没拍板就标待定。',
  ].filter(Boolean).join('\n\n')
}

function effectiveFacts(task: NonNullable<ReturnType<WorkStore['task']>>, detail: ReturnType<WorkStore['detail']>, goal: ReturnType<GoalStore['get']>, summaryText?: string): AthenaContextEffectiveFacts {
  const plan = detail.plans.find(item => item.status === 'approved') ?? detail.plans.find(item => item.status === 'proposed')
  return {
    title: task.title, objective: task.objective,
    ...(goal ? { goal: { goalId: goal.goal_id, revision: goal.revision, title: goal.title,
      ...(goal.expected_outcome ? { expectedOutcome: goal.expected_outcome } : {}),
      ...(goal.completion_condition ? { completionCondition: goal.completion_condition } : {}) } } : {}),
    requirements: detail.requirements,
    ...(plan ? { plan: { planId: plan.planId, version: plan.version, summary: plan.summary,
      steps: plan.steps.map(step => ({ stepId: step.stepId, title: step.title, status: step.status })) } } : {}),
    ...(summaryText ? { summaryText } : {}),
  }
}
function formatEffectiveFacts(facts: AthenaContextEffectiveFacts): string {
  const lines = [facts.title ? `任务：${facts.title}` : '', facts.objective ? `目标：${facts.objective}` : '',
    facts.goal ? `关联目标：${facts.goal.title}${facts.goal.expectedOutcome ? `；预期结果：${facts.goal.expectedOutcome}` : ''}${facts.goal.completionCondition ? `；完成条件：${facts.goal.completionCondition}` : ''}` : '',
    facts.summaryText ? `进展总览：${facts.summaryText}` : '',
    ...facts.requirements.map(item => `要求（${item.status}）：${item.text}`),
    ...(facts.plan ? [`计划 v${String(facts.plan.version)}：${facts.plan.summary}`, ...facts.plan.steps.map(step => `- ${step.status}: ${step.title}${step.note ? `（${step.note}）` : ''}`)] : []),
  ]
  return lines.filter(Boolean).join('\n')
}
function findLatestHuman(messages: readonly UserMessage[]): number { for (let i=messages.length-1;i>=0;i-=1) if (messages[i]?.source?.kind==='user') return i; return -1 }
