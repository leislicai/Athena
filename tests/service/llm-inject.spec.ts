import { describe, expect, it } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { LlmRuntime } from '@deepseek-ai/dsh-llm'
import { AthenaAppApi } from '../../adapters/dsh/host/index.ts'

describe('Athena Cordis service dependencies', () => {
  it('declares runtime services used by assistant validation and resolves the injected LLM service', async () => {
    expect(AthenaAppApi.inject).toContain('llm')
    expect(AthenaAppApi.inject).toEqual(expect.arrayContaining(['skills', 'agentPresets', 'agents']))
    const ctx = new Context()
    const llmFiber = ctx.plugin(LlmRuntime)
    await llmFiber
    let receivedRuntime = false
    const consumerFiber = ctx.plugin({ inject: ['llm'], apply(pluginCtx) { receivedRuntime = pluginCtx.llm instanceof LlmRuntime } })
    await consumerFiber
    expect(receivedRuntime).toBe(true)
    await consumerFiber.dispose()
    await llmFiber.dispose()
  })
})
