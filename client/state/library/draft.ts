import type { AthenaResourceRef, AthenaDocumentLocation } from '@athena/contracts'
import type { LibraryStoreAccess } from '../library.ts'
import { type LibraryDraftResource } from './contracts.ts'

type Access = Pick<LibraryStoreAccess, 'fail' | 'patch' | 'remote' | 'stageCitation' | 'state'>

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
export async function stageVersionForNewWork(ctx: Access, fileId: string, versionId: string): Promise<{ fileName: string; versionNumber: number } | null> {
  const result = await ctx.remote.libraryFileGet({ fileId })
  if (!result.ok) { ctx.fail('read', result.error.code); return null }
  const version = result.value.versions.find(item => item.versionId === versionId)
  if (version === undefined || result.value.file.kind === 'unsupported') { ctx.fail('read', 'version-unavailable'); return null }
  ctx.patch({ draftResources: [{ ref: { fileId, versionId, purpose: 'conversation-message' },
    fileName: result.value.file.name, versionNumber: version.versionNumber }],
  draftQuoteRevision: ctx.state.draftQuoteRevision + 1 })
  return { fileName: result.value.file.name, versionNumber: version.versionNumber }
}

/** Keep one cited file version and excerpt in the unsent composer draft. */
export async function quoteIntoDraft(ctx: Access, fileId: string, versionId: string, excerpt: string, stage?: (item: LibraryDraftResource) => void): Promise<boolean> {
  const metadata = await ctx.remote.libraryFileGet({ fileId })
  if (!metadata.ok) { ctx.fail('read', metadata.error.code); return false }
  const version = metadata.value.versions.find(item => item.versionId === versionId)
  if (version === undefined) { ctx.fail('read', 'version-unavailable'); return false }
  const ref: AthenaResourceRef = { fileId, versionId, purpose: 'conversation-message', excerpt }
  const item: LibraryDraftResource = { ref, fileName: metadata.value.file.name, versionNumber: version.versionNumber }
  ctx.stageCitation(item, stage)
  return true
}

/** stageCitation */
export function stageCitation(ctx: Access, item: LibraryDraftResource, stage?: (item: LibraryDraftResource) => void): void {
  if (stage) stage(item)
  ctx.patch({
    ...stage ? {} : { draftResources: [...ctx.state.draftResources.filter(existing => existing.ref.fileId !== item.ref.fileId), item] },
    draftQuoteRevision: ctx.state.draftQuoteRevision + 1,
  })
}

/** Quote one Office/PDF excerpt while pinning it to its immutable extraction blocks. */
export async function quoteDocumentIntoDraft(ctx: Access,
  fileId: string,
  versionId: string,
  extractionId: string,
  excerpt: string,
  blockIds: readonly string[],
  location?: AthenaDocumentLocation,
  stage?: (item: LibraryDraftResource) => void,
): Promise<boolean> {
  const metadata = await ctx.remote.libraryFileGet({ fileId })
  if (!metadata.ok) { ctx.fail('read', metadata.error.code); return false }
  const version = metadata.value.versions.find(item => item.versionId === versionId)
  if (version === undefined) { ctx.fail('read', 'version-unavailable'); return false }
  let excerptSha256: string | undefined
  try {
    const digest = await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(excerpt))
    excerptSha256 = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('')
  } catch {
    // The citation remains pinned to the immutable extraction blocks.
  }
  const ref: AthenaResourceRef = { fileId, versionId, purpose: 'conversation-message', excerpt,
    sourceExtractionId: extractionId, blockIds, ...(location === undefined ? {} : { location }),
    ...(excerptSha256 === undefined ? {} : { excerptSha256 }) }
  ctx.stageCitation({ ref, fileName: metadata.value.file.name, versionNumber: version.versionNumber }, stage)
  return true
}
