import type {
  AthenaLibraryVersionValue, AthenaLibraryDocumentReadRequest, AthenaLibraryVersionActionRequest
} from '@athena/contracts'
import type { LibraryStoreAccess } from '../library.ts'
import { readRemote } from '../read-remote.ts'
import { TEXT_LINES, PAGE_SIZE } from './contracts.ts'

type Access = Pick<LibraryStoreAccess, 'fail' | 'patch' | 'readDocumentMore' | 'readMore' | 'readerRequestId' | 'remote' | 'state'>

/** False means the requested version could not be selected. A superseded request has no result. */
export async function openFile(ctx: Access, fileId: string, versionId?: string, sourceExtractionId?: string, beforeOpen?: () => boolean) {
  const readerRequestId = ++ctx.readerRequestId
  const result = await readRemote(() => ctx.remote.libraryFileGet({ fileId, opened: true }))
  if (readerRequestId !== ctx.readerRequestId) return
  if (!result.ok || result.value.file.fileId !== fileId) {
    ctx.fail('read', result.ok ? 'file-mismatch' : result.error.code)
    return false
  }
  const selectedVersionId = versionId ?? result.value.file.currentVersionId
  const version = result.value.versions.find(item => item.versionId === selectedVersionId)
  if (!version) {
    ctx.fail('read', 'version-unavailable')
    return false
  }
  // A native search dialog must still own this request, then release focus before the reader mounts.
  if (beforeOpen?.() === false) return
  ctx.patch({ versionsByFileId: { ...ctx.state.versionsByFileId, [fileId]: result.value.versions },
    selectedFile: result.value.file, versions: result.value.versions, readVersionId: selectedVersionId,
    readText: '', readLines: 0, readOffset: 1, readEof: false, readBlocks: [], readExtractionId: sourceExtractionId ?? null,
    readExtractionState: version.extractionState ?? null, readBlockCursor: undefined, readErrorMessage: null,
    reading: false, error: null })
  if (/\.(doc|ppt|xls|png|jpe?g|gif|webp|bmp|ico|svg)$/iu.test(result.value.file.name)) {
    ctx.patch({ readEof: true, readExtractionState: null })
  } else if (result.value.file.kind === 'office' || version.contentKind === 'binary') {
    await ctx.readDocumentMore()
  } else if (!version.readable) {
    ctx.patch({ reading: false, error: 'read', readEof: true })
  } else await ctx.readMore()
  return true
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
  const result = await readRemote(() => ctx.remote.libraryFileGet({ fileId }))
  if (!result.ok || result.value.file.fileId !== fileId) {
    ctx.fail('read', result.ok ? 'file-mismatch' : result.error.code)
    return null
  }
  ctx.patch({ versionsByFileId: { ...ctx.state.versionsByFileId, [fileId]: result.value.versions } })
  return result.value.versions
}

function rejectPage(ctx: Access, code: string) {
  ctx.patch({ reading: false, error: 'read', readErrorMessage: code })
}

function appendPage(ctx: Access, text: string, lines: number) {
  const separator = ctx.state.readLines > 0 && lines > 0 ? '\n' : ''
  return { readText: ctx.state.readText + separator + text, readLines: ctx.state.readLines + lines, reading: false }
}

/** Read the next exact-version page. */
export async function readMore(ctx: Access): Promise<void> {
  const file = ctx.state.selectedFile
  const versionId = ctx.state.readVersionId
  if (file === null || versionId === null || ctx.state.readEof) return
  if (ctx.state.reading) return
  const readerRequestId = ctx.readerRequestId
  const offset = ctx.state.readOffset
  const version = ctx.state.versions.find(item => item.versionId === versionId)
  ctx.patch({ reading: true, error: null, readErrorMessage: null })
  const result = await readRemote(() => ctx.remote.libraryFileRead({ fileId: file.fileId, versionId, offset, limit: TEXT_LINES }))
  if (readerRequestId !== ctx.readerRequestId || file !== ctx.state.selectedFile || versionId !== ctx.state.readVersionId) return
  if (!result.ok) return rejectPage(ctx, result.error.code)
  const page = result.value
  if (page.fileId !== file.fileId || page.versionId !== versionId || !version || page.sha256 !== version.sha256
    || page.offset !== offset || !Number.isSafeInteger(page.lines) || page.lines < 0 || page.lines > TEXT_LINES
    || (page.lines === 0 && (!page.eof || page.text !== ''))) {
    return rejectPage(ctx, 'text-page-mismatch')
  }
  ctx.patch({ ...appendPage(ctx, page.text, page.lines), readOffset: offset + page.lines, readEof: page.eof })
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
    return lines.ok && lines.value.fileId === fileId && lines.value.versionId === versionId && lines.value.offset === 1
      ? lines.value.text.replace(/^#+\s*/gmu, '').trim().slice(0, 640) : ''
  } catch { return '' }
}

/** Read the next immutable derived document page for the selected binary version. */
export async function readDocumentMore(ctx: Access): Promise<void> {
  const fileId = ctx.state.selectedFile?.fileId
  const versionId = ctx.state.readVersionId
  if (fileId === undefined || versionId === null || ctx.state.reading || ctx.state.readEof) return
  const requestId = ctx.readerRequestId
  const request: AthenaLibraryDocumentReadRequest = {
    fileId,
    versionId,
    ...(ctx.state.readExtractionId === null ? {} : { extractionId: ctx.state.readExtractionId }),
    ...(ctx.state.readBlockCursor === undefined ? {} : { cursor: ctx.state.readBlockCursor }),
    limit: PAGE_SIZE,
  }
  ctx.patch({ reading: true, error: null, readErrorMessage: null })
  const result = await readRemote(() => ctx.remote.libraryDocumentRead(request))
  if (requestId !== ctx.readerRequestId || fileId !== ctx.state.selectedFile?.fileId || versionId !== ctx.state.readVersionId) return
  if (!result.ok) return rejectPage(ctx, result.error.code)
  const { blocks, extractionId, extractionState, nextCursor } = result.value
  if (request.extractionId !== undefined && extractionId !== request.extractionId) return rejectPage(ctx, 'extraction-changed')
  let last = ctx.state.readBlocks.at(-1)?.ordinal ?? -1
  if (result.value.fileId !== fileId || result.value.versionId !== versionId || blocks.length > PAGE_SIZE
    || (nextCursor !== undefined && (!extractionId || !nextCursor || nextCursor === request.cursor || !blocks.length))) {
    return rejectPage(ctx, 'document-page-mismatch')
  }
  for (const block of blocks) {
    if (!Number.isSafeInteger(block.ordinal) || block.ordinal <= last) return rejectPage(ctx, 'document-page-order')
    last = block.ordinal
  }
  ctx.patch({ ...appendPage(ctx, blocks.map(block => block.text).join('\n'), blocks.length),
    readBlocks: [...ctx.state.readBlocks, ...blocks], readExtractionId: extractionId ?? null,
    readExtractionState: extractionState, readBlockCursor: nextCursor,
    readEof: nextCursor === undefined && extractionState !== 'not_extracted' && extractionState !== 'extracting' })
}

/** Perform a Host validated open/reveal action for one exact immutable version. */
export async function versionAction(ctx: Access, fileId: string, versionId: string, action: AthenaLibraryVersionActionRequest['action']): Promise<boolean> {
  try {
    const result = await ctx.remote.libraryVersionAction({ fileId, versionId, action })
    if (result.ok && result.value.fileId === fileId && result.value.versionId === versionId
      && result.value.status === (action === 'open' ? 'opened' : 'revealed')) return true
  } catch { /* The host can disconnect while handing off to a native app. */ }
  ctx.patch({ error: 'action' })
  return false
}

/** A complete download must end exactly at the length advertised by the selected version. */
async function readDownload(ctx: Access, fileId: string, version: AthenaLibraryVersionValue) {
  const { versionId, mimeType } = version
  const chunks: BlobPart[] = []
  const limit = 512 * 1024
  let offset = 0
  do {
    const result = await ctx.remote.libraryVersionBytesRead({ fileId, versionId, offset, limit })
    if (!result.ok) return null
    const page = result.value
    if (page.fileId !== fileId || page.versionId !== versionId || page.offset !== offset
      || page.sha256 !== version.sha256 || page.mimeType !== mimeType) return null
    const binary = atob(page.bytesBase64)
    const end = offset + binary.length
    if (binary.length > limit || end > version.bytes || page.eof !== (end === version.bytes)
      || (!page.eof && (!binary.length || page.nextOffset !== end))) return null
    const bytes = new Uint8Array(binary.length)
    for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index)
    chunks.push(bytes.buffer)
    offset = end
  } while (offset < version.bytes)
  return new Blob(chunks, { type: mimeType })
}

/** Download only after all byte ranges have been checked. */
export async function downloadVersion(ctx: Access, fileId: string, versionId: string, fileName: string): Promise<boolean> {
  try {
    const version = (await loadFileVersions(ctx, fileId))?.find(item => item.versionId === versionId)
    const blob = version && await readDownload(ctx, fileId, version)
    if (blob) {
      const url = URL.createObjectURL(blob)
      try {
        const anchor = document.createElement('a')
        anchor.href = url
        anchor.download = fileName
        anchor.click()
        return true
      } finally { URL.revokeObjectURL(url) }
    }
  } catch { /* No partial download or host error text should reach the user. */ }
  ctx.patch({ error: 'action' })
  return false
}

/** Close the reader without changing persistent references. */
export function closeReader(ctx: Access): void {
  ctx.readerRequestId += 1
  ctx.patch({ selectedFile: null, versions: [], readVersionId: null, readText: '', readLines: 0,
    readOffset: 1, readEof: true, readBlocks: [], readExtractionId: null, readExtractionState: null,
    readBlockCursor: undefined, readErrorMessage: null, reading: false })
}
