import { expect, it } from 'vitest'
import { tmpdir } from 'node:os'
import type { Context } from '@deepseek-ai/cordis'
import type { ToolDefinition } from '@deepseek-ai/dsh-tools'
import { installConversationCreationTools } from '../../adapters/dsh/host/goal/conversation-tools.ts'
import { GoalStore } from '../../service/goal/store.ts'
import { WorkRuntime } from '../../adapters/dsh/host/work/runtime.ts'
import { openWorkDatabase } from '../../service/work/schema.ts'
import { WorkStore } from '../../service/work/store.ts'

it('creates goals and unstarted tasks through the conversation tools', async () => {
  const db = await openWorkDatabase(':memory:')
  try {
    const tools = new Map<string, ToolDefinition>()
    const ctx = { tools: { register: (tool: ToolDefinition) => tools.set(tool.name, tool) } } as unknown as Context
    const work = new WorkStore(db)
    const goals = new GoalStore(db, work)
    const runtime = new WorkRuntime(ctx, work, goals, () => false, undefined, undefined, undefined, tmpdir())
    installConversationCreationTools(ctx, goals, runtime)
    const sessionId = 'personal-session'
    const goal = tools.get('athena_conversation_create_goal')!
    const task = tools.get('athena_conversation_create_task')!
    const args = { title: '梳理常见问题', objective: '形成一份问题清单', complex: true }
    const exec = { agent: { session: { id: sessionId, header: { origin: 'user' } } } } as unknown as Parameters<typeof goal.execute>[1]

    await expect(goal.execute({ title: '完善办事指南' }, exec)).rejects.toThrow('请在个人对话')
    runtime.remember(work.upsertBinding({ requestId: 'create-from-chat', sessionId, origin: 'human', userSeq: 12 }))
    await goal.execute({ title: '完善办事指南', expectedOutcome: '提高一次办成率' }, exec)
    await expect(task.execute({ ...args, goalTitle: '不存在的目标' }, exec)).rejects.toThrow('没有找到')
    await task.execute({ ...args, goalTitle: '完善办事指南' }, exec)
    await task.execute({ title: '准备会议', objective: '列出议题', complex: false }, exec)

    const [savedGoal] = goals.list()
    expect(savedGoal).toMatchObject({ title: '完善办事指南', expectedOutcome: '提高一次办成率' })
    const created = work.events(0).filter(event => event.type === 'task.started').map(event => work.task(event.taskId!)!)
    expect(created).toMatchObject([
      { title: '梳理常见问题', origin_user_seq: 12, goal_id: savedGoal!.goalId, status: 'awaiting_start', complexity: 'complex' },
      { title: '准备会议', goal_id: null, status: 'awaiting_start', complexity: 'simple' },
    ])
    expect(work.runningExecution(sessionId)).toBeUndefined()
    expect(work.focusTaskId()).toBeUndefined()
  } finally { db.close() }
})
