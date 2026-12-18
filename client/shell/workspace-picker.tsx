import { ResourcePicker } from '../conversation/resource-picker.tsx'
import { folderSourcesOf } from '../state/library.ts'
import { type AthenaRootProps } from './root-types.tsx'
import type { useWorkspaceNavigation } from './use-workspace-navigation.tsx'
import type { useQuickDrafts } from './use-quick-drafts.tsx'
import type { useMaterialPicker } from './use-material-picker.tsx'

type Inputs = Pick<AthenaRootProps, 't' | 'library'>
  & Pick<ReturnType<typeof useWorkspaceNavigation>, 'libraryState'>
  & Pick<ReturnType<typeof useQuickDrafts>, 'quickPickerOpen' | 'pickerGoalId' | 'quickPickerInputsTaskId' | 'quickPickerScope' | 'quickPickerSelection' | 'setQuickPickerScope' | 'setQuickPickerSelection' | 'setQuickPickerOpen'>
  & Pick<ReturnType<typeof useMaterialPicker>, 'quickPickerFiles' | 'confirmQuickPicker'>

/** workspace picker. */
export function renderWorkspacePicker({
  quickPickerOpen, t, pickerGoalId, quickPickerInputsTaskId, quickPickerScope, libraryState, quickPickerFiles,
  quickPickerSelection, setQuickPickerScope, library, setQuickPickerSelection, setQuickPickerOpen,
  confirmQuickPicker
}: Inputs) {
  return (
    <ResourcePicker
      open={quickPickerOpen}
      libraryLabel={t('library.title')}
      title={t(pickerGoalId !== null ? 'library.toGoal' : quickPickerInputsTaskId === null ? 'library.toWork' : 'quick.supplement')}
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
      scope={quickPickerScope}
      roots={libraryState.roots.map(root => ({ rootId: root.rootId, name: root.displayName, displayPath: root.displayPath }))}
      {...libraryState.selectedRootId === null ? {} : { selectedRootId: libraryState.selectedRootId }}
      relativePath={libraryState.relativePath}
      directories={quickPickerScope === 'folders' ? libraryState.entries.filter(entry => entry.kind === 'directory').map(entry => ({ name: entry.name, relativePath: entry.relativePath })) : []}
      sourceFiles={quickPickerScope === 'folders' ? folderSourcesOf(libraryState) : []}
      relations={[]}
      searchEnabled
      hasMore={quickPickerScope === 'folders' ? libraryState.entryCursor !== undefined || libraryState.fileCursor !== undefined : libraryState.fileCursor !== undefined}
      loading={libraryState.loading}
      query={libraryState.query}
      files={quickPickerFiles}
      selection={quickPickerSelection}
      onScopeChange={(scope) => {
        if (scope !== 'all' && scope !== 'folders' && scope !== 'recent') return
        setQuickPickerScope(scope)
        if (scope === 'all') void library.loadAll()
        else if (scope === 'recent') void library.loadRecent()
        else void library.openFolders()
      }}
      onRootChange={(rootId) => { void library.selectRoot(rootId) }}
      onRelationChange={() => undefined}
      onOpenDirectory={(relativePath) => {
        if (libraryState.selectedRootId !== null) void library.loadLocation(libraryState.selectedRootId, relativePath)
      }}
      onParentDirectory={() => {
        const parts = libraryState.relativePath.split('/').filter(Boolean)
        parts.pop()
        if (libraryState.selectedRootId !== null) void library.loadLocation(libraryState.selectedRootId, parts.join('/'))
      }}
      onQueryChange={query => library.setQuery(query)}
      onToggle={(fileId, versionId, selected) => {
        if (!selected) { setQuickPickerSelection(previous => previous.filter(item => item.fileId !== fileId)); return }
        const file = quickPickerFiles.find(item => item.fileId === fileId)
        const version = file?.versions.find(item => item.versionId === versionId)
        if (file === undefined || version === undefined) return
        setQuickPickerSelection(previous => [
          ...previous.filter(item => item.fileId !== fileId),
          { fileId, versionId, fileName: file.fileName, versionNumber: version.versionNumber },
        ])
      }}
      onVersionChange={(fileId, versionId) => {
        const file = quickPickerFiles.find(item => item.fileId === fileId)
        const version = file?.versions.find(item => item.versionId === versionId)
        if (file === undefined || version === undefined) return
        setQuickPickerSelection(previous => [
          ...previous.filter(item => item.fileId !== fileId),
          { fileId, versionId, fileName: file.fileName, versionNumber: version.versionNumber },
        ])
      }}
      onRequestVersions={(fileId) => { void library.loadFileVersions(fileId) }}
      onPreview={(fileId, versionId, extractionId) => { void library.openFile(fileId, versionId, extractionId) }}
      onClose={() => setQuickPickerOpen(false)}
      onRegisterSources={sources => library.registerPickedSources(sources)}
      onConfirm={confirmQuickPicker}
      onLoadMore={() => { void library.loadMore() }}
    />
  )
}
