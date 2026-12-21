// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import type { AthenaTaskSummary } from '@athena/contracts'
import { type AthenaKey, zh } from '../../client/locales.ts'
import { WorkPage, type WorkPageProps } from '../../client/work-list/page.tsx'
import { renderWorkspaceContent } from '../../client/shell/workspace-content.tsx'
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

function renderWork(overrides: Partial<WorkPageProps> = {}) {
  const props: WorkPageProps = {
    t, initial: 'today', goals: [], onGoal: vi.fn(), error: false, groups: { needsYou: [task], active: [], needsMaterials: [], needsResume: [] },
    onOpen: vi.fn(), onRetry: vi.fn(), onSetPinned: vi.fn(), read: vi.fn(async () => ({ items: [task] })), ...overrides,
  }
  return { ...render(<WorkPage {...props} />), props }
}

it('opens the pending queue first, independently toggles pinned and keeps the review action', () => {
  const { props } = renderWork()
  expect(screen.getByRole('button', { name: t('nav.today'), pressed: true })).toBeTruthy()
  expect(screen.getAllByText(task.nextText)).toHaveLength(1)
  expect(screen.queryByText(task.summaryText)).toBeNull()
  expect(props.read).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: t('work.list.pinned') }))
  expect(screen.getByText(t('work.today.noMatch'))).toBeTruthy()
  expect(props.onOpen).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: t('work.list.clear') }))
  fireEvent.click(screen.getByRole('button', { name: t('work.primary.result') }))
  expect(props.onOpen).toHaveBeenCalledWith(task.taskId)
})

it('opens pinned through the all view and keeps pin and detail independent', async () => {
  const { props } = renderWork({ initial: 'pinned', read: vi.fn(async () => ({ items: [{ ...task, pinned: true }] })) })
  await screen.findByText(task.title)
  expect(props.read).toHaveBeenCalledWith(expect.objectContaining({ scope: 'pinned' }))
  expect(screen.getByRole('button', { name: t('work.list.all'), pressed: true })).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: t('work.list.unpin'), pressed: true }))
  expect(props.onSetPinned).toHaveBeenCalledWith(task.taskId, false)
  expect(props.onOpen).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: t('work.primary.result') }))
  expect(props.onOpen).toHaveBeenCalledExactlyOnceWith(task.taskId)
})

it('retains search and relation across views and ignores an obsolete page', async () => {
  let finish!: (result: { items: AthenaTaskSummary[] }) => void
  const stale = new Promise<{ items: AthenaTaskSummary[] }>(resolve => { finish = resolve })
  const read = vi.fn<WorkPageProps['read']>().mockReturnValueOnce(stale).mockResolvedValue({ items: [] })
  renderWork({ read })
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: '排版' } })
  fireEvent.change(screen.getByLabelText(t('work.list.relation')), { target: { value: 'linked' } })
  expect(screen.getByText(t('work.today.noMatch'))).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: t('work.list.all') }))
  fireEvent.click(screen.getByRole('button', { name: t('work.list.history') }))
  await waitFor(() => expect(read).toHaveBeenLastCalledWith(expect.objectContaining({
    scope: 'all', filters: { search: '排版', history: true, relation: 'linked' },
  })))
  finish({ items: [task] })
  await screen.findByText(t('work.today.noMatch'))
  expect(screen.queryByText(task.title)).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: t('work.list.clear') }))
  await screen.findByText(t('work.list.emptyHistory'))
  fireEvent.click(screen.getByRole('button', { name: t('nav.today') }))
  expect(screen.getByText(task.title)).toBeTruthy()
})

it('keeps the first history page on errors and retries the same cursor', async () => {
  const read = vi.fn<WorkPageProps['read']>().mockResolvedValueOnce({ items: [task], nextCursor: 'second' })
    .mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce({ items: [{ ...task, taskId: 'b', title: '第二项' }] })
  renderWork({ read })
  fireEvent.click(screen.getByRole('button', { name: t('work.list.history') }))
  fireEvent.click(await screen.findByRole('button', { name: t('work.list.more') }))
  expect(await screen.findByRole('alert')).toBeTruthy()
  expect(screen.getByText(task.title)).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: t('action.retry') }))
  await screen.findByText('第二项')
  expect(read.mock.calls[1]).toEqual(read.mock.calls[2])
  expect(read.mock.calls[2]?.[0].cursor).toBe('second')
})

it('browses work in place without switching the current discussion or selecting its task', () => {
  const openTask = vi.fn(), select = vi.fn(), setView = vi.fn()
  const props = {
    t, view: 'work', goalState: { goals: [] }, workEntry: { scope: 'today', request: 1 }, work: { openTask },
    workState: { today: { needsYou: [task], active: [], needsMaterials: [], needsResume: [] }, todayError: false },
    openTask: select, setView,
  }
  render(renderWorkspaceContent(props as unknown as Parameters<typeof renderWorkspaceContent>[0]))
  fireEvent.click(screen.getByRole('button', { name: t('work.primary.result') }))
  expect(openTask).toHaveBeenCalledExactlyOnceWith(task.taskId, false)
  expect(select).not.toHaveBeenCalled()
  expect(setView).not.toHaveBeenCalled()
})

it('retains loaded history depth on refresh, removing rows that no longer match', async () => {
  const a = { ...task, status: 'confirmed' as const }
  const b = { ...a, taskId: 'b', title: '第二项' }
  const c = { ...a, taskId: 'c', title: '新记录' }
  const read = vi.fn<WorkPageProps['read']>()
    .mockResolvedValueOnce({ items: [a], nextCursor: 'old' }).mockResolvedValueOnce({ items: [b] })
    .mockResolvedValueOnce({ items: [c], nextCursor: 'fresh' }).mockResolvedValueOnce({ items: [b] })
  const { props, rerender } = renderWork({ read })
  fireEvent.click(screen.getByRole('button', { name: t('work.list.history') }))
  fireEvent.click(await screen.findByRole('button', { name: t('work.list.more') }))
  await screen.findByText(b.title)
  rerender(<WorkPage {...props} groups={{ needsYou: [], active: [], needsMaterials: [], needsResume: [] }} />)
  await screen.findByText(c.title)
  expect(screen.queryByText(a.title)).toBeNull()
  expect(screen.getByText(b.title)).toBeTruthy()
  expect(read.mock.calls[3]?.[0].cursor).toBe('fresh')
})

it('opens the exact linked goal without invoking the work drawer and restores the same page on return', async () => {
  const archived = { ...task, status: 'cancelled' as const, title: '排版记录' }
  const read = vi.fn<WorkPageProps['read']>().mockResolvedValue({ items: [archived], nextCursor: 'more' })
  const { props, rerender } = renderWork({
    read, goals: [{ goalId: 'a', title: '春季影展' }, { goalId: 'b', title: '春季影展' }],
  })
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: '排版' } })
  fireEvent.click(screen.getByRole('button', { name: t('work.list.history') }))
  await waitFor(() => expect(read).toHaveBeenLastCalledWith(expect.objectContaining({
    filters: { history: true, search: '排版' },
  })))
  read.mockResolvedValueOnce({ items: [{ ...archived, taskId: 'second', goalId: 'b', title: '排版第二页' }] })
  fireEvent.click(await screen.findByRole('button', { name: t('work.list.more') }))
  const link = await screen.findByRole('button', { name: '长期目标 · 春季影展' })
  const list = screen.getByRole('region', { name: t('nav.work') })
  list.scrollTop = 615
  fireEvent.click(link)
  expect(props.onGoal).toHaveBeenCalledExactlyOnceWith('b')
  expect(props.onOpen).not.toHaveBeenCalled()
  expect(props.onSetPinned).not.toHaveBeenCalled()
  const calls = read.mock.calls.length
  rerender(<WorkPage {...props} hidden />)
  expect(screen.queryByRole('searchbox')).toBeNull()
  list.scrollTop = 0
  rerender(<WorkPage {...props} />)
  expect(screen.getByRole('button', { name: t('work.list.history'), pressed: true })).toBeTruthy()
  expect((screen.getByRole('searchbox') as HTMLInputElement).value).toBe('排版')
  expect(list.scrollTop).toBe(615)
  expect(document.activeElement).toBe(link)
  expect(read.mock.calls).toHaveLength(calls)
})

it('updates goal links in place and removes a stale destination when the work becomes independent', () => {
  const linked = { ...task, goalId: 'b' }
  const groups = { active: [], needsYou: [linked], needsResume: [], needsMaterials: [] }
  const { props, rerender } = renderWork({ groups, goals: null })
  expect(within(screen.getByRole('article')).getByText(t('work.list.linked'))).toBeTruthy()
  expect(screen.queryByRole('button', { name: /长期目标/ })).toBeNull()
  const ready = { ...props, goals: [{ goalId: 'b', title: '目标 B' }] }
  rerender(<WorkPage {...ready} />)
  fireEvent.click(screen.getByRole('button', { name: '长期目标 · 目标 B' }))
  rerender(<WorkPage {...ready} hidden />)
  rerender(<WorkPage {...props} groups={{ ...groups, needsYou: [task] }} goals={[]} />)
  expect(screen.queryByRole('button', { name: /目标 B/ })).toBeNull()
  expect(within(screen.getByRole('article')).getByText(t('work.list.independent'))).toBeTruthy()
  expect(document.activeElement).toBe(screen.getByRole('button', { name: t('nav.today') }))
  fireEvent.click(screen.getByRole('button', { name: t('work.primary.result') }))
  expect(props.onOpen).toHaveBeenCalledWith(task.taskId)
})

it('keeps a single create entry on empty goals and restores focus on Escape', () => {
  const create = vi.fn(), noop = vi.fn()
  render(<GoalsPage t={t} goals={[]} selectedGoalId={null} linkedTasks={[]} taskChoices={[]} suggestions={[]}
    generations={[]} loading={false} busy={false} error={false} onSelectGoal={noop} onCreateGoal={create}
    onUpdateGoal={noop} onDeleteGoal={async () => true} onUnlinkTask={async () => true} onLinkTask={noop} onLoadMoreLinkedTasks={noop} onLoadMoreTaskChoices={noop}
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

it('keeps the schedule shortcut out of activity and keeps events grouped by work', () => {
  const onOpenTask = vi.fn()
  render(<ActivityPage t={t} tasks={[task]} loading={false} error={false} onLoadOlder={vi.fn()}
    onOpenTask={onOpenTask} items={[
      { seq: 1, taskId: task.taskId, at, type: 'task.started', summary: '开始' },
      { seq: 2, taskId: task.taskId, at, type: 'task.awaiting_confirm', summary: '完成' },
    ]} />)
  expect(screen.getAllByRole('heading', { name: task.title })).toHaveLength(1)
  expect(screen.queryByRole('button', { name: t('nav.schedules') })).toBeNull()
  expect(onOpenTask).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: t('work.open') }))
  expect(onOpenTask).toHaveBeenCalledWith(task.taskId)
})

it('limits partial results to the installed directory and clears the warning after retry', async () => {
  const skillsGet = vi.fn().mockResolvedValueOnce({ ok: true, value: { skills: [], complete: false } })
    .mockResolvedValueOnce({ ok: true, value: { skills: [], complete: true } })
  const store = new AssistantStore({ skillsGet } as never)
  await store.loadSkills()
  const view = render(<SkillsPage t={t} store={store} state={store.getSnapshot()} />)
  expect(screen.getByRole('alert').textContent).toContain(t('capabilities.installedPartial'))
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'xyz' } })
  expect(screen.getByText(t('capabilities.partialMatches'))).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: t('prefs.mine') }))
  expect(screen.queryByText(t('capabilities.partialMatches'))).toBeNull()
  expect(screen.queryByRole('alert')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: t('prefs.builtin') }))
  fireEvent.click(screen.getByRole('button', { name: t('capabilities.retry') }))
  await waitFor(() => expect(store.getSnapshot().skillsError).toBeNull())
  view.rerender(<SkillsPage t={t} store={store} state={store.getSnapshot()} />)
  expect(screen.queryByRole('alert')).toBeNull()
  store.dispose()
})

it('distinguishes an incomplete directory with available skills from an empty failure', async () => {
  const skill = { skillId: 'layout', name: '版式设计', description: '排版', source: 'installed' as const, enabled: true }
  const store = new AssistantStore({ skillGet: async () => ({ ok: true, value: { skill, content: '样式', versions: [] } }) } as never)
  const state = { ...store.getSnapshot(), skillsError: 'refresh' as const }
  const view = render(<SkillsPage t={t} store={store} state={state} />)
  expect(screen.getByRole('alert').textContent).toContain(t('capabilities.error'))
  view.rerender(<SkillsPage t={t} store={store} state={{ ...state, capabilities: { skills: [skill], tools: [] } }} />)
  expect(await screen.findByText('样式')).toBeTruthy()
  expect(screen.queryByRole('alert')).toBeNull()
  expect(screen.getByRole('status').textContent).toContain(t('capabilities.skillsPartial'))
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: '无匹配内容' } })
  expect(screen.queryByText('样式')).toBeNull()
  expect(screen.getByText(t('capabilities.chooseSkill'))).toBeTruthy()
  store.dispose()
})

it('closes the preview on Escape without invoking any file action', () => {
  const close = vi.fn(), action = vi.fn()
  render(<ResourceReader t={t} identity="v1" fileName="试点.md" versionNumber={1} displayPath="/files"
    versionLabel="版本" locationLabel="位置" originLabel="来源" loadingLabel="读取中" unavailableLabel="不可用"
    linesLabel="行" continueLabel="继续" closeLabel="关闭" openSourceLabel="打开" downloadLabel="下载"
    revealLabel="查看位置" extractingLabel="解析中" extractionErrorLabel="未完成解析" text="样例"
    loading={false} readable hasMore={false} onClose={close} onReadMore={action} onOpenSource={action} />)
  const exit = screen.getByRole('button', { name: '关闭' })
  expect(document.activeElement).toBe(exit)
  fireEvent.keyDown(exit, { key: 'Escape' })
  expect(close).toHaveBeenCalledOnce()
  expect(action).not.toHaveBeenCalled()
})

function readerProps() {
  return { t, identity:'test:v1', fileName:'样例.MARKDOWN', versionNumber:1, displayPath:'/files',
    versionLabel:'版本', locationLabel:'位置', originLabel:'来源', loadingLabel:'读取中', unavailableLabel:'不可用',
    linesLabel:'行', continueLabel:'继续', closeLabel:'关闭', openSourceLabel:'打开', downloadLabel:'下载',
    revealLabel:'查看位置', extractingLabel:'解析中', extractionErrorLabel:'未完成解析',
    text:'# 阅读样稿\n\n阅读前请**核对清单**和以下信息。\n\n| 列一 | 列二 |\n| --- | --- |\n| 甲 | 乙 |\n\n- [x] 完成',
    loading:false, readable:true, hasMore:false, onClose:vi.fn(), onReadMore:vi.fn(), onOpenSource:vi.fn(),
    quoteLabel:'引用选中内容', onQuote:vi.fn(), onDownload:vi.fn() }
}

it('reuses Markdown for headings, GFM tables and tasks, switching to literal source without changing the file', () => {
  const props = readerProps()
  const view = render(<ResourceReader {...props} />)
  expect(screen.getByRole('heading', {name:'阅读样稿'}).tagName).toBe('H1')
  expect(screen.getByRole('table').textContent).toContain('甲')
  expect(screen.getByText('核对清单').tagName).toBe('STRONG')
  expect(screen.getByRole('checkbox')).toHaveProperty('checked',true)
  fireEvent.click(screen.getByRole('button', {name:'源码'}))
  expect(screen.getByRole('dialog').querySelector('pre')?.textContent).toBe(props.text)
  expect(screen.queryByRole('table')).toBeNull()
  fireEvent.click(screen.getByRole('button', {name:'预览'}))
  fireEvent.click(screen.getByRole('button', {name:'下载'}))
  expect(props.onDownload).toHaveBeenCalledOnce()
  expect(props.onReadMore).not.toHaveBeenCalled()
  view.rerender(<ResourceReader {...props} fileName="样例.txt" identity="other" />)
  expect(screen.queryByRole('button', {name:'源码'})).toBeNull()
  expect(screen.getByRole('dialog').querySelector('pre')?.textContent).toBe(props.text)
})

it('quotes a literal source slice across formatting and drops it when the reader changes modes', async () => {
  const props = readerProps()
  render(<ResourceReader {...props} />)
  const p = screen.getByText('核对清单').closest('p')!
  const range = document.createRange()
  range.selectNodeContents(p)
  const selection = window.getSelection()!
  selection.removeAllRanges()
  selection.addRange(range)
  fireEvent(document, new Event('selectionchange'))
  const quote = screen.getByRole('button', {name:props.quoteLabel})
  await waitFor(() => expect(quote.hasAttribute('disabled')).toBe(false))
  fireEvent.click(quote)
  expect(props.onQuote).toHaveBeenCalledWith('阅读前请**核对清单**和以下信息。',{blockIds:[]})
  fireEvent.click(screen.getByRole('button',{name:'源码'}))
  expect(quote.hasAttribute('disabled')).toBe(true)
  selection.removeAllRanges()
})

it('quotes only the selected characters across Office paragraphs and never quotes location labels', () => {
  const props = readerProps()
  const blocks = ['前言甲乙','丙丁','戊己附注'].map((text, ordinal) => ({
    text, ordinal, blockId:String(ordinal), kind:'paragraph' as const, location:{kind:'docx-paragraph' as const,paragraph:ordinal},
  }))
  render(<ResourceReader {...props} blocks={blocks} fileName="sample.docx"/>)
  const range = document.createRange()
  range.setStart(screen.getByText('前言甲乙').firstChild!,2)
  range.setEnd(screen.getByText('戊己附注').firstChild!,2)
  const selection = window.getSelection()!
  selection.removeAllRanges()
  selection.addRange(range)
  fireEvent.mouseUp(screen.getByText('戊己附注'))
  const quote = screen.getByRole('button',{name:props.quoteLabel})
  fireEvent.click(quote)
  expect(props.onQuote).toHaveBeenCalledWith('甲乙\n丙丁\n戊己',{blockIds:['0','1','2'],location:blocks[0]!.location})
  const label = screen.getByRole('dialog').querySelector('article small')!
  selection.selectAllChildren(label)
  fireEvent.mouseUp(label)
  expect(quote.hasAttribute('disabled')).toBe(true)
  selection.removeAllRanges()
})

it('opens a visual preview independently from text extraction and cancels it when switching to text', () => {
  const props = readerProps()
  const loadPreview = vi.fn((_signal: AbortSignal) => new Promise<never>(() => {}))
  render(<ResourceReader {...props} fileName="sheet.csv" loadPreview={loadPreview} text="a,b" />)
  expect(loadPreview).toHaveBeenCalledOnce()
  expect(screen.queryByText('a,b')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: '文本' }))
  expect(loadPreview.mock.calls[0]?.[0].aborted).toBe(true)
  expect(screen.getByText('a,b').tagName).toBe('PRE')
  fireEvent.click(screen.getByRole('button', { name: '预览' }))
  expect(loadPreview).toHaveBeenCalledTimes(2)
})

it('keeps original download available on a preview-only image when the host fails', async () => {
  const props = readerProps()
  render(<ResourceReader {...props} fileName="image.jpg" readable={false} loadPreview={async () => { throw new Error() }} />)
  expect(await screen.findByRole('alert')).toBeTruthy()
  expect(screen.queryByRole('button', {name:'文本'})).toBeNull()
  fireEvent.click(screen.getByRole('button', {name:'下载'}))
  expect(props.onDownload).toHaveBeenCalledOnce()
})

it('blocks duplicate downloads, announces failures and allows the same version to be retried', async () => {
  const pending = Promise.withResolvers<boolean>()
  const download = vi.fn().mockReturnValueOnce(pending.promise).mockResolvedValueOnce(true)
  render(<ResourceReader {...readerProps()} onDownload={download} />)
  const button = screen.getByRole('button', { name: '下载' })
  fireEvent.click(button)
  fireEvent.click(button)
  expect(download).toHaveBeenCalledOnce()
  expect(button.hasAttribute('disabled')).toBe(true)
  pending.resolve(false)
  expect((await screen.findByRole('alert')).textContent).toBe(t('library.readerActionError'))
  fireEvent.click(button)
  await waitFor(() => expect(screen.queryByRole('alert')).toBeNull())
  expect(download).toHaveBeenCalledTimes(2)
  expect(screen.getByText('核对清单')).toBeTruthy()
})

it('shows which historical version is open and retries a failed page in place', () => {
  const props = { ...readerProps(), currentVersionNumber: 2, hasMore: true, retryLabel: '重试', onRetry: vi.fn() }
  const view = render(<ResourceReader {...props} />)
  const header = screen.getByRole('dialog').querySelector('header')!
  expect(header.textContent).toContain('v1')
  expect(header.textContent).toContain('历史版本')
  const content = screen.getByText('核对清单')
  view.rerender(<ResourceReader {...props} pageError />)
  expect(screen.getByRole('alert').textContent).toContain('未能继续读取')
  expect(screen.getByText('核对清单')).toBe(content)
  fireEvent.click(screen.getByRole('button', { name: '重试' }))
  expect(props.onReadMore).toHaveBeenCalledOnce()
  expect(props.onRetry).not.toHaveBeenCalled()
  view.rerender(<ResourceReader {...props} pageError text="" lineCount={0} />)
  expect(screen.getByRole('alert').textContent).toContain('不可用')
  fireEvent.click(screen.getByRole('button', { name: '重试' }))
  expect(props.onReadMore).toHaveBeenCalledTimes(2)
})

it('retains rendered content on pagination and never injects raw HTML', () => {
  const props = {...readerProps(), text:'# 第一页\n\n<script>throw 0</script>', hasMore:true }
  const view = render(<ResourceReader {...props}/>)
  fireEvent.click(screen.getByText('继续'))
  expect(props.onReadMore).toHaveBeenCalledOnce()
  view.rerender(<ResourceReader {...props} loading />)
  expect(screen.getByRole('heading',{name:'第一页'})).toBeTruthy()
  view.rerender(<ResourceReader {...props} hasMore={false} text={props.text+'\n\n## 第二页'}/>)
  expect(screen.getByRole('heading',{name:'第二页'})).toBeTruthy()
  expect(screen.getByRole('dialog').querySelector('script')).toBeNull()
})
