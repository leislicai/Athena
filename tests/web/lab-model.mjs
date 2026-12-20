/** Local, deterministic LLM for lab-agents.mjs. Never reads or forwards a credential. */
import { randomUUID } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { LlmAdapter } from '../../vendor/deepseek-harness/packages/llm/llm/lib/index.js'

export const name = 'athena-lab-smoke'
export const inject = ['llm']
const provider = 'athena-lab-smoke'
const model = 'local-text'
const report = event => console.log('athena-lab-smoke ' + event)

class LocalModel extends LlmAdapter {
  children = new Set()

  async listModels() { return [await this.resolveModel()] }
  async resolveModel() { return {provider, id:model, name:'本地合成测试', contextWindow:128000, defaultMaxTokens:8192} }

  async *stream({messages, tools, signal, sessionId, maxTokens}) {
    const last = messages.findLast(m => m.role === 'tool' || (m.role === 'user' && m.source.kind === 'user'))
    const input = last?.content.filter(block => block.type === 'text').map(block => block.text).join('\n') ?? ''
    const canDelegate = tools?.some(tool => tool.name === 'athena_delegate')
    let text
    if (this.children.has(sessionId)) {
      report('child')
      if (tools?.length || maxTokens !== 1536 || messages.map(m=>m.source.kind).join() !== 'system-prompt,user'
        || JSON.stringify(messages).includes(process.env.HOME) || input.includes('先前历史标记')) {
        report('unexpected-context')
        throw new Error('Unexpected child context')
      }
      const risk = input.includes('找出风险')
      const hang = input.includes('停止测试') || (risk && input.includes('超时测试'))
      try {
        await delay(hang ? 30000 : 250, undefined, {signal})
      } catch (error) {
        if (signal.aborted) report('aborted')
        throw error
      }
      text = risk ? '场地尚未确认。' : '原文确认周五举行。'
      report('child-finished')
    } else if (last?.role === 'tool') {
      if (canDelegate) report('unexpected-repeat')
      const facts = input.includes('原文确认周五举行。')
      if (facts && input.includes('场地尚未确认。')) text = '两项核对完毕，周五举行，场地待定。'
      else if (facts && input.includes('timeout')) text = '时间已核对，风险分析超时。'
      else if (input.includes('未分派')) text = '未分派，转为直接回复。'
      else throw new Error('Unexpected collaboration report')
    } else if (canDelegate && input.includes('发布会')) {
      const id = randomUUID()
      const tasks = [{role:'facts'}, {role:'risks', ...(input.includes('拒绝测试') ? {focus:'未提供的原文'} : {})}]
      const args = JSON.stringify({tasks})
      const name = 'athena_delegate'
      yield {type:'block-start', index:0, blockType:'tool-call'}
      yield {type:'tool-call-delta', index:0, id, name, argumentsDelta:args}
      yield {type:'block-end', index:0, block:{type:'tool-call', id, name, arguments:args}}
    } else {
      text = canDelegate ? '简单问题直接回复。' : '普通模式直接回复。'
    }
    if (text) {
      yield {type:'block-start', index:0, blockType:'text'}
      yield {type:'text-delta', index:0, text}
      yield {type:'block-end', index:0, block:{type:'text', text}}
    }
    yield {type:'usage', usage:{inputTokens:25,outputTokens:15,totalTokens:40}}
    yield {type:'finish', reason:{kind:text ? 'stop' : 'tool-calls'}}
  }
}

export function apply(ctx) {
  const adapter = new LocalModel()
  ctx.effect(() => ctx.llm.registerAdapter([provider], adapter), 'register synthetic Lab model')
  ctx.on('agent/created', ({agent}) => {
    if (agent.session.header.origin === 'subagent') adapter.children.add(agent.session.id)
  })
}
