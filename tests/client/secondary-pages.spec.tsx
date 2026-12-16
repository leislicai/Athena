// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import type { AthenaTaskSummary } from '@athena/contracts'
import { type AthenaKey, zh } from '../../client/locales.ts'
import { TodayPage } from '../../client/today/page.tsx'
import { WorkListPage } from '../../client/work-list/page.tsx'
import { GoalsPage } from '../../client/goals/page.tsx'
import { ActivityPage } from '../../client/activity/page.tsx'
import { SkillsPage } from '../../client/settings/skills-page.tsx'
import { AssistantStore } from '../../client/state/assistants.ts'
import { ResourceReader } from '../../client/conversation/resource-reader.tsx'

const t = (key: AthenaKey) => zh[key]
const at = '2026-12-12T03:15:00Z'
const task: AthenaTaskSummary = {
  taskId: 'book', pinned: false, title: '排版', status: 'awaiting_confirm', complexity: 'simple',
  nextText: zh['work.status.awaitingConfirm'], resultCount: 1, stepCounts: { total: 0, done: 0 },
  summaryStatus: 'current', summaryText: '正在排版', detailRevision: 1, summarySourceRevision: 1,
  lastActivityAt: at, updatedAt: at,
}
afterEach(cleanup)

it('keeps the latest status once in Today and filters without opening work', () => {
  const onOpen = vi.fn()
  render(<TodayPage t={t} error={false} groups={{ needsYou: [task], active: [], needsMaterials: [], needsResume: [] }}
    onOpen={onOpen} onRetry={vi.fn()} />)
  expect(screen.getAllByText(task.nextText)).toHaveLength(1)
  expect(screen.queryByText(task.summaryText)).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: t('work.list.pinned') }))
  expect(screen.getByText(t('work.today.noMatch'))).toBeTruthy()
  expect(onOpen).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: t('work.today.all') }))
  fireEvent.click(screen.getByRole('button', { name: t('work.primary.result') }))
  expect(onOpen).toHaveBeenCalledWith(task.taskId)
})

it('keeps pin, scope and open as independent controls in the shared work row', () => {
  const onSetPinned = vi.fn(), onOpen = vi.fn(), onScopeChange = vi.fn()
  render(<WorkListPage t={t} scope="all" tasks={[task]} error={false} loading={false}
    onOpen={onOpen} onSetPinned={onSetPinned} onScopeChange={onScopeChange} onLoadMore={vi.fn()} />)
  fireEvent.click(screen.getByRole('button', { name: t('work.list.pin'), pressed: false }))
  expect(onSetPinned).toHaveBeenCalledWith(task.taskId, true)
  fireEvent.click(screen.getByRole('tab', { name: t('work.list.pinned') }))
  expect(onScopeChange).toHaveBeenCalledWith('pinned')
  expect(onOpen).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: t('work.open') }))
  expect(onOpen).toHaveBeenCalledExactlyOnceWith(task.taskId)
})

it('keeps a single create entry on empty goals and restores focus on Escape', () => {
  const create = vi.fn(), noop = vi.fn()
  render(<GoalsPage t={t} goals={[]} selectedGoalId={null} linkedTasks={[]} taskChoices={[]} suggestions={[]}
    generations={[]} loading={false} busy={false} error={false} onSelectGoal={noop} onCreateGoal={create}
    onUpdateGoal={noop} onLinkTask={noop} onLoadMoreLinkedTasks={noop} onLoadMoreTaskChoices={noop}
    onSuggest={noop} onAccept={noop} onConfirmAchieved={noop} onOpenTask={noop} onStartDraft={noop} onRetry={noop} />)
  const trigger = screen.getByRole('button', { name: t('goal.create') })
  trigger.focus()
  fireEvent.click(trigger)
  const dialog = screen.getByRole('dialog', { name: t('goal.create') })
  const field = within(dialog).getByLabelText(t('goal.name'))
  expect(document.activeElement).toBe(field)
  fireEvent.change(field, { target: { value: '草稿' } })
  fireEvent.keyDown(field, { key: 'Escape' })
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(document.activeElement).toBe(trigger)
  expect(create).not.toHaveBeenCalled()
})

it('separates the schedule shortcut from activity and keeps events grouped by work', () => {
  const onOpenTask = vi.fn(), onSchedules = vi.fn()
  render(<ActivityPage t={t} tasks={[task]} loading={false} error={false} onLoadOlder={vi.fn()}
    onOpenTask={onOpenTask} onSchedules={onSchedules} items={[
      { seq: 1, taskId: task.taskId, at, type: 'task.started', summary: '开始' },
      { seq: 2, taskId: task.taskId, at, type: 'task.awaiting_confirm', summary: '完成' },
    ]} />)
  expect(screen.getAllByRole('heading', { name: task.title })).toHaveLength(1)
  fireEvent.click(screen.getByRole('button', { name: t('nav.schedules') }))
  expect(onSchedules).toHaveBeenCalledOnce()
  expect(onOpenTask).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: t('work.open') }))
  expect(onOpenTask).toHaveBeenCalledWith(task.taskId)
})

it('distinguishes an incomplete directory with available skills from an empty failure', async () => {
  const skill = { skillId: 'layout', name: '版式设计', description: '排版', source: 'installed' as const, enabled: true }
  const store = new AssistantStore({ skillGet: async () => ({ ok: true, value: { skill, content: '样式', versions: [] } }) } as never)
  const state = { ...store.getSnapshot(), skillsError: true }
  const view = render(<SkillsPage t={t} store={store} state={state} />)
  expect(screen.getByRole('alert').textContent).toContain(t('capabilities.error'))
  view.rerender(<SkillsPage t={t} store={store} state={{ ...state, capabilities: { skills: [skill], tools: [] } }} />)
  const instructions = await screen.findByRole('textbox', { name: t('capabilities.content') })
  expect(instructions).toHaveProperty('value', '样式')
  expect(screen.queryByRole('alert')).toBeNull()
  expect(screen.getByRole('status').textContent).toContain(t('capabilities.skillsPartial'))
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: '无匹配内容' } })
  expect(screen.queryByRole('textbox', { name: t('capabilities.content') })).toBeNull()
  expect(screen.getByText(t('capabilities.chooseSkill'))).toBeTruthy()
  store.dispose()
})

it('closes the preview on Escape without invoking any file action', () => {
  const close = vi.fn(), action = vi.fn()
  render(<ResourceReader identity="v1" fileName="试点.md" versionNumber={1} displayPath="/files"
    versionLabel="版本" locationLabel="位置" originLabel="来源" loadingLabel="读取中" unavailableLabel="不可用"
    linesLabel="行" continueLabel="继续" closeLabel="关闭" openSourceLabel="打开" downloadLabel="下载"
    revealLabel="查看位置" extractingLabel="解析中" extractionErrorLabel="未完成解析" text="样例"
    loading={false} readable hasMore={false} onClose={close} onReadMore={action} onOpenSource={action} />)
  fireEvent.keyDown(screen.getByRole('button', { name: '关闭' }), { key: 'Escape' })
  expect(close).toHaveBeenCalledOnce()
  expect(action).not.toHaveBeenCalled()
})
