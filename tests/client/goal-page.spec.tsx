// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import type { AthenaGoalAnalysis, AthenaGoalValue, AthenaTaskSummary } from '@athena/contracts'
import { type AthenaKey, zh } from '../../client/locales.ts'
import { GoalsPage, type GoalsPageProps } from '../../client/goals/page.tsx'
import { Evidence } from '../../client/goals/analysis.tsx'

const t = (k: AthenaKey) => zh[k]
const at = '2026-12-16T01:00:00Z'
const task: AthenaTaskSummary = {
  taskId:'a', title:'待核对工作', goalId:'id', pinned:false, status:'awaiting_confirm', complexity:'simple',
  nextText:'请核对成果', resultCount:1, stepCounts:{total:0,done:0},summaryStatus:'current',
  summaryText:'', detailRevision:1, summarySourceRevision:1,lastActivityAt:at,updatedAt:at,
}
const goal: AthenaGoalValue = {
  goalId:'id',title:'首个目标',status:'active',revision:2,createdAt:at,updatedAt:at,completionCondition:'核对条件',
  progress:{linkedTaskCount:1,pendingCount:1,countsByStatus:{awaiting_confirm:1},summary:'关联一项'},
}
const analysis: AthenaGoalAnalysis = {
  summary:'判断摘要',gaps:'差距',changes:'本轮变化',generationId:'g',analyzedAt:at,sources:[],
  view:{kind:'comparison',columns:['条件'],rows:[{name:'甲',cells:['满足']},{name:'乙',cells:['待核对']}]},
}
function fixture(): GoalsPageProps {
  const proposal = {suggestionId:'s',goalId:'id',generationId:'g',goalRevision:2,complexity:'simple',title:'建议一',
    objective:'待办内容',status:'proposed',source:'model',createdAt:at} as const
  return { t, goals:[goal,{...goal,goalId:'other',title:'其他目标'}],selectedGoalId:'id',
    overview:{action:'review',nextTask:task,acceptedFiles:[],selection:'v'},analysis,linkedTasks:[task],taskChoices:[],
    suggestions:[proposal,{...proposal,suggestionId:'old',title:'已采纳建议',status:'accepted',taskId:'a'}],
    generations:[],loading:false,busy:false,error:false,onSelectGoal:vi.fn(),onCreateGoal:vi.fn(),onUpdateGoal:vi.fn(),
    onDeleteGoal:vi.fn(async () => true),onUnlinkTask:vi.fn(async () => true),onLinkTask:vi.fn(),onLoadMoreLinkedTasks:vi.fn(),onLoadMoreTaskChoices:vi.fn(),onSuggest:vi.fn(),onAccept:vi.fn(),
    onConfirmAchieved:vi.fn(),onOpenTask:vi.fn(),onStartDraft:vi.fn(),onRetry:vi.fn() }
}
afterEach(cleanup)
it('distinguishes a loading or unavailable list from an empty goal and offers a retry for stale totals', () => {
  const props = { ...fixture(), linkedTasks: [], overview: undefined }
  const { rerender } = render(<GoalsPage {...props} loading />)
  const region = () => within(screen.getByRole('region', { name: t('goal.linked') }))
  expect(region().queryByText(t('goal.noLinkedTasks'))).toBeNull()
  expect(region().getByRole('status').textContent).toContain(t('goal.loading'))
  rerender(<GoalsPage {...props} error />)
  expect(region().queryByText(t('goal.noLinkedTasks'))).toBeNull()
  expect(screen.getByRole('alert').textContent).toContain(t('goal.error'))
  const empty = { action: 'empty' as const, selection: 'first', acceptedFiles: [] }
  rerender(<GoalsPage {...props} overview={empty} />)
  expect(screen.queryByText(t('goal.noWork'))).toBeNull()
  expect(region().queryByText(t('goal.noLinkedTasks'))).toBeNull()
  fireEvent.click(region().getByRole('button', { name: t('action.retry') }))
  expect(props.onRetry).toHaveBeenCalledOnce()
  rerender(<GoalsPage {...props} overview={empty} goals={[{ ...goal, progress: { linkedTaskCount: 0, countsByStatus: {}, summary: '' } }]} />)
  expect(region().getByText(t('goal.noLinkedTasks'))).toBeTruthy()
  expect(screen.getByText(t('goal.noWork'))).toBeTruthy()
})

it('keeps review separate from goal completion and filters the index without selecting another goal', () => {
  const props=fixture()
  render(<GoalsPage {...props}/>)
  fireEvent.change(screen.getByRole('searchbox'),{target:{value:'其他'}})
  expect(within(screen.getByRole('navigation')).queryByText(goal.title)).toBeNull()
  expect(props.onSelectGoal).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button',{name:t('work.drawer.title')}))
  expect(props.onOpenTask).toHaveBeenCalledWith('a')
  expect(props.onConfirmAchieved).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button',{name:/目标详情/}))
  fireEvent.click(screen.getByRole('button',{name:t('goal.markAchieved')}))
  expect(props.onConfirmAchieved).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button',{name:t('goal.confirm')}))
  expect(props.onConfirmAchieved).toHaveBeenCalledWith({goalId:'id',expectedRevision:2})
})
it('shows one evidence component, keeps raw text in a dismissible panel and hides accepted proposals', () => {
  const props=fixture()
  const {rerender}=render(<GoalsPage {...props}/>)
  expect(screen.getByRole('table')).toBeTruthy()
  expect(screen.queryByText('已采纳建议')).toBeNull()
  fireEvent.click(screen.getByRole('button',{name:/查看完整分析/}))
  expect(within(screen.getByRole('dialog')).getByText('本轮变化')).toBeTruthy()
  fireEvent.keyDown(document,{key:'Escape'})
  expect(screen.queryByRole('dialog')).toBeNull()
  fireEvent.click(screen.getByRole('button',{name:/查看建议/}))
  fireEvent.click(screen.getByRole('button',{name:t('goal.acceptConfirm')}))
  expect(props.onAccept).toHaveBeenCalledWith({suggestionId:'s',expectedRevision:2})
  expect(props.onStartDraft).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button',{name:/目标详情/}))
  rerender(<GoalsPage {...props} selectedGoalId="other" analysis={undefined} overview={{action:'empty',selection:'',acceptedFiles:[]}} />)
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(screen.queryByRole('table')).toBeNull()
})
it('renders conditions, ordered stages and a flat trend without assuming completion percentages', () => {
  const {rerender}=render(<Evidence t={t} view={{kind:'checklist',items:[{label:'条件',state:'unknown'}]}}/>)
  expect(screen.getByText('待核实')).toBeTruthy()
  rerender(<Evidence t={t} view={{kind:'stages',stages:['甲','乙'],current:'乙'}}/>)
  expect(screen.getByText('乙').getAttribute('aria-current')).toBe('step')
  rerender(<Evidence t={t} view={{kind:'trend',unit:'个',metric:'合计',points:[{date:'2026-01-01',value:0},{date:'2026-02-01',value:0}]}}/>)
  expect(screen.getByRole('img').innerHTML).not.toContain('NaN')
})

it('collapses the compact goal switcher after choosing or dismissing without changing the filter', () => {
  const props = fixture()
  render(<GoalsPage {...props} />)
  const toggle = screen.getByRole('button', { name: t('goal.switch') })
  fireEvent.click(toggle)
  expect(toggle.getAttribute('aria-expanded')).toBe('true')
  fireEvent.keyDown(screen.getByRole('searchbox'), { key: 'Escape' })
  expect(toggle.getAttribute('aria-expanded')).toBe('false')
  fireEvent.click(toggle)
  fireEvent.click(screen.getByRole('button', { name: /其他目标/ }))
  expect(props.onSelectGoal).toHaveBeenCalledWith('other')
  expect(toggle.getAttribute('aria-expanded')).toBe('false')
})

it('shows a single default acceptance with a reversible correction, carrying the preview token', () => {
  const props = fixture()
  const decision = { kind:'supplement', reason:'extraScope', token:'snapshot',
    candidates:[{...task, objective:'已有范围', status:'awaiting_start'}] } as const
  render(<GoalsPage {...props} suggestions={[{ ...props.suggestions[0]!, decision }]} />)
  fireEvent.click(screen.getByRole('button',{name:/查看建议/}))
  const panel = within(screen.getByRole('dialog'))
  expect(panel.getByText(t('goal.decision.supplement'))).toBeTruthy()
  expect(panel.queryByRole('combobox')).toBeNull()
  fireEvent.click(panel.getByText(t('goal.decision.change')))
  fireEvent.change(panel.getByRole('combobox'), {target:{value:'create'}})
  fireEvent.click(panel.getByText(t('goal.decision.reset')))
  fireEvent.click(panel.getByText(t('goal.acceptConfirm')))
  expect(props.onAccept).toHaveBeenCalledWith({suggestionId:'s', expectedRevision:2, decisionToken:'snapshot'})
  expect(props.onStartDraft).not.toHaveBeenCalled()
})

it('requires an explicit selection for an uncertain match even outside the picker page', () => {
  const props = fixture()
  const decision = { kind:'choose', reason:'ambiguous', token:'snapshot',
    candidates:[{ ...task, objective:'第一项内容' }, { ...task, taskId:'second', objective:'第二项内容' }] } as const
  render(<GoalsPage {...props} suggestions={[{ ...props.suggestions[0]!, decision }]} />)
  fireEvent.click(screen.getByRole('button',{name:/查看建议/}))
  const panel = within(screen.getByRole('dialog'))
  const accept = panel.getByRole('button',{name:t('goal.acceptConfirm')})
  expect(accept.hasAttribute('disabled')).toBe(true)
  fireEvent.click(panel.getByText('第二项内容'))
  fireEvent.click(accept)
  expect(props.onAccept).toHaveBeenCalledWith({suggestionId:'s', expectedRevision:2, decisionToken:'snapshot', linkTaskId:'second'})
})

it('keeps status, subtitle and contextual actions separate in linked work cards', () => {
  const props = fixture()
  render(<GoalsPage {...props} linkedTasks={[
    { ...task, nextText: '阶段清单.md · v1' },
    { ...task, taskId: 'b', title: '准备下一阶段', status: 'awaiting_start', nextText: '等待你开始', resultCount: 0 },
  ]} />)
  const review = within(screen.getByRole('article', { name: task.title }))
  const pending = within(screen.getByRole('article', { name: '准备下一阶段' }))
  expect(review.getByText('等待确认成果').dataset.status).toBe('awaiting_confirm')
  expect(review.getByText('阶段清单.md · v1')).toBeTruthy()
  expect(pending.getByText('等待你开始').dataset.status).toBe('awaiting_start')
  fireEvent.click(review.getByText(t('work.primary.result')))
  expect(props.onOpenTask).toHaveBeenCalledWith('a')
  expect(props.onConfirmAchieved).not.toHaveBeenCalled()
})

it('requires explicit confirmation and keeps deletion separate from unlinking work', async () => {
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
  try {
    const props = fixture()
    render(<GoalsPage {...props} />)
    const open = async (name: string | RegExp, item: string) => {
      fireEvent.click(screen.getByRole('button', { name }))
      fireEvent.click(await screen.findByRole('menuitem', { name: item }))
      return within(screen.getByRole('alertdialog'))
    }
    const prompt = await open(t('goal.more'), t('goal.delete'))
    expect(prompt.getByText(/1 项工作会保留/)).toBeTruthy()
    fireEvent.click(prompt.getByText(t('work.editor.cancel')))
    expect(props.onDeleteGoal).not.toHaveBeenCalled()
    const detach = await open(/更多工作操作/, t('goal.unlink'))
    fireEvent.click(detach.getByRole('button', { name: t('goal.unlink') }))
    expect(props.onUnlinkTask).toHaveBeenCalledWith({ goalId: 'id', taskId: 'a' })
    expect(props.onDeleteGoal).not.toHaveBeenCalled()
    await vi.waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
    const deletion = await open(t('goal.more'), t('goal.delete'))
    fireEvent.click(deletion.getByRole('button', { name: t('goal.delete') }))
    expect(props.onDeleteGoal).toHaveBeenCalledWith({ goalId: 'id', expectedRevision: 2, expectedLinkedTaskCount: 1 })
    await vi.waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
  } finally { vi.unstubAllGlobals() }
})
