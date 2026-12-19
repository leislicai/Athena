import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { openWorkDatabase } from '../../service/work/schema.ts'
import { WorkStore } from '../../service/work/store.ts'
import { LibraryStore } from '../../service/library/store.ts'
import { GoalStore } from '../../service/goal/store.ts'
import { GoalPlanning } from '../../service/goal/planning.ts'
import { GoalRuntime } from '../../adapters/dsh/host/goal/runtime.ts'
import type { goalMessage } from '../../adapters/dsh/host/goal/message.ts'

it('analyzes selected material, saves the analysis and creates goal work from its suggestion', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'athena-goal-planning-'))
  const db = await openWorkDatabase(':memory:')
  try {
    const work = new WorkStore(db)
    const library = new LibraryStore(db, join(directory, 'library'))
    const goals = new GoalStore(db, work)
    const goal = goals.create({ title: '确认窗口协同需求' })
    const file = join(directory, '调研纪要.md')
    const excerpt='窗口补充材料通过电话通知，办理人员无法查看补充进展。'
    writeFileSync(file, excerpt+'\n未选择的原文。')
    const imported = await library.importFile(file)
    library.link({ fileId: imported.file.fileId, versionId: imported.version.versionId, purpose: '调研资料', targetKind: 'goal', targetId: goal.goalId, excerpt })
    const planning = new GoalPlanning(() => directory, library, work)
    const sessionId = 'goal-planning-session' as SessionId
    let captured: ReturnType<typeof goalMessage> | undefined
    const agent = { session: { id: sessionId }, status: 'idle', followup(message: ReturnType<typeof goalMessage>) { captured = message } } as Agent
    const ctx = new Context().extend({ sessionController: { resolveAgent: async () => ({ agent }) } })
    const runtime = new GoalRuntime(ctx, goals, work, planning)
    const generation = await runtime.suggest(goal.goalId, sessionId)
    expect(captured?.content).toEqual(expect.arrayContaining([expect.objectContaining({ text: expect.stringContaining('办理人员无法查看补充进展') })]))
    expect(JSON.stringify(captured?.content)).not.toContain('未选择的原文')
    runtime.submit(sessionId, generation.generationId, [{ complexity: 'complex', title: '分析补充材料协同需求', objective: '形成补充材料流程和需求清单' }], {
      view: { kind: 'checklist', items: [{ label: '条件', state: 'unknown' }] },
      concerns: [{ title: '待核对', detail: '需要补充信息', state: 'dependency' }],
      summary: '现有协同依赖电话。', gaps: '需要明确补充材料的职责与进度展示。', changes: '先完成需求分析。',
    })
    const saved = new GoalPlanning(() => directory, library, work).read(goal.goalId)
    expect(saved).toMatchObject({ generationId: generation.generationId, summary: '现有协同依赖电话。', sources: [{ name: '调研纪要.md' }] })
    expect(saved?.view).toEqual({ kind: 'checklist', items: [{ label: '条件', state: 'unknown' }] })
    expect(saved?.concerns?.[0]?.state).toBe('dependency')
    expect((await planning.prepare(goal.goalId)).text).toContain('上轮分析')
    const suggestion = goals.suggestions(goal.goalId).suggestions[0]!
    const accepted = goals.accept({ suggestionId: suggestion.suggestionId, expectedRevision: goal.revision, sessionId })
    expect(accepted.task).toMatchObject({ goalId: goal.goalId, status: 'awaiting_start' })
  } finally {
    db.close()
    rmSync(directory, { recursive: true, force: true })
  }
})
