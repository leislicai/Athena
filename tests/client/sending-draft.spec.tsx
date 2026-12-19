// @vitest-environment jsdom
import { useState } from 'react'
import { afterEach, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { renderChatComposer } from '../../client/conversation/chat-composer.tsx'
import { renderQuickFooter } from '../../client/shell/quick-footer.tsx'
import { useMaterialPicker } from '../../client/shell/use-material-picker.tsx'
import { zh, type AthenaKey } from '../../client/locales.ts'
import type { QuickWorkDraft } from '../../client/shell/quick-panel-types.tsx'
import type { LibraryDraftResource } from '../../client/state/library.ts'
import { SharedConversation } from '../../client/state/shared-conversation.ts'
import { useAlongside } from '../../client/state/alongside.ts'
import type { Draft } from '../../client/state/topics.ts'

afterEach(cleanup)
const t = (key: AthenaKey) => zh[key]
const first: LibraryDraftResource = { fileName: 'list.docx', versionNumber: 1, ref: {
  purpose: 'conversation-message', fileId: 'file', versionId: '1', excerpt: 'one', blockIds: ['one'] } }
const later = { ...first, ref: { ...first.ref, excerpt: 'two', blockIds: ['two'] } }
const extra = { ...first, fileName: 'next.md', ref: { ...first.ref, fileId: 'next' } }
const initial = { text: '  first draft  ', resources: [first], assistant: null }
const next = { text: 'next draft', resources: [later, extra], assistant: null }

function fixture(mode: 'workspace' | 'side' | 'quick', assistant: QuickWorkDraft['assistant'] = null) {
  const result = Promise.withResolvers<boolean>()
  const send = vi.fn<SharedConversation['send']>(() => result.promise)
  let current: QuickWorkDraft = initial
  let change: (patch: Partial<QuickWorkDraft>) => void
  let remount: () => void
  function Pane() {
    const [drafts, setQuickDrafts] = useState<Record<string, QuickWorkDraft>>({ task: { ...initial, assistant } })
    const [revision, rerender] = useState(0)
    const { patchQuickDraft } = useMaterialPicker({
      setQuickDrafts, libraryState: { files: [], versionsByFileId: {} },
    } as unknown as Parameters<typeof useMaterialPicker>[0])
    current = drafts.task!
    change = patch => patchQuickDraft('task', patch)
    remount = () => rerender(i => i + 1)
    const state = { sessionId: 'one', phase: 'subscribed', sending: send.mock.calls.length > 0, running: false,
      sideChatId: mode==='side' ? 'A' : null, messages: [], draft: current.text, streaming: [] }
    const setDraft = (text: string) => change({ text })
    const setDraftFiles = (resources: QuickWorkDraft['resources']) => change({ resources })
    const onAssistantChoice = (assistant: QuickWorkDraft['assistant']) => change({ assistant })
    const conversation = { send, setDraft, getSnapshot: () => ({ ...state, draft: current.text }) }
    const library = { getSnapshot: () => ({ draftResources: current.resources }) }
    const assistants = assistant ? [{ ...assistant, origin: 'personal', state: 'active', category: 'general',
      name: 'Selected', headVersionId: 'v1' }] : []
    const shared = { t, conversation, library, state, assistants, draft: current, taskId: 'task' }
    const props = { ...shared, setDraft, setDraftFiles, draftFiles: current.resources,
      companion: mode === 'side' ? { setText: setDraft, setFiles: setDraftFiles, getFiles: () => current.resources } : undefined,
      memoryState: {}, libraryState: {}, messageResources: {}, topicId: mode === 'side' ? 'side:A' : null,
      blocked: false, notice: null, onAssistantChoice, assistantChoice: null, focusTick: 0 }
    return <div key={revision}>{mode === 'quick' ? renderQuickFooter({ ...shared, draftId: 'task', onDraftChange: patchQuickDraft,
      newRequests: [], selected: true, isConversation: true, route: { kind: 'chat' } } as unknown as Parameters<typeof renderQuickFooter>[0])
      : renderChatComposer(props as unknown as Parameters<typeof renderChatComposer>[0])}</div>
  }
  render(<Pane />)
  fireEvent.click(screen.getByRole('button', { name: '发送' }))
  expect(send.mock.calls[0]?.slice(0,2)).toEqual(['first draft', [first.ref]])
  return {
    async finish(accepted: boolean) { await act(async () => { result.resolve(accepted) }) },
    replace(patch: Partial<QuickWorkDraft>) { act(() => change(patch)) },
    remount() { act(() => remount()) },
    get current() { return current },
  }
}

it('clears only the acknowledged quick-panel assistant choice', async () => {
  const original = { assistantId: 'mine', versionId: 'v1' }
  const a = fixture('quick', original)
  await a.finish(true)
  expect(a.current.assistant).toBeNull()
  cleanup()
  const b = fixture('quick', original)
  const changed = { ...original, versionId: 'v2' }
  b.replace({ assistant: changed })
  await b.finish(true)
  expect(b.current.assistant).toBe(changed)
})

it('protects the first live companion draft through host binding and writes the remainder back to that chat', async () => {
  const accepted = Promise.withResolvers<{ ok: true }>()
  const librarySendWithResources = vi.fn(() => accepted.promise)
  const binding = {
    sessionId: 'bound', session: {
      beginSubmission: () => ({ requestId: 'new', abandon: vi.fn() }),
      getSnapshot: () => ({ openState: 'open', running: false }),
      subscribe: () => () => undefined,
      projections: { faceOf: () => ({ getSnapshot: () => undefined, subscribe: () => () => undefined }) },
    },
    eventSource: { getSnapshot: () => ({ entries: [] }), subscribe: () => () => undefined },
  }
  const chat = new SharedConversation({
    sessions: { retain: () => ({ ready: Promise.resolve(binding), release: vi.fn() }), refresh: async () => undefined } as never,
    athena: { currentConversation: async () => ({ ok: true, value: { sessionId: 'bound' } }), librarySendWithResources } as never,
    remoteSession: {} as never,
  })
  const drafts = new Map<string | null, Draft>([
    ['side:ours', { text: 'first', files: [first] }],
    [null, { text: 'left', files: [extra] }],
  ])
  const index = { index: null }
  const records = { subscribe: () => () => undefined, getSnapshot: () => index } as never
  let pane: ReturnType<typeof useAlongside>
  function Split() {
    const other = useAlongside({ chat, records }, drafts)
    pane = other
    if (!other.id) return null
    const inputs = { t, state: other.state, conversation: chat, library: {}, topicId: other.id,
      companion: other, draftFiles: other.files, setDraftFiles: other.setFiles, setDraft: other.setText,
      memoryState: {}, libraryState: {}, messageResources: {}, notice: null, blocked: false, assistants: [],
      assistantChoice: null, onAssistantChoice: other.setAssistant, focusTick: 0 }
    return <div key={other.id + (other.state.sessionId ?? '')}>
      {renderChatComposer(inputs as unknown as Parameters<typeof renderChatComposer>[0])}
    </div>
  }
  const page = render(<Split />)
  try {
    act(() => pane.choose('side:ours', true))
    const oldInput = screen.getByRole('textbox')
    fireEvent.click(screen.getByRole('button', { name: '发送' }))
    await waitFor(() => expect(librarySendWithResources).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ sessionId: 'bound', text: 'first', refs: [first.ref] })))
    expect(oldInput.isConnected).toBe(false)
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'second' } })
    act(() => pane.setFiles([first, extra]))
    await act(async () => { accepted.resolve({ok:true}) })
    expect(chat.getSnapshot().draft).toBe('second')
    expect(drafts.get('side:ours')).toEqual({ text: 'second', files: [extra] })
    expect(drafts.get(null)).toEqual({ text: 'left', files: [extra] })
    expect(screen.getByRole('textbox')).toHaveProperty('value', 'second')
    expect(screen.queryByText('list.docx')).toBeNull()
    expect(screen.getByText('next.md')).toBeTruthy()
  } finally {
    page.unmount()
    await chat.dispose()
  }
})

for (const mode of ['workspace', 'side', 'quick'] as const) {
  it(mode + ' preserves text typed after send and removes only the references actually submitted', async () => {
    const pane = fixture(mode)
    fireEvent.change(screen.getByRole('textbox'), { target: { value: next.text } })
    pane.replace({ resources: [first, extra] })
    await pane.finish(true)
    expect(pane.current).toEqual({ ...next, resources: [extra] })
  })

  it(mode + ' keeps a new selection from the same file version across a composer remount', async () => {
    const pane = fixture(mode)
    pane.remount()
    pane.replace(next)
    await pane.finish(true)
    expect(pane.current).toEqual(next)
  })

  it(mode + ' clears the unmodified original including its surrounding whitespace after acceptance', async () => {
    const pane = fixture(mode)
    pane.remount()
    await pane.finish(true)
    expect(pane.current).toEqual({ text: '', resources: [], assistant: null })
  })

  it(mode + ' leaves the current draft entirely untouched on rejection', async () => {
    const pane = fixture(mode)
    pane.replace(next)
    await pane.finish(false)
    expect(pane.current).toEqual(next)
  })

  it(mode + ' treats a deliberate re-entry of the same text as a new edit', async () => {
    const pane = fixture(mode)
    const input = screen.getByRole('textbox')
    fireEvent.change(input, { target: { value: '' } })
    fireEvent.change(input, { target: { value: initial.text } })
    await pane.finish(true)
    expect(pane.current).toEqual({ ...initial, resources: [] })
  })
}
