// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import type { AthenaTaskSummary } from '@athena/contracts'
import { type AthenaKey, en, zh } from '../../client/locales.ts'
import { WorkPage, type WorkPageProps } from '../../client/work-list/page.tsx'

afterEach(cleanup)

const date = '2026-12-12T02:00:00.000Z'
const files = ['Brief.md', '交接清单.md', 'Café 10%_2.xlsx'].map((name, i) => ({
  name, fileId: 'file-' + i, versionId: 'version-' + i, versionNumber: i + 1,
}))
function task(taskId: string, status: AthenaTaskSummary['status'], extra: Partial<AthenaTaskSummary> = {}): AthenaTaskSummary {
  return {
    taskId, status, title: 'Task ' + taskId, pinned: false, complexity: 'simple', nextText: '等待你开始',
    resultCount: 0, stepCounts: { total: 0, done: 0 }, summaryText: '', summaryStatus: 'stale',
    summarySourceRevision: 0, detailRevision: 1, lastActivityAt: date, updatedAt: date, ...extra,
  }
}
const delivery = task('draft', 'awaiting_confirm', {
  deliveryFiles: files, goalId: 'goal', goalTitle: '青岚试点', group: 'needs_you', pinned: true,
  nextText: 'Brief.md · v1、交接清单.md · v2、Café 10%_2.xlsx · v3', resultCount: 3,
})
const groups = {
  needsYou: [task('start','awaiting_start'), delivery, task('plan','plan_pending', { pendingPlanVersion: 3 }),
    task('decision', 'blocked', { group: 'needs_you', blocker: 'Approve the venue' })],
  active: [task('active', 'running', { activeStepTitle: 'Validate figures' }), task('planning', 'planning')],
  needsResume: [task('resume', 'paused'), task('interrupted', 'interrupted')],
  needsMaterials: [task('materials', 'blocked', { group: 'needs_materials', blocker: 'Missing dates' })],
}
function setup(overrides: Partial<WorkPageProps> = {}) {
  const props: WorkPageProps = {
    t: key => zh[key], groups, initial: 'today', goals: null, error: false, read: vi.fn(async () => ({ items: [] })),
    onGoal: vi.fn(), onRetry: vi.fn(), onOpen: vi.fn(), onSetPinned: vi.fn(), onOpenFile: vi.fn(), ...overrides,
  }
  return { props, ...render(<WorkPage {...props} />) }
}

it.each([zh, en])('filters each open action and recomputes counts before applying the action filter', labels => {
  const t = (key: AthenaKey) => labels[key]
  setup({ t })
  const kinds = screen.getByLabelText(t('work.today.filter'))
  const select = (value: string) => fireEvent.change(kinds, { target: { value } })
  const names = () => screen.getAllByRole('article').map(row => row.getAttribute('aria-label'))
  expect(names()[0]).toBe(delivery.title)
  expect(within(kinds).getByRole('option', { name: t('work.list.anyState') + ' · 9' })).toBeTruthy()
  if (labels === en) expect(document.body.textContent).not.toContain('等待你开始')
  for (const [kind, ids] of Object.entries({
    result: ['draft'], plan: ['plan'], start: ['start'], decision: ['decision'], materials: ['materials'],
    resume: ['resume', 'interrupted'], active: ['active', 'planning'],
  })) {
    select(kind)
    expect(names()).toEqual(ids.map(id => 'Task ' + id))
  }
  fireEvent.click(screen.getByRole('button', { name: t('work.list.hasFiles') }))
  expect(screen.getByText(t('work.today.noMatch'))).toBeTruthy()
  expect(within(kinds).getByRole('option', { name: t('work.status.awaitingConfirm') + ' · 1' })).toBeTruthy()
  expect(within(kinds).getByRole('option', { name: t('work.today.active') + ' · 0' })).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: t('work.list.clear') }))
  expect(names()).toHaveLength(9)
})

it('surfaces a matching folded file, opens the submitted version independently of review, and supports retry', async () => {
  const open = vi.fn().mockRejectedValueOnce(new Error('disconnected')).mockResolvedValue(true)
  const { props } = setup({ onOpenFile: open })
  expect(screen.queryByText(files[2]!.name)).toBeNull()
  const more = screen.getByRole('button', { name: '另有 1 份' })
  fireEvent.click(more)
  expect(more.getAttribute('aria-expanded')).toBe('true')
  expect(screen.getByText(files[2]!.name)).toBeTruthy()
  fireEvent.click(more)
  const input = screen.getByRole('searchbox')
  fireEvent.change(input, { target: { value: '青岚' } })
  expect(screen.getAllByRole('article')).toHaveLength(1)
  fireEvent.change(input, { target: { value: 'CAFE\u0301 10%_' } })
  const file = screen.getByRole('button', { name: 'Café 10%_2.xlsx · v3 · 待确认版' })
  expect(screen.queryByText(delivery.nextText)).toBeNull()
  fireEvent.click(file)
  fireEvent.click(file)
  expect(open).toHaveBeenCalledExactlyOnceWith('file-2', 'version-2')
  expect((await screen.findByRole('alert')).textContent).toBe(zh['work.list.fileError'])
  fireEvent.click(file)
  await waitFor(() => expect(file.getAttribute('aria-busy')).toBe('false'))
  expect(open).toHaveBeenCalledTimes(2)
  expect(screen.queryByRole('alert')).toBeNull()
  expect(props.onOpen).not.toHaveBeenCalled()
  expect(props.onSetPinned).not.toHaveBeenCalled()
})

it('extends a missed Today search to all work and maintains separate status filters with the same search and file condition', async () => {
  const read = vi.fn<WorkPageProps['read']>().mockResolvedValue({ items: [] })
  setup({ read })
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: ' 季报 ' } })
  fireEvent.click(screen.getByRole('button', { name: zh['work.list.hasFiles'] }))
  fireEvent.click(screen.getByRole('button', { name: zh['work.list.searchAll'] }))
  const status = () => screen.getByLabelText(zh['work.list.status']) as HTMLSelectElement
  expect(read).toHaveBeenCalledExactlyOnceWith({ scope: 'all', limit: 30, filters: { history: false, search: '季报', hasFiles: true } })
  fireEvent.change(status(), { target: { value: 'awaiting_confirm' } })
  fireEvent.click(screen.getByRole('button', { name: zh['work.list.history'] }))
  expect(status().value).toBe('any')
  expect([...status().options].map(option => option.value)).toEqual(['any','confirmed','cancelled'])
  fireEvent.change(status(), { target: { value: 'confirmed' } })
  await screen.findByText(zh['work.today.noMatch'])
  expect(read).toHaveBeenLastCalledWith(expect.objectContaining({
    filters: { history: true, search: '季报', hasFiles: true, status: 'confirmed' },
  }))
  fireEvent.click(screen.getByRole('button', { name: zh['work.list.all'] }))
  expect(status().value).toBe('awaiting_confirm')
  fireEvent.click(screen.getByRole('button', { name: zh['work.list.clear'] }))
  expect(status().value).toBe('any')
  expect((screen.getByRole('searchbox') as HTMLInputElement).value).toBe('')
  await screen.findByText(zh['work.list.empty'])
})

it('starts a search from the shortcut without loading an unfiltered page first', async () => {
  const read = vi.fn<WorkPageProps['read']>().mockResolvedValue({ items: [delivery] })
  setup({ initial: 'all', initialSearch: '交接清单', read })
  expect(screen.getByRole('searchbox')).toHaveProperty('value', '交接清单')
  await screen.findByText('交接清单.md')
  expect(read).toHaveBeenCalledExactlyOnceWith({ scope: 'all', limit: 30, filters: { history: false, search: '交接清单' } })
})

it('stops repeated history cursors, keeps the previous page and retries the original position', async () => {
  const read = vi.fn<WorkPageProps['read']>()
    .mockResolvedValueOnce({ items: [task('one', 'confirmed')], nextCursor: 'A' })
    .mockResolvedValueOnce({ items: [task('two', 'confirmed')], nextCursor: 'B' })
    .mockResolvedValueOnce({ items: [task('wrong', 'confirmed')], nextCursor: 'A' })
    .mockResolvedValueOnce({ items: [task('three', 'confirmed')] })
  setup({ initial: 'all', read })
  const more = () => screen.findByRole('button', { name: zh['work.list.more'] })
  fireEvent.click(await more())
  fireEvent.click(await more())
  const retry = await screen.findByRole('button', { name: zh['action.retry'] })
  expect(screen.getAllByRole('article')).toHaveLength(2)
  expect(screen.queryByText('Task wrong')).toBeNull()
  fireEvent.click(retry)
  await screen.findByText('Task three')
  expect(read.mock.calls.map(([request]) => request.cursor)).toEqual([undefined, 'A', 'B', 'B'])
  expect(screen.getAllByRole('article')).toHaveLength(3)
})
