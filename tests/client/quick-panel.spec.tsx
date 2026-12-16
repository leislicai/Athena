// @vitest-environment jsdom
import { act, cleanup, fireEvent, render } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import type { AthenaTaskSummary } from '@athena/contracts'
import { zh } from '../../client/locales.ts'
import { QuickPanel, type QuickPanelProps } from '../../client/shell/quick-panel.tsx'

afterEach(cleanup)

const running: AthenaTaskSummary = {
  taskId: 'report', title: '试点汇报', status: 'running', group: 'active', pinned: false, complexity: 'complex',
  stepCounts: { total: 3, done: 1 }, resultCount: 1, nextText: '核对预算', updatedAt: '2026-11-23T09:00:00Z',
  lastActivityAt: '2026-11-23T09:00:00Z', detailRevision: 2, summaryText: '已梳理试点范围',
  summarySourceRevision: 2, summaryStatus: 'current',
}
const pending: AthenaTaskSummary = { ...running, pendingPlanVersion: 1, taskId: 'notes', title: '会议纪要', status: 'plan_pending', group: 'needs_you' }

function fixture() {
  const onEnterWork = vi.fn(async () => true)
  const send = vi.fn(async () => true)
  const onReadDetail = vi.fn(async () => ({
    context: null, artifacts: [],
    task: { ...running, objective: '准备试点汇报材料', bindings: [], plans: [], executions: [], requirements: [],
      results: [{ executionId: 'ex', messageSeq: 4, messageId: '4', at: running.updatedAt, report: { status: 'done' as const, summary: '试点汇报初稿已完成' } }] },
  }))
  const props: QuickPanelProps = {
    feed: { items: [], tasks: [], loading: false, error: false, onRetry: vi.fn(), onActivity: vi.fn(), onAllWork: vi.fn(), onOpenTask: vi.fn() },
    t: key => zh[key],
    state: {
      phase: 'subscribed', sessionId: 'session', draft: '', sending: false, running: false, error: null,
      activity: null, streaming: [], modelSelection: null, modelError: false,
      messages: [
        { id: '2', turnSeq: 1, role: 'user', text: '整理这次试点' },
        { id: '4', turnSeq: 1, role: 'assistant', text: '已整理试点范围' },
        { id: '8', turnSeq: 7, role: 'assistant', text: '会议纪要已完成' },
      ],
    },
    conversation: { send, stop: vi.fn(), setDraft: vi.fn(), open: vi.fn(), loadThrough: vi.fn() },
    work: {
      today: { active: [running], needsYou: [pending], needsMaterials: [], needsResume: [] },
      index: { sessionId: 'session', tasks: [running, pending], plans: [], results: [], bindings: [
        { taskId: running.taskId, turnSeq: 1, userSeq: 2, requestId: 'report-turn', origin: 'human' },
        { taskId: pending.taskId, turnSeq: 7, requestId: 'notes-turn', origin: 'human' },
      ] },
      error: null, focus: null, artifactRevision: 0, busy: false,
    },
    pending: undefined, assistants: [], drafts: {},
    onDraftChange: vi.fn(), onAddResources: vi.fn(), onReadDetail, onEnterWork,
    onReadPlan: vi.fn(async () => undefined), onSupplement: vi.fn(async () => true),
    onResume: vi.fn(), onApprove: vi.fn(), onRevise: vi.fn(async () => undefined), onConfirmResult: vi.fn(), onReadReceipt: vi.fn(async () => null),
    onNewWork: vi.fn(async () => true), onRefresh: vi.fn(), onOpenInWorkspace: vi.fn(), onOpenFile: vi.fn(),
  }

  return { props, onEnterWork, onReadDetail, send }
}

it('previews a work without selecting it, enters its conversation and returns through details to the list', async () => {
  const { props, onEnterWork, onReadDetail, send } = fixture()
  const view = render(<QuickPanel {...props} />)
  expect(view.getByRole('heading', { name: '进行中的工作' })).toBeTruthy()
  expect(view.getByText('会议纪要')).toBeTruthy()
  expect(view.queryByRole('textbox')).toBeNull()

  fireEvent.click(view.getByRole('button', { name: /^试点汇报.*正在处理$/ }))
  expect(await view.findByText('准备试点汇报材料')).toBeTruthy()
  expect(view.getByText('试点汇报初稿已完成')).toBeTruthy()
  expect(view.getByText('核对预算')).toBeTruthy()
  expect(onReadDetail).toHaveBeenCalledExactlyOnceWith('report')
  expect(onEnterWork).not.toHaveBeenCalled()

  fireEvent.click(view.getByRole('button', { name: '进入工作' }))
  expect(await view.findByRole('textbox')).toBeTruthy()
  expect(onEnterWork).toHaveBeenCalledExactlyOnceWith('report')
  expect(view.getByText('已整理试点范围')).toBeTruthy()
  expect(view.queryByText('会议纪要已完成')).toBeNull()

  const next = { ...props, drafts: { report: { text: '继续核对预算', resources: [], assistant: null } } }
  view.rerender(<QuickPanel {...next} work={{ ...props.work, focus: { selectedTaskId: 'report', runningTaskId: 'notes' } }} />)
  expect(view.getByText('可以继续发消息，Athena 会按顺序处理。')).toBeTruthy()
  await act(async () => { fireEvent.click(view.getByRole('button', { name: '发送' })) })
  expect(send).toHaveBeenCalledExactlyOnceWith('继续核对预算', [], undefined, undefined, undefined, 'report')

  fireEvent.click(view.getByRole('button', { name: '返回工作详情' }))
  expect(view.getByText('试点汇报初稿已完成')).toBeTruthy()
  fireEvent.click(view.getByRole('button', { name: '返回工作列表' }))
  expect(view.getByRole('heading', { name: '进行中的工作' })).toBeTruthy()
})

it('opens a fresh work discussion from the list and sends without the previous work selected', async () => {
  const { props } = fixture()
  const onNewWork = vi.fn(async () => true)
  const send = vi.fn<QuickPanelProps['conversation']['send']>(async (_text, _resources, _assistant, _project, onAccepted) => {
    onAccepted?.('new-request')
    return true
  })
  const next: QuickPanelProps = { ...props, onNewWork, conversation: { ...props.conversation, send },
    work: { ...props.work, focus: { selectedTaskId: 'report' } } }
  const view = render(<QuickPanel {...next} />)

  fireEvent.click(view.getByRole('button', { name: '新建工作' }))
  expect(view.getByRole('heading', { name: '新建工作' })).toBeTruthy()
  expect(view.queryByText('已整理试点范围')).toBeNull()
  expect(onNewWork).not.toHaveBeenCalled()
  fireEvent.click(view.getByRole('button', { name: '返回工作列表' }))
  expect(view.getByRole('heading', { name: '进行中的工作' })).toBeTruthy()

  fireEvent.click(view.getByRole('button', { name: '新建工作' }))
  view.rerender(<QuickPanel {...next} drafts={{ '@new-work': { text: '整理客户拜访纪要', resources: [], assistant: null } }} />)
  await act(async () => { fireEvent.click(view.getByRole('button', { name: '发送' })) })
  expect(onNewWork).toHaveBeenCalledOnce()
  expect(send).toHaveBeenCalledExactlyOnceWith('整理客户拜访纪要', [], undefined, undefined, expect.any(Function), null)
  expect(onNewWork.mock.invocationCallOrder[0]).toBeLessThan(send.mock.invocationCallOrder[0]!)

  view.rerender(<QuickPanel {...next} state={{ ...next.state, messages: [...next.state.messages,
    { id: '12', turnSeq: 11, role: 'user', requestId: 'new-request', text: '整理客户拜访纪要' },
    { id: '13', turnSeq: 11, role: 'assistant', text: '先确认拜访日期' },
  ] }} />)
  expect(view.getByText('先确认拜访日期')).toBeTruthy()
  expect(view.queryByText('已整理试点范围')).toBeNull()
})

it('opens the exact proposed plan from the quick list and confirms it in the panel', async () => {
  const { props } = fixture()
  const plan = { taskId: 'notes', planId: 'notes-plan', version: 1, status: 'proposed' as const,
    summary: '先阅读上次会议纪要', createdAt: pending.updatedAt, steps: [], inputSelectionRevision: 0 }
  const onReadPlan = vi.fn(async () => plan)
  const view = render(<QuickPanel {...props} onReadPlan={onReadPlan} />)
  fireEvent.click(view.getByRole('button', { name: '查看计划：会议纪要' }))
  expect(await view.findByText('先阅读上次会议纪要')).toBeTruthy()
  expect(onReadPlan).toHaveBeenCalledWith('notes', 1)
  expect(props.onEnterWork).not.toHaveBeenCalled()
  fireEvent.click(view.getByRole('button', { name: zh['work.plan.approve'] }))
  expect(props.onApprove).toHaveBeenCalledWith(plan)
})

it('opens missing materials for the blocked work instead of adding to a chat draft', async () => {
  const { props } = fixture()
  const blocked = { ...running, taskId: 'materials', title: '客户访谈', status: 'blocked' as const, group: 'needs_materials' as const }
  const onSupplement = vi.fn(async () => true)
  const view = render(<QuickPanel {...props} onSupplement={onSupplement}
    work={{ ...props.work, today: { active: [], needsYou: [], needsMaterials: [blocked], needsResume: [] } }} />)
  await act(async () => { fireEvent.click(view.getByRole('button', { name: '补资料：客户访谈' })) })
  expect(onSupplement).toHaveBeenCalledExactlyOnceWith('materials')
  expect(props.onAddResources).not.toHaveBeenCalled()
  expect(props.onEnterWork).not.toHaveBeenCalled()
})

it('reviews v2 once and removes the completed item without rewriting the previous conversation', async () => {
  const { props } = fixture()
  const item: AthenaTaskSummary = { ...running, status: 'awaiting_confirm', group: 'needs_you',
    nextText: '清单.md · v2', detailRevision: 3, resultCount: 2 }
  const history = JSON.stringify(props.state.messages)
  const first = { executionId: 'v1', messageSeq: 3, messageId: '3', at: running.updatedAt, accepted: false,
    report: { status: 'done' as const, summary: '待修改' } }
  const latest = { executionId: 'v2', messageSeq: 4, messageId: '4', at: running.updatedAt,
    report: { status: 'done' as const, summary: '日期已补齐' } }
  const review: QuickPanelProps = { ...props,
    onReadDetail: async () => ({ context: null, artifacts: [], task: { ...item, objective: '两版清单', bindings: [], plans: [],
      executions: [], requirements: [], results: [first, latest] } }),
    work: { ...props.work, index: { ...props.work.index!, tasks: [item] },
      today: { needsYou: [item], active: [], needsResume: [], needsMaterials: [] } },
  }
  const view = render(<QuickPanel {...review} />)
  fireEvent.click(view.getByRole('button', { name: /查看并确认：试点汇报/ }))
  expect(await view.findByText('日期已补齐')).toBeTruthy()
  expect(view.queryByText('待修改')).toBeNull()
  fireEvent.click(view.getByRole('button', { name: '确认完成' }))
  expect(props.onConfirmResult).toHaveBeenCalledExactlyOnceWith('report', 'v2', true)
  view.rerender(<QuickPanel {...review} work={{ ...review.work, busy: true }} />)
  fireEvent.click(view.getByRole('button', { name: '确认完成' }))
  expect(props.onConfirmResult).toHaveBeenCalledTimes(1)
  const confirmed: AthenaTaskSummary = { ...item, status: 'confirmed', detailRevision: 4 }
  view.rerender(<QuickPanel {...review} work={{ ...review.work, today: { ...review.work.today!, needsYou: [] },
    index: { ...review.work.index!, tasks: [confirmed] } }} />)
  expect(view.queryByRole('button', { name: '确认完成' })).toBeNull()
  fireEvent.keyDown(view.getByLabelText(zh['quick.open']), { key: 'Escape' })
  expect(view.queryByText('试点汇报')).toBeNull()
  expect(JSON.stringify(props.state.messages)).toBe(history)
})

it('uses the same filters, activity target and workspace action in both presentations', () => {
  const { props } = fixture()
  const feed = { ...props.feed, items: [
    { seq: 1, type: 'task.started', taskId: 'a', at: running.updatedAt, summary: '正在起草' },
    { seq: 2, type: 'task.awaiting_confirm', taskId: 'b', executionId: 'v2', at: running.updatedAt, summary: '可确认初稿' },
  ] as const }
  const view = render(<QuickPanel {...props} feed={feed} />)
  fireEvent.click(view.getByRole('button', { name: '工作成果' }))
  expect(view.queryByText('正在起草')).toBeNull()
  fireEvent.click(view.getByText('可确认初稿'))
  expect(feed.onOpenTask).toHaveBeenCalledWith('b', 'v2')
  fireEvent.click(view.getByRole('button', { name: '进行中' }))
  expect(view.queryByText('可确认初稿')).toBeNull()
  expect(view.queryByText('会议纪要')).toBeNull()
  expect(view.getByText('试点汇报')).toBeTruthy()
  fireEvent.click(view.getByRole('button', { name: '全部动态' }))
  expect(view.getByText('正在起草')).toBeTruthy()
  fireEvent.click(view.getByRole('button', { name: '查看全部工作' }))
  expect(feed.onAllWork).toHaveBeenCalledOnce()
})
