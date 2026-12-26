// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import type { AthenaPlanValue, AthenaTaskDetail, AthenaWorkConversationValue } from '@athena/contracts'
import { useTurnCards } from '../../client/conversation/use-turn-cards.tsx'
import { renderTurnRow } from '../../client/conversation/turn-row.tsx'
import { type AthenaKey, zh } from '../../client/locales.ts'
import { cardsOf } from '../../client/state/work-cards.ts'
import type { ConversationMessage } from '../../client/state/shared-conversation.ts'

afterEach(cleanup)

const plan = (taskId: string, version: number): AthenaPlanValue => ({
  taskId, planId: 'p-' + taskId, version, status: 'approved', steps: [], summary: taskId, createdAt: 'date',
})
const detail = (taskId: string) => ({ taskId, results: [] }) as unknown as AthenaTaskDetail
const history = (sessionId: string, count: number): AthenaWorkConversationValue => ({
  sessionId, tasks: [], bindings: [],
  plans: Array.from({ length: count }, (_, i) => ({
    taskId: 't' + i, planId: 'p-t' + i, version: 1, sourceUserSeq: i * 2 + 1, status: 'approved',
  })),
  results: Array.from({ length: count }, (_, i) => ({
    taskId: 't' + i, executionId: 'e' + i, messageSeq: i * 2 + 2, messageId: String(i * 2 + 2), status: 'confirmed',
  })),
})
const messages = (n: number): ConversationMessage[] => [
  { id: String(n * 2 + 1), role: 'user', text: 'Plan' },
  { id: String(n * 2 + 2), role: 'assistant', text: 'Delivered' },
]

function fixture(count = 1000) {
  const work = {
    readPlan: vi.fn(async (id: string, version: number) => plan(id, version) as AthenaPlanValue | undefined),
    readDetail: vi.fn(async (id: string) => detail(id) as AthenaTaskDetail | undefined),
  }
  const props: Parameters<typeof useTurnCards>[0] = {
    work, cards: cardsOf(history('main', count)), files: {},
    state: { sessionId: 'main', messages: messages(count - 1) },
  }
  const hook = renderHook(useTurnCards, { initialProps: props })
  return { work, props, ...hook }
}

it('requests plans and results for loaded messages only and ignores unrelated transcript and file churn', async () => {
  const { work, props, rerender } = fixture()
  await act(async () => {})
  expect([work.readPlan.mock.calls.length, work.readDetail.mock.calls.length]).toEqual([1, 1])
  expect(work.readPlan).toHaveBeenCalledExactlyOnceWith('t999', 1)
  expect(work.readDetail).toHaveBeenCalledExactlyOnceWith('t999')
  rerender({ ...props, state: { ...props.state, messages: [...props.state.messages, { id: '2001', role: 'user', text: 'Later' }] },
    files: { 2: [{ taskId: 'old' }], 2000: [{ taskId: 't999' }] } })
  await act(async () => {})
  expect(work.readPlan).toHaveBeenCalledTimes(1)
  expect(work.readDetail).toHaveBeenCalledTimes(1)
  rerender({ ...props, state: { ...props.state, messages: messages(1) } })
  await waitFor(() => expect(work.readDetail).toHaveBeenLastCalledWith('t1'))
  expect(work.readPlan).toHaveBeenLastCalledWith('t1', 1)
})

it('deduplicates a task shared by result cards and files and keeps a delivered summary independent', async () => {
  const { work, props, result, rerender } = fixture(2)
  await waitFor(() => expect(result.current.details.has('t1')).toBe(true))
  work.readDetail.mockClear()
  rerender({ ...props, files: { 4: [{ taskId: 't1' }, { taskId: 'linked' }, { taskId: 'linked' }] } })
  await waitFor(() => expect(result.current.details.size).toBe(2))
  expect(work.readDetail.mock.calls.map(([id]) => id)).toEqual(['linked'])
  expect(work.readPlan).toHaveBeenCalledTimes(1)
  rerender({ ...props, cards: cardsOf(null),
    state: { sessionId: 'main', messages: [{ id: '4', role: 'assistant', text: 'Summary', summaryFiles: [] }] },
    files: { 4: [{ taskId: 'other' }] } })
  expect(result.current.plans.size + result.current.details.size).toBe(0)
  expect(work.readDetail).toHaveBeenCalledTimes(1)
})

it('reuses in-flight reads when scrolling, prunes old tasks and isolates a rejected card', async () => {
  const { work, props, result, rerender } = fixture(5)
  await waitFor(() => expect(result.current.details.has('t4')).toBe(true))
  const slow = Promise.withResolvers<void>()
  const show = (...rows: number[]) => rerender({ ...props,
    state: { sessionId: 'main', messages: rows.flatMap(messages) } })
  work.readDetail.mockImplementationOnce(async id => { await slow.promise; return detail(id) })
  show(3, 4)
  work.readDetail.mockRejectedValueOnce(new Error('disconnected'))
  work.readPlan.mockRejectedValueOnce(new Error('disconnected'))
  show(1, 2, 3, 4)
  await act(async () => slow.resolve())
  expect([...result.current.details.keys()].sort()).toEqual(['t2', 't3', 't4'])
  expect(result.current.plans.size).toBe(3)
  expect(work.readDetail.mock.calls.map(([id]) => id).sort()).toEqual(['t1', 't2', 't3', 't4'])
  expect(work.readPlan).toHaveBeenCalledTimes(4)
  await act(async () => show(2))
  expect([...result.current.details.keys()]).toEqual(['t2'])
  await act(async () => show(1, 2, 3))
  expect(work.readDetail).toHaveBeenCalledTimes(6)
  expect(result.current.details.size).toBe(3)
})

it('refreshes a retained plan after approval and refuses a response for another version or task', async () => {
  const { work, props, rerender, result } = fixture(1)
  await waitFor(() => expect(result.current.plans.size).toBe(1))
  const refresh = () => rerender({ ...props, cards: cardsOf(history('main', 1)) })
  work.readPlan.mockResolvedValueOnce({ ...plan('t0', 1), summary: 'Updated' })
  await act(async () => refresh())
  expect([...result.current.plans.values()][0]?.summary).toBe('Updated')
  expect(work.readDetail).toHaveBeenCalledTimes(2)
  work.readPlan.mockResolvedValueOnce(plan('t0', 2))
  work.readDetail.mockResolvedValueOnce(detail('different'))
  await act(async () => refresh())
  expect(result.current.plans.size + result.current.details.size).toBe(0)
  work.readPlan.mockResolvedValueOnce({ ...plan('t0', 1), planId: 'different' })
  await act(async () => refresh())
  expect(result.current.plans.size).toBe(0)
  expect(result.current.details.has('t0')).toBe(true)
})

it('keeps a change note mounted but prevents submitting stale decisions during a Host refresh', async () => {
  const task: AthenaTaskDetail = { ...detail('t0'), status: 'awaiting_confirm', results: [{
    executionId: 'e0', messageSeq: 2, messageId: '2', report: { status: 'done', summary: 'Done' }, at: 'day',
  }] }
  const work = { readDetail: vi.fn(async () => task), readPlan: vi.fn(), confirmResult: vi.fn() }
  const pending = Promise.withResolvers<AthenaTaskDetail>()
  function Chat({ session }: { session: string }) {
    const state = { sessionId: session, messages: messages(0).slice(1) }
    const cards = cardsOf(history(session, 1))
    return <Conversation state={state} cards={cards} />
  }
  function Conversation({ state, cards }: Pick<Parameters<typeof useTurnCards>[0], 'state' | 'cards'>) {
    const data = useTurnCards({ state, cards, work, files: {} })
    return renderTurnRow({ ...data, state, cards, work, t: (key: AthenaKey) => zh[key],
      workState: { messageArtifacts: {}, busy: false }, finalReplies: new Set(),
    } as unknown as Parameters<typeof renderTurnRow>[0])
  }
  const view = render(<Chat session="main" />)
  fireEvent.click(await screen.findByText(zh['work.result.requestChanges']))
  const note = screen.getByRole('textbox')
  fireEvent.change(note, { target: { value: 'Keep this note' } })
  work.readDetail.mockReturnValueOnce(pending.promise)
  view.rerender(<Chat session="main" />)
  expect(screen.queryByRole('textbox')).toBe(note)
  const submit = screen.getByText(zh['work.result.submitChanges'])
  expect(submit).toHaveProperty('disabled', true)
  fireEvent.click(submit)
  expect(work.confirmResult).not.toHaveBeenCalled()
  await act(async () => pending.resolve(task))
  expect(screen.getByRole('textbox')).toHaveProperty('value', 'Keep this note')
  expect(submit).toHaveProperty('disabled', false)
  view.rerender(<Chat session="elsewhere" />)
  expect(screen.queryByRole('textbox')).toBeNull()
  await act(async () => {})
  expect(screen.queryByRole('textbox')).toBeNull()
})

it('limits simultaneous reads, retires the old window immediately and ignores its late completions', async () => {
  const { work, props, rerender, result, unmount } = fixture(20)
  await waitFor(() => expect(result.current.details.size).toBe(1))
  const slow = Promise.withResolvers<void>()
  work.readPlan.mockClear().mockImplementation(async (id, version) => {
    await slow.promise
    return { ...plan(id, version), summary: 'Old' }
  })
  work.readDetail.mockClear().mockImplementation(async id => { await slow.promise; return detail(id) })
  rerender({ ...props, state: { sessionId: 'first', messages: Array.from({ length: 20 }, (_, i) => messages(i)).flat() },
    cards: cardsOf(history('first', 20)) })
  expect(result.current.plans.size + result.current.details.size).toBe(0)
  expect(work.readPlan).toHaveBeenCalledTimes(4)
  expect(work.readDetail).toHaveBeenCalledTimes(4)
  work.readPlan.mockResolvedValueOnce({ ...plan('t0', 1), summary: 'New' })
  work.readDetail.mockResolvedValueOnce(detail('t0'))
  rerender({ ...props, state: { sessionId: 'second', messages: messages(0) }, cards: cardsOf(history('second', 1)) })
  await waitFor(() => expect(result.current.details.has('t0')).toBe(true))
  await act(async () => slow.resolve())
  expect(work.readPlan).toHaveBeenCalledTimes(5)
  expect(work.readDetail).toHaveBeenCalledTimes(5)
  expect([...result.current.plans.values()].map(row => row.summary)).toEqual(['New'])
  expect([...result.current.details.keys()]).toEqual(['t0'])
  const pending = Promise.withResolvers<void>()
  work.readPlan.mockImplementation(async (id, version) => { await pending.promise; return plan(id, version) })
  rerender({ ...props, state: { sessionId: 'main', messages: Array.from({ length: 20 }, (_, i) => messages(i)).flat() } })
  unmount()
  await act(async () => pending.resolve())
  expect(work.readPlan).toHaveBeenCalledTimes(9)
})
