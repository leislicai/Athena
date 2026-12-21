import { afterEach, describe, expect, it, vi } from 'vitest'
import { RemoteError, type RemoteFailure, type RemoteResult } from '@deepseek-ai/dsh-typert-protocol'
import type {
  AthenaLibraryDocumentReadRequest,
  AthenaLibraryFileValue,
  AthenaLibraryListRequest,
  AthenaLibraryRootValue,
  AthenaLibraryVersionValue,
  AthenaWorkingDirectoryRelocateRequest,
  AthenaWorkingDirectoryRelocateValue,
} from '@athena/contracts'
import { folderSourcesOf, isLibraryVersionSelectable, LibraryStore, type LibraryRemoteFace } from '../../client/state/library.ts'

function ok<T>(value: T): RemoteResult<T> { return { ok: true, value } }

const file = (fileId: string): AthenaLibraryFileValue => ({
  fileId, name: `${fileId}.txt`, kind: 'text', sourceKind: 'imported', currentVersionId: `${fileId}-v1`,
  currentVersionNumber: 1, displayPath: `/library/${fileId}.txt`, sourceStatus: 'online', updatedAt: '2026-11-11T00:00:00.000Z',
})
const version = (versionId: string): AthenaLibraryVersionValue => ({
  versionId, versionNumber: 1, sha256: 'sha', bytes: 3, mimeType: 'text/plain',
  createdAt: '2026-11-11T00:00:00.000Z', readable: true,
})

function remote(overrides: Partial<LibraryRemoteFace> = {}): LibraryRemoteFace {
  const unused = async (): Promise<never> => { throw new Error('unexpected library call') }
  return {
    libraryRootList: async () => ok({ roots: [] }),
    libraryRootAttach: unused, libraryRootUpdate: unused, libraryManagedEdit: unused, libraryRootDetach: unused, libraryManagedRootRelocate: unused, libraryRootBrowse: unused,
    libraryManagedBrowse: unused, libraryRootRegisterFile: unused, libraryRefresh: unused,
    libraryFilePickImport: unused, libraryList: unused, libraryFileGet: unused, libraryFileRead: unused,
    libraryLinkAdd: unused, libraryLinkRemove: unused, libraryLinksList: unused,
    messageResourcesGet: unused, messageResourcesBatchGet: unused, taskInputsSet: unused, taskInputsGet: unused,
    executionFileInputsGet: unused, ...overrides,
  }
}

describe('Athena library client state', () => {
  afterEach(() => { vi.useRealTimers() })

  it('bounds transcript lookups and discards links for another message or session',async()=>{
    const link={fileId:'a',versionId:'v',purpose:'conversation-message',versionNumber:1,fileName:'test.txt',linkId:'l',
      createdAt:'now',targetKind:'message' as const,targetId:'here:501',submittedRequestId:'mine'}
    const requests:number[][]=[]
    const store = new LibraryStore(remote({messageResourcesBatchGet:async request=>{
      requests.push([...request.messageSeqs])
      expect(request.messageSeqs.length).toBeLessThanOrEqual(500)
      return ok({byMessageSeq:request.messageSeqs.includes(501)
        ? {'501':[link,{...link,targetId:'other:501'},{...link,targetKind:'goal' as const}], '12345':[link]}
        : {'1':[{...link,targetId:'here:2'}]}})
    }}))
    const value=await store.messageResourcesBatch({sessionId:'here' as never,
      messageSeqs:[...Array.from({length:501},(_,i)=>i+1),501],lastRequestId:'mine'})
    expect(requests).toHaveLength(2)
    expect(requests.flat().sort((a,b)=>a-b)).toEqual(Array.from({length:501},(_,i)=>i+1))
    expect(value?.['501']).toEqual([link])
    expect(value?.['1']).toEqual([])
    expect(value?.['12345']).toBeUndefined()
  })

  it('rejects a stale preview and discards a completed read after cancellation', async () => {
    const load = vi.fn(async () => ok({ fileId: 'doc', versionId: 'v1', data: Uint8Array.of(1), missingFonts: [] }))
    const store = new LibraryStore(remote({ libraryPreviewRead: load }))
    const controller = new AbortController()
    await expect(store.readPreview('doc', 'v2', controller.signal)).rejects.toThrow('preview-unavailable')
    const pending = store.readPreview('doc', 'v1', controller.signal)
    controller.abort()
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' })
    expect(load).toHaveBeenLastCalledWith({ fileId: 'doc', versionId: 'v1' }, controller.signal)
  })

  it('offers unregistered files from an attached root and registers only the confirmed sources', async () => {
    const root: AthenaLibraryRootValue = { rootId: 'external-root', kind: 'external', displayName: '推广资料',
      displayPath: '/materials', status: 'online', attachedAt: '' }
    const registered = { ...file('saved'), rootId: root.rootId, relativePath: 'saved.txt', sourceKind: 'external' as const }
    const register = vi.fn<LibraryRemoteFace['libraryRootRegisterFile']>(async () => ok({
      file: { ...file('policy'), name: '政策口径.md', sourceKind: 'external' }, version: version('policy-v1'), created: true,
    }))
    const store = new LibraryStore(remote({
      libraryRootList: async () => ok({ roots: [root] }),
      libraryRootBrowse: async () => ok({ items: [
        { name: '政策口径.md', kind: 'file', relativePath: '政策口径.md' },
        { name: 'saved.txt', kind: 'file', relativePath: 'saved.txt' },
        { name: '资料.zip', kind: 'unsupported', relativePath: '资料.zip' },
      ] }),
      libraryList: async () => ok({ items: [registered] }),
      libraryRootRegisterFile: register,
    }))
    await store.start()
    const sources = folderSourcesOf(store.getSnapshot())
    expect(sources).toEqual([{ rootId: root.rootId, name: '政策口径.md', relativePath: '政策口径.md' }])
    expect(register).not.toHaveBeenCalled()
    await expect(store.registerPickedSources(sources)).resolves.toMatchObject([
      { fileName: '政策口径.md', versionNumber: 1, ref: { fileId: 'policy', versionId: 'policy-v1' } },
    ])
    expect(register).toHaveBeenCalledExactlyOnceWith({ rootId: root.rootId, relativePath: '政策口径.md' })
  })

  it('shows unregistered files immediately after attaching a folder from the recent view', async () => {
    vi.useFakeTimers()
    const root: AthenaLibraryRootValue = { rootId: 'external-root', kind: 'external', displayName: '推广资料',
      displayPath: '/materials', status: 'online', attachedAt: '2026-11-20T00:00:00.000Z' }
    const material = { name: '政策口径.md', kind: 'file' as const, relativePath: '政策口径.md' }
    const list = vi.fn<LibraryRemoteFace['libraryList']>(async () => ok({ items: [] }))
    const browse = vi.fn<LibraryRemoteFace['libraryRootBrowse']>(async () => ok({ items: [material] }))
    const store = new LibraryStore(remote({
      libraryRootAttach: async () => ok(root), libraryRootBrowse: browse, libraryList: list,
    }))

    await store.loadRecent()
    store.setQuery('曾经搜索过的文件')
    await expect(store.attachRoot('/materials')).resolves.toBe(true)
    await vi.advanceTimersByTimeAsync(220)
    expect(browse).toHaveBeenCalledExactlyOnceWith({ rootId: root.rootId, relativePath: '', limit: 50 })
    expect(list).toHaveBeenLastCalledWith({ rootId: root.rootId, relativePath: '', limit: 50 })
    expect(store.getSnapshot()).toMatchObject({ selectedRootId: root.rootId, listView: 'all', query: '', entries: [material], files: [] })
  })

  it('loads recent files with Host view, search and cursor without reordering', async () => {
    vi.useFakeTimers()
    const requests: AthenaLibraryListRequest[] = []
    let call = 0
    const store = new LibraryStore(remote({
      libraryList: async (request) => {
        requests.push(request)
        call += 1
        if (call === 1) return ok({ items: [file('first')], nextCursor: 'host-cursor-1' })
        if (call === 2) return ok({ items: [file('second')], nextCursor: 'host-cursor-2' })
        return ok({ items: [file('third')] })
      },
    }))

    await store.loadRecent()
    store.setQuery('notes')
    await vi.advanceTimersByTimeAsync(220)
    await store.loadMore()

    expect(requests).toEqual([
      { view: 'recent', limit: 50 },
      { view: 'recent', query: 'notes', limit: 50 },
      { view: 'recent', query: 'notes', limit: 50, cursor: 'host-cursor-2' },
    ])
    expect(store.getSnapshot().files.map(item => item.fileId)).toEqual(['second', 'third'])
  })

  it('invalidates cached histories when an external refresh lists a new current version', async () => {
    const v1 = version('guide-v1')
    const v2: AthenaLibraryVersionValue = { ...version('guide-v2'), versionNumber: 2 }
    const currentFile = (currentVersionId: string, currentVersionNumber: number): AthenaLibraryFileValue => ({
      ...file('guide'), sourceKind: 'external', rootId: 'external-root', relativePath: 'guide.txt',
      currentVersionId, currentVersionNumber,
    })
    const root = { rootId: 'external-root', kind: 'external' as const, displayName: 'Docs', displayPath: '/docs', status: 'online' as const,
      attachedAt: '2026-11-11T00:00:00.000Z' }
    let listedFile = currentFile(v1.versionId, 1)
    let metadataCalls = 0
    const store = new LibraryStore(remote({
      libraryRootList: async () => ok({ roots: [root] }),
      libraryRootBrowse: async () => ok({ items: [] }),
      libraryList: async () => ok({ items: [listedFile] }),
      libraryRefresh: async () => { listedFile = currentFile(v2.versionId, 2); return ok({ changed: [listedFile] }) },
      libraryFileGet: async () => {
        metadataCalls += 1
        return ok({ file: listedFile, versions: metadataCalls === 1 ? [v1] : [v2, v1] })
      },
      taskInputsGet: async () => ok({ taskId: 'task', selectionRevision: 3,
        pendingRefs: [{ fileId: 'guide', versionId: v1.versionId, purpose: 'task-input', excerpt: 'quoted from v1' }] }),
    }))

    await store.start()
    const cached = await store.loadFileVersions('guide')
    expect(cached?.map(item => item.versionId)).toEqual([v1.versionId])
    expect(metadataCalls).toBe(1)
    await store.loadTaskInputs('task')
    await store.refresh()
    expect(store.getSnapshot().files[0]?.currentVersionId).toBe(v2.versionId)
    expect(store.getSnapshot().pendingInputs[0]?.versionId).toBe(v1.versionId)
    expect((await store.loadFileVersions('guide'))?.map(item => item.versionId)).toEqual([v2.versionId, v1.versionId])
    expect(metadataCalls).toBe(2)
  })

  it('preserves the distinction between an unrecorded execution and a recorded empty manifest', async () => {
    const store = new LibraryStore(remote({
      executionFileInputsGet: async ({ executionId }) => ok({ executionId, frozen: executionId === 'empty',
        ...(executionId === 'empty' ? { selectionRevision: 4 } : {}), items: [] }),
    }))

    await store.loadExecutionInputs('legacy')
    expect(store.getSnapshot().executionManifest).toEqual({ executionId: 'legacy', frozen: false })
    expect(store.getSnapshot().executionInputs).toEqual([])
    await store.loadExecutionInputs('empty')
    expect(store.getSnapshot().executionManifest).toEqual({ executionId: 'empty', frozen: true, selectionRevision: 4 })
    expect(store.getSnapshot().executionInputs).toEqual([])
  })

  it('ignores an older file metadata response after the user opens another file', async () => {
    let resolveOld!: (result: RemoteResult<{ file: AthenaLibraryFileValue; versions: readonly AthenaLibraryVersionValue[] }>) => void
    const store = new LibraryStore(remote({
      libraryFileGet: async ({ fileId }) => fileId === 'old'
        ? await new Promise((resolve) => { resolveOld = resolve })
        : ok({ file: file('new'), versions: [version('new-v1')] }),
      libraryFileRead: async request => ok({ fileId: request.fileId, versionId: request.versionId,
        sha256: 'sha', offset: request.offset ?? 0, text: 'new content', lines: 1, eof: true }),
    }))

    const releaseSearch = vi.fn(() => true)
    const oldRead = store.openFile('old', 'old-v1', undefined, releaseSearch)
    await store.openFile('new')
    resolveOld(ok({ file: file('old'), versions: [version('old-v1')] }))
    await oldRead
    expect(releaseSearch).not.toHaveBeenCalled()
    expect(store.getSnapshot().selectedFile?.fileId).toBe('new')
    expect(store.getSnapshot().readText).toBe('new content')
  })

  it('hands off focus only after validating the requested version and skips a cancelled reader', async () => {
    const read = vi.fn()
    const store = new LibraryStore(remote({
      libraryFileGet: async () => ok({ file: file('one'), versions: [version('one-v1')] }),
      libraryFileRead: read,
    }))
    const handoff = vi.fn(() => {
      expect(store.getSnapshot().selectedFile).toBeNull()
      return false
    })
    await expect(store.openFile('one', 'one-v1', undefined, handoff)).resolves.toBeUndefined()
    expect(handoff).toHaveBeenCalledTimes(1)
    expect(read).not.toHaveBeenCalled()
    expect(store.getSnapshot()).toMatchObject({ selectedFile: null, versionsByFileId: {}, error: null })
  })

  it('starts text reads at line 1 and preserves the newline between pages', async () => {
    const lines = Array.from({ length: 201 }, (_, index) => `line-${String(index + 1)}`)
    const requests: Array<{ readonly offset?: number; readonly limit?: number }> = []
    const store = new LibraryStore(remote({
      libraryFileGet: async () => ok({ file: file('long'), versions: [version('long-v1')] }),
      libraryFileRead: async (request) => {
        requests.push(request)
        const offset = request.offset ?? 1
        const start = offset - 1
        const page = lines.slice(start, start + (request.limit ?? 200))
        return ok({ fileId: 'long', versionId: 'long-v1', sha256: 'sha', offset,
          text: page.join('\n'), lines: page.length, eof: start + page.length >= lines.length })
      },
    }))

    await store.openFile('long')
    await store.readMore()

    expect(requests.map(request => request.offset)).toEqual([1, 201])
    expect(store.getSnapshot().readText).toBe(lines.join('\n'))
    expect(store.getSnapshot().readLines).toBe(201)
    expect(store.getSnapshot().readEof).toBe(true)
  })

  it('rejects missing versions or foreign metadata without opening or caching the current file', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const read = vi.fn()
    try {
      const store = new LibraryStore(remote({
        libraryFileGet: async ({ fileId }) => {
          if (fileId === 'offline') throw new Error('sensitive path')
          return ok({ file: file('one'), versions: [version('one-v1')] })
        },
        libraryFileRead: read,
      }))
      const handoff = vi.fn(() => true)
      expect(await store.openFile('one', 'missing', undefined, handoff)).toBe(false)
      expect(handoff).not.toHaveBeenCalled()
      expect(await store.openFile('two', 'one-v1')).toBe(false)
      expect(await store.openFile('offline')).toBe(false)
      expect(await store.loadFileVersions('two')).toBeNull()
      expect(store.getSnapshot()).toMatchObject({ selectedFile: null, versionsByFileId: {}, reading: false, error: 'read' })
      expect(JSON.stringify(warn.mock.calls)).not.toContain('sensitive path')
      expect(read).not.toHaveBeenCalled()
    } finally { warn.mockRestore() }
  })

  it.each([
    { fileId: 'wrong' }, { versionId: 'wrong' }, { offset: 1 }, { sha256: 'changed' },
    { lines: 0, eof: false }, { lines: -1 }, { lines: 201 }, { offline: true },
  ])('keeps the previous text and exact position after a failed next page %o', async failure => {
    const calls: number[] = []
    const store = new LibraryStore(remote({
      libraryFileGet: async () => ok({ file: file('memo'), versions: [version('memo-v1')] }),
      libraryFileRead: async ({ fileId, versionId, offset = 1 }) => {
        calls.push(offset)
        if (calls.length === 2 && 'offline' in failure) throw new Error('offline')
        return ok({ fileId, versionId, offset, sha256: 'sha', lines: 1, eof: offset > 1,
          text: calls.length === 2 ? 'foreign' : String(offset), ...(calls.length === 2 ? failure : {}) })
      },
    }))
    await store.openFile('memo')
    await store.readMore()
    expect(store.getSnapshot()).toMatchObject({ readText: '1', readLines: 1, readOffset: 2, reading: false, readEof: false, error: 'read' })
    expect(store.getSnapshot().readErrorMessage).toBeTruthy()
    await store.readMore()
    expect(calls).toEqual([1, 2, 2])
    expect(store.getSnapshot()).toMatchObject({ readText: '1\n2', readLines: 2, reading: false, readEof: true, error: null, readErrorMessage: null })
  })

  it('ignores late transport failures after the reader closes and rejects misdirected previews', async () => {
    let reject!: () => void
    const store = new LibraryStore(remote({
      libraryFileGet: async () => ok({ file: file('memo'), versions: [version('memo-v1')] }),
      libraryFileRead: async ({ versionId, limit }) => limit === 14
        ? ok({ fileId: 'other', versionId, offset: 1, text: 'unrelated', sha256: 'sha', lines: 1, eof: true })
        : new Promise((_, fail) => { reject = () => fail(new Error('late')) }),
    }))
    const pending = store.openFile('memo')
    await vi.waitFor(() => expect(store.getSnapshot().reading).toBe(true))
    store.closeReader()
    reject()
    await pending
    expect(store.getSnapshot()).toMatchObject({ selectedFile: null, reading: false, readErrorMessage: null, error: null })
    expect(await store.previewVersion('memo', 'memo-v1', false)).toBe('')
  })

  it.each(['offline', 'file', 'version', 'extraction', 'cursor', 'ordinal'])('retries a failed Office page with the same extraction and cursor (%s)', async failure => {
    const requests: AthenaLibraryDocumentReadRequest[] = []
    const store = new LibraryStore(remote({
      libraryFileGet: async () => ok({ file: { ...file('deck'), kind: 'office' }, versions: [version('deck-v1')] }),
      libraryDocumentRead: async request => {
        requests.push(request)
        const issue = requests.length === 2 ? failure : ''
        if (issue === 'offline') throw new Error('offline')
        const ordinal = !request.cursor || issue === 'ordinal' ? 0 : 1
        return ok({ fileId: issue === 'file' ? 'other' : request.fileId, versionId: issue === 'version' ? 'v2' : request.versionId,
          extractionId: issue === 'extraction' ? 'other' : 'pinned', extractionState: 'ready', readable: true,
          blocks: [{ blockId: String(ordinal), ordinal, kind: 'paragraph', text: issue || String(ordinal),
            location: { kind: 'docx-paragraph', paragraph: ordinal } }],
          ...(!request.cursor || issue === 'cursor' ? { nextCursor: 'next' } : {}) })
      },
    }))
    await store.openFile('deck', 'deck-v1', 'pinned')
    await store.readDocumentMore()
    expect(store.getSnapshot()).toMatchObject({ readText: '0', readLines: 1, readBlockCursor: 'next', reading: false, error: 'read' })
    await store.readDocumentMore()
    await store.readDocumentMore()
    expect(requests).toHaveLength(3)
    expect(requests[2]).toEqual(requests[1])
    expect(requests[2]).toMatchObject({ cursor: 'next', extractionId: 'pinned' })
    expect(store.getSnapshot()).toMatchObject({ readText: '0\n1', readLines: 2, readEof: true, readErrorMessage: null, error: null })
  })

  it.each(['offline', 'sha', 'truncated', 'skipped', 'overlong', 'base64', 'mime'])('does not download an invalid version chunk (%s)', async issue => {
    const create = vi.spyOn(URL, 'createObjectURL')
    try {
      const store = new LibraryStore(remote({
        libraryFileGet: async () => ok({ file: file('memo'), versions: [version('memo-v1')] }),
        libraryVersionBytesRead: async ({ fileId, versionId, offset }) => {
          if (issue === 'offline' || offset) throw new Error('private path')
          return ok({ fileId, versionId, offset, sha256: issue === 'sha' ? 'other' : 'sha',
            mimeType: issue === 'mime' ? 'text/html' : 'text/plain',
            bytesBase64: issue === 'base64' ? '!' : btoa(issue === 'overlong' ? 'long' : issue === 'truncated' ? 'ab' : 'abc'),
            eof: issue !== 'skipped', ...(issue === 'skipped' ? { nextOffset: 6 } : {}) })
        },
      }))
      await store.loadFileVersions('memo')
      expect(await store.downloadVersion('memo', 'memo-v1', 'memo.txt')).toBe(false)
      expect(store.getSnapshot().error).toBe('action')
      expect(create).not.toHaveBeenCalled()
    } finally { create.mockRestore() }
  })

  it('downloads a complete historical file in order and releases its temporary URL', async () => {
    const request = vi.fn<LibraryRemoteFace['libraryVersionBytesRead']>(async ({ fileId, versionId, offset }) =>
      ok({ fileId, versionId, offset, sha256: 'sha', mimeType: 'text/plain', eof: offset > 0,
        ...(offset === 0 ? { nextOffset: 2 } : {}), bytesBase64: btoa(offset === 0 ? 'ab' : 'c') }))
    const store = new LibraryStore(remote({
      libraryFileGet: async () => ok({ file: { ...file('memo'), currentVersionId: 'memo-v2', currentVersionNumber: 2 },
        versions: [{ ...version('memo-v2'), sha256: 'current' }, version('memo-v1')] }),
      libraryVersionBytesRead: request,
    }))
    await store.loadFileVersions('memo')
    const click = vi.fn()
    const anchor = { href: '', download: '', click }
    const create = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:test')
    const release = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined)
    vi.stubGlobal('document', { createElement: () => anchor })
    try {
      expect(await store.downloadVersion('memo', 'memo-v1', 'memo.txt')).toBe(true)
      expect(request.mock.calls.map(([r]) => [r.versionId, r.offset])).toEqual([['memo-v1', 0], ['memo-v1', 2]])
      expect(await (create.mock.calls[0]![0] as Blob).text()).toBe('abc')
      expect(anchor).toMatchObject({ href: 'blob:test', download: 'memo.txt' })
      expect(click).toHaveBeenCalledOnce()
      expect(release).toHaveBeenCalledExactlyOnceWith('blob:test')
    } finally { create.mockRestore(); release.mockRestore(); vi.unstubAllGlobals() }
  })

  it('allows a supported Office version to be selected while extraction has not started', () => {
    const officeFile: AthenaLibraryFileValue = { ...file('deck'), kind: 'office', supported: true }
    const unextracted: AthenaLibraryVersionValue = { ...version('deck-v1'), contentKind: 'binary', readable: false,
      supported: true, extractionState: 'not_extracted' }
    expect(isLibraryVersionSelectable(officeFile, unextracted)).toBe(true)
    expect(isLibraryVersionSelectable({ ...officeFile, supported: false }, { ...unextracted, supported: false })).toBe(false)
  })

  it('opens a cited historical version with its exact extraction before the first document read', async () => {
    const requests: AthenaLibraryDocumentReadRequest[] = []
    const officeFile: AthenaLibraryFileValue = { ...file('deck'), kind: 'office', supported: true }
    const officeVersion: AthenaLibraryVersionValue = { ...version('deck-v3'), contentKind: 'binary', readable: true,
      supported: true, extractionState: 'ready', extractionId: 'extraction-v3' }
    const store = new LibraryStore(remote({
      libraryFileGet: async () => ok({ file: officeFile, versions: [officeVersion] }),
      libraryDocumentRead: async (request) => {
        requests.push(request)
        return ok({ fileId: request.fileId, versionId: request.versionId, extractionId: request.extractionId,
          extractionState: 'ready', readable: true, blocks: [] })
      },
    }))

    await store.openFile('deck', 'deck-v3', 'extraction-v3')

    expect(requests).toEqual([{ fileId: 'deck', versionId: 'deck-v3', extractionId: 'extraction-v3', limit: 50 }])
    expect(store.getSnapshot().readExtractionId).toBe('extraction-v3')
  })

  it('stages the selected historical artifact version as the only source for a new work draft', async () => {
    const v1 = { ...version('report-v1'), versionNumber: 1 }
    const v2 = { ...version('report-v2'), versionNumber: 2 }
    const store = new LibraryStore(remote({
      libraryFileGet: async () => ok({ file: { ...file('report'), currentVersionId: v2.versionId, currentVersionNumber: 2 }, versions: [v2, v1] }),
    }))

    const staged = await store.stageVersionForNewWork('report', v1.versionId)

    expect(staged).toEqual({ fileName: 'report.txt', versionNumber: 1 })
    expect(store.getSnapshot().draftResources.map(item => item.ref)).toEqual([
      { fileId: 'report', versionId: 'report-v1', purpose: 'conversation-message' },
    ])
  })

  it('refreshes only the open version when its extraction-ready event arrives', async () => {
    const officeFile: AthenaLibraryFileValue = { ...file('deck'), kind: 'office', supported: true }
    const officeVersion: AthenaLibraryVersionValue = { ...version('deck-v1'), contentKind: 'binary', readable: false,
      supported: true, extractionState: 'not_extracted' }
    const requests: AthenaLibraryDocumentReadRequest[] = []
    const store = new LibraryStore(remote({
      libraryFileGet: async () => ok({ file: officeFile, versions: [officeVersion] }),
      libraryDocumentRead: async (request) => {
        requests.push(request)
        return ok({ fileId: request.fileId, versionId: request.versionId, extractionId: request.extractionId ?? 'extract-v1',
          extractionState: request.extractionId === undefined ? 'extracting' : 'ready', readable: request.extractionId !== undefined,
          blocks: request.extractionId === undefined ? [] : [{ blockId: 'block-1', ordinal: 1, kind: 'paragraph', text: 'ready',
            location: { kind: 'docx-paragraph', paragraph: 1 } }] })
      },
    }))

    await store.openFile('deck', 'deck-v1')
    await store.onExtractionReady('other-file', 'deck-v1', 'extract-wrong')
    expect(requests).toHaveLength(1)
    await store.onExtractionReady('deck', 'deck-v1', 'extract-v1')

    expect(requests.map(request => request.extractionId)).toEqual([undefined, 'extract-v1'])
    expect(store.getSnapshot().readExtractionId).toBe('extract-v1')
    expect(store.getSnapshot().readText).toBe('ready')
  })

  it('publishes a quote draft revision so the conversation picker closes before stale confirmation', async () => {
    const store = new LibraryStore(remote({
      libraryFileGet: async () => ok({ file: file('guide'), versions: [version('guide-v1')] }),
    }))

    const quoted = await store.quoteIntoDraft('guide', 'guide-v1', 'the exact selected phrase')

    expect(quoted).toBe(true)
    expect(store.getSnapshot().draftQuoteRevision).toBe(1)
    expect(store.getSnapshot().draftResources).toEqual([{
      ref: { fileId: 'guide', versionId: 'guide-v1', purpose: 'conversation-message', excerpt: 'the exact selected phrase' },
      fileName: 'guide.txt', versionNumber: 1,
    }])
  })

  it('keeps a quotation in the companion chat without replacing the workspace draft', async () => {
    const store = new LibraryStore(remote({
      libraryFileGet: async () => ok({ file: file('guide'), versions: [version('guide-v1')] }),
    }))
    const stage = vi.fn()
    await store.quoteIntoDraft('guide', 'guide-v1', 'main')
    await store.quoteIntoDraft('guide', 'guide-v1', 'secondary', stage)
    expect(stage).toHaveBeenCalledWith(expect.objectContaining({ ref: expect.objectContaining({ excerpt: 'secondary' }) }))
    expect(store.getSnapshot().draftResources[0]?.ref.excerpt).toBe('main')
    expect(store.getSnapshot().draftQuoteRevision).toBe(2)
  })

  describe('working directory move', () => {
    const managedRoot = (displayPath: string): AthenaLibraryRootValue => ({
      rootId: 'athena-managed-library', kind: 'managed', displayName: 'Athena', displayPath, status: 'online', attachedAt: '',
    })
    const failure = (error: RemoteFailure): RemoteResult<AthenaWorkingDirectoryRelocateValue> => ({ ok: false, error })

    /** A store whose Host reports `reply` for each move and whose root list follows the last completed move. */
    function movableStore(reply: (request: AthenaWorkingDirectoryRelocateRequest) => RemoteResult<AthenaWorkingDirectoryRelocateValue>) {
      const calls = { relocate: [] as AthenaWorkingDirectoryRelocateRequest[], rootList: 0, phaseDuringMove: [] as string[] }
      let current = managedRoot('/data/old')
      const store: LibraryStore = new LibraryStore(remote({
        libraryRootList: async () => { calls.rootList += 1; return ok({ roots: [current] }) },
        libraryManagedBrowse: async () => ok({ items: [] }),
        libraryList: async () => ok({ items: [] }),
        libraryManagedRootRelocate: async (request) => {
          calls.relocate.push(request)
          calls.phaseDuringMove.push(store.getSnapshot().relocation.phase)
          const result = reply(request)
          if (result.ok) current = managedRoot(result.value.root)
          return result
        },
      }))
      return { store, calls }
    }

    afterEach(() => { vi.restoreAllMocks() })

    it('starts idle', () => {
      expect(new LibraryStore(remote()).getSnapshot().relocation).toEqual({ phase: 'idle' })
    })

    it('reports moving while the Host copies, then shows the roots at the new location', async () => {
      const { store, calls } = movableStore(request => ok({
        root: request.targetPath, oldRootRemoved: false, roots: [managedRoot(request.targetPath)],
      }))
      await store.start()

      await store.relocateManagedRoot('/data/new')

      expect(calls.relocate).toEqual([{ targetPath: '/data/new' }])
      expect(calls.phaseDuringMove).toEqual(['moving'])
      expect(store.getSnapshot().relocation).toEqual({ phase: 'moved', oldRootRemoved: false, previousPath: '/data/old' })
      expect(store.getSnapshot().roots.map(root => root.displayPath)).toEqual(['/data/new'])
      expect(calls.rootList).toBe(2)
    })

    it('names no old folder after a clean move', async () => {
      const { store } = movableStore(request => ok({
        root: request.targetPath, oldRootRemoved: true, roots: [managedRoot(request.targetPath)],
      }))
      await store.start()

      await store.relocateManagedRoot('/data/new')

      expect(store.getSnapshot().relocation).toEqual({ phase: 'moved', oldRootRemoved: true })
    })

    it('cannot name the old folder before the roots are known', async () => {
      const { store } = movableStore(request => ok({
        root: request.targetPath, oldRootRemoved: false, roots: [managedRoot(request.targetPath)],
      }))

      await store.relocateManagedRoot('/data/new')

      expect(store.getSnapshot().relocation).toEqual({ phase: 'moved', oldRootRemoved: false })
    })

    it('keeps the refusal reason of an unsuitable folder and leaves the roots alone', async () => {
      const { store, calls } = movableStore(() => failure(
        new RemoteError('athena-working-directory/invalid-target', 'not empty', { path: '/data/new', reason: 'not-empty' }),
      ))
      await store.start()

      await store.relocateManagedRoot('/data/new')

      expect(store.getSnapshot().relocation).toEqual({ phase: 'failed', code: 'not-empty' })
      expect(store.getSnapshot().roots.map(root => root.displayPath)).toEqual(['/data/old'])
      expect(calls.rootList).toBe(1)
    })

    it.each([
      ['busy', new RemoteError('athena-working-directory/busy', 'busy', { taskIds: ['task-1'] }), 'athena-working-directory/busy'],
      ['copy failure', new RemoteError('athena-working-directory/copy-failed', 'copy', { path: '/data/new' }),
        'athena-working-directory/copy-failed'],
      ['carrier failure', new RemoteError('gateway/internal', 'carrier', {}), 'gateway/internal'],
    ])('keeps the error code of a %s', async (_name, error, code) => {
      const { store } = movableStore(() => failure(error))

      await store.relocateManagedRoot('/data/new')

      expect(store.getSnapshot().relocation).toEqual({ phase: 'failed', code })
    })

    it('leaves the moving phase when the Remote call itself is rejected', async () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
      const store = new LibraryStore(remote({
        libraryManagedRootRelocate: async () => { throw new Error('method not mounted') },
      }))

      await store.relocateManagedRoot('/data/new')

      expect(store.getSnapshot().relocation).toEqual({ phase: 'failed', code: 'rejected' })
      expect(warn).toHaveBeenCalledOnce()
    })

    it('forgets an earlier failure when the next move starts', async () => {
      let attempt = 0
      const { store } = movableStore((request) => {
        attempt += 1
        return attempt === 1
          ? failure(new RemoteError('athena-working-directory/busy', 'busy', { taskIds: [] }))
          : ok({ root: request.targetPath, oldRootRemoved: true, roots: [managedRoot(request.targetPath)] })
      })

      await store.relocateManagedRoot('/data/new')
      expect(store.getSnapshot().relocation.phase).toBe('failed')
      await store.relocateManagedRoot('/data/new')

      expect(store.getSnapshot().relocation).toEqual({ phase: 'moved', oldRootRemoved: true })
    })

    describe('dismissRelocation', () => {
      const refusal = new RemoteError('athena-working-directory/busy', 'busy', { taskIds: [] })

      it('clears a settled failure', async () => {
        const { store } = movableStore(() => failure(refusal))
        await store.relocateManagedRoot('/data/new')

        store.dismissRelocation()

        expect(store.getSnapshot().relocation).toEqual({ phase: 'idle' })
      })

      it('clears the message of a clean move', async () => {
        const { store } = movableStore(request => ok({
          root: request.targetPath, oldRootRemoved: true, roots: [managedRoot(request.targetPath)],
        }))
        await store.relocateManagedRoot('/data/new')

        store.dismissRelocation()

        expect(store.getSnapshot().relocation).toEqual({ phase: 'idle' })
      })

      it('keeps the warning about an old folder that is still there', async () => {
        const { store } = movableStore(request => ok({
          root: request.targetPath, oldRootRemoved: false, roots: [managedRoot(request.targetPath)],
        }))
        await store.start()
        await store.relocateManagedRoot('/data/new')

        store.dismissRelocation()

        expect(store.getSnapshot().relocation).toEqual({ phase: 'moved', oldRootRemoved: false, previousPath: '/data/old' })
      })

      it('leaves a move in flight alone', async () => {
        let finish!: (result: RemoteResult<AthenaWorkingDirectoryRelocateValue>) => void
        const store = new LibraryStore(remote({
          libraryRootList: async () => ok({ roots: [managedRoot('/data/old')] }),
          libraryManagedBrowse: async () => ok({ items: [] }),
          libraryList: async () => ok({ items: [] }),
          libraryManagedRootRelocate: () => new Promise((resolve) => { finish = resolve }),
        }))

        const move = store.relocateManagedRoot('/data/new')
        store.dismissRelocation()
        expect(store.getSnapshot().relocation).toEqual({ phase: 'moving' })

        finish(ok({ root: '/data/new', oldRootRemoved: true, roots: [managedRoot('/data/new')] }))
        await move
        expect(store.getSnapshot().relocation).toEqual({ phase: 'moved', oldRootRemoved: true })
      })

      it('does not notify subscribers when there is nothing to clear', () => {
        const store = new LibraryStore(remote())
        const listener = vi.fn()
        store.subscribe(listener)

        store.dismissRelocation()

        expect(listener).not.toHaveBeenCalled()
      })
    })
  })
})

it('retains row and empty cell positions from the exact Word version in a chat preview', async () => {
  const store = new LibraryStore(remote({
    libraryDocumentRead: async () => ok({ fileId: 'doc', versionId: 'v1', extractionState: 'ready', readable: true,
      blocks: ['工作', '进度', '负责人', '验证', '产品'].map((text, ordinal) => ({
        blockId: String(ordinal), ordinal, kind: 'cell' as const, text, location: { kind: 'docx-table-cell' as const,
          table: 0, row: ordinal < 3 ? 0 : 1, cell: ordinal === 4 ? 2 : ordinal % 3 },
      })) }),
  }))
  expect(await store.previewVersion('doc', 'v1', true)).toBe('|工作|进度|负责人|\n|验证||产品|')
  expect(await store.previewVersion('doc', 'v2', true)).toBe('')
})

it('keeps a library folder stable while a parallel picker searches and pages all files',async()=>{
  const root: AthenaLibraryRootValue={rootId:'external',kind:'external',displayName:'Demo',displayPath:'/demo',
    status:'online',attachedAt:'2026-12-17'}
  const store=new LibraryStore(remote({
    libraryRootList:async()=>ok({roots:[root]}),
    libraryRootBrowse:async()=>ok({items:[]}),
    libraryList:async request=>ok(request.rootId?{items:[file('local')]}:
      request.cursor?{items:[file('next')]}:{items:[file('global')],nextCursor:'1'}),
  }))
  await store.start()
  const directory=store.directoryBrowser()
  await directory.loadLocation(root.rootId,'sub')
  await store.loadAll()
  await store.loadMore()
  expect(store.getSnapshot().files.map(f=>f.fileId)).toEqual(['global','next'])
  expect(directory.getSnapshot()).toMatchObject({selectedRootId:'external',relativePath:'sub',files:[file('local')]})
  await store.openFolders()
  expect(store.getSnapshot().files).toEqual([file('local')])
  directory.dispose()
  store.dispose()
})

it('sends a folder search to both paged sources and discards the earlier response',async()=>{
  vi.useFakeTimers()
  try {
    const root: AthenaLibraryRootValue={rootId:'r',kind:'external',displayName:'Demo',displayPath:'/demo',status:'online',attachedAt:''}
    const browse=vi.fn<LibraryRemoteFace['libraryRootBrowse']>(async()=>ok({items:[]}))
    const list=vi.fn<LibraryRemoteFace['libraryList']>(async request=>ok({items:[file(request.query??'initial')]}))
    const store=new LibraryStore(remote({libraryRootList:async()=>ok({roots:[root]}),libraryRootBrowse:browse,libraryList:list}))
    await store.start()
    let resolve!:()=>void
    list.mockImplementationOnce(()=>new Promise(done=>{resolve=()=>done(ok({items:[file('stale')]}))}))
    const previous=store.loadLocation('r','')
    store.setQuery('week')
    resolve()
    await previous
    expect(store.getSnapshot().files).toEqual([])
    await vi.advanceTimersByTimeAsync(240)
    expect(browse).toHaveBeenLastCalledWith(expect.objectContaining({rootId:'r',query:'week'}))
    expect(store.getSnapshot().files).toEqual([file('week')])
    store.dispose()
  } finally { vi.useRealTimers() }
})
