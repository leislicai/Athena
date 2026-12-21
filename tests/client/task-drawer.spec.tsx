// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { type AthenaKey, zh } from '../../client/locales.ts'
import { ResultCard } from '../../client/conversation/result-card.tsx'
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
    onReloadContext: noop, onSetMemorySelection: noop, onSelectContextSnapshot: noop,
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
    for (const glyph of ['archive', 'archive-off', 'trash', 'warning', 'close']) {
      expect(document.getElementById('dsw-icon-' + glyph + '-outline-regular')?.childElementCount).toBeGreaterThan(0)
    }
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

async function openCancelPrompt() {
  fireEvent.click(screen.getByRole('button', { name: t('work.drawer.more') }))
  fireEvent.click(await screen.findByRole('menuitem', { name: t('work.drawer.end') }))
  return screen.getByRole('alertdialog', { name: t('work.drawer.endConfirm') })
}

it('prioritizes nested dialogs and cancellation over closing details and restores focus', async () => {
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
  const prompt = await openCancelPrompt()
  expect(document.activeElement).toBe(within(prompt).getByText(t('work.drawer.endCancel')))
  fireEvent.keyDown(prompt, { key: 'Escape' })
  expect(screen.queryByRole('alertdialog')).toBeNull()
  expect(document.activeElement).toBe(screen.getByRole('button', { name: t('work.drawer.more') }))
  expect(props.onClose).not.toHaveBeenCalled()
  expect(props.onCancel).not.toHaveBeenCalled()
  fireEvent.keyDown(window, { key: 'Escape' })
  expect(props.onClose).toHaveBeenCalledOnce()
  view.unmount()
  expect(document.activeElement).toBe(trigger)
  trigger.remove()
})

it('owns Tab and Escape only in the topmost layer of a modal work drawer', async () => {
  const props = fixture()
  const trigger = document.createElement('button')
  document.body.append(trigger)
  trigger.focus()
  const view=render(<TaskDrawer {...props} modal />)
  try {
    const panel=screen.getByRole('dialog')
    const close=within(panel).getByRole('button',{name:t('work.drawer.close')})
    expect(document.activeElement).toBe(close)
    const prompt=await openCancelPrompt()
    const cancel=within(prompt).getByText(t('work.drawer.endCancel'))
    expect(document.activeElement).toBe(cancel)
    fireEvent.keyDown(cancel,{key:'Tab',shiftKey:true})
    expect(document.activeElement).toBe(within(prompt).getByText(t('work.drawer.end')))
    fireEvent.keyDown(prompt,{key:'Escape'})
    const more=within(panel).getByRole('button',{name:t('work.drawer.more')})
    expect(document.activeElement).toBe(more)
    expect(props.onClose).not.toHaveBeenCalled()
    fireEvent.keyDown(more,{key:'Tab',shiftKey:true})
    expect(panel.contains(document.activeElement)).toBe(true)
    fireEvent.keyDown(panel,{key:'Escape'})
    expect(props.onClose).toHaveBeenCalledOnce()
    view.unmount()
    expect(document.activeElement).toBe(trigger)
  } finally { trigger.remove() }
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

it('leads with the exact reviewed version and keeps decisions outside the scroll area', () => {
  const props = fixture()
  const result = props.state.detail!.results[0]!
  const artifact = {
    artifactId: 'document', kind: 'deliverable' as const, fileId: 'file', versionId: 'v1', versionNumber: 1,
    name: 'Review.md', mimeType: 'text/markdown', sha256: 'hash', taskId: 'task', executionId: 'run', createdAt: at, description: '',
  }
  const detail = { ...props.state.detail!, results: [{ ...result, report: {
    ...result.report, artifactVersions: [{ artifactId: 'document', versionId: 'v1' }],
  } }] }
  const state = { ...props.state, detail, artifacts: [artifact] }
  const view = render(<TaskDrawer {...props} state={state} modal />)
  const current = screen.getByRole('region', { name: t('work.currentOutput') })
  const review = screen.getByLabelText(t("work.status.awaitingConfirm"))
  expect(review.parentElement).toBe(screen.getByRole('dialog'))
  expect(current.textContent).toContain('Review.md')
  expect(current.textContent).not.toContain(t('work.artifacts.versions'))
  expect(current.textContent).not.toContain(t('work.artifacts.viewProcess'))
  expect(current.textContent).not.toContain('v1')
  const open = vi.spyOn(props.library, 'openFile').mockResolvedValue()
  fireEvent.click(within(current).getByRole('button', { name: '查看 Review.md' }))
  expect(open).toHaveBeenCalledWith('file', 'v1')
  expect(current.compareDocumentPosition(screen.getByText(t('work.inputBrief'))) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  fireEvent.click(screen.getByRole('button', {name:t('work.result.confirm')}))
  expect(props.onConfirmResult).toHaveBeenCalledWith('task', 'run', true)
  view.rerender(<TaskDrawer {...props} modal state={{...state, artifacts:[{...artifact,versionId:'v2',versionNumber:2}]}} />)
  expect(current.textContent).not.toContain('Review.md')
  expect(screen.getByRole('button',{name:t('work.result.confirm')}).hasAttribute('disabled')).toBe(true)
  expect(screen.getByText(t('work.missing'))).toBeTruthy()
})

it('requires a separate explicit cancellation and keeps review actions independent', async () => {
  const props = fixture()
  render(<TaskDrawer {...props} modal />)
  expect(screen.queryByText('取消工作')).toBeNull()
  expect(screen.getByRole('button', { name: '确认成果' })).toBeTruthy()
  const prompt = await openCancelPrompt()
  expect(prompt.textContent).toContain(props.state.detail!.title)
  expect(props.onCancel).not.toHaveBeenCalled()
  fireEvent.click(within(prompt).getByText('保留工作'))
  expect(props.onCancel).not.toHaveBeenCalled()
  fireEvent.click(within(await openCancelPrompt()).getByRole('button', { name: '取消工作' }))
  expect(props.onCancel).toHaveBeenCalledExactlyOnceWith('task')
  expect(props.onConfirmResult).not.toHaveBeenCalled()
})

it('shows archived work without a live review or a link into a deleted side chat', () => {
  const props = fixture()
  render(<TaskDrawer {...props} modal state={{ ...props.state, detail: { ...props.state.detail!, sourceDeleted: true, status: 'cancelled' } }} />)
  expect(screen.getByRole('region', { name: t('work.archivedOutput') }).textContent).toContain('已整理')
  expect(screen.getByText(t('topics.sourceDeleted'))).toBeTruthy()
  expect(screen.queryByText(t('work.drawer.locate'))).toBeNull()
  expect(screen.queryByText(t('work.result.confirm'))).toBeNull()
})

it.each(['confirmed', 'cancelled'] as const)('drops a stale cancellation prompt for %s work', async status => {
  const props = fixture()
  const view = render(<TaskDrawer {...props} modal />)
  await openCancelPrompt()
  view.rerender(<TaskDrawer {...props} modal state={{ ...props.state, detail: { ...props.state.detail!, status } }} />)
  expect(screen.queryByRole('alertdialog')).toBeNull()
  if (status === 'cancelled') {
    expect(screen.getByRole('region', { name: '取消前的成果 · 未采纳' }).textContent).toContain('已整理')
  }
  expect(screen.queryByRole('button', { name: t('work.drawer.more') })).toBeNull()
  expect(screen.queryByRole('button', { name: t('work.result.confirm') })).toBeNull()
  expect(props.onCancel).not.toHaveBeenCalled()
})

it('does not offer approval or changes on a chat result after cancellation', () => {
  const props = fixture()
  render(<ResultCard t={t} result={props.state.detail!.results[0]!} taskId="task" cancelled busy={false} onConfirm={props.onConfirmResult} />)
  expect(screen.getByText('已取消')).toBeTruthy()
  expect(screen.queryByRole('button')).toBeNull()
})
