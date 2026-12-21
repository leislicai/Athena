// @vitest-environment jsdom
import { useState } from 'react'
import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { useLibraryNavigation } from '../../client/shell/use-library-navigation.tsx'
import { useWorkspacePanes } from '../../client/shell/use-workspace-panes.tsx'
import type { RootView } from '../../client/shell/sidebar.tsx'

afterEach(cleanup)

it('does not look up an unused artifact list for every confirmed work item on the goal page', () => {
  const work = { loadRelationArtifacts: vi.fn(), refresh: vi.fn() }
  const linkedTasks = Array.from({ length: 55 }, (_, index) => ({ taskId: String(index), status: 'confirmed' }))
  const goals = { selectGoal: vi.fn() }
  const { rerender } = renderHook(({ view }: { view: RootView }) => useLibraryNavigation({
    work, goals, view, libraryMode: 'goal', libraryRelationId: 'goal',
    goalState: { linkedTasks, selectedGoalId: 'goal' }, workState: { extractionReadyEvent: null },
    library: { links: vi.fn(async () => null) }, libraryRelationRequestId: { current: 0 },
  } as unknown as Parameters<typeof useLibraryNavigation>[0]), { initialProps: { view: 'goals' as RootView } })
  expect(work.loadRelationArtifacts.mock.calls.flat(2)).toEqual([])
  rerender({ view: 'library' })
  expect(work.loadRelationArtifacts).toHaveBeenLastCalledWith(linkedTasks.map(row => row.taskId))
  rerender({ view: 'goals' })
  expect(work.loadRelationArtifacts).toHaveBeenLastCalledWith([])
})

it('rechecks a linked goal missing from the local cache, without overriding later navigation', async () => {
  const work = { loadRelationArtifacts: vi.fn(), refresh: vi.fn() }
  let rows: { goalId: string }[] | null = null
  const waiting = Promise.withResolvers<void>()
  const goals = { selectGoal: vi.fn(), refresh: vi.fn(async () => waiting.promise), getSnapshot: () => ({ goals: rows }) }
  const { result } = renderHook(() => {
    const [view, navigate] = useState<RootView>('work')
    const nav = useLibraryNavigation({ work, goals, view, navigate, goalState: { linkedTasks: [] },
      workState: { extractionReadyEvent: null }, libraryState: {} } as unknown as Parameters<typeof useLibraryNavigation>[0])
    return { nav, view, navigate }
  })
  act(() => result.current.nav.showLinkedGoal('recent'))
  expect(goals.refresh).toHaveBeenCalledOnce()
  act(() => result.current.navigate('library'))
  rows = [{ goalId: 'recent' }]
  await act(async () => { waiting.resolve() })
  expect(result.current.view).toBe('library')
  expect(goals.selectGoal).not.toHaveBeenCalled()
  act(() => result.current.navigate('work'))
  rows = []
  goals.refresh.mockImplementationOnce(async () => { rows = [{ goalId: 'recent' }] })
  await act(async () => { result.current.nav.showLinkedGoal('recent') })
  expect(result.current.view).toBe('goals')
  expect(result.current.nav.returnToWork).toBe(true)
  expect(goals.selectGoal).toHaveBeenCalledExactlyOnceWith('recent')
})

it('only offers a return to work when a goal was opened from a work row', () => {
  const work = { loadRelationArtifacts: vi.fn(), refresh: vi.fn() }
  const goals = {
    getSnapshot: () => ({ goals: [{ goalId: 'active' }, { goalId: 'achieved' }] }),
    refresh: vi.fn(async () => {}), selectGoal: vi.fn(),
  }
  const { result } = renderHook(() => {
    const [view, navigate] = useState<RootView>('work')
    const nav = useLibraryNavigation({ work, goals, view, navigate, goalState: { linkedTasks: [] },
      workState: { extractionReadyEvent: null }, libraryState: {} } as unknown as Parameters<typeof useLibraryNavigation>[0])
    return { nav, view, navigate }
  })
  act(() => result.current.nav.showLinkedGoal('missing'))
  expect(result.current.view).toBe('work')
  expect(work.refresh).toHaveBeenCalledOnce()
  expect(goals.selectGoal).not.toHaveBeenCalled()
  act(() => result.current.nav.showLinkedGoal('achieved'))
  expect(result.current.nav.returnToWork).toBe(true)
  expect(goals.selectGoal).toHaveBeenCalledExactlyOnceWith('achieved')
  act(() => result.current.navigate('work'))
  expect(result.current.nav.workEntry.request).toBe(0)
  act(() => result.current.nav.showGoals())
  expect(result.current.nav.returnToWork).toBe(false)
  act(() => result.current.nav.showWorkList('pinned'))
  expect(result.current.nav.workEntry).toEqual({ request: 1, scope: 'pinned' })
  act(() => result.current.nav.showWorkList('all', '归档文件'))
  expect(result.current.nav.workEntry).toEqual({ request: 2, scope: 'all', search: '归档文件' })
  act(() => result.current.nav.showWorkList('today'))
  expect(result.current.nav.workEntry).toEqual({ request: 3, scope: 'today' })
})

it.each(['work', 'goals', 'activity', 'library', 'conversation'] as const)('expands quick details on %s without changing chat, while All work navigates', view => {
  const work = { openTask: vi.fn() }
  const panel = { setMode: vi.fn() }
  const openTask = vi.fn(), closeQuick = vi.fn(), showWorkList = vi.fn()
  const { result } = renderHook(() => useWorkspacePanes({
    view, work, panel, openTask, closeQuick, showWorkList,
    mode: 'workspace', quickVisible: true, state: {}, projected: {}, assistantState: {}, panelState: {},
    shortcut: {}, workState: {}, goalState: { goals: [] }, shortcutRecords: {}, receiptButtons: { current: new Map() },
  } as unknown as Parameters<typeof useWorkspacePanes>[0]))
  const props = result.current.quickPanel!.props
  props.onOpenInWorkspace('a', false)
  props.feed.onOpenTask('b', 'not-a-receipt')
  expect(work.openTask.mock.calls).toEqual([['a', false], ['b', false]])
  expect(closeQuick).toHaveBeenCalledTimes(2)
  expect(openTask).not.toHaveBeenCalled()
  props.feed.onAllWork()
  expect(panel.setMode).toHaveBeenCalledWith('workspace')
  expect(showWorkList).toHaveBeenCalledExactlyOnceWith('all')
})
