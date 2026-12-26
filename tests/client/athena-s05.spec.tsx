// @vitest-environment jsdom
import { cleanup, fireEvent, render, renderHook, act } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { LibraryPage, type LibraryPageProps } from '../../client/library/page.tsx'
import { topicState, useTopics } from '../../client/state/topics.ts'
import type { ConversationState, SharedConversation } from '../../client/state/shared-conversation.ts'
import type { LibraryStore } from '../../client/state/library.ts'

afterEach(() => { cleanup(); localStorage.clear() })

const state: ConversationState = {
  phase: 'subscribed', sessionId: 's', draft: '', sending: false, running: true, activeTurnSeq: 2, error: null,
  activity: null, streaming: [{ attemptId: 'x', text: '行程中' }], modelSelection: null, modelError: false,
  deepSeekThinking: { attemptId: 'x', read: () => '行程的示例思考' },
  messages: [
    { id: '1', requestId: 'a', turnSeq: 1, role: 'user', text: '摄影' },
    { id: '2', turnSeq: 1, role: 'assistant', text: '按时间分' },
    { id: '3', requestId: 'b', turnSeq: 2, role: 'user', text: '行程' },
  ],
}

it('does not lend the active text, late receipts or stop control to another topic', () => {
  const first = topicState(state, ['a'])
  expect(first.messages.map(row => row.id)).toEqual(['1', '2'])
  expect(first.running).toBe(false)
  expect(first.streaming).toEqual([])
  expect(first.deepSeekThinking).toBeUndefined()
  expect(topicState(state, ['b']).deepSeekThinking?.read()).toBe('行程的示例思考')
  expect(topicState(state, ['b']).streaming).toEqual(state.streaming)
  expect(topicState(state, []).messages).toEqual([])
})

it('returns to the selected topic after remount and preserves drafts without writing their text to storage', () => {
  let draft = ''
  const conversation = { getSnapshot: () => ({ draft }), setDraft: (value: string) => { draft = value } } as unknown as SharedConversation
  const library = { getSnapshot: () => ({ draftResources: [] }), switchDraft: vi.fn() } as unknown as LibraryStore
  const hook = () => useTopics(state, conversation, library)
  const result = renderHook(hook)
  act(() => { result.result.current.choose('one'); result.result.current.attach('one', 'a') })
  draft = '未发出的内容'
  act(() => { result.result.current.choose('two'); result.result.current.attach('two', 'b') })
  expect(draft).toBe('')
  act(() => result.result.current.choose('one'))
  expect(draft).toBe('未发出的内容')
  result.unmount()
  const restored = renderHook(hook)
  expect(restored.result.current.selected).toBe('one')
  expect(restored.result.current.projected.messages.map(row => row.text)).toEqual(['摄影', '按时间分'])
  expect(JSON.stringify(localStorage)).not.toMatch(/摄影|行程|未发出/)
})

it('switches to work files and keeps inputs, process files and outputs separately readable', () => {
  const noop = vi.fn()
  const props: LibraryPageProps = {
    labels: {
      title: 'title',
      subtitle: 'subtitle',
      search: 'search',
      folders: 'folders',
      recent: 'recent',
      work: 'work',
      goals: 'goals',
      managed: 'managed',
      external: 'external',
      attachFolder: 'attachFolder',
      importFile: 'importFile',
      refresh: 'refresh',
      emptyRoots: 'emptyRoots',
      emptyFiles: 'emptyFiles',
      emptyRelations: 'emptyRelations',
      parent: 'parent',
      folder: 'folder',
      textFile: 'textFile',
      imageFile: 'imageFile', officeFile: 'officeFile',
      unsupported: 'unsupported',
      version: 'version',
      loadMore: 'loadMore',
      loading: 'loading',
      error: 'error',
      online: 'online',
      missing: 'missing',
      origin: 'origin',
      location: 'location',
      detach: 'detach',
      processArtifact: 'processArtifact',
      deliverable: 'deliverable',
      versionHistory: 'versionHistory',
      relatedWork: 'relatedWork',
      artifactSource: 'artifactSource',
      artifactFormat: 'artifactFormat',
      otherFormatLabel: 'otherFormatLabel',
      artifactCreated: 'artifactCreated',
      original: 'original',
      artifactsTitle: 'artifactsTitle',
      artifactInputs: 'artifactInputs',
      artifactOpen: 'artifactOpen',
      newWork: 'newWork',
    },
    mode: 'folders', roots: [], entries: [], files: [], linkedFiles: [], relatedArtifacts: [],
    artifactVersionsById: {}, relatedArtifactsLoading: false, query: '', loading: false, error: false,
    canAttachFolder: false, canImportFile: false, hasMore: false, relations: [{ id: 'a', title: '莲湖' }],
    onModeChange: noop, onSelectRoot: noop, onDetachRoot: noop, onOpenDirectory: noop, onRegisterFile: noop,
    onSelectRelation: noop, onOpenLinkedFile: noop, onOpenFile: noop, onLoadArtifactVersions: noop, onOpenRelatedWork: noop,
    onOpenArtifactInputs: noop, onStartNewWorkFromArtifact: noop, onQueryChange: noop, onPickRoot: noop, onPickFile: noop,
    onRefresh: noop, onLoadMore: noop,
  }
  const view = render(<LibraryPage {...props} />)
  fireEvent.click(view.getByRole('button', { name: 'work' }))
  expect(noop).toHaveBeenCalledWith('work')
  view.rerender(<LibraryPage {...props} mode="work" />)
  fireEvent.click(view.getByRole('button', { name: '莲湖' }))
  const file = { taskId: 'a', artifactId: 'a1', versionId: 'v2', versionNumber: 2, executionId: 'run', fileId: 'f',
    mimeType: 'text/markdown', sha256: '', createdAt: '2026-12-12', description: '' }
  view.rerender(<LibraryPage {...props} mode="work" selectedRelationId="a"
    linkedFiles={[{ fileName: '来稿', fileId: 'in', versionId: 'iv', versionNumber: 1, linkId: 'li', purpose: 'source' }]}
    relatedArtifacts={[{ ...file, kind: 'deliverable', name: '清单' }, { ...file, artifactId: 'a2', kind: 'process', name: '草稿' }]} />)
  for (const name of ['original', 'deliverable', 'processArtifact']) expect(view.getByRole('heading', { name })).toBeTruthy()
  fireEvent.click(view.getAllByRole('button', { name: 'artifactOpen' })[0]!)
  expect(noop).toHaveBeenCalledWith('f', 'v2')
})
