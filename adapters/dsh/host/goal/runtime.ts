import { goalEvidenceInstructions } from '../../../../service/goal/analysis.ts'
/** Runtime route for isolated, durable goal suggestion turns. */

import { randomUUID } from 'node:crypto'
import type { Context } from '@deepseek-ai/cordis'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { goalMessage } from './message.ts'
import type { GoalStore } from '../../../../service/goal/store.ts'
import type { AthenaGoalAnalysisInput } from '../../../../contracts/types.ts'
import type { GoalPlanning, GoalPlanningContext } from '../../../../service/goal/planning.ts'
import type { WorkStore } from '../../../../service/work/store.ts'

interface ActiveGoalTurn { generationId: string; requestId: string; context?: GoalPlanningContext }

/** Owns suggestion-turn isolation and generation lifecycle completion. */
export class GoalRuntime {
  private readonly active = new Map<string, ActiveGoalTurn>()

  /** @param ctx - Host context with the session controller and event source. */
  constructor(private readonly ctx: Context, private readonly goals: GoalStore, private readonly work: WorkStore, private readonly planning?: GoalPlanning) {}

  /** Install durable turn tracking and clear process-local routing state on unload. */
  install(): () => void {
    const dispose = this.ctx.on('session/event', (session, event) => {
      if (event.type === 'turn/end') {
        const active = this.active.get(session.id)
        if (active !== undefined) {
          this.active.delete(session.id)
          this.goals.failGeneration(active.generationId, 'Suggestion turn ended before a complete batch was submitted')
        }
      }
      if (event.type !== 'user/message') return
      const source = (event.data as { source?: { kind?: string; generationId?: string; requestId?: string } } | undefined)?.source
      if (source?.kind !== 'plugin:athena-goal' || typeof source.generationId !== 'string' || typeof source.requestId !== 'string') return
      const generation = this.goals.generationForRequest(session.id, source.requestId)
      if (generation?.generation_id === source.generationId && generation.status === 'generating') {
        const current = this.active.get(session.id)
        this.active.set(session.id, { generationId: generation.generation_id, requestId: generation.request_id,
          ...(current?.context === undefined ? {} : { context: current.context }) })
      }
    })
    return () => { this.active.clear(); dispose() }
  }

  /** Whether this session is currently executing the isolated goal turn. @param sessionId - session to inspect. @returns true until that turn ends. */
  isGoalTurn(sessionId: string): boolean { return this.active.has(sessionId) }

  /** Current generation attached to the isolated turn. @param sessionId - session to inspect. @returns the active generation id, if any. */
  activeGeneration(sessionId: string): string | undefined { return this.active.get(sessionId)?.generationId }

  /** Start a suggestion turn only when the actual session Agent and work lane are idle. @param goalId - active goal for the prompt. @param sessionId - continuous conversation session. @returns the new generation id and initial status. */
  async suggest(goalId: string, sessionId: SessionId): Promise<{ generationId: string; status: 'generating' }> {
    if (this.active.has(sessionId)) throw new Error('athena-goal: a suggestion generation is already running')
    if (this.work.runningExecution(sessionId) !== undefined) throw new Error('athena-goal: another task is running in this session')
    const resolved = await this.ctx.sessionController.resolveAgent(sessionId)
    if ('error' in resolved) throw resolved.error
    const agent = resolved.agent
    if (agent.status !== 'idle') throw new Error('athena-goal: the session Agent is busy')
    const requestId = `athena-goal-${randomUUID()}`
    const generation = this.goals.startGeneration(goalId, sessionId, requestId)
    this.active.set(sessionId, { generationId: generation.generationId, requestId })
    try {
      const context = await this.planning?.prepare(goalId, sessionId)
      this.active.set(sessionId, { generationId: generation.generationId, requestId, ...(context === undefined ? {} : { context }) })
      const text = this.prompt(generation.generationId, goalId, sessionId) + (context === undefined ? '' : `

${context.text}`)
      agent.followup(goalMessage({
        form: 'suggestion-generation', generationId: generation.generationId,
        requestId, goalId, sections: [{ name: '目标工作建议上下文', text }],
      }, text))
    } catch (error) {
      this.active.delete(sessionId)
      this.goals.failGeneration(generation.generationId, 'Unable to queue the suggestion turn')
      throw error
    }
    return { generationId: generation.generationId, status: 'generating' }
  }

  /** Submit the complete suggestion array for the active goal turn. @param sessionId - session owning the current turn. @param generationId - batch identified in its plugin source. @param suggestions - complete proposed array, possibly empty. @returns whether it was first saved and persisted count. */
  submit(sessionId: string, generationId: string, suggestions: Parameters<GoalStore['completeGeneration']>[1], analysis?: AthenaGoalAnalysisInput): { saved: boolean; count: number } {
    const active = this.active.get(sessionId)
    if (active?.generationId !== generationId) throw new Error('athena-goal: no matching active suggestion turn')
    const generation = this.goals.generation(generationId)!
    if (this.planning !== undefined && generation.status !== 'ready') {
      if (analysis === undefined || active.context === undefined) throw new Error('请提交本轮当前情况、目标差距和下一步判断。')
      this.planning.save(generation.goal_id, generationId, analysis, active.context)
    }
    return this.goals.completeGeneration(generationId, suggestions)
  }

  /** Build a goal-only prompt from current Goal facts and linked task summaries. */
  private prompt(generationId: string, goalId: string, sessionId: string): string {
    const goal = this.goals.get(goalId)
    if (goal === undefined) throw new Error('athena-goal: unknown goal')
    const tasks = this.work.personalTasks(sessionId, { goalId })
    const linked = this.work.summaries(tasks).map((task, index) => ({ ...task, objective: tasks[index]!.objective }))
    const lines = [
      ...goalEvidenceInstructions,
      '结合所提供的资料正文、工作成果与上轮分析，判断当前情况、距离目标的差距，以及下一步应该开展的工作。',
      '建议应对应具体差距，说明输入材料、预期产物、完成方式和推荐助手。已有工作和成果可以继续引用。优先提出当前最值得做的几项工作。',
      '与上轮相比，说明哪些判断发生变化以及原因。首次分析说明优先推进顺序。',
      `generationId: ${generationId}`,
      `goalId: ${goal.goal_id}`,
      `goalRevision: ${String(goal.revision)}`,
      `目标：${goal.title}`,
      `预期结果：${goal.expected_outcome ?? '未填写'}`,
      `完成条件：${goal.completion_condition ?? '未填写'}`,
      '已有相关工作：',
      ...(linked.length === 0 ? ['（暂无）'] : linked.map(task => `- [${task.taskId}] ${task.title}；交付内容 ${task.objective}；复杂度 ${task.complexity}；状态 ${task.status}；${task.nextText}`)),
      '逐条对照已有工作的交付内容。若是同一项未关闭的工作，填写 matchTaskId 和 matchKind=same。若只需给它追加要求，填写 matchKind=supplement，objective 只写新增要求。理由中说明判断依据，不要展示 ID。没有明确匹配时省略这两个字段。已确认或已取消的工作不可复用。',
      '建议复杂度必须为 simple 或 complex；simple 表示用户发送后可直接执行，complex 表示先提交计划并等待用户批准。',
      '把 analysis（summary 当前情况、gaps 目标差距、changes 本次变化与下一步）和所有工作建议一次性提交给 athena_goal_suggestions，允许没有合适建议时提交空数组。不要调用工作登记工具、文件工具或 shell 工具。',
      '面向用户的回复只用简洁业务语言总结建议已生成并等待用户采纳；不要复述工具名称、内部 ID、JSON 或 Markdown 源码。内部标识仍可用于工具调用。',
    ]
    return lines.join('\n')
  }
}
