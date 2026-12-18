import type { AthenaResourceRef } from '@athena/contracts'
import { ResourcePicker } from '../conversation/resource-picker.tsx'
import { folderSourcesOf } from '../state/library.ts'
import { type TaskDrawerProps } from './drawer-types.tsx'
import type { useDrawerState } from './use-drawer-state.tsx'
import type { useDrawerInputs } from './use-drawer-inputs.tsx'

type Inputs = Pick<TaskDrawerProps, 't' | 'library'>
  & Pick<ReturnType<typeof useDrawerState>, 'libraryState' | 'detail'>
  & Pick<ReturnType<typeof useDrawerInputs>, 'pickerOpen' | 'pickerScope' | 'pickerFiles' | 'pickerSelection' | 'setPickerScope' | 'setPickerSelection' | 'setPickerOpen'>

/** drawer picker. */
export function renderDrawerPicker({
  pickerOpen, t, pickerScope, libraryState, pickerFiles, pickerSelection, setPickerScope, library,
  setPickerSelection, setPickerOpen, detail
}: Inputs) {
  return (
    <ResourcePicker
      open={pickerOpen}
      libraryLabel={t('library.title')}
      title={t('library.toWork')}
      closeLabel={t('library.pickerClose')}
      confirmLabel={t('library.pickerConfirm')}
      searchLabel={t('library.pickerSearch')}
      emptyLabel={t('library.pickerEmpty')}
      previewOnlyLabel={t('library.previewOnly')}
      saveNotice={t('library.attachHint')} sourceErrorLabel={t('library.pickerSourceError')}
      versionLabel={t('library.version')}
      locationLabel={t('library.location')}
      originLabel={t('library.origin')}
      previewLabel={t('library.pickerPreview')}
      removeLabel={t('library.pickerRemove')}
      selectedLabel={t('library.pickerSelected')}
      loadMoreLabel={t('library.loadMore')}
      scopes={[{ id: 'all', label: t('library.all') }, { id: 'folders', label: t('library.folders') }, { id: 'recent', label: t('library.recent') }]}
      scope={pickerScope}
      roots={libraryState.roots.map(root => ({ rootId: root.rootId, name: root.displayName, displayPath: root.displayPath }))}
      {...libraryState.selectedRootId === null ? {} : { selectedRootId: libraryState.selectedRootId }}
      relativePath={libraryState.relativePath}
      directories={libraryState.entries.filter(entry => entry.kind === 'directory').map(entry => ({ name: entry.name, relativePath: entry.relativePath }))}
      sourceFiles={pickerScope === 'folders' ? folderSourcesOf(libraryState) : []}
      relations={[]}
      searchEnabled={pickerScope === 'all' || pickerScope === 'folders' || pickerScope === 'recent'}
      hasMore={pickerScope === 'folders'
        ? libraryState.entryCursor !== undefined || libraryState.fileCursor !== undefined
        : libraryState.fileCursor !== undefined}
      loading={libraryState.loading}
      query={libraryState.query}
      files={pickerFiles}
      selection={pickerSelection}
      onScopeChange={(scope) => {
        setPickerScope(scope)
        if (scope === 'all') void library.loadAll()
        else if (scope === 'recent') void library.loadRecent()
        else if (scope === 'folders') void library.openFolders()
      }}
      onRootChange={(rootId) => { void library.selectRoot(rootId) }}
      onRelationChange={() => undefined}
      onOpenDirectory={(path) => {
        if (libraryState.selectedRootId !== null) void library.loadLocation(libraryState.selectedRootId, path)
      }}
      onParentDirectory={() => {
        const parts = libraryState.relativePath.split('/').filter(Boolean); parts.pop()
        if (libraryState.selectedRootId !== null) void library.loadLocation(libraryState.selectedRootId, parts.join('/'))
      }}
      onQueryChange={query => library.setQuery(query)}
      onToggle={(fileId, versionId, selected) => {
        if (!selected) { setPickerSelection(current => current.filter(item => item.fileId !== fileId)); return }
        const file = pickerFiles.find(item => item.fileId === fileId)
        const version = file?.versions.find(item => item.versionId === versionId)
        if (file !== undefined && version?.readable) {
          setPickerSelection(current => [...current.filter(item => item.fileId !== fileId),
            { fileId, versionId, fileName: file.fileName, versionNumber: version.versionNumber,
              ...(version.sourceExtractionId === undefined ? {} : { sourceExtractionId: version.sourceExtractionId }),
              ...(version.blockIds === undefined ? {} : { blockIds: version.blockIds }),
              ...(version.excerpt === undefined ? {} : { excerpt: version.excerpt }),
              ...(version.excerptSha256 === undefined ? {} : { excerptSha256: version.excerptSha256 }),
              ...(version.location === undefined ? {} : { location: version.location }) }])
        }
      }}
      onVersionChange={(fileId, versionId) => {
        const file = pickerFiles.find(item => item.fileId === fileId)
        const version = file?.versions.find(item => item.versionId === versionId)
        if (file !== undefined && version?.readable) {
          setPickerSelection(current => [...current.filter(item => item.fileId !== fileId),
            { fileId, versionId, fileName: file.fileName, versionNumber: version.versionNumber,
              ...(version.sourceExtractionId === undefined ? {} : { sourceExtractionId: version.sourceExtractionId }),
              ...(version.blockIds === undefined ? {} : { blockIds: version.blockIds }),
              ...(version.excerpt === undefined ? {} : { excerpt: version.excerpt }),
              ...(version.excerptSha256 === undefined ? {} : { excerptSha256: version.excerptSha256 }),
              ...(version.location === undefined ? {} : { location: version.location }) }])
        }
      }}
      onRequestVersions={(fileId) => { void library.loadFileVersions(fileId) }}
      onPreview={(fileId, versionId, extractionId) => { void library.openFile(fileId, versionId, extractionId) }}
      onClose={() => setPickerOpen(false)}
      onRegisterSources={sources => library.registerPickedSources(sources)}
      onConfirm={async (selection) => {
        const refs: AthenaResourceRef[] = selection.map((item) => {
          return { fileId: item.fileId, versionId: item.versionId, purpose: 'task-input',
            ...(item.excerpt === undefined ? {} : { excerpt: item.excerpt }),
            ...(item.sourceExtractionId === undefined ? {} : { sourceExtractionId: item.sourceExtractionId }),
            ...(item.blockIds === undefined ? {} : { blockIds: item.blockIds }),
            ...(item.location === undefined ? {} : { location: item.location }),
            ...(item.excerptSha256 === undefined ? {} : { excerptSha256: item.excerptSha256 }) }
        })
        if (detail !== null) {
          if (await library.setTaskInputs(detail.taskId, refs) !== null) setPickerOpen(false)
        }
      }}
      onLoadMore={() => { void library.loadMore() }}
    />
  )
}
