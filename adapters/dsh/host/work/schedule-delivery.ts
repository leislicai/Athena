import { setTimeout as delay } from 'node:timers/promises'
import { reminderBatch } from '../../../../service/work/reminder.ts'
import type { Context } from '@deepseek-ai/cordis'
import { createUserMessage, type UserMessage } from '@deepseek-ai/dsh-llm'
import type { Session } from '@deepseek-ai/dsh-session'
import { SessionSeq } from '@deepseek-ai/dsh-session/types'
import type { ScheduleNotices, PendingNotice } from '../../../../service/work/schedule-notices.ts'
import type { WorkStore } from '../../../../service/work/store.ts'
import type { WorkRuntime } from './runtime.ts'
import type { ScheduleManager } from './schedule-manager.ts'
import { planFor, type Plan } from '../../../../service/work/schedule-plans.ts'
import type { AthenaScheduleFile } from '../../../../contracts/types.ts'
import { atRest } from './main-summary.ts'

interface Receipt { messageId: string; targetSessionId: string; prompt?: string }
interface Scheduler {
  catalog(): Promise<{ id: string; title: string; target: { kind: string }; lastDelivery?: Receipt }[]>
  history(request: { id: string; limit: number }): Promise<{ records: Receipt[] } | { code: string }>
}

// DSH tags both administrative changes and real runs as schedule messages.
// Only a next-turn followup wakes the agent. Historical splices survive a restart.
export function isScheduledRun(session: Session, message: UserMessage): boolean {
  if (String(message.source.kind) !== 'schedule') return false
  for (let index = session.seq - 1; index >= 0; index--) {
    const entry = session.eventAt(SessionSeq(index))
    if (entry?.type !== 'agent/inbox/spliced') continue
    if (entry.data.inserted.some(item => item.id === message.id)) return entry.data.target === 'next-turn'
  }
  return false
}

// A recurring batch can share one message. A parallel occurrence can finish out of order.
async function deliveriesFor(scheduler: Scheduler, source: string, id: string) {
  const matches = (receipt: Receipt) => receipt.messageId === id && receipt.targetSessionId === source
  const deliveries: { id: string; title: string; prompt: string | undefined }[] = []
  for (const task of await scheduler.catalog()) {
    const last = task.lastDelivery
    if (!last || (task.target.kind !== 'new' && last.targetSessionId !== source)) continue
    // A task may be edited after it fires. Only use the immutable prompt for this occurrence.
    const page = await scheduler.history({ id: task.id, limit: 100 })
    const receipt = 'records' in page ? page.records.find(matches) : undefined
    if (receipt || matches(last)) deliveries.push({ id: task.id, title: task.title, prompt: receipt?.prompt })
  }
  return deliveries
}

/** Join a real turn end to its scheduler acknowledgment, in either arrival order. */
export function installScheduleDelivery(ctx: Context, store: WorkStore, queue: ScheduleNotices,
  runtime: Pick<WorkRuntime, 'resolveAgent'>, currentMain: () => string | undefined, manager?: ScheduleManager): void {
  const controller = new AbortController()
  const { signal } = controller
  let timer: ReturnType<typeof setTimeout> | undefined
  let running = false
  let rerun = false

  const schedulerForRun = () => ctx.get('schedule' as never, false) as Scheduler | undefined

  function valid(row: PendingNotice) {
    const owner = store.mainFor(row.source_session)
    return row.main_session === currentMain() && !store.isDeletedChat(row.source_session)
      && (owner === row.source_session || owner === row.main_session)
  }

  async function deliver(row: PendingNotice) {
    if (!currentMain()) return
    if (!valid(row)) return queue.remove(row.delivery_id)
    let body = row.body
    if (!body) {
      const scheduler = schedulerForRun()
      if (!scheduler) return
      const deliveries = await deliveriesFor(scheduler, row.source_session, row.delivery_id)
      signal.throwIfAborted()
      if (!deliveries.length) {
        // Fast runs may finish before the scheduler commits the inbox receipt.
        if (Date.now() - row.created_at > 60000) queue.remove(row.delivery_id)
        return
      }
      // A provider can fail before pre-step. Recover routing from its durable receipt as well.
      const task = deliveries.length === 1 ? deliveries[0] : undefined
      const plan = task && manager?.plans.get(task.id)
      if (manager && task && plan) {
        const local = plan.mode === 'reminder' && reminderBatch([task.prompt])
        body = local || '「' + task.title + '」本次未能取得结果，请检查任务和资料后重试。'
        const destination = !manager.valid(plan.main, plan.origin) || plan.destination === 'silent'
          ? null : plan.destination === 'origin' ? plan.origin : plan.main
        manager.plans.record(task.id, destination, {
          id: row.delivery_id, time: new Date(row.created_at).toISOString(),
          status: local ? destination ? 'pending' : 'silent' : 'failed', body
        })
      } else body = reminderBatch(deliveries.map(item => item.prompt))
        ?? queue.confirm(row, deliveries.map(item => item.title))
    }
    const delivery = manager?.plans.delivery(row.delivery_id)
    const destination = delivery ? delivery.destination : row.main_session
    if (!destination || (manager && !manager.valid(row.main_session, destination))) return queue.remove(row.delivery_id)
    const file = delivery?.result.file
    const target = await runtime.resolveAgent(destination)
    await atRest(target, signal, async () => {
      if (!valid(row) || target.session.id !== destination || (manager && !manager.valid(row.main_session, destination)) || target.session.header.origin === 'subagent') return
      const sent = target.session.snapshotEvents().some(event => event.type === 'agent/inbox/spliced'
        && event.data.inserted.some(item => item.source.kind === 'plugin:athena-schedule-notice'
          && item.source.deliveryId === row.delivery_id))
      if (!sent) {
        // A visible assistant delivery, never a second model turn or a fake human prompt.
        target.inject(createUserMessage({
          source: { kind: 'plugin:athena-schedule-notice', deliveryId: row.delivery_id, ...(file ? { file } : {}) },
          content: [{ type: 'text', text: body }]
        }))
      }
      if (!await ctx.sessions.flush(target.session)) throw new Error('Main chat flush not acknowledged')
      signal.throwIfAborted()
      manager?.plans.delivered(row.delivery_id)
      queue.remove(row.delivery_id)
    })
  }

  async function drain() {
    if (signal.aborted) return
    if (running) { rerun = true; return }
    running = true
    clearTimeout(timer)
    try {
      for (const row of queue.pending()) {
        if (signal.aborted) return
        try { await deliver(row) }
        catch { if (!signal.aborted) ctx.logger.warn('Athena: schedule notification pending retry') }
      }
    } catch {
      if (!signal.aborted) ctx.logger.warn('Athena: will retry pending schedule notifications')
    } finally {
      running = false
      if (!signal.aborted && queue.pending().length) {
        timer = setTimeout(() => void drain(), rerun ? 0 : 2000)
        timer.unref()
      }
      rerun = false
    }
  }

  ctx.effect(() => () => { controller.abort(); clearTimeout(timer) }, 'athena: stop schedule notifications')
  interface Run {
    id: string
    reminder?: string
    reply?: string
    managed?: { id: string; title: string; plan: Plan }
    failed?: boolean
  }
  const turns = new Map<string, Run>()

  async function finish(run: Run, source: string, completed: boolean) {
    if (!manager || !run.managed) return
    const { id, title, plan } = run.managed
    const { main } = plan
    const answer = run.reminder ?? run.reply
    const quiet = completed && plan.mode === 'monitor' && answer === 'ATHENA_NO_CHANGE'
    const receiptOnly = plan.mode === 'report' && /^(?:您的?|你(?:的)?)?(?:日报|周报|月报|简报|报告|文件)?已(?:经)?(?:生成|完成|执行完毕)[。！!]?$/u.test(answer ?? '')
    let ok = completed && !run.failed && Boolean(answer) && !receiptOnly
    let body = quiet ? '本次检查未触发提醒条件。' : ok ? answer! : '「' + title + '」本次未能取得结果，请检查任务和资料后重试。'
    let file: AthenaScheduleFile | undefined
    if (ok && !quiet && plan.format !== 'text') {
      try { file = await manager.export(title, plan.format, body) }
      catch { ok = false; body += '\n\n附件生成失败，已保留正文。' }
    }
    if (!manager.plans.get(id)) return
    const destination = quiet || plan.destination === 'silent' ? null : plan.destination === 'origin' ? plan.origin : main
    const valid = manager.valid(main, plan.origin)
    store.atomic(() => {
      const inserted = manager.plans.record(id, valid ? destination : null, {
        id: run.id, time: new Date().toISOString(),
        status: !ok || !valid ? 'failed' : quiet ? 'quiet' : destination ? 'pending' : 'silent', body, ...(file ? { file } : {})
      })
      if (inserted && destination && valid) queue.enqueue(main, source, run.id, ok, body)
    })
    void drain()
  }
  // DSH claims one next-turn message together with any earlier next-step context.
  // Observe the claim even if model setup fails before it can enter user/message.
  function track(session: Session, message: UserMessage) {
    if (session.header.origin === 'subagent' || !isScheduledRun(session, message)) return
    if (turns.get(session.id)?.id !== message.id) turns.set(session.id, { id: message.id })
  }
  ctx.on('agent/inbox/claimed', ({ agent, message }) => track(agent.session, message))
  // Run on the outside of the waterfall, after time and skill plugins have
  // added context on their way out. No context-only model request may remain.
  ctx.on('agent/pre-step', async ({ agent, signal, step }, next) => {
    const decision = await next()
    const run = turns.get(agent.session.id)
    if (!run || step !== 1 || decision.kind !== 'enter' || !currentMain() || signal.aborted
      || !decision.messages.some(m => m.id === run.id)
      || decision.messages.some(m => m.source.kind === 'user' || m.source.kind === 'plugin:athena-work'
        || m.source.kind === 'plugin:athena-goal')) return decision
    const scheduler = schedulerForRun()
    if (!scheduler) return decision
    // Acknowledge the real delivery before bypassing inference. DSH can claim the
    // message just before its schedule transaction commits, especially on cold start.
    for (const wait of [0, 25, 75, 200, 500]) {
      if (wait) await delay(wait, undefined, { signal })
      const items = await deliveriesFor(scheduler, agent.session.id, run.id)
      if (!items.length) continue
      const task = items.length === 1 ? items[0] : undefined
      let plan = task && manager?.plans.get(task.id)
      // Existing isolated reports can be adopted. Never forward an old side conversation implicitly.
      const main = currentMain()
      if (!plan && manager && main && task?.prompt && agent.session.id !== main &&
        /日报|周报|简报|报告|汇总/u.test(task.prompt) && !/不要|不用|取消|仅记录|静默|不发/u.test(task.prompt)) {
        const isolated = store.mainFor(agent.session.id) === agent.session.id
          && !agent.session.snapshotEvents().some(e => e.type === 'user/message' && e.data.source.kind === 'user')
        if (isolated || /(?:发|传|汇总|推送)(?:到|给|至)?主聊/u.test(task.prompt)) {
          plan = planFor({ action: 'create', prompt: task.prompt }, main, isolated ? main : agent.session.id)
          manager.plans.save(task.id, plan)
        }
      }
      if (task && plan && manager) {
        run.managed = { id: task.id, title: task.title, plan }
        if (plan.main !== currentMain() || !manager.valid(plan.main, plan.origin)) {
          run.failed = true
          return { ...decision, messages: [] }
        }
        const local = plan.mode === 'reminder' && reminderBatch([task.prompt])
        if (local) { run.reminder = local; return { ...decision, messages: [] } }
        try {
          const text = await manager.context(plan)
          return {
            ...decision, messages: [...decision.messages, createUserMessage({
              source: { kind: 'plugin:athena-schedule-context' }, content: [{ type: 'text', text }]
            })]
          }
        } catch {
          run.failed = true
          return { ...decision, messages: [] }
        }
      }
      const reminder = reminderBatch(items.map(item => item.prompt))
      if (!reminder || agent.inbox.nextTurn.length || agent.inbox.nextStep.length || signal.aborted) return decision
      run.reminder = reminder
      // An empty initial step closes this turn locally without a model call.
      return { ...decision, messages: [] }
    }
    return decision
  }, { prepend: true })
  ctx.on('session/event', (session, event) => {
    if (event.type === 'turn/start') turns.delete(session.id)
    if (event.type === 'user/message') track(session, event.data)
    const run = turns.get(session.id)
    if (!run) return
    if (event.type === 'assistant/message' && event.data.message.content.some(block => block.type === 'text' && block.text.trim())
      && !event.data.message.content.some(block => block.type === 'tool-call')) run.reply = event.data.message.content.flatMap(b => b.type === 'text' ? [b.text] : []).join('\n').trim()
    if (event.type !== 'turn/end') return
    turns.delete(session.id)
    const main = currentMain()
    const completed = event.data.reason.kind === 'completed'
    if (run.managed) {
      void finish(run, session.id, completed).catch(() => ctx.logger.warn('Athena: failed to persist schedule result'))
      return
    }
    // A normal model reply in the main chat already is the visible result.
    if (!main || (session.id === main && completed && run.reply)) return
    queue.enqueue(main, session.id, run.id, completed, run.reminder)
    void drain()
  })
  void drain()
}
