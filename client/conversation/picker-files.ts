import { isLibraryVersionSelectable, type LibraryState } from '../state/library.ts'
import type { AthenaKey } from '../locales.ts'
import type { ResourcePickerFileView, ResourcePickerScope } from './resource-picker.tsx'

/** Use the current pointer even when it has been restored to an older content hash. */
export function pickerFilesFor(state: LibraryState): ResourcePickerFileView[] {
  return state.files.map(file => {
    const versions = state.versionsByFileId[file.fileId]
    return {
      fileId: file.fileId, fileName: file.name, displayPath: file.displayPath,
      currentVersionId: file.currentVersionId,
      ...(file.lastUsedAt === undefined ? {} : { lastUsedAt: file.lastUsedAt }),
      ...(file.sourcePath === undefined ? {} : { originPath: file.sourcePath }),
      versions: versions === undefined
        ? [{ versionId: file.currentVersionId, versionNumber: file.currentVersionNumber,
          updatedAt: file.updatedAt, ...(file.bytes === undefined ? {} : { bytes: file.bytes }),
          readable: file.kind === 'text' || file.supported === true }]
        : versions.map(version => ({
          versionId: version.versionId, versionNumber: version.versionNumber,
          bytes: version.bytes, updatedAt: version.versionId === file.currentVersionId ? file.updatedAt : version.createdAt,
          readable: isLibraryVersionSelectable(file, version),
          ...(version.extractionId === undefined ? {} : { sourceExtractionId: version.extractionId }),
        })),
    }
  })
}

/** The picker has the same vocabulary in chat, work, and goal dialogs. */
export function pickerLabels(t: (key: AthenaKey) => string, scope: ResourcePickerScope, query: string,
  state?: Pick<LibraryState, 'roots' | 'selectedRootId' | 'relativePath'>) {
  const root = state?.roots.find(item => item.rootId === state.selectedRootId) ?? state?.roots[0]
  const managed = scope === 'all' || (scope === 'folders' && root?.kind === 'managed' &&
    state?.relativePath.split('/')[0] !== '03_工作文件')
  const canImport = typeof window !== 'undefined' && window.__DSH_FILE_PICKER__ !== undefined
  const related = scope === 'work' || scope === 'goal'
  return {
    libraryLabel: t('library.title'), closeLabel: t('library.pickerClose'), dismissLabel: t('reply.close'), confirmLabel: t('library.pickerConfirm'),
    searchLabel: t(scope === 'folders' ? 'library.searchFolder' : scope === 'recent' ? 'library.recentSearch' : 'library.pickerSearch'),
    emptyLabel: t(related ? 'library.emptyRelations' : query.trim() ? 'library.noMatches' : !managed
      ? 'library.emptyFiles' : canImport ? 'library.managedDesktop' : 'library.managedWeb'),
    parentLabel: t('library.parent'), loadingLabel: t('library.loading'),
    previewOnlyLabel: t('library.previewOnly'), saveNotice: t('library.pickerSaveNotice'),
    sourceErrorLabel: t('library.pickerSourceError'), versionLabel: t('library.pickerVersion'),
    locationLabel: t('library.location'), originLabel: t('library.origin'),
    previewLabel: t('library.pickerPreview'), removeLabel: t('library.pickerRemove'),
    selectedLabel: t('library.pickerSelected'), loadMoreLabel: t('library.loadMore'),
  }
}
