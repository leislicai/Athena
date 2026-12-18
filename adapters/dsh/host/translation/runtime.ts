import { preferenceAllowed, savedPreference } from '../../../../service/translation/preferences.ts'
import { approvedRevision, reviewEdit, wantsReview, wantsStop } from '../../../../service/translation/review.ts'
import type { Scope } from '../../../../contracts/translation.ts'
import { advanceIntent, describeIntent, needsInterpretation } from '../../../../service/translation/dialogue.ts'
import { interpret } from './interpret.ts'
import type { LlmRuntime } from '@deepseek-ai/dsh-llm'
import type { ModelSelection, PreStepDecision } from '@deepseek-ai/dsh-agent'
import type { UserMessage } from '@deepseek-ai/dsh-llm'
import type { Guidance, IntentChange } from '../../../../contracts/translation.ts'
import { decideClarification } from '../../../../service/translation/clarification.ts'
import { describeGuidance } from '../../../../service/translation/expression.ts'
import type { BindingRow, WorkStore } from '../../../../service/work/store.ts'
import { workMessage } from '../work/message.ts'

export function humanText(message: UserMessage): string | undefined {
  if (message.source.kind !== 'user') return undefined
  return message.content.flatMap(part => part.type === 'text' ? [part.text] : []).join('\n')
}

/** Keep suggested guidance separate from the user message that can authorize a tool. */
export class TranslationRuntime {
  private readonly previews = new Map<string, { request: string; scope?: Scope; stop: boolean; invalidate: boolean; expected?: string; body?: string }>()
  private readonly prepared = new Map<string, { request: string; guidance: Guidance; intent?: IntentChange; preference?: string; used?: boolean }>()
  private readonly active = new Map<string, { request: string; guidance: Guidance; intent?: IntentChange; preference?: string; used?: boolean }>()
  private readonly store: WorkStore
  constructor(store: WorkStore) { this.store = store }

  async prepare(binding: BindingRow, step: PreStepDecision, llm: LlmRuntime, route: Readonly<ModelSelection>, signal: AbortSignal): Promise<PreStepDecision> {
    if (step.kind !== 'enter' || binding.origin !== 'human') return step
    const index = step.messages.findLastIndex(m => m.source.kind === 'user')
    const human = step.messages[index]
    if (!human || human.source.kind !== 'user' || !('rpcId' in human.source) || human.source.rpcId !== binding.request_id) return step
    const previous = this.store.translation.report(binding.session_id, binding.task_id)
    const text = humanText(human)!
    const prior = this.store.translation.intent(binding.session_id, binding.task_id)
    const extract = process.env.ATHENA_TRANSLATION_PARSE === '1' && needsInterpretation(text)
    const suggestion = extract ? await interpret(llm, route, text, signal) : undefined
    if (signal.aborted) return step
    const intent = advanceIntent({ text, requestId: binding.request_id, ...(prior ? { previous: prior } : {}),
      ...(suggestion ? { suggestion } : {}), failed: extract && !suggestion,
      ambiguousVersion: /(?:这份|这个|原件).{0,6}覆盖|覆盖回去/u.test(text) })
    const side = binding.session_id
    const main = this.store.mainFor(side)
    const book = this.store.translation.reviews
    const old = main !== side ? book.current(side) : undefined
    const pending = old?.status === 'draft'
    const held = old?.status === 'pending' || old?.status === 'unknown'
    const stop = !!old && wantsStop(text)
    const scope = process.env.ATHENA_TRANSLATION_REVIEW === '1' && side !== main && !held && !stop
      ? wantsReview(text) ?? (pending && reviewEdit(text) ? (/只发文字|不带|不要附件|仅文字/u.test(text) ? 'text-only' : old.scope) : undefined)
      : undefined
    const invalidate = pending && (!!scope || !!intent?.frame.active.noSend)
    const confirm = pending && approvedRevision(text) === old.revision
    const waiting = (pending || held) && /主聊|收到了?没|发了没/u.test(text) && !confirm
    if (scope || stop || invalidate) this.previews.set(side, { request: binding.request_id, stop, invalidate, ...(scope ? { scope } : {}) })
    const preference = process.env.ATHENA_TRANSLATION_SCOPED_MEMORY === '1' && savedPreference(text) ? text : undefined
    if (!preference && !scope && !stop && !waiting && !intent && !previous && !/汇报|问我|访谈|采访我|向我提问/u.test(text)) return step
    const task = binding.task_id ? this.store.task(binding.task_id) : undefined
    const requirements = task ? [task.objective, ...this.store.requirements(task.task_id)
      .filter(r => r.status === 'open').map(r => r.text)] : []
    const materials = step.messages.flatMap(m => m.source.kind === 'plugin:athena-library'
      && (m.source.requestId === binding.request_id || (binding.execution_id && m.source.executionId === binding.execution_id))
      ? m.content.flatMap(part => part.type === 'text' ? [part.text] : []) : [])
    const guidance = decideClarification({ text, requirements, materials, ...(previous ? { previous } : {}) })
    this.prepared.set(binding.session_id, { request: binding.request_id, guidance, ...(intent ? { intent } : {}), ...(preference ? { preference } : {}) })
    if (guidance.action === 'pass' && !intent && !scope && !stop && !waiting) return step
    const previewNote = scope ? '只写将要投递的独立汇总正文。不得调用发送工具，不加说明或回执。用户会在预览中核对版本。'
      : stop ? '用户已要求停止后续投递。已提交的原操作仍需核对回执，不能声称已撤回。'
      : waiting ? '当前有待确认的汇总或未核实的回执。只提示用户核对下方版本与回执，不调用发送工具。' : ''
    const instruction = [previewNote, intent ? describeIntent(intent) : '', intent?.question ? '' : describeGuidance(guidance)].filter(Boolean).join('\n')
    const clarification = intent?.question ? { question: intent.question, options: intent.options ?? [] }
      : guidance.action === 'ask' ? { question: guidance.question, options: guidance.options } : undefined
    const hint = workMessage({
      form: 'snapshot', requestId: binding.request_id, taskId: binding.task_id ?? undefined,
      ...(clarification ? { clarification } : {}),
      sections: [{ name: intent ? '本轮目标和有效要求' : '汇报准备', text: instruction }],
    }, instruction)
    const messages = [...step.messages]
    messages.splice(index, 0, hint)
    return { ...step, messages }
  }

  /** Persist only after a real, matching human message was admitted. */
  admitted(binding: BindingRow): void {
    const prepared = this.prepared.get(binding.session_id)
    this.active.delete(binding.session_id)
    const preview = this.previews.get(binding.session_id)
    if (preview && preview.request === binding.request_id && binding.origin === 'human') {
      const book = this.store.translation.reviews
      const old = book.current(binding.session_id)
      if (old && preview.stop) book.stop(old.side, old.destinationId, old)
      else if (old && preview.invalidate) book.invalidate(old)
      const after = book.current(binding.session_id)
      if (after) preview.expected = after.token
    }
    if (!prepared || prepared.request !== binding.request_id || binding.origin !== 'human') {
      this.store.translation.suspendOtherTasks(binding.session_id, binding.task_id)
      return
    }
    this.prepared.delete(binding.session_id)
    this.active.set(binding.session_id, prepared)
    // A proposed question may be skipped if more context arrives or the turn aborts.
    this.store.atomic(() => {
      if (prepared.intent) this.store.translation.rememberIntent(binding.session_id, binding.task_id, binding.request_id, prepared.intent.frame)
      this.store.translation.record(binding.session_id, binding.task_id, binding.request_id,
        prepared.guidance.action === 'draft' ? prepared.guidance.state : undefined)
    })
  }

  replied(binding: BindingRow | undefined, content: readonly unknown[]): void {
    if (!binding) return
    const current = this.active.get(binding.session_id)
    if (!current || current.request !== binding.request_id) return
    const guidance = current.guidance
    const text = content.flatMap(block => {
      if (!block || typeof block !== 'object' || !('type' in block) || block.type !== 'text'
        || !('text' in block) || typeof block.text !== 'string') return []
      return [block.text]
    }).join('\n')
    const preview = this.previews.get(binding.session_id)
    if (preview?.request === binding.request_id && preview.scope && text.trim() && text.length <= 12000) preview.body = text
    if (guidance.action === 'ask' && !current.intent?.question && text.includes(guidance.question)) {
      this.store.atomic(() => this.store.translation.record(binding.session_id, binding.task_id, binding.request_id, guidance.state))
    }
  }

  inChat(binding: BindingRow | undefined): boolean {
    if (!binding) return false
    const active = this.active.get(binding.session_id)
    return active?.request === binding.request_id && (active.guidance.action !== 'pass' || !!active.intent?.question)
  }

  guard(binding: BindingRow | undefined, name: string, args: unknown): string | undefined {
    const current = binding ? this.active.get(binding.session_id) : undefined
    if (process.env.ATHENA_TRANSLATION_SCOPED_MEMORY === '1' && ['athena_memory_suggest','athena_memory_remember_explicit'].includes(name)) {
      if (name !== 'athena_memory_remember_explicit' || binding?.origin !== 'human' || current?.request !== binding.request_id ||
          !current.preference || current.used || !preferenceAllowed(current.preference, args)) {
        return '没有保存。本次只支持本人明确要求记住的周报表达偏好，不能从对话推断或扩大适用范围。'
      }
      current.used = true
    }
    if (!binding) return
    const decision = current?.request === binding.request_id ? current.intent : undefined
    // A requirement can be added in the drawer after this model turn started.
    const latest = this.store.translation.intent(binding.session_id, binding.task_id)?.active
    const readOnly = latest?.noCode || decision?.frame.active.noCode
    if (name === 'athena_send_to_main' && (latest?.noSend || decision?.frame.active.noSend)) return '本次仍有禁止投递的要求，没有发送。'
    const paused = this.previews.get(binding.session_id)?.request === binding.request_id
    if (!readOnly && !decision?.readOnly && !paused && current?.guidance.action !== 'ask' && current?.guidance.action !== 'clarify_action') return
    const info = args as { action?: string; taskRef?: string } | undefined
    if (name === 'athena_conversation_work') {
      if (info?.action === 'history' || info?.action === 'summary') return
      if (!readOnly && info?.action === 'continue' && info.taskRef && decision?.resumeOnly?.includes(info.taskRef)) return
    }
    if (['read', 'ls', 'glob', 'grep', 'web_fetch', 'web_search', 'ask_user_question', 'athena_send_to_main'].includes(name)) return
    return '当前仅允许查询、分析和讨论。没有执行修改或启动工作，需用户明确更改限制。'
  }

  finish(session: string, completed: boolean): void {
    const preview = this.previews.get(session)
    if (completed && preview?.scope && preview.body && preview.request === this.active.get(session)?.request) {
      const main = this.store.mainFor(session)
      const book = this.store.translation.reviews
      const old = book.current(session)
      // A delayed reply cannot replace a manual edit, a cancellation or an in-flight submission.
      if (main !== session && !this.store.isDeletedChat(session) && old?.token === preview.expected
        && (!old || old.destinationId === main) && (!preview.invalidate || old?.status === 'draft')
        && old?.status !== 'pending' && old?.status !== 'unknown') {
        book.preview(session, main, preview.request, preview.body, preview.scope)
      }
    }
    this.prepared.delete(session)
    this.active.delete(session)
    this.previews.delete(session)
  }
}
