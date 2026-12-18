import { folderSourcesOf } from '../state/library.ts'
import { ResourcePicker } from './resource-picker.tsx'
import { type ConversationPageProps } from './page-types.tsx'
import type { useChatState } from './use-chat-state.tsx'
import type { useChatResources } from './use-chat-resources.tsx'

type Inputs = Pick<ConversationPageProps, 't' | 'library'>
  & Pick<ReturnType<typeof useChatState>, 'pickerOpen' | 'pickerScope' | 'libraryState' | 'pickerRelationId' | 'pickerSelection' | 'pickerLinksCursor' | 'openFile' | 'setPickerOpen'>
  & Pick<ReturnType<typeof useChatResources>, 'pickerRelations' | 'pickerFiles' | 'setPickerMode' | 'selectPickerRelation' | 'togglePickerFile' | 'changePickerVersion' | 'confirmPicker' | 'loadPickerMore'>

/** chat picker. */
export function renderChatPicker({
  pickerOpen, t, pickerScope, libraryState, pickerRelations, pickerRelationId, pickerFiles,
  pickerSelection, pickerLinksCursor, setPickerMode, library, selectPickerRelation,
  togglePickerFile, changePickerVersion, openFile, setPickerOpen, confirmPicker, loadPickerMore
}: Inputs) {
  return (
    <ResourcePicker
      open={pickerOpen}
      libraryLabel={t('library.title')}
      title={t('library.toChat')}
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
      scopes={[
        { id: 'all', label: t('library.all') }, { id: 'folders', label: t('library.folders') },
        { id: 'recent', label: t('library.recent') },
        { id: 'work', label: t('library.work') },
        { id: 'goal', label: t('library.goals') },
      ]}
      scope={pickerScope}
      roots={libraryState.roots.map(root => ({ rootId: root.rootId, name: root.displayName, displayPath: root.displayPath }))}
      {...libraryState.selectedRootId === null ? {} : { selectedRootId: libraryState.selectedRootId }}
      relativePath={libraryState.relativePath}
      directories={libraryState.entries.filter(entry => entry.kind === 'directory')
        .map(entry => ({ name: entry.name, relativePath: entry.relativePath }))}
      sourceFiles={pickerScope === 'folders' ? folderSourcesOf(libraryState) : []}
      relations={pickerRelations}
      {...pickerRelationId === undefined ? {} : { selectedRelationId: pickerRelationId }}
      searchEnabled={pickerScope === 'all' || pickerScope === 'folders' || pickerScope === 'recent'}
      query={libraryState.query}
      files={pickerFiles}
      selection={pickerSelection}
      loading={libraryState.loading}
      hasMore={pickerScope === 'folders'
        ? libraryState.entryCursor !== undefined || libraryState.fileCursor !== undefined
        : pickerScope === 'all' || pickerScope === 'recent' ? libraryState.fileCursor !== undefined
          : pickerLinksCursor !== undefined}
      onScopeChange={setPickerMode}
      onRootChange={(rootId) => { void library.selectRoot(rootId) }}
      onRelationChange={selectPickerRelation}
      onOpenDirectory={(relativePath) => {
        if (libraryState.selectedRootId !== null) void library.loadLocation(libraryState.selectedRootId, relativePath)
      }}
      onParentDirectory={() => {
        const segments = libraryState.relativePath.split('/').filter(Boolean)
        segments.pop()
        if (libraryState.selectedRootId !== null) void library.loadLocation(libraryState.selectedRootId, segments.join('/'))
      }}
      onQueryChange={query => library.setQuery(query)}
      onToggle={togglePickerFile}
      onVersionChange={changePickerVersion}
      onRequestVersions={(fileId) => { void library.loadFileVersions(fileId) }}
      onPreview={(fileId, versionId, extractionId) => { void openFile(fileId, versionId, extractionId) }}
      onClose={() => setPickerOpen(false)}
      onRegisterSources={sources => library.registerPickedSources(sources)}
      onConfirm={confirmPicker}
      onLoadMore={loadPickerMore}
    />
  )
}
