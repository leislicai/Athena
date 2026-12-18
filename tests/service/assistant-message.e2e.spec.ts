import { fileURLToPath } from 'node:url'
import { loadOverlayPatches } from '@deepseek-ai/dsh-app-boot'
import { onTestFinished } from 'vitest'
import { AssistantRuntime } from '../../adapters/dsh/host/assistant/runtime.ts'
import { AssistantStore } from '../../service/assistant/store.ts'
import { PersonalIdentity } from '../../service/assistant/identity.ts'
import { WorkStore } from '../../service/work/store.ts'
import { openWorkDatabase } from '../../service/work/schema.ts'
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

async function conversationHost() {
  const profile = loadOverlayPatches('athena', fileURLToPath(new URL('../../app/cordis.patch.yml', import.meta.url)))
  const persona = profile.find(row => row.id === 'system-prompt')?.config
  expect(persona).toBeDefined()
  const ctx = new Context()
  onTestFinished(() => ctx.fiber.dispose())
  await ctx.plugin(LlmRuntime)
  await ctx.plugin(SessionStore)
  await ctx.plugin(SessionProjections)
  await ctx.plugin(SystemPrompt, persona)
  await ctx.plugin(Tools)
  await ctx.plugin(NativeToolExecutor)
  await ctx.plugin(AgentRegistry)
  await ctx.plugin(AgentLoop, { agents: [] })
  ctx.sessions.registerMessageProjection(assistantContextProjection)
  return ctx
}

it('keeps Athena in main and side requests across professional work, old versions and display-name changes', async () => {
  const db = await openWorkDatabase(':memory:')
  onTestFinished(() => db.close())
  const ctx = await conversationHost()
  const work = new WorkStore(db)
  const profiles = new AssistantStore(db, action => work.atomic(action))
  profiles.seedBuiltins()
  const identity = new PersonalIdentity(db)
  const runtime = new AssistantRuntime(ctx, profiles, work, undefined, undefined, () => identity.guidance())
  const old = profiles.list('general')[0]!
  // Simulate a pre-upgrade work that explicitly retained its original version.
  db.prepare(`UPDATE athena_assistant_versions SET config_json=json_set(config_json,
    '$.name','通用助手','$.description','旧的职责清单','$.role','你是用户的个人工作助手。') WHERE version_id=?`).run(old.headVersionId)
  profiles.seedBuiltins()
  const adapter = new MockAdapter(Array.from({ length: 6 }, () => textResponse('ok')))
  ctx.llm.registerAdapter(['mock'], adapter)
  const main = await ctx.agentLoop.create(SessionId('main-identity'), { provider: 'mock', model: 'mock' })
  const side = await ctx.agentLoop.create(SessionId('side-identity'), { provider: 'mock', model: 'mock' })
  work.addSideSession(main.session.id, 'topic', side.session.id)
  ctx.on('agent/step-setup', async (input, next) => ({ ...await next(), ...await runtime.setup(input) }))
  async function send(agent: typeof main, rpcId: string, text: string) {
    const index = adapter.requests.length
    agent.followup(createUserMessage({ content: [{ type: 'text', text }], source: { kind: 'user', rpcId } }))
    await agent.whenIdle()
    expect(adapter.requests).toHaveLength(index + 1)
    const messages = adapter.requests[index]!.messages
    const system = JSON.stringify(messages[0])
    expect(system).toContain('你是 Athena。')
    expect(system).toContain('本轮底层模型是 mock')
    expect(system).not.toMatch(/DeepSeek Harness|coding agent/u)
    // History retains provenance (including skill hashes) even after its prompt text is removed.
    const body = JSON.stringify(messages.slice(1).map(message => message.content))
    expect(body).toContain(text)
    expect(body).not.toMatch(/通用助手|个人工作助手|旧的职责清单|助手：/u)
    expect(body.match(/直接说名字/gu)).toHaveLength(1)
    return body
  }
  await send(side, 'hello', '你好，你说谁')
  profiles.setRequestSelection(side.session.id, 'legacy', old.assistantId, old.headVersionId)
  const pinned = await send(side, 'legacy', '你是谁')
  expect(pinned).toContain('日常工作整理')
  expect(runtime.bindingForRequest(side.session.id, 'legacy')?.versionId).toBe(old.headVersionId)
  expect(profiles.version(old.headVersionId).name).toBe('通用助手')
  const method = await send(main, 'design', '帮我做交互原型，你是谁？')
  expect(method).toContain('交互原型设计')
  expect(method).toContain('不改变你的名字')
  expect(method).not.toContain('你好，你说谁')
  identity.save({ ...identity.get(), name: '小雅', style: '说话简短' })
  expect(await send(main, 'alias', '怎么称呼你？')).toContain('小雅')
  identity.save({ ...identity.get(), name: 'Athena', style: '' })
  expect(await send(main, 'reset', '你叫什么？')).not.toMatch(/小雅|说话简短|交互原型设计/u)

  const daily = profiles.list('general')[0]!
  const custom = profiles.create({ ...profiles.get(daily.assistantId).head, name: '预算助手', role: '预算助手',
    description: '逐行复核金额', instructions: '逐行复核金额', skillNames: [], toolNames: ['read'] }, [])
  profiles.setRequestSelection(main.session.id, 'custom', custom.assistant.assistantId, custom.version.versionId)
  const personal = await send(main, 'custom', '你是谁，能帮我复核这笔预算吗？')
  expect(personal).not.toContain('预算助手')
  expect(personal.match(/逐行复核金额/gu)).toHaveLength(1)
  expect(runtime.bindingForRequest(main.session.id, 'custom')?.toolNames).toEqual(['read'])
})

it('replaces prior temporary assistant context in the actual request while retaining user and M3 context', async () => {
  const ctx = await conversationHost()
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
