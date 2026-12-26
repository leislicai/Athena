// @vitest-environment jsdom
import { act, cleanup, fireEvent, render } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import type { AthenaArtifactValue, AthenaTaskSummary } from '@athena/contracts'
import { zh } from '../../client/locales.ts'
import { QuestionsContext } from '../../client/conversation/question-panel.tsx'
import { QuestionQueue } from '../../client/state/questions.ts'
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
    conversation: { send, stop: vi.fn(), setDraft: vi.fn(), open: vi.fn(), loadThrough: vi.fn(),
      getSnapshot: () => props.state, subscribe: () => () => {} },
    work: {
      todayError: false, today: { active: [running], needsYou: [pending], needsMaterials: [], needsResume: [] },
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

it('restores a failed prompt with the submitted version to its quick draft only, guarding later edits',async()=>{
  const {props,send}=fixture()
  const link={fileId:'f',fileName:'记录.txt',versionId:'old',versionNumber:1,
    targetKind:'message',targetId:'session:2',purpose:'conversation-message',excerpt:'选段',
    submittedRequestId:'report-turn',submission:{count:1,index:0}}
  const query=vi.fn().mockResolvedValue({'2':[link]})
  const restore=vi.fn()
  const state={...props.state,messages:[
    {id:'2',turnSeq:1,role:'user' as const,requestId:'report-turn',text:'请整理。'},
    {id:'3',turnSeq:1,role:'reply-failed' as const,text:''},
    {id:'8',turnSeq:7,role:'user' as const,requestId:'notes-turn',text:'另一项工作'},
  ]}
  const view=render(<QuickPanel {...props} state={state} onDraftChange={restore}
    library={{messageResourcesBatch:query} as unknown as NonNullable<QuickPanelProps['library']>}/>)
  fireEvent.click(view.getByRole('button',{name:/^试点汇报.*核对预算/}))
  await view.findByText('准备试点汇报材料')
  await act(async()=>{fireEvent.click(view.getByRole('button',{name:'进入工作'}))})
  const button=await view.findByRole('button',{name:zh['messages.recoverOne']})
  await act(async()=>{fireEvent.click(button)})
  expect(query).toHaveBeenCalledTimes(2)
  expect(query).toHaveBeenLastCalledWith({sessionId:'session',messageSeqs:[2],lastRequestId:'report-turn'})
  expect(restore).toHaveBeenCalledTimes(1)
  const [scope,apply]=restore.mock.calls[0]!
  expect(scope).toBe('report')
  expect(apply({text:'',resources:[]})).toEqual({text:'请整理。',resources:[{
    fileName:'记录.txt',versionNumber:1,ref:{fileId:'f',versionId:'old',purpose:'conversation-message',excerpt:'选段'},
  }]})
  expect(apply({text:'更新后的草稿',resources:[]})).toEqual({})
  expect(apply({text:'',resources:[{}]})).toEqual({})
  expect(send).not.toHaveBeenCalled()
})

it('offers a private return to the waiting chat from the list without inserting a question or an empty-state contradiction', () => {
  const { props } = fixture()
  const onReturnToQuestion = vi.fn()
  const work = { ...props.work, today: { needsYou: [], active: [], needsMaterials: [], needsResume: [] } }
  const view = render(<QuickPanel {...props} work={work} onReturnToQuestion={onReturnToQuestion} />)
  const name = zh['question.return']
  expect(view.queryByRole('form')).toBeNull()
  fireEvent.click(view.getByRole('button',{name}))
  expect(onReturnToQuestion).toHaveBeenCalledOnce()
  fireEvent.click(view.getByRole('button',{name:zh['work.today.pending']}))
  expect(view.getByRole('button',{name})).toBeTruthy()
  expect(view.queryByText(zh['quick.noPending'])).toBeNull()
  fireEvent.click(view.getByRole('button',{name:zh['quick.outputsFilter']}))
  expect(view.queryByRole('button',{name})).toBeNull()
  fireEvent.click(view.getByRole('button',{name:zh['work.today.pending']}))
  view.rerender(<QuickPanel {...props} work={work} />)
  expect(view.queryByRole('button',{name})).toBeNull()
  expect(view.getByText(zh['quick.noPending'])).toBeTruthy()
})

it('keeps the previous question out of a new quick draft and only opens its own accepted turn', async () => {
  const { props } = fixture()
  const queue = new QuestionQueue()
  const remove = queue.add({ session: 'session', title: '旧工作日期', options: [], submit: vi.fn() })
  const send = vi.fn<QuickPanelProps['conversation']['send']>(async (_text, _resources, _assistant, _project, accepted) => {
    accepted?.('fresh')
    return true
  })
  const renderPanel = (activeTurnSeq: number) => <QuestionsContext.Provider value={queue}>
    <QuickPanel {...props} conversation={{ ...props.conversation, send }}
      state={{ ...props.state, running: true, activeTurnSeq, messages: [...props.state.messages,
        { id: '18', turnSeq: 17, role: 'user', requestId: 'fresh', text: '新工作' }] }}
      drafts={{ '@new-work': { text: '新工作', resources: [], assistant: null } }} />
  </QuestionsContext.Provider>
  const view = render(renderPanel(1))
  fireEvent.click(view.getByRole('button', { name: '新建工作' }))
  expect(view.queryByRole('form')).toBeNull()
  await act(async () => { fireEvent.click(view.getByRole('button', { name: '发送' })) })
  expect(send).toHaveBeenCalledOnce()
  expect(view.queryByRole('form')).toBeNull()
  act(() => {
    remove()
    queue.add({ session: 'session', title: '新工作日期', options: [], submit: vi.fn() })
  })
  view.rerender(renderPanel(17))
  expect(view.getByRole('form', { name: '新工作日期' })).toBeTruthy()
  expect(view.queryByText(zh['messages.working'])).toBeNull()
})

it('only offers the quick question inside the bound work and forwards its session to stop', async () => {
  const { props } = fixture()
  const queue = new QuestionQueue()
  queue.add({ session: 'session', title: '试点日期', options: [], submit: vi.fn() })
  const stop = vi.fn(async () => true)
  const renderPanel = (activeTurnSeq: number, sessionId = 'session') => <QuestionsContext.Provider value={queue}>
    <QuickPanel {...props} conversation={{ ...props.conversation, stop }}
      work={{ ...props.work, index: { ...props.work.index!, sessionId } }}
      state={{ ...props.state, running: true, activeTurnSeq }} />
  </QuestionsContext.Provider>
  const view = render(renderPanel(7))
  fireEvent.click(view.getByRole('button', { name: /^试点汇报.*核对预算/ }))
  await view.findByText('准备试点汇报材料')
  await act(async () => { fireEvent.click(view.getByRole('button', { name: '进入工作' })) })
  expect(view.queryByRole('form')).toBeNull()
  expect(view.getByRole('textbox')).toBeTruthy()
  view.rerender(renderPanel(1, 'another'))
  expect(view.queryByRole('form')).toBeNull()
  expect(view.queryByText('整理这次试点')).toBeNull()
  expect(view.queryByRole('button', { name: zh['composer.stop'] })).toBeNull()
  view.rerender(renderPanel(1))
  expect(view.getByRole('form', { name: '试点日期' })).toBeTruthy()
  expect(view.queryByText(zh['conversation.work.messageQueued'])).toBeNull()
  await act(async () => { fireEvent.click(view.getByRole('button', { name: zh['question.stop'] })) })
  expect(stop).toHaveBeenCalledExactlyOnceWith('session')
})

it('recaps only verified answers for this work in the quick transcript without exposing raw tool rows', async () => {
  const {props}=fixture()
  const rows=[
    {id:'3',turnSeq:1,role:'tool' as const,text:'private tool text',decision:{question:'给谁看？',answer:'A',optionDescription:'店长'}},
    {id:'5',turnSeq:1,role:'tool' as const,text:'private payload'},
    {id:'9',turnSeq:7,role:'tool' as const,text:'',decision:{question:'另一题',answer:'另一个工作'}},
  ]
  const view=render(<QuickPanel {...props} state={{...props.state,messages:[...props.state.messages,...rows]}}/>)
  fireEvent.click(view.getByRole('button',{name:/^试点汇报.*核对预算/}))
  await view.findByText('准备试点汇报材料')
  await act(async()=>{fireEvent.click(view.getByRole('button',{name:'进入工作'}))})
  for(const text of ['给谁看？','A','店长'])expect(view.getByText(text)).toBeTruthy()
  expect(view.queryByText(/private|另一个工作|另一题/)).toBeNull()
})

it('opens only the version committed on this reply, while keeping the latest in the task overview', async () => {
  const {props,onReadDetail}=fixture()
  const detail=await onReadDetail()
  const first:AthenaArtifactValue={
    artifactId:'notice',taskId:running.taskId,kind:'deliverable',name:'通知.md',fileId:'file',
    versionId:'first',versionNumber:1,messageSeq:4,mimeType:'text/markdown',sha256:'1',
    executionId:'old',createdAt:running.updatedAt,description:'通知',
  }
  const latest={...first,versionId:'second',versionNumber:2,executionId:'new'}
  const another={...first,artifactId:'other',taskId:pending.taskId,name:'别的工作.md'}
  const records={loadMessageArtifacts:vi.fn(async()=>{})}
  const read=async()=>({...detail,artifacts:[latest]})
  const panel=(session:string)=> <QuickPanel {...props} onReadDetail={read} records={records}
    work={{...props.work,messageArtifactsSessionId:session,messageArtifacts:{4:[first,another]}}}/>
  const view=render(panel('session'))
  fireEvent.click(view.getByRole('button',{name:/^试点汇报.*核对预算/}))
  await view.findByText('准备试点汇报材料')
  expect(view.getByRole('button',{name:/通知.md · v2/})).toBeTruthy()
  expect(records.loadMessageArtifacts).not.toHaveBeenCalled()
  await act(async()=>{fireEvent.click(view.getByRole('button',{name:'进入工作'}))})
  expect(view.queryByText(/通知.md · v2/)).toBeNull()
  expect(view.queryByText(/别的工作/)).toBeNull()
  fireEvent.click(view.getByRole('button',{name:/通知.md · v1/}))
  expect(props.onOpenFile).toHaveBeenCalledExactlyOnceWith('file','first')
  expect(records.loadMessageArtifacts).toHaveBeenCalledExactlyOnceWith({sessionId:'session',messageSeqs:[4]})
  view.rerender(panel('other-session'))
  expect(view.queryByText(/通知.md/)).toBeNull()
  expect(records.loadMessageArtifacts).toHaveBeenCalledTimes(1)
  fireEvent.click(view.getByRole('button',{name:zh['quick.backDetails']}))
  expect(view.getByRole('button',{name:/通知.md · v2/})).toBeTruthy()
})

it('ignores global task and detail sequences when the same numbers exist in the open chat', async () => {
  const { props, onReadDetail } = fixture()
  const queue = new QuestionQueue()
  queue.add({session:'session',title:'另一项工作的日期',options:[],submit:vi.fn()})
  const detail = await onReadDetail()
  const crossChat = { ...detail.task, originUserSeq: 2,
    bindings:[{requestId:'not-here',origin:'human' as const,userSeq:2,turnSeq:1}] }
  const work = { ...props.work, today: { ...props.work.today!,active:[crossChat] },
    index:{ ...props.work.index!,bindings:[],tasks:[running] } }
  const panel = (originUserSeq?:number, active=true) => <QuestionsContext.Provider value={queue}>
    <QuickPanel {...props} work={originUserSeq===undefined ? work : {
      ...work,index:{...work.index,tasks:[{...running,originUserSeq}]}
    }} onReadDetail={async()=>({...detail,task:crossChat})}
    state={{ ...props.state, running:active, activeTurnSeq:1 }} />
  </QuestionsContext.Provider>
  const view = render(panel())
  fireEvent.click(view.getByRole('button',{name:/^试点汇报.*核对预算/}))
  await view.findByText('准备试点汇报材料')
  await act(async()=>{fireEvent.click(view.getByRole('button',{name:'进入工作'}))})
  expect(view.queryByRole('form')).toBeNull()
  expect(view.queryByText('整理这次试点')).toBeNull()
  expect(view.queryByText('已整理试点范围')).toBeNull()
  expect(props.conversation.loadThrough).not.toHaveBeenCalled()
  view.rerender(panel(2))
  expect(view.getByText('整理这次试点')).toBeTruthy()
  expect(view.queryByText('已整理试点范围')).toBeNull()
  expect(view.getByRole('form',{name:'另一项工作的日期'})).toBeTruthy()
  expect(props.conversation.loadThrough).toHaveBeenCalledWith(2)
  view.rerender(panel(2,false))
  expect(view.getByText('已整理试点范围')).toBeTruthy()
  expect(view.queryByRole('form')).toBeNull()
})

it('previews a work without selecting it, enters its conversation and returns through details to the list', async () => {
  const { props, onEnterWork, onReadDetail, send } = fixture()
  const view = render(<QuickPanel {...props} />)
  expect(view.getByRole('heading', { name: '正在执行' })).toBeTruthy()
  expect(view.queryByText('会议纪要')).toBeNull()
  expect(view.queryByRole('textbox')).toBeNull()

  fireEvent.click(view.getByRole('button', { name: /^试点汇报.*核对预算/ }))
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
  expect(view.getByRole('heading', { name: '正在执行' })).toBeTruthy()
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
  expect(view.getByRole('heading', { name: '正在执行' })).toBeTruthy()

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
  fireEvent.click(view.getByRole('button', { name: '待我处理' }))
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
  fireEvent.click(view.getByRole('button', { name: '待我处理' }))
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
  fireEvent.click(view.getByRole('button', { name: '待我处理' }))
  fireEvent.click(view.getByRole('button', { name: /查看并确认：试点汇报/ }))
  expect(await view.findByText('日期已补齐')).toBeTruthy()
  expect(view.queryByText('待修改')).toBeNull()
  fireEvent.click(view.getByRole('button', { name: '确认成果' }))
  expect(props.onConfirmResult).toHaveBeenCalledExactlyOnceWith('report', 'v2', true)
  view.rerender(<QuickPanel {...review} work={{ ...review.work, busy: true }} />)
  fireEvent.click(view.getByRole('button', { name: '确认成果' }))
  expect(props.onConfirmResult).toHaveBeenCalledTimes(1)
  const confirmed: AthenaTaskSummary = { ...item, status: 'confirmed', detailRevision: 4 }
  view.rerender(<QuickPanel {...review} work={{ ...review.work, today: { ...review.work.today!, needsYou: [] },
    index: { ...review.work.index!, tasks: [confirmed] } }} />)
  expect(view.queryByRole('button', { name: '确认成果' })).toBeNull()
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
  fireEvent.click(view.getByRole('button', { name: '待我处理' }))
  expect(view.queryByText('可确认初稿')).toBeNull()
  expect(view.getByText('会议纪要')).toBeTruthy()
  expect(view.queryByText('试点汇报')).toBeNull()
  fireEvent.click(view.getByRole('button', { name: '全部动态' }))
  expect(view.getByText('正在起草')).toBeTruthy()
  fireEvent.click(view.getByRole('button', { name: '查看全部工作' }))
  expect(feed.onAllWork).toHaveBeenCalledOnce()
})

it('counts two waiting starts and a review as three pending and zero running in every view', () => {
  const { props } = fixture()
  const needsYou = (['awaiting_start', 'awaiting_start', 'awaiting_confirm'] as const)
    .map((status, i) => ({ ...pending, taskId: String(i), title: '事项' + i, status }))
  const today = { active: [], needsYou, needsResume: [], needsMaterials: [] }
  const work = { ...props.work, today }
  const view = render(<QuickPanel {...props} work={work} />)
  const count = (name: string) => view.getByRole('heading', { name, level: 2 }).textContent
  const select = (name: string) => fireEvent.click(view.getByRole('button', { name }))
  expect(view.queryByRole('button', { name: '进行中' })).toBeNull()
  expect(view.queryByRole('heading', { name: '正在执行' })).toBeNull()
  expect(view.getByRole('button', { name: '待我处理' }).textContent).toBe('3')
  expect(view.queryByText('事项0')).toBeNull()
  select('待我处理')
  expect(count('待我处理')).toBe('待我处理3')
  expect(view.getAllByText(/^事项/)).toHaveLength(3)
  view.rerender(<QuickPanel {...props} work={{ ...work, today: { ...today, needsYou: needsYou.slice(1), active: [running] } }} />)
  expect(count('待我处理')).toBe('待我处理2')
  select('全部动态')
  expect(view.getByRole('button', { name: '待我处理' }).textContent).toBe('2')
  expect(count('正在执行')).toBe('正在执行1')
  expect(view.getByText(/1\/3/)).toBeTruthy()
  expect(view.getByText('试点汇报')).toBeTruthy()
})

it('includes blocked and paused work in pending, preserves full counts and avoids stale counts on failure', () => {
  const { props } = fixture()
  const work: QuickPanelProps['work'] = { ...props.work, today: {
    active: [running], needsYou: [pending, { ...pending, taskId: 'b', title: '核对' }],
    needsMaterials: [{ ...pending, taskId: 'c', title: '补资料事项', status: 'blocked', group: 'needs_materials' }],
    needsResume: [{ ...pending, taskId: 'x', title: '暂停事项', status: 'paused', group: 'needs_resume' }],
  } }
  const view = render(<QuickPanel {...props} work={work} />)
  expect(view.getByRole('button', { name: '待我处理' }).textContent).toBe('4')
  fireEvent.click(view.getByRole('button', { name: '待我处理' }))
  expect(view.getByRole('heading', { name: '待我处理', level: 2 }).textContent).toBe('待我处理4')
  expect(view.getByText('暂停事项')).toBeTruthy()
  expect(view.getByText('补资料事项')).toBeTruthy()
  expect(view.queryByText(running.title)).toBeNull()
  view.rerender(<QuickPanel {...props} work={{ ...work, todayError: true }} />)
  expect(view.queryByRole('heading', { level: 2 })).toBeNull()
  fireEvent.click(view.getByRole('button', { name: zh['action.retry'] }))
  expect(props.onRefresh).toHaveBeenCalledOnce()
})

it('groups activity by local date and keeps one result per execution without hiding separate deliveries', () => {
  const { props } = fixture()
  const at = new Date().toISOString()
  const earlier = new Date()
  earlier.setDate(earlier.getDate() - 1)
  const feed = { ...props.feed, items: [
    { seq: 3, at, type: 'task.confirmed', taskId: 'a', executionId: 'v2', summary: '已验收' },
    { seq: 1, at: earlier.toISOString(), type: 'task.awaiting_confirm', taskId: 'a', executionId: 'v1', summary: '首稿' },
    { seq: 2, at, type: 'task.awaiting_confirm', taskId: 'a', executionId: 'v2', summary: '修订稿' },
  ] as const }
  const view = render(<QuickPanel {...props} feed={feed} />)
  expect(view.getByText('今天')).toBeTruthy()
  expect(view.getByText('昨天')).toBeTruthy()
  expect(view.getByText('修订稿')).toBeTruthy()
  expect(view.queryByText('定时任务')).toBeNull()
  fireEvent.click(view.getByRole('button', { name: '工作成果' }))
  expect(view.queryByText('修订稿')).toBeNull()
  expect(view.getByText('首稿')).toBeTruthy()
  fireEvent.click(view.getByText('已验收'))
  expect(feed.onOpenTask).toHaveBeenCalledWith('a', 'v2')
})

it('loads earlier results separately and retries the same cursor without losing the first page', async () => {
  const { props } = fixture()
  const item = { seq: 9, taskId: 'b', type: 'task.confirmed', at: running.updatedAt,
    executionId: 'done', summary: '已交付', taskTitle: '当前成果' } as const
  const readResults = vi.fn<NonNullable<QuickPanelProps['feed']['readResults']>>()
    .mockResolvedValueOnce({ items: [item], nextBeforeSeq: 9 })
    .mockRejectedValueOnce(new Error('network'))
    .mockResolvedValueOnce({ items: [{ ...item, seq: 5, taskId: 'old', executionId: 'v1', taskTitle: '早期成果' }] })
  const feed = { ...props.feed, readResults }
  const view = render(<QuickPanel {...props} feed={feed} />)
  expect(readResults).not.toHaveBeenCalled()
  fireEvent.click(view.getByRole('button', { name: '工作成果' }))
  expect(await view.findByText('当前成果')).toBeTruthy()
  fireEvent.click(view.getByText(zh['quick.olderResults']))
  expect(await view.findByRole('alert')).toBeTruthy()
  expect(view.getByText('当前成果')).toBeTruthy()
  fireEvent.click(view.getByText(zh['action.retry']))
  fireEvent.click(await view.findByText('早期成果'))
  expect(readResults.mock.calls).toEqual([[undefined], [9], [9]])
  expect(feed.onOpenTask).toHaveBeenCalledWith('old', 'v1')
  expect(view.queryByText(zh['quick.olderResults'])).toBeNull()
  fireEvent.click(view.getByRole('button', { name: '全部动态' }))
  expect(view.queryByText('早期成果')).toBeNull()
})

it('opens existing goals from activity and avoids navigation to removed goals', () => {
  const { props } = fixture()
  const feed = { ...props.feed, goals: [{ goalId: 'a', title: '展览准备' }], onOpenGoal: vi.fn(), items: [
    { seq: 2, at: running.updatedAt, type: 'goal.suggestion_generation.ready', goalId: 'a', summary: '建议已生成' },
    { seq: 1, at: running.updatedAt, type: 'goal.updated', goalId: 'b', summary: '失效的目标' },
  ] as const }
  const view = render(<QuickPanel {...props} feed={feed} />)
  fireEvent.click(view.getByText('展览准备'))
  expect(feed.onOpenGoal).toHaveBeenCalledExactlyOnceWith('a')
  fireEvent.click(view.getByText('失效的目标'))
  expect(feed.onActivity).toHaveBeenCalledOnce()
  expect(feed.onOpenGoal).toHaveBeenCalledOnce()
})

it('remembers preview expansion and collapsed groups independently when changing filters', () => {
  const { props } = fixture()
  const active = Array.from({ length: 4 }, (_, i) => ({ ...running, taskId: String(i), title: '事项' + i }))
  const view = render(<QuickPanel {...props} work={{ ...props.work, today: { ...props.work.today!, active } }} />)
  fireEvent.click(view.getByText(/展开全部/))
  const activeGroup = () => view.getByRole('heading', { name: '正在执行' }).closest('details')!
  activeGroup().open = false
  fireEvent(activeGroup(), new Event('toggle'))
  fireEvent.click(view.getByRole('button', { name: '待我处理' }))
  expect(view.queryByRole('heading', { name: '正在执行' })).toBeNull()
  fireEvent.click(view.getByRole('button', { name: '全部动态' }))
  expect(activeGroup().open).toBe(false)
  expect(view.getByText('事项3')).toBeTruthy()
})

it('acknowledges only loaded results and opens their pinned file separately from work details', async () => {
  const { props } = fixture()
  const onResultsSeen = vi.fn()
  const readResults = vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce({ items: [
    { seq: 6, type: 'task.awaiting_confirm', taskId: 'report', taskTitle: running.title, executionId: 'delivery',
      at: running.updatedAt, summary: '交付预览', files: [{ name: '报告.pdf', fileId: 'file', versionId: 'v2' }] },
  ] })
  const feed = { ...props.feed, readResults, onResultsSeen }
  const view = render(<QuickPanel {...props} feed={feed} work={{ ...props.work, unreadResultSeq: 6 }} />)
  expect(view.getByTitle('有新成果')).toBeTruthy()
  expect(onResultsSeen).not.toHaveBeenCalled()
  fireEvent.click(view.getByRole('button', { name: '工作成果' }))
  fireEvent.click(await view.findByText(zh['action.retry']))
  expect(onResultsSeen).not.toHaveBeenCalled()
  fireEvent.click(await view.findByText('报告.pdf'))
  expect(onResultsSeen).toHaveBeenCalledExactlyOnceWith(6)
  expect(props.onOpenFile).toHaveBeenCalledWith('file', 'v2')
  expect(feed.onOpenTask).not.toHaveBeenCalled()
  fireEvent.click(view.getByText(/工作详情/))
  expect(feed.onOpenTask).toHaveBeenCalledWith('report', 'delivery')
})

it('retires a deleted side chat from pending and keeps an already open result read-only', async () => {
  const { props, onReadDetail } = fixture()
  const task = { ...running, status: 'awaiting_confirm' as const, group: 'needs_you' as const }
  const result = await onReadDetail()
  const closed = { ...result.task, status: 'cancelled' as const, detailRevision: 3, sourceDeleted: true }
  let removed = false
  const read: QuickPanelProps['onReadDetail'] = async () => ({ ...result, task: removed ? closed : { ...result.task, ...task } })
  const work = { ...props.work, index: null, today: { needsYou: [task], active: [], needsResume: [], needsMaterials: [] } }
  const view = render(<QuickPanel {...props} work={work} onReadDetail={read} />)
  fireEvent.click(view.getByRole('button', { name: '待我处理' }))
  fireEvent.click(view.getByRole('button', { name: /查看并确认：试点汇报/ }))
  expect(await view.findByText('确认成果')).toBeTruthy()
  removed = true
  view.rerender(<QuickPanel {...props} work={{ ...work, today: { ...work.today, needsYou: [] } }} onReadDetail={read} />)
  expect(await view.findByText(zh['topics.workClosed'])).toBeTruthy()
  expect(await view.findByText('试点汇报初稿已完成')).toBeTruthy()
  expect(view.queryByText('确认成果')).toBeNull()
  expect(view.queryByText('进入工作')).toBeNull()
  expect(view.queryByRole('alert')).toBeNull()
  fireEvent.click(view.getByRole('button', { name: '返回工作列表' }))
  expect(view.getByText(zh['quick.noPending'])).toBeTruthy()
  expect(view.queryByText('试点汇报')).toBeNull()
  expect(props.onEnterWork).not.toHaveBeenCalled()
  expect(props.onConfirmResult).not.toHaveBeenCalled()
})
