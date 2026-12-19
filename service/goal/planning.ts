import { normalizeAnalysis } from './analysis.ts'
/** Assemble goal materials and keep one readable planning document per goal. */
import { existsSync, mkdirSync, readFileSync, realpathSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { AthenaGoalAnalysis, AthenaGoalAnalysisInput, AthenaResourceLinkValue } from '../../contracts/types.ts'
import type { LibraryStore } from '../library/store.ts'
import type { WorkStore } from '../work/store.ts'
import { BUILTIN_ASSISTANTS, BUILTIN_SKILLS } from '../assistant/builtins.ts'

export interface GoalPlanningContext {
  readonly text: string
  readonly sources: AthenaGoalAnalysis['sources']
}

/** Uses the existing file registry and working directory. */
export class GoalPlanning {
  constructor(private readonly root: () => string, private readonly library: LibraryStore, private readonly work: WorkStore) {}

  /** @param goalId - stored goal identity. @returns current goal material references. */
  materials(goalId: string): AthenaResourceLinkValue[] {
    const items: AthenaResourceLinkValue[] = []
    let cursor: string | undefined
    do {
      const page = this.library.links('goal', goalId, cursor)
      items.push(...page.items)
      cursor = page.nextCursor
    } while (cursor !== undefined)
    return items
  }

  /** @param goalId - stored goal identity. @returns latest saved analysis. */
  read(goalId: string): AthenaGoalAnalysis | undefined {
    const file = this.file(goalId)
    if (!existsSync(file)) return undefined
    const first = readFileSync(file, 'utf8').split('\n')[0]!
    return normalizeAnalysis(JSON.parse(first.slice('<!-- athena-analysis '.length, -' -->'.length)) as AthenaGoalAnalysis)
  }

  /** @param goalId - goal to analyze. @returns actual materials, outcomes and previous analysis. */
  async prepare(goalId: string, sessionId?: string): Promise<GoalPlanningContext> {
    const selected = this.materials(goalId)
    const references = selected.map(link => ({ fileId: link.fileId, versionId: link.versionId, name: link.fileName }))
    const tasks = (sessionId ? this.work.personalTasks(sessionId) : this.work.tasks()).filter(task => task.goal_id === goalId)
    const outcomes: string[] = []
    for (const task of tasks) {
      const detail = this.work.detail(task)
      outcomes.push(JSON.stringify({ title: task.title, objective: task.objective, status: task.status, results: detail.results, requirements: detail.requirements }))
      let cursor: string | undefined
      do {
        const page = this.work.taskArtifactRecords(task.task_id, cursor)
        for (const artifact of page.rows) references.push({ fileId: artifact.file_id, versionId: artifact.version_id, name: artifact.name })
        cursor = page.nextCursor
      } while (cursor !== undefined)
    }
    const unique = [...new Map(references.map(ref => [`${ref.fileId}:${ref.versionId}`, ref])).values()]
    const documents: string[] = []
    for (const source of unique) {
      const citation = selected.find(ref => ref.fileId===source.fileId && ref.versionId===source.versionId)
      const value = await this.library.readAllContent(source.fileId, source.versionId, citation)
      documents.push(`资料《${source.name}》\n${value.content}`)
    }
    const previous = this.read(goalId)
    return { sources: unique, text: [
      '以下是本轮选定的业务材料与工作结果，结合目标分析它们的含义。',
      ...documents, '关联工作与处理结果', ...outcomes,
      previous === undefined ? '本轮为首次目标分析。' : `上轮分析\n${JSON.stringify(previous)}`,
      '日常工作由 Athena 直接处理。可选的专业助手与职责', ...BUILTIN_ASSISTANTS.filter(assistant => assistant.category !== 'general').map(assistant => `${assistant.name}：${assistant.description}`),
      '可参考的专业方法', ...BUILTIN_SKILLS.map(skill => `${skill.name}\n${skill.content}`),
    ].join('\n\n') }
  }

  /** @param goalId - goal. @param generationId - analysis batch. @param input - model analysis. @param context - adopted sources. */
  save(goalId: string, generationId: string, input: AthenaGoalAnalysisInput, context: GoalPlanningContext): AthenaGoalAnalysis {
    const analysis = { ...normalizeAnalysis(input), generationId, analyzedAt: new Date().toISOString(), sources: context.sources }
    const folder = join(this.root(), '.athena', 'goals', goalId)
    mkdirSync(folder, { recursive: true, mode: 0o700 })
    const file = this.file(goalId)
    const previous = this.read(goalId)
    const text = [`<!-- athena-analysis ${JSON.stringify(analysis)} -->`, '# 目标推进分析',
      `分析时间 ${analysis.analyzedAt}`, '## 当前情况', input.summary, '## 距离目标还缺什么', input.gaps,
      '## 本次变化与下一步', input.changes, '## 本轮使用的资料', ...context.sources.map(source => `- ${source.name}`),
      ...(previous === undefined ? [] : ['## 上轮分析简记', `${previous.analyzedAt}\n${previous.summary}\n${previous.changes}`]),
    ].join('\n\n')
    writeFileSync(`${file}.tmp`, text, { mode: 0o600 })
    renameSync(`${file}.tmp`, file)
    return analysis
  }

  /** Remove only the generated document after the goal transaction commits. */
  removeAnalysis(goalId: string): void {
    if (!/^[a-f0-9-]{36}$/i.test(goalId)) return
    const file = this.file(goalId)
    if (!existsSync(file) || realpathSync(file) !== join(realpathSync(this.root()), '.athena', 'goals', goalId, 'planning.md')) return
    if (readFileSync(file, 'utf8').startsWith('<!-- athena-analysis ')) unlinkSync(file)
  }

  private file(goalId: string): string { return join(this.root(), '.athena', 'goals', goalId, 'planning.md') }
}
