import type { LibraryStore } from '../../../service/library/store.ts'
import type { AthenaLibraryPreviewValue } from '../../../contracts/types.ts'
import type { OfficeSourceKey, OfficeToPdf } from '@athena/platform/office-types'

/** A file/version pair is the only accepted locator. Converted data never replaces the original. */
export async function readLibraryPreview(library: LibraryStore, office: Pick<OfficeToPdf, 'convert'> | undefined,
  { fileId, versionId }: { fileId: string; versionId: string }, signal: AbortSignal): Promise<AthenaLibraryPreviewValue> {
  signal.throwIfAborted()
  const source = library.previewSource(fileId, versionId)
  const extension = source.extension
  if (extension === 'doc' || extension === 'docx' || extension === 'ppt' || extension === 'pptx') {
    if (!office) throw new Error('athena-library: office conversion unavailable')
    const key = JSON.stringify(['athena-library', fileId, versionId]) as OfficeSourceKey
    const result = await office.convert({ priority: 'foreground', extension, source: { ...source, key } }, signal)
    return { fileId, versionId, data: result.pdf, missingFonts: result.missingFonts }
  }
  const { bytes } = await source.read(signal, source.bytes)
  return { fileId, versionId, data: bytes, missingFonts: [] }
}
