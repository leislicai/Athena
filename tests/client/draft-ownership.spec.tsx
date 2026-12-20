// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { LibraryStore, type LibraryDraftResource } from '../../client/state/library.ts'
import { useTopics } from '../../client/state/topics.ts'
import { useAlongside } from '../../client/state/alongside.ts'
import { useWorkspaceActions } from '../../client/shell/use-workspace-actions.tsx'
import { useLibraryNavigation } from '../../client/shell/use-library-navigation.tsx'
import type { ConversationState, SharedConversation } from '../../client/state/shared-conversation.ts'

afterEach(() => { cleanup(); localStorage.clear(); vi.unstubAllGlobals() })

const selected: LibraryDraftResource = {
  fileName: 'note.txt', versionNumber: 1,
  ref: { fileId: 'file', versionId: 'v1', purpose: 'conversation-message', excerpt: 'new selection' },
}
const different = { ...selected, fileName: 'two.txt', ref: { ...selected.ref, fileId: 'other' } }
const file = { fileId: 'file', name: 'note.txt', kind: 'text', currentVersionId: 'v1', currentVersionNumber: 1 }
const version = { versionId: 'v1', versionNumber: 1, readable: true }
const metadata = { ok: true, value: { file, versions: [version] } }
const imported = { ok: true, value: { file, version } }

function workspace() {
  const result = Promise.withResolvers<unknown>()
  const lookup = vi.fn(() => result.promise)
  const library = new LibraryStore({ libraryFileGet: lookup, libraryFilePickImport: lookup } as never)
  const state = { draft: '', messages: [], sessionId: 'main', mainSessionId: 'main', sending: false,
    sideChatId: null as string | null } as unknown as ConversationState
  let current = state
  const chat = {
    getSnapshot: () => current,
    whenReady: async () => true,
    setDraft: (draft: string) => { current = { ...current, draft } },
    selectSideChat: (sideChatId: string | null) => { current = { ...current, sideChatId } },
  } as unknown as SharedConversation
  const { result: topics } = renderHook(() => useTopics(state, chat, library))
  function switchTo(next: string | null) { act(() => { topics.current.choose(next) }) }
  return { library, chat, topics, switchTo, lookup, result,
    setSending(sending: boolean) { current = { ...current, sending } },
    get files() { return library.getSnapshot().draftResources } }
}

function start(library: LibraryStore, kind: 'text' | 'document' | 'drop' | 'artifact') {
  switch (kind) {
    case 'text': return library.quoteIntoDraft('file', 'v1', 'old selection')
    case 'document': return library.quoteDocumentIntoDraft('file', 'v1', 'parse', 'old selection', ['one'])
    case 'drop': return library.stageDroppedFiles(['synthetic.txt'])
    case 'artifact': return library.stageVersionForNewWork('file', 'v1')
  }
}

for (const kind of ['text', 'document', 'drop', 'artifact'] as const) {
  it(kind + ' never lands in a new chat even when the user has already attached other material', async () => {
    const w = workspace()
    const pending = start(w.library, kind)
    w.switchTo('side:two')
    w.library.setDraftResources([different])
    w.result.resolve(kind === 'drop' ? imported : metadata)
    await pending
    expect(w.files).toEqual([different])
    expect(w.library.getSnapshot().draftQuoteRevision).toBe(0)
    if (kind === 'drop') expect(w.library.getSnapshot().catalogRevision).toBe(1)
  })

  it(kind + ' will not replace a later selection in the same conversation', async () => {
    const w = workspace()
    const pending = start(w.library, kind)
    w.library.setDraftResources([selected])
    w.result.resolve(kind === 'drop' ? imported : metadata)
    await pending
    expect(w.files).toEqual([selected])
  })
}

it('also invalidates a pending quote when a legacy topic switches without changing the session ID', async () => {
  const w = workspace()
  const pending = start(w.library, 'text')
  w.switchTo('legacy')
  w.switchTo(null)
  expect(w.chat.getSnapshot().sessionId).toBe('main')
  w.result.resolve(metadata)
  expect(await pending).toBe(false)
  expect(w.files).toEqual([])
})

it('does not attach a stale quote or close the new reader once the old reader has closed', async () => {
  const w = workspace()
  const stage = vi.fn()
  const pending = w.library.quoteDocumentIntoDraft('file', 'v1', 'parse', 'old', ['one'], undefined, stage)
  w.library.closeReader()
  w.result.resolve(metadata)
  expect(await pending).toBe(false)
  expect(stage).not.toHaveBeenCalled()
})

it('keeps independently added references during an import into the same draft', async () => {
  const w = workspace()
  const pending = start(w.library, 'drop')
  w.library.setDraftResources([different])
  w.result.resolve(imported)
  await pending
  expect(w.files.map(row => row.ref.fileId)).toEqual(['other', 'file'])
})

it('takes the last quote command when identical file reads return in reverse order', async () => {
  const w = workspace()
  const old = start(w.library, 'text')
  w.lookup.mockResolvedValueOnce(metadata)
  expect(await w.library.quoteIntoDraft('file', 'v1', 'new selection')).toBe(true)
  w.result.resolve(metadata)
  expect(await old).toBe(false)
  expect(w.files).toEqual([selected])
})

it('does not show a read error from the previous topic after starting a different draft', async () => {
  const w = workspace()
  const pending = start(w.library, 'text')
  w.switchTo('side:two')
  w.result.resolve({ ok: false, error: { code: 'not-available' } })
  expect(await pending).toBe(false)
  expect(w.library.getSnapshot().error).toBeNull()
})

it('keeps the first draft when two rapid switches occur before React rerenders', () => {
  const w = workspace()
  w.chat.setDraft('main only')
  w.library.setDraftResources([selected])
  act(() => {
    w.topics.current.choose('side:first')
    w.topics.current.choose('side:second')
  })
  w.switchTo(null)
  expect(w.chat.getSnapshot().draft).toBe('main only')
  expect(w.files).toEqual([selected])
})

it('holds a drop on the orb until a fresh chat can own it', async () => {
  const w = workspace()
  let drop: (paths: string[]) => void = () => {}
  vi.stubGlobal('dshDesktop', { panel: { onOrbFiles: (callback: typeof drop) => {
    drop = callback
    return () => { drop = () => {} }
  } } })
  w.setSending(true)
  const work = { closeDrawer: vi.fn(), clearDiscussion: vi.fn() }
  const noop = vi.fn()
  const { rerender } = renderHook(() => useWorkspaceActions({
    panel: { setMode: noop }, mode: 'workspace', view: 'conversation', workState: {}, state: w.chat.getSnapshot(),
    library: w.library, chooseTopic: w.topics.current.choose, work, conversation: w.chat,
    setSideBySide: noop, setOverview: noop, setView: noop, setFocusTick: noop,
  } as unknown as Parameters<typeof useWorkspaceActions>[0]))
  act(() => drop(['virtual.txt']))
  expect(w.lookup).not.toHaveBeenCalled()
  w.setSending(false)
  rerender()
  expect(w.topics.current.selected).toMatch(/^side:/u)
  await act(async () => { w.result.resolve(imported) })
  await waitFor(() => expect(w.files).toHaveLength(1))
  w.switchTo(null)
  expect(w.files).toEqual([])
})

function navigation(w: ReturnType<typeof workspace>) {
  const cleared = Promise.withResolvers<boolean>()
  const detail = Promise.withResolvers<{ title: string }>()
  const select = Promise.withResolvers<boolean>()
  const work = {
    loadRelationArtifacts: vi.fn(), closeDrawer: vi.fn(), clearDiscussion: () => cleared.promise,
    readDetail: () => detail.promise, selectDiscussionTask: vi.fn(() => select.promise),
  }
  const { result } = renderHook(() => useLibraryNavigation({
    work, view: 'conversation', goalState: { linkedTasks: [] }, workState: { extractionReadyEvent: null },
    library: w.library, conversation: w.chat, chooseTopic: w.topics.current.choose, sideIdFor: () => 'side:target',
    t: (key: string) => key === 'conversation.work.startNamed' ? 'Start {title}' : key,
    panel: { setMode: vi.fn() }, setView: vi.fn(), setFocusTick: vi.fn(),
  } as unknown as Parameters<typeof useLibraryNavigation>[0]))
  return { nav: result.current, cleared, detail, select, work }
}

for (const ready of [true, false]) {
  it('stages a named draft only when work selection succeeds (accepted=' + ready + ')', async () => {
    const w = workspace()
    const { nav, detail, select } = navigation(w)
    act(() => nav.startTaskDraft('task', 'review'))
    await act(async () => { detail.resolve({ title: 'budget' }); select.resolve(ready) })
    expect(w.chat.getSnapshot().draft).toBe(ready ? 'Start budget\n\nreview' : '')
  })
}

for (const reason of ['newer request', 'sending'] as const) {
  it('does not write the artifact during a ' + reason + ' transition', async () => {
    const w = workspace()
    const { nav, cleared, detail, work } = navigation(w)
    act(() => nav.startNewWorkFromArtifact('file', 'v1'))
    await act(async () => { cleared.resolve(true) })
    expect(w.lookup).toHaveBeenCalledOnce()
    if (reason === 'sending') w.setSending(true)
    else act(() => nav.startTaskDraft('task', 'review'))
    await act(async () => { w.result.resolve(metadata) })
    expect(w.files).toEqual([])
    expect(w.library.getSnapshot().draftQuoteRevision).toBe(0)
    expect(work.closeDrawer).not.toHaveBeenCalled()
    await act(async () => { detail.resolve({ title: 'budget' }) })
  })
}

it('does not start an obsolete work draft after navigation during work lookup', async () => {
  const w = workspace()
  const { nav, cleared, detail, work } = navigation(w)
  act(() => nav.startNewWorkFromArtifact('file', 'v1'))
  act(() => nav.startTaskDraft('task', 'from work'))
  w.switchTo('side:kept')
  await act(async () => { cleared.resolve(true); detail.resolve({ title:'work' }) })
  expect(w.topics.current.selected).toBe('side:kept')
  expect(w.lookup).not.toHaveBeenCalled()
  expect(work.selectDiscussionTask).not.toHaveBeenCalled()
})

it('keeps a typed prompt when an artifact finishes loading on the same surface', async () => {
  const w = workspace()
  const { nav, cleared } = navigation(w)
  act(() => nav.startNewWorkFromArtifact('file', 'v1'))
  await act(async () => { cleared.resolve(true) })
  expect(w.lookup).toHaveBeenCalledOnce()
  w.chat.setDraft('my text')
  await act(async () => { w.result.resolve(metadata) })
  expect(w.files[0]?.ref.versionId).toBe('v1')
  expect(w.chat.getSnapshot().draft).toBe('my text')
})

it('does not stage an artifact against the previous chat if switching was blocked', async () => {
  const w = workspace()
  const { nav, cleared } = navigation(w)
  w.setSending(true)
  act(() => nav.startNewWorkFromArtifact('file', 'v1'))
  await act(async () => { cleared.resolve(true); w.result.resolve(metadata) })
  expect(w.files).toEqual([])
  expect(w.lookup).not.toHaveBeenCalled()
})

it('does not replace text in a new destination after delayed work selection', async () => {
  const w = workspace()
  const { nav, detail, select, work } = navigation(w)
  act(() => nav.startTaskDraft('task', 'from work'))
  await act(async () => { detail.resolve({ title:'work' }) })
  expect(work.selectDiscussionTask).toHaveBeenCalledOnce()
  w.switchTo(null)
  w.chat.setDraft('new draft')
  await act(async () => { select.resolve(true) })
  expect(w.chat.getSnapshot().draft).toBe('new draft')
  expect(work.closeDrawer).not.toHaveBeenCalled()
})

it('does not dispatch a quote to a changed companion, even after a round trip', async () => {
  const w = workspace()
  const index = { index:null }
  const fake = { subscribe: () => () => undefined, getSnapshot: () => index }
  const chat = { subscribe: fake.subscribe, getSnapshot: w.chat.getSnapshot, setDraft: vi.fn(), useSession: vi.fn() }
  const drafts = new Map()
  const { result } = renderHook(() => useAlongside({ chat, records:fake } as never, drafts))
  act(() => result.current.choose('side:first'))
  const original = result.current
  const delayed = original.quoteTarget('file')
  act(() => result.current.choose('side:second'))
  act(() => original.setFiles([selected]))
  expect(result.current.files).toEqual([])
  expect(drafts.has('side:first')).toBe(false)
  act(() => result.current.choose('side:first'))
  expect(delayed(selected)).toBe(false)
  expect(result.current.files).toEqual([])
  const insert = result.current.quoteTarget('file')
  act(() => result.current.setFiles([different]))
  act(() => { insert(selected) })
  expect(result.current.files).toEqual([different, selected])
  const replace = result.current.quoteTarget('file')
  act(() => result.current.setFiles([different]))
  expect(replace(selected)).toBe(false)
  expect(result.current.files).toEqual([different])
})

it('restores a draft typed during startup after a saved topic opens', () => {
  const library = new LibraryStore({} as never)
  let text = 'not yet sent'
  library.setDraftResources([selected])
  const chat = { getSnapshot: () => ({ draft:text }), setDraft: (value:string) => { text=value },
    selectSideChat:vi.fn() } as unknown as SharedConversation
  localStorage.setItem('athena.topics.main.selected', 'side:saved')
  const { result, rerender } = renderHook(({ sessionId }: {sessionId:string|null}) =>
    useTopics({ sessionId, messages:[] } as unknown as ConversationState, chat, library), { initialProps: {sessionId:null as string | null} })
  rerender({ sessionId:'main' })
  expect(result.current.selected).toBe('side:saved')
  expect(text).toBe('')
  expect(library.getSnapshot().draftResources).toEqual([])
  act(() => { result.current.choose(null) })
  expect(text).toBe('not yet sent')
  expect(library.getSnapshot().draftResources).toEqual([selected])
})
