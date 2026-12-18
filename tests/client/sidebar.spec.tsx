// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { Sidebar, type SidebarProps } from '../../client/shell/sidebar.tsx'
import { zh } from '../../client/locales.ts'

const title = '梧桐知识问答试点准备清单与验收安排'
function sidebar(overrides: Partial<SidebarProps> = {}) {
  const noop = vi.fn()
  const props: SidebarProps = {
    t: key => zh[key], view: 'conversation', onConversation: noop,
    topics: [{ id: 'side:known', title }], messages: [], searchSessions: async () => [],
    selectedTopic: null, selectedTaskId: null, onTopic: noop, onLab: noop, onSettings: noop,
    recent: [], pinned: [], onOpenTask: noop, onSetPinned: noop, onWorkList: noop,
    onSchedules: noop, onActivity: noop, onGoals: noop, onLibrary: noop, onNewWork: noop, ...overrides,
  }
  return <Sidebar {...props} />
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.stubGlobal('matchMedia', (media: string) => ({ matches: media.includes('hover') }))
  vi.stubGlobal('ResizeObserver', class {
    constructor(readonly notify: ResizeObserverCallback) {}
    observe(target: Element) {
      const size = [{ inlineSize: 96, blockSize: 28 }]
      this.notify([{ target, borderBoxSize: size, contentBoxSize: size, devicePixelContentBoxSize: size,
        contentRect: new DOMRect(0, 0, 96, 28) }], this)
    }
    unobserve() {}
    disconnect() {}
  })
})

afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals() })

it('shows a readable label outside the scrolling container for every rail icon, including the standalone Lab entry', () => {
  render(sidebar())
  const rail = screen.getByRole('navigation')
  const icons = within(rail).getAllByRole('button')
  expect(icons).toHaveLength(11)
  expect(within(rail).getByRole('button',{name:zh['lab.title']})).toBeTruthy()
  for (const button of icons) {
    fireEvent.pointerEnter(button, { pointerType: 'mouse' })
    const tip = screen.getByRole('tooltip')
    expect(tip.textContent).toContain(button.getAttribute('aria-label'))
    expect(tip.style.visibility).toBe('visible')
    expect(rail.contains(tip)).toBe(false)
    fireEvent.pointerLeave(button, { pointerType: 'mouse' })
    expect(screen.queryByRole('tooltip')).toBeNull()
  }
})

it('keeps the destination selected after the click hint expires and switches the marker with the view', () => {
  const onGoals = vi.fn()
  const { rerender } = render(sidebar({ onGoals }))
  const rail = screen.getByRole('navigation')
  const goal = within(rail).getByRole('button', { name: zh['nav.goals'] })
  fireEvent.click(goal)
  expect(onGoals).toHaveBeenCalledOnce()
  rerender(sidebar({ view: 'goals' }))
  expect(screen.getByRole('tooltip').textContent).toBe(zh['nav.goals'])
  act(() => { vi.advanceTimersByTime(1200) })
  expect(screen.queryByRole('tooltip')).toBeNull()
  expect(within(rail).getByRole('button', { current: 'page' })).toBe(goal)
  const onSchedules = vi.fn()
  rerender(sidebar({ view: 'goals', onSchedules }))
  fireEvent.click(within(rail).getByRole('button', { name: zh['nav.schedules'] }))
  expect(onSchedules).toHaveBeenCalledOnce()
  rerender(sidebar({ view: 'schedules' }))
  expect(within(rail).getByRole('button', { current: 'page' }).getAttribute('aria-label')).toBe(zh['nav.schedules'])
  expect(goal.hasAttribute('aria-current')).toBe(false)
})

it('separates the new chat, saved side chat and main chat, and shows the full title on keyboard focus', () => {
  const { rerender } = render(sidebar({ selectedTopic: 'side:new' }))
  const rail = screen.getByRole('navigation')
  expect(within(rail).getByRole('button', { current: 'page' }).getAttribute('aria-label')).toBe(zh['chat.new'])
  rerender(sidebar({ selectedTopic: 'side:known' }))
  const topic = screen.getByRole('button', { name: title })
  expect(topic.getAttribute('aria-current')).toBe('page')
  fireEvent.keyDown(document.body, { key: 'Tab' })
  fireEvent.focus(topic)
  expect(screen.getByRole('tooltip').textContent).toBe(title)
  fireEvent.blur(topic)
  rerender(sidebar())
  expect(topic.hasAttribute('aria-current')).toBe(false)
  expect(screen.getByRole('button', { name: zh['topics.all'] }).getAttribute('aria-current')).toBe('page')
})

it('moves the work selection between pinned and recent rows and labels their actions', () => {
  const recent: SidebarProps['recent'][number] = {
    taskId: 'proof', title: '展览打样核对', status: 'running', pinned: false, complexity: 'simple',
    stepCounts: { total: 2, done: 1 }, resultCount: 0, nextText: '核对色彩', detailRevision: 1,
    updatedAt: '2026-12-14T01:00:00Z', lastActivityAt: '2026-12-14T01:00:00Z',
    summaryText: '', summaryStatus: 'unavailable', summarySourceRevision: 0,
  }
  const pinned = { ...recent, taskId: 'layout', title: '影集编排', pinned: true }
  const props = { recent: [recent, pinned], pinned: [pinned], onOpenTask: vi.fn() }
  const { rerender } = render(sidebar({ ...props, selectedTaskId: pinned.taskId }))
  const menu = screen.getByRole('button', { name: zh['work.sidebar.recent'] })
  fireEvent.click(menu)
  expect(menu.getAttribute('aria-expanded')).toBe('true')
  const pinRow = screen.getByRole('button', { name: pinned.title })
  expect(pinRow.getAttribute('aria-current')).toBe('true')
  for (const name of [pinned.title, recent.title, zh['work.list.unpin'], zh['work.list.pin']]) {
    const button = screen.getByRole('button', { name })
    fireEvent.pointerEnter(button, { pointerType: 'mouse' })
    expect(screen.getByRole('tooltip').textContent).toBe(name)
    fireEvent.pointerLeave(button, { pointerType: 'mouse' })
  }
  const row = screen.getByRole('button', { name: recent.title })
  fireEvent.click(row)
  expect(props.onOpenTask).toHaveBeenCalledWith(recent.taskId)
  rerender(sidebar({ ...props, selectedTaskId: recent.taskId }))
  expect(pinRow.hasAttribute('aria-current')).toBe(false)
  expect(row.getAttribute('aria-current')).toBe('true')
  const collapse = (pane: string) => fireEvent.click(screen.getByRole('button', {
    name: zh['settings.hidePane'].replace('{pane}', pane),
  }))
  collapse(zh['work.sidebar.pinned'])
  expect(screen.queryByRole('button', { name: pinned.title })).toBeNull()
  expect(row.isConnected).toBe(true)
  collapse(zh['work.sidebar.recent'])
  expect(row.isConnected).toBe(false)
  collapse(zh['chat.list'])
  const rail = screen.getByRole('navigation')
  expect(rail.closest('aside')?.dataset.collapse).toBe('true')
  fireEvent.click(within(rail).getByRole('button', { name: zh['chat.list'] }))
  expect(rail.closest('aside')?.dataset.collapse).toBe('false')
})

it('opens the chat shelf over a constrained conversation and consumes Escape before the work panel', () => {
  render(sidebar())
  const rail = screen.getByRole('navigation')
  const list = within(rail).getByRole('button', { name: zh['chat.list'] })
  const host = rail.closest('aside')!
  host.style.setProperty('--floating-chats', '1')
  fireEvent.click(list)
  expect(host.dataset.mobile).toBe('true')
  expect(fireEvent.keyDown(window, { key: 'Escape' })).toBe(false)
  expect(host.dataset.mobile).toBe('false')
})

it('keeps archived side chats accessible and asks before removing a conversation', async () => {
  const change = vi.fn(async () => {})
  const prototype = HTMLDialogElement.prototype
  const saved = Object.getOwnPropertyDescriptors(prototype)
  prototype.showModal = function () { this.open = true }
  prototype.close = function () { this.open = false }
  try {
    render(sidebar({ topics: [{ id: 'side:known', title, archived: true }], onChangeTopic: change }))
    const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }))
    expect(screen.queryByRole('button', { name: title })).toBeNull()
    click(zh['topics.archived'])
    const manage = zh['topics.manage'] + ' · ' + title
    click(manage)
    click(zh['topics.delete'])
    expect(screen.getByText(zh['topics.keepWork'])).toBeTruthy()
    click(zh['topics.cancel'])
    expect(change).not.toHaveBeenCalled()
    click(manage)
    await act(async () => { click(zh['topics.restore']) })
    expect(change).toHaveBeenCalledWith({ id: 'known', action: 'restore' })
    click(manage)
    fireEvent.change(screen.getByLabelText(zh['topics.rename']), { target: { value: '  新主题 ' } })
    await act(async () => { click(zh['topics.rename']) })
    expect(change).toHaveBeenCalledWith({ id: 'known', action: 'rename', title: '新主题' })
    click(manage)
    click(zh['topics.delete'])
    await act(async () => { click(zh['topics.delete']) })
    expect(change).toHaveBeenLastCalledWith({ id: 'known', action: 'delete' })
  } finally {
    for (const name of ['showModal', 'close'] as const) {
      if (saved[name]) Object.defineProperty(prototype, name, saved[name])
      else Reflect.deleteProperty(prototype, name)
    }
  }
})

it('has a single work destination that opens today while the recent menu deep-links to all', () => {
  const onWorkList = vi.fn()
  const { rerender } = render(sidebar({ onWorkList }))
  const rail = within(screen.getByRole('navigation'))
  expect(rail.queryByRole('button', { name: zh['nav.today'] })).toBeNull()
  expect(rail.queryByRole('button', { name: zh['work.list.all'] })).toBeNull()
  const work = rail.getByRole('button', { name: zh['nav.work'] })
  fireEvent.click(work)
  expect(onWorkList).toHaveBeenLastCalledWith('today')
  rerender(sidebar({ view: 'work', onWorkList }))
  expect(rail.getByRole('button', { current: 'page' })).toBe(work)
  rerender(sidebar({ onWorkList }))
  fireEvent.click(screen.getByRole('button', { name: zh['work.sidebar.recent'] }))
  fireEvent.click(screen.getByRole('button', { name: zh['work.list.all'] }))
  expect(onWorkList).toHaveBeenLastCalledWith('all')
})
