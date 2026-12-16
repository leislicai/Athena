// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { type AthenaKey, zh } from '../../client/locales.ts'
import { TaskDrawer, type TaskDrawerProps } from '../../client/task-drawer/drawer.tsx'
import { LibraryStore, type LibraryRemoteFace } from '../../client/state/library.ts'
import { WorkStore, type WorkRemoteFace } from '../../client/state/work.ts'
import { AppearanceToggle } from '../../client/theme/toggle.tsx'
import { installTokens } from '../../adapters/dsh/client/theme/tokens.ts'
import { savedAppearance } from '../../client/theme/appearance.ts'

const t = (key: AthenaKey) => zh[key]
const at = '2026-12-14T01:00:00Z'

function fixture(): TaskDrawerProps {
  const work = new WorkStore({} as WorkRemoteFace)
  const library = new LibraryStore({} as LibraryRemoteFace)
  vi.spyOn(work, 'loadWorkspace').mockResolvedValue()
  vi.spyOn(work, 'loadTaskArtifacts').mockResolvedValue()
  vi.spyOn(library, 'loadTaskInputs').mockResolvedValue()
  const noop = vi.fn()
  return {
    t, work, library, modal: false, state: {
      ...work.getSnapshot(), drawerTaskId: 'task', detail: {
        taskId: 'task', title: '摄影展执行安排', pinned: false, status: 'awaiting_confirm', complexity: 'simple',
        stepCounts: { total: 1, done: 1 }, resultCount: 1, nextText: '核对时间安排', detailRevision: 1,
        lastActivityAt: at, updatedAt: at, summaryStatus: 'current', summaryText: '', summarySourceRevision: 1,
        objective: '整理时间表', requirements: [], plans: [], executions: [], bindings: [],
        results: [{ executionId: 'run', messageSeq: 9, messageId: '9', at, report: { status: 'done', summary: '已整理' } }],
      },
    },
    assistants: [], assistantProfiles: [], assistantSelection: null, executionAssistants: {}, assistantError: null,
    assistantBusy: false, continueArtifact: null, onOpenTask: noop, onSetAssistantSelection: noop,
    onLoadExecutionAssistant: noop, onRetryAssistantSelection: noop, onClose: vi.fn(), onApprove: noop,
    onRevise: noop, onReadPlan: async () => undefined, onConfirmResult: vi.fn(), onCancel: vi.fn(),
    onPause: noop, onResume: noop, onAddRequirement: async () => true, onLocate: vi.fn(), onStartDraft: noop,
    onReloadContext: noop, onSetMemorySelection: noop, onSelectContextSnapshot: noop, onStartNewWorkFromArtifact: noop,
  }
}

beforeEach(() => {
  vi.stubGlobal('matchMedia', () => ({ matches: false }))
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
})
afterEach(() => { cleanup(); vi.unstubAllGlobals(); localStorage.clear() })

it('loads the shared moon and sun outlines in the standalone profile and switches the target label', () => {
  const dispose = installTokens()
  try {
    render(<AppearanceToggle sidebar t={t} />)
    for (const [name, icon, next] of [
      ['appearance.switchDark', 'dark', 'dark'], ['appearance.switchLight', 'light', 'light'],
    ] as const) {
      const button = screen.getByRole('button', { name: t(name) })
      const id = 'dsw-icon-' + icon + '-outline-regular'
      expect(button.querySelector('use')?.getAttribute('href')).toBe('#' + id)
      expect(document.getElementById(id)?.querySelector('path')).toBeTruthy()
      fireEvent.click(button)
      expect(savedAppearance()).toBe(next)
    }
  } finally { dispose() }
  expect(document.querySelector('#dsw-icon-light-outline-regular')).toBeNull()
})

it('keeps the pending change request and expanded groups when resizing the panel and changing layout', () => {
  const props = fixture()
  const view = render(<TaskDrawer {...props} />)
  const panel = screen.getByRole('complementary', { name: t('work.drawer.title') })
  const progress = screen.getByText(t('work.details.process'))
  fireEvent.click(progress.closest('summary')!)
  fireEvent.click(screen.getByRole('button', { name: t('work.result.requestChanges') }))
  const note = screen.getByRole('textbox', { name: t('work.result.notePlaceholder') })
  const submit = screen.getByRole('button', { name: t('work.result.submitChanges') })
  expect(submit.hasAttribute('disabled')).toBe(true)
  fireEvent.change(note, { target: { value: '补充展览日期' } })
  fireEvent.click(screen.getByRole('button', { name: t('work.drawer.widen') }))
  expect(panel.dataset.workDetails).toBe('wide')
  fireEvent.click(screen.getByRole('button', { name: t('work.drawer.narrow') }))
  expect(panel.dataset.workDetails).toBe('normal')
  view.rerender(<TaskDrawer {...props} modal />)
  expect(screen.getByRole('dialog')).toBe(panel)
  expect(screen.queryByRole('button', { name: t('work.drawer.widen') })).toBeNull()
  expect(screen.getByDisplayValue('补充展览日期')).toBe(note)
  expect(progress.closest('details')?.open).toBe(true)
  fireEvent.click(submit)
  expect(props.onConfirmResult).toHaveBeenCalledWith('task', 'run', false, '补充展览日期')
})

it('prioritizes nested dialogs and the end-work prompt over closing details and restores focus', () => {
  const props = fixture()
  const trigger = document.createElement('button')
  document.body.append(trigger)
  trigger.focus()
  const view = render(<TaskDrawer {...props} />)
  expect(document.activeElement).toBe(screen.getByRole('button', { name: t('work.drawer.close') }))
  const nested = document.createElement('dialog')
  nested.open = true
  document.body.append(nested)
  fireEvent.keyDown(window, { key: 'Escape' })
  nested.remove()
  fireEvent.click(screen.getByRole('button', { name: t('work.drawer.end') }))
  fireEvent.keyDown(window, { key: 'Escape' })
  expect(props.onClose).not.toHaveBeenCalled()
  expect(props.onCancel).not.toHaveBeenCalled()
  fireEvent.keyDown(window, { key: 'Escape' })
  expect(props.onClose).toHaveBeenCalledOnce()
  view.unmount()
  expect(document.activeElement).toBe(trigger)
  trigger.remove()
})

it('distinguishes loading from failure and retries the same work without switching the active chat', () => {
  const props = fixture()
  const open = vi.spyOn(props.work, 'openTask').mockResolvedValue()
  const state = { ...props.state, detail: null }
  const view = render(<TaskDrawer {...props} state={{ ...state, busy: true }} />)
  expect(screen.getByRole('status', { name: t('work.drawer.loading') })).toBeTruthy()
  expect(screen.queryByRole('alert')).toBeNull()
  view.rerender(<TaskDrawer {...props} state={{ ...state, error: 'action' }} />)
  expect(screen.getByRole('alert').textContent).toContain(t('work.error.load'))
  fireEvent.click(screen.getByRole('button', { name: t('action.retry') }))
  expect(open).toHaveBeenCalledWith('task', false)
})
