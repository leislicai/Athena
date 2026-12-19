import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, onTestFinished, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import * as NativeToolExecutor from '@deepseek-ai/dsh-tool-executor-native'
import AgentRegistry from '@deepseek-ai/dsh-agent'
import AgentLoop from '@deepseek-ai/dsh-agent-loop'
import LlmRuntime, { createUserMessage } from '@deepseek-ai/dsh-llm'
import SessionStore, { SessionId } from '@deepseek-ai/dsh-session'
import SessionProjections from '@deepseek-ai/dsh-session-projection'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import Tools, { defineTool } from '@deepseek-ai/dsh-tools'
import { MockAdapter, textResponse, toolCallResponse } from '../../../core/agent-loop/tests/mock-adapter.ts'
import { GoalStore } from '../../service/goal/store.ts'
import { LibraryStore } from '../../service/library/store.ts'
import { LibraryRuntime } from '../../adapters/dsh/host/library/runtime.ts'
import { WorkRuntime } from '../../adapters/dsh/host/work/runtime.ts'
import { ConversationWork } from '../../adapters/dsh/host/work/conversation-work.ts'
import { WorkStore } from '../../service/work/store.ts'
import { openWorkDatabase } from '../../service/work/schema.ts'

it.each([false, true])('resolves and continues one work item, cross-chat=%s', async crossChat => {
  const root = mkdtempSync(join(tmpdir(), 'athena-conversation-work-'))
  const db = await openWorkDatabase(':memory:')
  const ctx = new Context()
  onTestFinished(async () => {
    await ctx.fiber.dispose()
    db.close()
    rmSync(root, { recursive: true, force: true })
  })

  await ctx.plugin(LlmRuntime)
  await ctx.plugin(SessionStore)
  await ctx.plugin(SessionProjections)
  await ctx.plugin(SystemPrompt)
  await ctx.plugin(Tools)
  await ctx.plugin(NativeToolExecutor)
  await ctx.plugin(AgentRegistry)
  await ctx.plugin(AgentLoop, { agents: [] })

  const sessionId = SessionId('athena-work-routing')
  const work = new WorkStore(db)
  const owner = crossChat ? 'main' : sessionId
  if (crossChat) work.addSideSession(owner, 'visit', sessionId)
  const goals = new GoalStore(db, work)
  const library = new LibraryStore(db, join(root, 'materials'), work)
  const goal = goals.create({ title: '行业试点', expectedOutcome: '落地试点' })
  const b = work.createTask({ title: 'B · 预算梳理', objective: '形成试点预算清单', goalId: goal.goalId, sessionId: owner, complex: true })
  const c = work.createTask({ title: '整理莲湖拜访待办', objective: '调整客户访谈方案', sessionId: owner, complex: true, awaitingStart: true })
  const plan = work.createPlan(b.task_id, '核对并发出预算清单', [{ title: '核对金额', expectedOutput: '预算清单' }])
  work.approvePlan(plan.plan_id, plan.version)
  const path = join(root, 'budget.md')
  writeFileSync(path, 'B 专用预算数据 8300')
  const file = await library.importFile(path)
  library.setSelection(b.task_id, [{ fileId: file.file.fileId, versionId: file.version.versionId, purpose: '预算依据' }], 0)
  const execution = work.startExecution({ taskId: b.task_id, sessionId: owner, planId: plan.plan_id, planVersion: plan.version })
  library.freezeExecution(execution.execution_id, b.task_id)
  work.setExecution(execution.execution_id, { status: 'paused' })
  work.updateTask(b.task_id, { status: 'paused' })
  work.setFocus(c.task_id)
  const interviewPath = join(root, 'interview.md')
  const excerpt='访谈限定三位窗口人员，每位二十分钟。'
  writeFileSync(interviewPath, excerpt+'\n未选的第二段。')
  const interview = await library.importFile(interviewPath)
  library.setSelection(c.task_id, [{ fileId: interview.file.fileId, versionId: interview.version.versionId, purpose: '访谈安排',excerpt }], 0)

  const adapter = new MockAdapter([
    textResponse('三个工作日。'),
    toolCallResponse('summarize-c', 'athena_conversation_work', { action: 'summary', taskRef: '整理莲湖拜访待办' }),
    textResponse('访谈方案待开始。'),
    toolCallResponse('revisit-c', 'athena_conversation_work', { action: 'summary', taskRef: c.task_id, sourceName: 'interview.md' }),
    textResponse('三位，每人二十分钟。'),
    toolCallResponse('summarize-b', 'athena_conversation_work', { action: 'summary', taskRef: b.task_id }),
    textResponse('预算梳理已暂停。'),
    toolCallResponse('read-c', 'athena_conversation_work', { action: 'summary', taskRef: c.task_id }),
    toolCallResponse('continue-b', 'athena_conversation_work', { action: 'continue', taskRef: b.task_id }),
    textResponse('访谈方案待开始，预算梳理已排队。'),
    toolCallResponse('finish-b', 'finish_test_work', {}),
    textResponse('预算清单整理好了。'),
    textResponse('把访谈开场改短。'),
  ])
  ctx.llm.registerAdapter(['mock'], adapter)
  const agent = await ctx.agentLoop.create(sessionId, { provider: 'mock', model: 'mock' })
  ctx.provide('sessionController' as never, { resolveAgent: async (id: string) => { expect(id).toBe(sessionId); return { agent } } } as never)
  ctx.provide('workingDirectory' as never, { set: async () => {} } as never)
  const runtime = new WorkRuntime(ctx, work, goals, undefined, new LibraryRuntime(library), undefined, undefined, join(root, 'works'))
  runtime.install()
  const resumeB = vi.fn(async (taskId: string, requestId: string, _instruction?: string, target?: string) => {
    expect(target).toBe(sessionId)
    expect(taskId).toBe(b.task_id)
    work.setExecution(execution.execution_id, { status: 'running', session_id: sessionId })
    work.updateTask(b.task_id, { status: 'running' })
    await runtime.followup(work.task(taskId)!, '接着核对预算金额。', execution.execution_id, requestId)
  })
  const router = new ConversationWork(ctx, work, goals, library, runtime, resumeB)
  router.install()
  ctx.tools.register(defineTool({
    name: 'finish_test_work', description: 'Record the test result.', parameters: {},
    output: { schema: { type: 'string' }, render: (_args, value) => [{ type: 'text', text: value }] },
    execute: async () => {
      const binding = runtime.bindingOf(sessionId)!
      expect(binding.task_id).toBe(b.task_id)
      work.report(execution.execution_id, { status: 'done', summary: '预算已核对。' }, binding.turn_seq ?? undefined)
      return 'done'
    },
  }))

  const send = async (rpcId: string, text: string) => {
    agent.followup(createUserMessage({ source: { kind: 'user', rpcId }, content: [{ type: 'text', text }] }))
    await agent.whenIdle()
  }
  await send('general', '三个工作日里有几个工作日？')
  expect(work.conversation(sessionId).discussionTaskIds).toEqual([])
  expect(work.binding('general')?.task_id).toBeNull()
  expect(JSON.stringify(adapter.requests[0]?.messages)).not.toContain('访谈限定三位窗口人员')

  if (crossChat) expect(JSON.stringify(adapter.requests[0]?.messages)).not.toContain('整理莲湖拜访待办')
  await send('first-c', '整理莲湖拜访待办这个工作，后续怎么推进？')
  expect(work.conversation(sessionId).discussionTaskIds).toEqual([c.task_id])
  await send('implicit-c', '那安排了几个人？')
  expect(JSON.stringify(adapter.requests[3]?.messages)).toContain('previous\\":true')
  expect(JSON.stringify(adapter.requests[4]?.messages)).toContain('访谈限定三位窗口人员')
  expect(JSON.stringify(adapter.requests[4]?.messages)).not.toContain('未选的第二段')
  expect(work.conversation(sessionId).discussionTaskIds).toEqual([c.task_id])

  await send('switch-b', '预算梳理现在是什么状态？')
  expect(work.conversation(sessionId).discussionTaskIds).toEqual([b.task_id])
  expect(work.conversationActions(sessionId)).toEqual([])

  await send('ask-b', '客户访谈方案进度怎么样？同时继续推进预算梳理。')
  expect(work.conversation(sessionId).discussionTaskIds).toEqual([c.task_id, b.task_id])
  await vi.waitFor(() => {
    expect(work.conversation(sessionId).actions?.[0]).toMatchObject({
      sourceRequestId: 'ask-b', taskId: b.task_id, status: 'awaiting_result', goalTitle: '行业试点',
      nextStep: '核对金额', expectedOutput: '预算清单', inputs: [{ name: 'budget.md' }], resultSummary: '预算已核对。',
    })
  })
  expect(resumeB).toHaveBeenCalledOnce()
  expect(JSON.stringify(adapter.requests[10]?.messages)).toContain('B 专用预算数据 8300')
  expect(work.focusTaskId()).toBe(c.task_id)
  expect(work.task(b.task_id)?.session_id).toBe(owner)
  expect(work.conversation(sessionId).results).toHaveLength(1)
  if (crossChat) {
    expect(work.conversation(owner).results).toHaveLength(0)
    expect(work.conversation(owner).actions).toHaveLength(0)
  }

  work.upsertBinding({ requestId: 'follow-c', sessionId, taskId: c.task_id, origin: 'human' })
  work.setFocus(b.task_id)
  agent.followup(createUserMessage({ source: { kind: 'user', rpcId: 'follow-c' }, content: [{ type: 'text', text: '把开场改短。' }] }))
  await agent.whenIdle()
  expect(work.binding('follow-c')?.task_id).toBe(c.task_id)
  expect(work.binding('follow-c')?.execution_id).toBeNull()
  work.createTask({ title: c.title, objective: '另一个客户', sessionId, complex: true })
  work.createTask({ title: c.title, objective: '其他空间', sessionId: 'foreign', complex: true })
  const ambiguous = await router.apply(agent, 'continue', c.title)
  expect(ambiguous).toContain('找到多项')
  expect(ambiguous).toContain('另一个客户')
  expect(ambiguous).not.toContain('其他空间')
  expect(work.conversationActions(sessionId)).toHaveLength(1)
})
