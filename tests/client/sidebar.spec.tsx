// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { Sidebar, type SidebarProps } from '../../client/shell/sidebar.tsx'
import { en, zh } from '../../client/locales.ts'
import { pendingTopics } from '../../client/state/questions.ts'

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

it('only maps live questions to a known main or side chat, preferring the quick session on return', () => {
  const rows = [
    { id: 'side:a', sessionId: 'a' }, { id: 'side:archived', sessionId: 'old' },
    { id: 'legacy', sessionId: 'filtered' }, { id: 'side:changed', sessionId: 'new' },
  ]
  const items = ['unknown','main','a','filtered','a','old'].map(session => ({ session }))
  expect(pendingTopics(items, 'main', rows, { sessionId: 'a', sideChatId: 'a' }))
    .toEqual(['side:a', null, 'side:archived'])
  expect(pendingTopics(items, undefined, rows, { sessionId: 'a', sideChatId: null }))
    .toEqual(['side:a', 'side:archived'])
  expect(pendingTopics(items, 'main', rows, { sessionId: 'unknown', sideChatId: 'fresh' }))
    .toEqual(['side:fresh', null, 'side:a', 'side:archived'])
  expect(pendingTopics([{session:'unknown'}], 'main', rows, { sessionId: 'unknown', sideChatId: 'changed' })).toEqual([])
  expect(pendingTopics([], 'main', rows, { sessionId: 'main' })).toEqual([])
})

it.each([zh,en])('labels exactly the waiting chats and their collapsed groups without changing navigation', labels => {
  const onConversation = vi.fn(), onTopic = vi.fn()
  const topics = [
    {id:'side:a', title, sessionId:'a'}, {id:'side:b', title:'Other', sessionId:'b'},
    {id:'side:c', title:'Archived conversation', sessionId:'c', archived:true},
  ]
  const show = (pendingTopics: readonly (string|null)[]) => sidebar({
    topics, t:key=>labels[key], onConversation, onTopic, pendingTopics,
  })
  const mark = labels['question.pending']
  const waiting = (name:string) => screen.getByRole('button',{ name:name+' · '+mark })
  const {rerender} = render(show([null, 'side:a', 'side:c']))
  fireEvent.click(waiting(labels['topics.all']))
  expect(onConversation).toHaveBeenCalledOnce()
  fireEvent.click(waiting(title))
  expect(onTopic).toHaveBeenCalledExactlyOnceWith('side:a')
  expect(screen.getByRole('button',{name:'Other'})).toBeTruthy()
  fireEvent.click(screen.getByRole('button',{name:labels['topics.recent']}))
  expect(waiting(labels['topics.recent'])).toBeTruthy()
  fireEvent.click(waiting(labels['topics.archived']))
  expect(waiting('Archived conversation')).toBeTruthy()
  expect(waiting(labels['chat.list'])).toBeTruthy()
  rerender(show([]))
  expect(screen.queryAllByText(mark)).toHaveLength(0)
  expect(screen.getByRole('button',{name:labels['chat.list']})).toBeTruthy()
  expect(screen.getByRole('button',{name:'Archived conversation'})).toBeTruthy()
})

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
  const change = vi.fn<NonNullable<SidebarProps['onChangeTopic']>>(async request =>
    request.action === 'previewDelete' ? { changed: false, impact: { active: 0, pending: 0, files: 0,
      reports: 0, processing: false, shared: 0, keepSchedules: 0, pauseSchedules: 0, revision: 'current' } }
      : { changed: true })
  const restore = withNativeDialogs()
  try {
    render(sidebar({ topics: [{ id: 'side:known', title, archived: true }], onChangeTopic: change }))
    const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }))
    expect(screen.queryByRole('button', { name: title })).toBeNull()
    click(zh['topics.archived'])
    const manage = zh['topics.manage'] + ' · ' + title
    click(manage)
    await act(async () => { click(zh['topics.delete']) })
    expect(screen.getByText(zh['topics.keepWork'])).toBeTruthy()
    click(zh['topics.cancel'])
    expect(screen.getByRole('dialog', { name: zh['topics.manage'] })).toBeTruthy()
    click(zh['topics.cancel'])
    expect(change).toHaveBeenCalledExactlyOnceWith({ id: 'known', action: 'previewDelete' })
    click(manage)
    await act(async () => { click(zh['topics.restore']) })
    expect(change).toHaveBeenCalledWith({ id: 'known', action: 'restore' })
    click(manage)
    fireEvent.change(screen.getByLabelText(zh['topics.name']), { target: { value: '  新主题 ' } })
    await act(async () => { click(zh['topics.rename']) })
    expect(change).toHaveBeenCalledWith({ id: 'known', action: 'rename', title: '新主题' })
    click(manage)
    await act(async () => { click(zh['topics.delete']) })
    await act(async () => { click(zh['topics.delete']) })
    expect(change).toHaveBeenLastCalledWith({ id: 'known', action: 'delete', revision: 'current' })
  } finally { restore() }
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

it('reviews the live impact and requires a fresh decision after a concurrent change', async () => {
  const impact = { revision: 'initial', active: 1, pending: 2, files: 3, reports: 1, processing: true, shared: 1,
    pauseSchedules: 1, keepSchedules: 2 }
  const change = vi.fn<NonNullable<SidebarProps['onChangeTopic']>>(async request => {
    if (request.action === 'previewDelete') return { changed: false, impact }
    if (request.revision === 'initial') return { changed: false, reason: 'changed', impact: { ...impact, revision: 'next', pending: 3 } }
    return { changed: true }
  })
  const restore = withNativeDialogs()
  try {
    render(sidebar({ onChangeTopic: change }))
    const click = async (name: string) => act(async () => { fireEvent.click(screen.getByRole('button', { name })) })
    await click(zh['topics.manage'] + ' · ' + title)
    await click(zh['topics.delete'])
    expect(screen.getByText('将停止 1 项工作')).toBeTruthy()
    expect(screen.getByText('将取消 2 项待处理事项')).toBeTruthy()
    expect(screen.getByText('资料库将保留 3 份成果文件及历史版本')).toBeTruthy()
    expect(screen.getByText('2 项独立定时任务会继续运行')).toBeTruthy()
    expect(screen.getByRole('button', { name: zh['topics.archive'] })).toBeTruthy()
    await click(zh['topics.stopDelete'])
    expect(screen.getByRole('alert').textContent).toBe(zh['topics.changed'])
    expect(screen.getByText('将取消 3 项待处理事项')).toBeTruthy()
    expect(document.activeElement).toBe(screen.getByRole('button', {name:zh['topics.cancel']}))
    expect(change).toHaveBeenCalledTimes(2)
    await click(zh['topics.stopDelete'])
    expect(change).toHaveBeenLastCalledWith({ id: 'known', action: 'delete', revision: 'next' })
    expect(screen.queryByRole('dialog')).toBeNull()
  } finally { restore() }
})

function withNativeDialogs() {
  const proto = HTMLDialogElement.prototype
  const saved = Object.getOwnPropertyDescriptors(proto)
  proto.showModal = function () { this.open = true }
  proto.close = function () { this.open = false }
  return () => {
    for (const key of ['showModal', 'close'] as const) {
      if (saved[key]) Object.defineProperty(proto, key, saved[key])
      else Reflect.deleteProperty(proto, key)
    }
  }
}

it.each([zh,en])('edits a wrapped chat name without leaking a comparison prefix or committing a composition', async labels => {
  const restore = withNativeDialogs()
  try {
    const change = vi.fn<NonNullable<SidebarProps['onChangeTopic']>>(async () => ({changed:true}))
    const long = '客运通知的推送安排和准备工作'.repeat(5)
    const displayed = '[C] ' + long
    render(sidebar({topics:[{id:'side:known',title:displayed,editTitle:long}],onChangeTopic:change,t:key=>labels[key]}))
    const button = (name:string) => screen.getByRole('button',{name})
    fireEvent.click(button(labels['topics.manage']+' · '+displayed))
    const input = screen.getByRole('textbox',{name:labels['topics.name']})
    expect(input.tagName).toBe('TEXTAREA')
    expect(input).toHaveProperty('value',long)
    expect(document.activeElement).toBe(input)
    const save = button(labels['topics.rename'])
    fireEvent.keyDown(input,{key:'Enter'})
    for (const value of ['  ',long+' ', 'a'.repeat(81)]) {
      fireEvent.change(input,{target:{value}})
      expect(save).toHaveProperty('disabled',true)
      fireEvent.keyDown(input,{key:'Enter'})
    }
    expect(screen.getByRole('alert').textContent).toBe(labels['topics.tooLong'])
    expect(screen.queryByRole('button',{name:labels['topics.delete']})).toBeNull()
    fireEvent.click(button(labels['topics.revert']))
    expect(input).toHaveProperty('value',long)
    expect(button(labels['topics.archive'])).toBeTruthy()
    fireEvent.change(input,{target:{value:'  新的\n  标题 '}})
    fireEvent.keyDown(input,{key:'Enter',isComposing:true})
    fireEvent.keyDown(input,{key:'Enter',keyCode:229})
    expect(change).not.toHaveBeenCalled()
    await act(async()=>{ fireEvent.keyDown(input,{key:'Enter'}) })
    expect(change).toHaveBeenCalledExactlyOnceWith({id:'known', action:'rename', title:'新的 标题'})
  } finally { restore() }
})

it('cancels a pending deletion preview and ignores its late result even on a second attempt',async()=>{
  const restore = withNativeDialogs()
  const impact = { revision:'new',active:0,pending:0,files:0,reports:0,processing:false,shared:0,pauseSchedules:0,keepSchedules:0 }
  const old = Promise.withResolvers<{changed:false;impact:typeof impact}>()
  try {
    const change = vi.fn<NonNullable<SidebarProps['onChangeTopic']>>(async request =>
      request.action==='previewDelete' ? {changed:false,impact} : {changed:true})
      .mockReturnValueOnce(old.promise)
    render(sidebar({onChangeTopic:change}))
    const click = (name:string) => fireEvent.click(screen.getByRole('button',{name}))
    click(zh['topics.manage']+' · '+title)
    click(zh['topics.delete'])
    expect(screen.getByRole('status').textContent).toBe(zh['topics.preview'])
    expect(document.activeElement).toBe(screen.getByRole('button',{name:zh['topics.cancel']}))
    fireEvent(screen.getByRole('dialog'),new Event('cancel',{cancelable:true}))
    expect(document.activeElement).toBe(screen.getByRole('textbox',{name:zh['topics.name']}))
    await act(async()=>{click(zh['topics.delete'])})
    await act(async()=>{old.resolve({changed:false,impact:{...impact,revision:'old',active:2}})})
    await act(async()=>{click(zh['topics.delete'])})
    expect(change).toHaveBeenLastCalledWith({id:'known',action:'delete', revision:'new'})
  } finally {restore()}
})

it('only validates a proposed change to a legacy name that already exceeds the limit', () => {
  const restore = withNativeDialogs()
  const long = 'Monthly review notes '.repeat(5).trim()
  try {
    render(sidebar({topics:[{id:'side:legacy',title:long}],onChangeTopic:vi.fn()}))
    fireEvent.click(screen.getByRole('button',{name:zh['topics.manage']+' · '+long}))
    const field=screen.getByLabelText(zh['topics.name'])
    expect(screen.queryByRole('alert')).toBeNull()
    expect(screen.getByRole('button',{name:zh['topics.archive']})).toHaveProperty('disabled',false)
    fireEvent.change(field,{target:{value:long+'a'}})
    expect(screen.getByRole('alert').textContent).toBe(zh['topics.tooLong'])
    fireEvent.click(screen.getByRole('button',{name:zh['topics.revert']}))
    expect(screen.queryByRole('alert')).toBeNull()
    expect(field).toHaveProperty('value',long)
  } finally { cleanup(); restore() }
})

it('keeps focus on the same chat when transcript matches arrive ahead of it', async () => {
  const restore = withNativeDialogs()
  const onTopic = vi.fn()
  const transcript = Promise.withResolvers<string[]>()
  try {
    render(sidebar({ onTopic, mainSessionId:'main', searchSessions:()=>transcript.promise }))
    fireEvent.keyDown(window,{key:'k',ctrlKey:true})
    const search=within(screen.getByRole('dialog',{name:zh['topics.search']}))
    const field=search.getByLabelText(zh['topics.query'])
    fireEvent.change(field,{target:{value:'梧桐'}})
    fireEvent.keyDown(field,{key:'ArrowDown'})
    const current=search.getByRole('button',{name:/梧桐/})
    expect(document.activeElement).toBe(current)
    await act(async()=>{vi.advanceTimersByTime(180); transcript.resolve(['main'])})
    expect(search.getByText(zh['topics.all'])).toBeTruthy()
    expect(document.activeElement?.textContent).toContain(title)
    fireEvent.click(document.activeElement!)
    expect(onTopic).toHaveBeenCalledExactlyOnceWith('side:known')
  } finally {cleanup();restore()}
})

it('navigates active and archived search results by keyboard without submitting a composition', () => {
  const restore=withNativeDialogs()
  const onTopic=vi.fn()
  try {
    render(sidebar({onTopic,topics:[{id:'side:1',title:'开会时间'},{id:'side:2',title:'会后纪要',archived:true}]}))
    fireEvent.keyDown(window,{key:'k',metaKey:true})
    const search=within(screen.getByRole('dialog',{name:zh['topics.search']}))
    const field=search.getByRole('textbox',{name:zh['topics.query']})
    expect(document.activeElement).toBe(field)
    fireEvent.change(field,{target:{value:'会'}})
    fireEvent.keyDown(field,{key:'Enter',isComposing:true})
    fireEvent.keyDown(field,{key:'ArrowDown',keyCode:229})
    expect(document.activeElement).toBe(field)
    expect(onTopic).not.toHaveBeenCalled()
    const first=search.getByRole('button',{name:/开会时间/})
    const second=search.getByRole('button',{name:/会后纪要/})
    expect(second.textContent).toContain(zh['topics.archived'])
    fireEvent.keyDown(field,{key:'ArrowDown'})
    expect(document.activeElement).toBe(first)
    fireEvent.keyDown(first,{key:'ArrowDown'})
    expect(document.activeElement).toBe(second)
    fireEvent.keyDown(second,{key:'ArrowUp'})
    fireEvent.keyDown(first,{key:'ArrowUp'})
    expect(document.activeElement).toBe(field)
    fireEvent.keyDown(field,{key:'Enter'})
    expect(onTopic).toHaveBeenCalledExactlyOnceWith('side:1')
    expect(screen.queryByRole('dialog')).toBeNull()
  } finally { cleanup(); restore() }
})

const archivedWork: SidebarProps['recent'][number] = {
  taskId: 'older', title: '季度纪要核对', status: 'confirmed', goalId: 'cafe', goalTitle: 'Café 试点',
  deliveryFiles: [{ fileId: 'doc', versionId: 'v-old', name: '蓝舟决议.md', versionNumber: 1 }],
  pinned: false, complexity: 'simple', stepCounts: { total: 2, done: 2 }, resultCount: 1,
  nextText: '已完成', detailRevision: 3, updatedAt: '2026-08-02', lastActivityAt: '2026-08-02',
  summaryText: '', summaryStatus: 'unavailable', summarySourceRevision: 0,
}

function openSearch(labels: typeof zh | typeof en = zh) {
  fireEvent.keyDown(window, { key: 'k', ctrlKey: true })
  const search = within(screen.getByRole('dialog', { name: labels['topics.search'] }))
  const input = search.getByRole('textbox', { name: labels['topics.query'] })
  const change = (value: string) => fireEvent.change(input, { target: { value } })
  return { search, input, change }
}

it('hands focus to a persistent search button before the reader mounts, and restores the keyboard origin on cancel', async () => {
  const restore = withNativeDialogs()
  const focusAtHandoff = vi.fn()
  const onReadFile = vi.fn<NonNullable<SidebarProps['onReadFile']>>(async (_file, _version, ready) => {
    const opened = ready()
    focusAtHandoff(document.activeElement)
    return opened
  })
  try {
    render(<><input aria-label="Composer" />{sidebar({ recent: [archivedWork], onReadFile })}</>)
    const trigger = screen.getAllByRole('button', { name: zh['topics.search'] })
      .find(button => button.hasAttribute('aria-keyshortcuts'))
    const { search, change } = openSearch()
    change('蓝舟')
    await act(async () => { fireEvent.click(search.getByRole('button', { name: /蓝舟决议/ })) })
    expect(focusAtHandoff).toHaveBeenCalledExactlyOnceWith(trigger)
    const composer = screen.getByLabelText('Composer')
    composer.focus()
    const reopened = openSearch()
    fireEvent(reopened.input.closest('dialog')!, new Event('cancel', { cancelable: true }))
    expect(document.activeElement).toBe(composer)
  } finally { cleanup(); restore() }
})

it.each([zh, en])('finds an older delivery by its file name, keeps the query on failure and hands off focus after validation', async labels => {
  const restore = withNativeDialogs()
  const searchWork = vi.fn<NonNullable<SidebarProps['searchWork']>>(async () => ({ items: [archivedWork] }))
  const onReadFile = vi.fn<NonNullable<SidebarProps['onReadFile']>>(async (_id, _version, ready) => ready())
    .mockResolvedValueOnce(false)
  const inspect = vi.fn()
  try {
    render(sidebar({ t: key => labels[key], searchWork, onReadFile, onInspectTask: inspect }))
    const { search, input, change } = openSearch(labels)
    change('  蓝舟  ')
    await act(async () => { await vi.advanceTimersByTimeAsync(179) })
    expect(searchWork).not.toHaveBeenCalled()
    await act(async () => { await vi.advanceTimersByTimeAsync(1) })
    expect(searchWork).toHaveBeenCalledExactlyOnceWith({ scope: 'all', limit: 12, filters: { search: '蓝舟' } })
    const file = search.getByRole('button', { name: /蓝舟决议/ })
    expect(file.textContent).toContain(labels['work.fileAccepted'] + ' · v1')
    expect(file.textContent).toContain(archivedWork.title)
    await act(async () => { fireEvent.keyDown(input, { key: 'Enter' }) })
    expect(search.getByRole('alert').textContent).toBe(labels['work.list.fileError'])
    expect(input).toHaveProperty('value', '  蓝舟  ')
    expect(onReadFile).toHaveBeenCalledExactlyOnceWith('doc', 'v-old', expect.any(Function))
    await act(async () => { fireEvent.click(file) })
    expect(onReadFile).toHaveBeenCalledTimes(2)
    expect(inspect).not.toHaveBeenCalled()
    expect(screen.queryByRole('dialog')).toBeNull()
  } finally { cleanup(); restore() }
})

it('deduplicates pinned and archived hits, preserves the focused row and inspects a goal match in place', async () => {
  const restore = withNativeDialogs()
  const onInspectTask = vi.fn(), onOpenTask = vi.fn()
  const row = { ...archivedWork, taskId: 'pinned', pinned: true, title: 'Café 试点资料' }
  const searchWork = vi.fn(async () => ({ items: [row, archivedWork] }))
  try {
    render(sidebar({ searchWork, pinned: [row], recent: [row], onInspectTask, onOpenTask }))
    const { search, input, change } = openSearch()
    change('CAFE\u0301')
    fireEvent.keyDown(input, { key: 'ArrowDown' })
    const focused = search.getByRole('button', { name: /试点资料/ })
    expect(document.activeElement).toBe(focused)
    await act(async () => { await vi.advanceTimersByTimeAsync(180) })
    expect(search.getAllByRole('button', { name: /试点资料/ })).toHaveLength(1)
    expect(document.activeElement).toBe(focused)
    expect(focused.textContent).toContain(zh['nav.goals'] + ' · Café 试点')
    const history = search.getByRole('button', { name: /季度纪要/ })
    expect(history.textContent).toContain(zh['nav.goals'] + ' · Café 试点')
    fireEvent.click(history)
    expect(onInspectTask).toHaveBeenCalledExactlyOnceWith('older')
    expect(onOpenTask).not.toHaveBeenCalled()
  } finally { cleanup(); restore() }
})

it('leaves a dismissed file search closed when its version becomes available later', async () => {
  const restore = withNativeDialogs()
  const ready = Promise.withResolvers<void>()
  const openReader = vi.fn()
  const onReadFile = vi.fn<NonNullable<SidebarProps['onReadFile']>>(async (_id, _version, beforeOpen) => {
    await ready.promise
    if (beforeOpen()) { openReader(); return true }
  })
  try {
    render(sidebar({ onReadFile, recent: [archivedWork] }))
    const { search, input, change } = openSearch()
    change('蓝舟')
    fireEvent.keyDown(input, { key: 'Enter' })
    fireEvent.click(search.getByRole('button', { name: /蓝舟决议/ }))
    expect(onReadFile).toHaveBeenCalledTimes(1)
    fireEvent.click(search.getByRole('button', { name: zh['topics.close'] }))
    const reopened = openSearch()
    reopened.change('别的工作')
    await act(async () => { ready.resolve() })
    expect(openReader).not.toHaveBeenCalled()
    expect(reopened.input).toHaveProperty('value', '别的工作')
    expect(document.activeElement).toBe(reopened.input)
  } finally { cleanup(); restore() }
})

it('shows partial conversation coverage with matching chats and consistent Unicode and whitespace excerpts', async () => {
  const restore = withNativeDialogs()
  const onTopic = vi.fn()
  try {
    render(sidebar({ onTopic, topics: [{ id: 'side:one', sessionId: 'readable', title: '会议记录' }],
      searchSessions: async () => ({ ids: ['readable', 'foreign'], partial: true, truncated: false }),
      messages: [{ role: 'user', id: 'first', text: 'CAFÉ\n    现场核对' }] }))
    const { search, change } = openSearch()
    change('cafe\u0301  现场')
    await act(async () => { await vi.advanceTimersByTimeAsync(180) })
    expect(search.getByRole('status').textContent).toBe(zh['topics.partialSearch'])
    expect(search.getByText('CAFÉ 现场核对')).toBeTruthy()
    expect(search.queryByText('foreign')).toBeNull()
    fireEvent.click(search.getByRole('button', { name: /会议记录/ }))
    expect(onTopic).toHaveBeenCalledExactlyOnceWith('side:one')
  } finally { cleanup(); restore() }
})

it('keeps authorized local results on a source failure and sends the original trimmed query to all work', async () => {
  const restore = withNativeDialogs()
  const onWorkList = vi.fn()
  const onOpenTask = vi.fn()
  const searchWork = vi.fn(async () => { throw new Error('private connection details') })
  try {
    render(sidebar({ recent: [archivedWork], onOpenTask, searchWork, onWorkList,
      messages: [
        { id: 'hidden', role: 'assistant', text: '季度 internal', intermediate: true },
        { id: 'tool', role: 'tool', text: '季度 tool' },
        { id: 'visible', role: 'user', text: 'Long message '.repeat(30) + '季度 issue' },
      ] }))
    const { search, input, change } = openSearch()
    change('  季度  ')
    await act(async () => { await vi.advanceTimersByTimeAsync(180) })
    expect(search.getByRole('status').textContent).toBe(zh['topics.workUnavailable'])
    expect(search.getByText(archivedWork.title)).toBeTruthy()
    expect(search.queryByText(/internal|季度 tool|private connection/)).toBeNull()
    expect(search.getByText(/季度 issue/).textContent!.length).toBeLessThan(70)
    fireEvent.keyDown(input, { key: 'ArrowUp' })
    const all = search.getByRole('button', { name: zh['work.list.searchAll'] })
    expect(document.activeElement).toBe(all)
    fireEvent.click(all)
    expect(onWorkList).toHaveBeenCalledExactlyOnceWith('all', '季度')
    expect(onOpenTask).not.toHaveBeenCalled()
    expect(screen.queryByRole('dialog')).toBeNull()
  } finally { cleanup(); restore() }
})

it('cancels closed searches, ignores stale work and does not scan message text while the search is closed', async () => {
  const restore = withNativeDialogs()
  const text = vi.fn(() => 'visible')
  const old = Promise.withResolvers<{ items: readonly typeof archivedWork[] }>()
  const searchWork = vi.fn<NonNullable<SidebarProps['searchWork']>>().mockReturnValueOnce(old.promise)
    .mockResolvedValue({ items: [archivedWork] })
  const searchSessions = vi.fn<SidebarProps['searchSessions']>(async () => { throw new Error('offline') })
  try {
    const props: Partial<SidebarProps> = { searchWork, searchSessions,
      messages: [{ role: 'assistant', id: 'long', get text() { return text() } }] }
    const { rerender } = render(sidebar(props))
    expect(text).not.toHaveBeenCalled()
    const { search, change } = openSearch()
    change('旧请求')
    await act(async () => { await vi.advanceTimersByTimeAsync(180) })
    change('季度')
    expect(searchSessions.mock.calls[0]?.[1].aborted).toBe(true)
    await act(async () => { await vi.advanceTimersByTimeAsync(180) })
    expect(search.getByRole('status').textContent).toBe(zh['topics.partialSearch'])
    expect(search.getByText(archivedWork.title)).toBeTruthy()
    await act(async () => { old.resolve({ items: [{ ...archivedWork, title: '季度过期结果' }] }) })
    expect(search.queryByText('季度过期结果')).toBeNull()
    expect(search.getByText(archivedWork.title)).toBeTruthy()
    fireEvent.click(search.getByRole('button', { name: zh['topics.close'] }))
    expect(searchSessions.mock.calls[1]?.[1].aborted).toBe(true)
    text.mockClear()
    rerender(sidebar(props))
    expect(text).not.toHaveBeenCalled()
    const reopened = openSearch()
    expect(reopened.input).toHaveProperty('value', '')
    reopened.change('abandoned')
    fireEvent(reopened.input.closest('dialog')!, new Event('cancel', { cancelable: true }))
    await act(async () => { await vi.advanceTimersByTimeAsync(300) })
    expect(searchWork).toHaveBeenCalledTimes(2)
  } finally { cleanup(); restore() }
})
