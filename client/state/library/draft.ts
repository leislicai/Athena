import type { AthenaResourceRef, AthenaDocumentLocation } from '@athena/contracts'
import type { LibraryStoreAccess } from '../library.ts'
import { readRemote } from '../read-remote.ts'
import { type LibraryDraftResource } from './contracts.ts'

type Access = Pick<LibraryStoreAccess, 'fail' | 'patch' | 'remote' | 'draftSignal' | 'readerRequestId' | 'quoteRequestId' | 'state'>
export type StageCitation = (item: LibraryDraftResource) => void | false

/** New selections, including another passage of the same version, own new draft entries. */
export function withoutSubmitted(current: readonly LibraryDraftResource[], submitted: readonly LibraryDraftResource[]) {
  const sending = new Set(submitted)
  return current.filter(entry => !sending.has(entry))
}

/** Update the unsent composer selection only; no reference is written yet. */
export function setDraftResources(ctx: Access, draftResources: readonly LibraryDraftResource[]): void {
  ctx.patch({ draftResources: [...draftResources] })
}

/** Stage one exact artifact version as the source for an explicitly started new work message. */
export async function stageVersionForNewWork(ctx: Access, fileId: string, versionId: string,
  current?: () => boolean): Promise<{ fileName: string; versionNumber: number } | null> {
  const scope = ctx.draftSignal
  const startingFiles = ctx.state.draftResources
  const result = await readRemote(() => ctx.remote.libraryFileGet({ fileId }))
  if (scope.aborted || ctx.state.draftResources !== startingFiles || current?.() === false) return null
  if (!result.ok) { ctx.fail('read', result.error.code); return null }
  const version = result.value.versions.find(item => item.versionId === versionId)
  if (version === undefined || result.value.file.fileId !== fileId || result.value.file.kind === 'unsupported') { ctx.fail('read', 'version-unavailable'); return null }
  ctx.patch({ draftResources: [{ ref: { fileId, versionId, purpose: 'conversation-message' },
    fileName: result.value.file.name, versionNumber: version.versionNumber }],
  draftQuoteRevision: ctx.state.draftQuoteRevision + 1 })
  return { fileName: result.value.file.name, versionNumber: version.versionNumber }
}

/** Validate the reader, destination and selection again after every asynchronous read. */
async function quote(ctx: Access, ref: AthenaResourceRef, stage?: StageCitation): Promise<boolean> {
  const scope = ctx.draftSignal
  const reader = ctx.readerRequestId
  const request = ++ctx.quoteRequestId
  const selection = () => ctx.state.draftResources.find(item => item.ref.fileId === ref.fileId)
  const previous = selection()
  const current = () => !scope.aborted && reader === ctx.readerRequestId && request === ctx.quoteRequestId &&
    (stage !== undefined || selection() === previous)
  const metadata = await readRemote(() => ctx.remote.libraryFileGet({ fileId: ref.fileId }))
  if (!current()) return false
  if (!metadata.ok) { ctx.fail('read', metadata.error.code); return false }
  const version = metadata.value.versions.find(item => item.versionId === ref.versionId)
  if (version === undefined || metadata.value.file.fileId !== ref.fileId) { ctx.fail('read', 'version-unavailable'); return false }
  let pinned = ref
  if (ref.sourceExtractionId && ref.excerpt !== undefined) {
    try {
      const digest = await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(ref.excerpt))
      const excerptSha256 = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('')
      pinned = { ...ref, excerptSha256 }
    } catch {
      // The immutable extraction and block IDs still pin the citation.
    }
    if (!current()) return false
  }
  const item = { ref: pinned, fileName: metadata.value.file.name, versionNumber: version.versionNumber }
  if (stage && stage(item) === false) return false
  ctx.patch({
    ...stage ? {} : { draftResources: [...ctx.state.draftResources.filter(existing => existing.ref.fileId !== ref.fileId), item] },
    draftQuoteRevision: ctx.state.draftQuoteRevision + 1,
  })
  return true
}

/** Keep one cited file version and excerpt in the unsent composer draft. */
export function quoteIntoDraft(ctx: Access, fileId: string, versionId: string, excerpt: string, stage?: StageCitation): Promise<boolean> {
  return quote(ctx, { fileId, versionId, purpose: 'conversation-message', excerpt }, stage)
}

/** Quote one Office/PDF excerpt while pinning it to its immutable extraction blocks. */
export function quoteDocumentIntoDraft(ctx: Access,
  fileId: string,
  versionId: string,
  extractionId: string,
  excerpt: string,
  blockIds: readonly string[],
  location?: AthenaDocumentLocation,
  stage?: StageCitation,
): Promise<boolean> {
  return quote(ctx, { fileId, versionId, purpose: 'conversation-message', excerpt,
    sourceExtractionId: extractionId, blockIds: [...blockIds], ...(location === undefined ? {} : { location }) }, stage)
}
