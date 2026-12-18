import { isLibraryVersionSelectable, type LibraryState } from '../state/library.ts'
import type { ResourcePickerFileView } from './resource-picker.tsx'

/** Use the current pointer even when it has been restored to an older content hash. */
export function pickerFilesFor(state: LibraryState): ResourcePickerFileView[] {
  return state.files.map(file => {
    const versions = state.versionsByFileId[file.fileId]
    return {
      fileId: file.fileId, fileName: file.name, displayPath: file.displayPath,
      currentVersionId: file.currentVersionId,
      ...(file.sourcePath === undefined ? {} : { originPath: file.sourcePath }),
      versions: versions === undefined
        ? [{ versionId: file.currentVersionId, versionNumber: file.currentVersionNumber,
          readable: file.kind === 'text' || file.supported === true }]
        : versions.map(version => ({
          versionId: version.versionId, versionNumber: version.versionNumber,
          readable: isLibraryVersionSelectable(file, version),
          ...(version.extractionId === undefined ? {} : { sourceExtractionId: version.extractionId }),
        })),
    }
  })
}
