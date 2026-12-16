import { onTestFinished } from 'vitest'
import { expect, it } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import * as NativeToolExecutor from '@deepseek-ai/dsh-tool-executor-native'
import AgentRegistry from '@deepseek-ai/dsh-agent'
import AgentLoop from '@deepseek-ai/dsh-agent-loop'
import LlmRuntime, { createUserMessage } from '@deepseek-ai/dsh-llm'
import SessionStore, { SessionId } from '@deepseek-ai/dsh-session'
import SessionProjections from '@deepseek-ai/dsh-session-projection'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import Tools, { defineTool } from '@deepseek-ai/dsh-tools'
import { assistantContextProjection, isAssistantContextEvent } from '../../adapters/dsh/host/assistant/message.ts'
import { MockAdapter, textResponse, toolCallResponse } from '../../../core/agent-loop/tests/mock-adapter.ts'

it('replaces prior temporary assistant context in the actual request while retaining user and M3 context', async () => {
  const ctx = new Context()
  onTestFinished(() => ctx.fiber.dispose())
  await ctx.plugin(LlmRuntime)
  await ctx.plugin(SessionStore)
  await ctx.plugin(SessionProjections)
  await ctx.plugin(SystemPrompt)
  await ctx.plugin(Tools)
  await ctx.plugin(NativeToolExecutor)
  await ctx.plugin(AgentRegistry)
  await ctx.plugin(AgentLoop, { agents: [] })
  ctx.sessions.registerMessageProjection(assistantContextProjection)

  const adapter = new MockAdapter([toolCallResponse('assistant-context-call', 'echo', {}), textResponse('done')])
  ctx.llm.registerAdapter(['mock'], adapter)
  ctx.tools.register(defineTool({
    name: 'echo', description: 'Test tool.', parameters: {},
    output: { schema: { type: 'string' }, render: (_args, value) => [{ type: 'text', text: value }] },
    execute: async () => 'ok',
  }))

  const agent = await ctx.agentLoop.create(SessionId('assistant-context-projection'), { provider: 'mock', model: 'mock' })
  let stepCount = 0
  ctx.on('agent/step-setup', async ({ agent: current }, next) => {
    const setup = await next()
    const events = new Map(current.session.snapshotEvents().map(event => [event.seq, event]))
    const priorContextSeqs = current.session.surface.nodes.filter((seq) => {
      const event = events.get(seq)
      return event !== undefined && isAssistantContextEvent(event)
    })
    if (priorContextSeqs.length > 0) current.session.append('athena-assistant/context-replaced', { seqs: priorContextSeqs })
    stepCount += 1
    const message = createUserMessage({ content: [{ type: 'text', text: `assistant-method-step-${String(stepCount)}` }], source: {
      kind: 'plugin:athena-assistant', assistantId: 'assistant-test', assistantVersionId: 'version-test',
      requestId: 'request-test', methodSnapshotId: 'method-test', skillHashes: [],
    } })
    return { ...setup, contextMessages: [message], allowedToolNames: ['echo'] }
  })
  ctx.on('agent/pre-step', async (_payload, next) => {
    const decision = await next()
    return decision.kind === 'enter' ? { ...decision, messages: [...decision.messages,
      createUserMessage({ content: [{ type: 'text', text: `m3-context-step-${String(stepCount)}` }], source: { kind: 'user' } })] } : decision
  })

  agent.followup(createUserMessage({ content: [{ type: 'text', text: 'preserve-this-user-request' }], source: { kind: 'user' } }))
  await agent.whenIdle()
  const requests = adapter.requests.map(request => JSON.stringify(request.messages))
  expect(requests).toHaveLength(2)
  expect(requests[0]).toContain('assistant-method-step-1')
  expect(requests[1]).not.toContain('assistant-method-step-1')
  expect(requests[1]?.match(/assistant-method-step-2/gu)).toHaveLength(1)
  expect(requests[1]).toContain('preserve-this-user-request')
  expect(requests[1]).toContain('m3-context-step-2')
  expect(agent.session.requestHeader()?.tools?.map(tool => tool.name)).toEqual(['echo'])
})
