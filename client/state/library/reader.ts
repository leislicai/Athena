import type {
  AthenaLibraryVersionValue, AthenaLibraryDocumentReadRequest, AthenaLibraryVersionActionRequest
} from '@athena/contracts'
import type { LibraryStoreAccess } from '../library.ts'
import { TEXT_LINES, PAGE_SIZE } from './contracts.ts'

type Access = Pick<LibraryStoreAccess, 'fail' | 'patch' | 'readDocumentMore' | 'readMore' | 'readerRequestId' | 'remote' | 'state'>

/** Read file metadata and begin reading its exact current version. */
export async function openFile(ctx: Access, fileId: string, versionId?: string, sourceExtractionId?: string,
  origin: 'workspace' | 'quick' = 'workspace'): Promise<void> {
  const readerRequestId = ++ctx.readerRequestId
  const result = await ctx.remote.libraryFileGet({ fileId, opened: true })
  if (readerRequestId !== ctx.readerRequestId) return
  if (!result.ok) return ctx.fail('read', result.error.code)
  const selectedVersionId = versionId ?? result.value.file.currentVersionId
  const version = result.value.versions.find(item => item.versionId === selectedVersionId)
  ctx.patch({ versionsByFileId: { ...ctx.state.versionsByFileId, [fileId]: result.value.versions } })
  ctx.patch({ selectedFile: result.value.file, readerOrigin: origin, versions: result.value.versions, readVersionId: selectedVersionId,
    readText: '', readLines: 0, readOffset: 1, readEof: false, readBlocks: [], readExtractionId: sourceExtractionId ?? null,
    readExtractionState: version?.extractionState ?? null, readBlockCursor: undefined, readErrorMessage: null,
    reading: false, error: null })
  if (/\.(doc|ppt|xls|png|jpe?g|gif|webp|bmp|ico|svg)$/iu.test(result.value.file.name)) {
    ctx.patch({ readEof: true, readExtractionState: null })
    return
  }
  if (result.value.file.kind === 'office' || version?.contentKind === 'binary') {
    await ctx.readDocumentMore()
    return
  }
  if (version?.readable !== true) {
    ctx.patch({ reading: false, error: 'read', readEof: true })
    return
  }
  await ctx.readMore()
}

/** Re-read an open version when its exact pending extraction becomes durable. */
export async function onExtractionReady(ctx: Access, fileId: string, versionId: string, extractionId: string, extractionState: AthenaLibraryVersionValue['extractionState'] = 'ready'): Promise<void> {
  const currentExtractionId = ctx.state.readExtractionId
  if (ctx.state.selectedFile?.fileId !== fileId || ctx.state.readVersionId !== versionId
    || (currentExtractionId !== null && currentExtractionId !== extractionId)) return
  ctx.readerRequestId += 1
  ctx.patch({ readExtractionId: extractionId, readExtractionState: extractionState ?? 'ready', readBlocks: [], readText: '', readLines: 0,
    readBlockCursor: undefined, readEof: false, reading: false, error: null, readErrorMessage: null })
  await ctx.readDocumentMore()
}

/** Load historical versions for a picker row only when the user requests them. */
export async function loadFileVersions(ctx: Access, fileId: string): Promise<readonly AthenaLibraryVersionValue[] | null> {
  const cached = ctx.state.versionsByFileId[fileId]
  const currentVersionId = ctx.state.files.find(file => file.fileId === fileId)?.currentVersionId
    ?? (ctx.state.selectedFile?.fileId === fileId ? ctx.state.selectedFile.currentVersionId : undefined)
  if (cached !== undefined
    && (currentVersionId === undefined || cached.some(version => version.versionId === currentVersionId))) return cached
  const result = await ctx.remote.libraryFileGet({ fileId })
  if (!result.ok) {
    ctx.fail('read', result.error.code)
    return null
  }
  ctx.patch({ versionsByFileId: { ...ctx.state.versionsByFileId, [fileId]: result.value.versions } })
  return result.value.versions
}

/** Read the next exact-version page. */
export async function readMore(ctx: Access): Promise<void> {
  const file = ctx.state.selectedFile
  const versionId = ctx.state.readVersionId
  if (file === null || versionId === null || ctx.state.readEof) return
  if (ctx.state.reading) return
  const readerRequestId = ctx.readerRequestId
  const offset = ctx.state.readOffset
  ctx.patch({ reading: true, error: null })
  const result = await ctx.remote.libraryFileRead({ fileId: file.fileId, versionId, offset, limit: TEXT_LINES })
  if (readerRequestId !== ctx.readerRequestId) return
  if (!result.ok) {
    ctx.patch({ reading: false, error: 'read' })
    console.warn('[athena-client] libraryFileRead rejected', result.error.code)
    return
  }
  ctx.patch({ readText: `${ctx.state.readText}${ctx.state.readLines > 0 ? '\n' : ''}${result.value.text}`,
    readLines: ctx.state.readLines + result.value.lines,
    readOffset: result.value.offset + result.value.lines,
    readEof: result.value.eof, reading: false })
}

/** Read an immutable, short preview without moving the active reader or its selection. */
export async function previewVersion(ctx: Access, fileId: string, versionId: string, office: boolean): Promise<string> {
  try {
    if (office) {
      const page = await ctx.remote.libraryDocumentRead({ fileId, versionId, limit: 24 })
      if (!page.ok || page.value.versionId !== versionId || page.value.fileId !== fileId) return ''
      // Keep row boundaries from Word's structured extraction, including gaps for empty cells.
      const lines: string[] = []
      let row = ''
      let cells: string[] = []
      for (const { location, text } of page.value.blocks) {
        if (location.kind !== 'docx-table-cell') {
          row = ''
          lines.push(text)
          continue
        }
        const key = String(location.table) + '/' + String(location.row)
        if (row !== key) {
          row = key
          cells = []
          lines.push('')
        }
        if (location.cell < 0 || location.cell >= 10) continue
        cells[location.cell] = text.replace(/[|\n]+/gu, ' ')
        lines[lines.length - 1] = '|' + cells.join('|') + '|'
      }
      return lines.join('\n').slice(0, 640)
    }
    const lines = await ctx.remote.libraryFileRead({ fileId, versionId, offset: 1, limit: 14 })
    return lines.ok && lines.value.versionId === versionId ? lines.value.text.replace(/^#+\s*/gmu, '').trim().slice(0, 640) : ''
  } catch { return '' }
}

/** Read the next immutable derived document page for the selected binary version. */
export async function readDocumentMore(ctx: Access): Promise<void> {
  const fileId = ctx.state.selectedFile?.fileId
  const versionId = ctx.state.readVersionId
  if (fileId === undefined || versionId === null || ctx.state.reading) return
  const requestId = ctx.readerRequestId
  const request: AthenaLibraryDocumentReadRequest = {
    fileId,
    versionId,
    ...(ctx.state.readExtractionId === null ? {} : { extractionId: ctx.state.readExtractionId }),
    ...(ctx.state.readBlockCursor === undefined ? {} : { cursor: ctx.state.readBlockCursor }),
    limit: PAGE_SIZE,
  }
  ctx.patch({ reading: true, error: null, readErrorMessage: null })
  const result = await ctx.remote.libraryDocumentRead(request)
  if (requestId !== ctx.readerRequestId) return
  if (!result.ok) {
    ctx.patch({ reading: false, error: 'read', readErrorMessage: result.error.code })
    return
  }
  const currentExtractionId = ctx.state.readExtractionId
  if (currentExtractionId !== null && result.value.extractionId !== currentExtractionId) {
    ctx.patch({ reading: false, error: 'read', readErrorMessage: 'extraction-changed' })
    return
  }
  ctx.patch({ readBlocks: [...ctx.state.readBlocks, ...result.value.blocks],
    readExtractionId: result.value.extractionId ?? currentExtractionId,
    readExtractionState: result.value.extractionState,
    readBlockCursor: result.value.nextCursor,
    readText: [...ctx.state.readBlocks, ...result.value.blocks].map(block => block.text).join('\n'),
    readLines: ctx.state.readLines + result.value.blocks.length,
    readEof: result.value.nextCursor === undefined && result.value.extractionState !== 'not_extracted' && result.value.extractionState !== 'extracting',
    reading: false })
}

/** Perform a Host validated open/reveal action for one exact immutable version. */
export async function versionAction(ctx: Access, fileId: string, versionId: string, action: AthenaLibraryVersionActionRequest['action']): Promise<boolean> {
  const result = await ctx.remote.libraryVersionAction({ fileId, versionId, action })
  if (!result.ok) { ctx.fail('action', result.error.code); return false }
  return result.value.status !== 'unavailable'
}

/** Download the exact immutable version from Host supplied byte chunks. */
export async function downloadVersion(ctx: Access, fileId: string, versionId: string, fileName: string): Promise<boolean> {
  const chunks: BlobPart[] = []
  let offset = 0
  let mimeType = 'application/octet-stream'
  do {
    const result = await ctx.remote.libraryVersionBytesRead({ fileId, versionId, offset, limit: 1024 * 512 })
    if (!result.ok) { ctx.fail('action', result.error.code); return false }
    if (result.value.fileId !== fileId || result.value.versionId !== versionId || result.value.offset !== offset) {
      ctx.fail('action', 'version-byte-mismatch')
      return false
    }
    const binary = atob(result.value.bytesBase64)
    const bytes = new Uint8Array(binary.length)
    for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index)
    chunks.push(bytes.buffer as ArrayBuffer)
    mimeType = result.value.mimeType
    if (result.value.eof) break
    if (result.value.nextOffset === undefined || result.value.nextOffset <= offset) {
      ctx.fail('action', 'version-byte-cursor-invalid')
      return false
    }
    offset = result.value.nextOffset
  } while (true)
  const blob = new Blob(chunks, { type: mimeType })
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = fileName
  anchor.click()
  URL.revokeObjectURL(url)
  return true
}

/** Close the reader without changing persistent references. */
export function closeReader(ctx: Access): void {
  ctx.readerRequestId += 1
  ctx.patch({ selectedFile: null, readerOrigin: 'workspace', versions: [], readVersionId: null, readText: '', readLines: 0,
    readOffset: 1, readEof: true, readBlocks: [], readExtractionId: null, readExtractionState: null,
    readBlockCursor: undefined, readErrorMessage: null, reading: false })
}
