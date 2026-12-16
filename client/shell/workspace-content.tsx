import { ActivityPage } from '../activity/page.tsx'
import { TodayPage } from '../today/page.tsx'
import { WorkListPage } from '../work-list/page.tsx'
import { GoalsPage } from '../goals/page.tsx'
import { LibraryPage } from '../library/page.tsx'
import { MemoryPage } from '../memory/page.tsx'
import { SettingsPage } from '../settings/page.tsx'
import { pickDirectory, pickLibraryFolder } from './directory-picker.ts'
import css from './shell.module.css'
import { type AthenaRootProps } from './root-types.tsx'
import type { useWorkspaceNavigation } from './use-workspace-navigation.tsx'
import type { useWorkspaceActions } from './use-workspace-actions.tsx'
import type { useMaterialPicker } from './use-material-picker.tsx'
import type { useLibraryNavigation } from './use-library-navigation.tsx'
import type { useSplitView } from './use-split-view.tsx'
import type { useWorkspacePanes } from './use-workspace-panes.tsx'

type Inputs = Pick<AthenaRootProps, 'renderSlot' | 't' | 'work' | 'library' | 'goals' | 'conversation' | 'modelConnections' | 'assistants' | 'memory'>
  & Pick<ReturnType<typeof useWorkspaceNavigation>, 'view' | 'workState' | 'setView' | 'goalState' | 'directoryPickerError' | 'libraryMode' | 'libraryState' | 'libraryLinkedFiles' | 'libraryRelationId' | 'libraryLinksCursor' | 'setDirectoryPickerError' | 'settingsTarget' | 'assistantState'>
  & Pick<ReturnType<typeof useWorkspaceActions>, 'openTask'>
  & Pick<ReturnType<typeof useMaterialPicker>, 'chooseGoalMaterials'>
  & Pick<ReturnType<typeof useLibraryNavigation>, 'startTaskDraft' | 'changeLibraryMode' | 'selectLibraryRelation' | 'startNewWorkFromArtifact' | 'activateLibraryMode' | 'loadLibraryLinks' | 'showMemory'>
  & Pick<ReturnType<typeof useSplitView>, 'activityTasks'>
  & Pick<ReturnType<typeof useWorkspacePanes>, 'chat'>

/** workspace content. */
export function renderWorkspaceContent({
  view, renderSlot, t, workState, openTask, work, chat, setView, activityTasks, goalState, library,
  chooseGoalMaterials, goals, startTaskDraft, directoryPickerError, libraryMode, libraryState,
  libraryLinkedFiles, libraryRelationId, libraryLinksCursor, changeLibraryMode,
  selectLibraryRelation, startNewWorkFromArtifact, setDirectoryPickerError, activateLibraryMode,
  loadLibraryLinks, showMemory, settingsTarget, conversation, modelConnections, assistants,
  assistantState, memory
}: Inputs) {
  const openGoalTask = (taskId: string) => openTask(taskId, true, 'goals')
  return (
    <div className={css.view} data-view={view}>
      {view === 'schedules' ? (
        <div className={css.scheduledTasks}>
          {renderSlot('schedule.manager', {}, { fallback: <p className={css.placeholder}>{t('nav.schedulesLoading')}</p> })}
        </div>
      ) : view === 'today' ? (
        <TodayPage
          t={t}
          groups={workState.today}
          error={workState.error === 'load'}
          onOpen={openTask}
          onRetry={() => { void work.refresh() }}
        />
      ) : view === 'conversation' ? (
        chat
      ) : view === 'workList' ? (
        <WorkListPage
          t={t}
          scope={workState.taskListScope}
          tasks={workState.taskList ?? []}
          loading={workState.taskListLoading}
          error={workState.error === 'load' && workState.taskList === null}
          {...workState.taskListCursor === undefined ? {} : { nextCursor: workState.taskListCursor }}
          onScopeChange={(scope) => { void work.loadTaskList(scope) }}
          onOpen={openTask}
          onSetPinned={(taskId, pinned) => { void work.setPinned(taskId, pinned) }}
          onLoadMore={() => { void work.loadTaskList(workState.taskListScope, true) }}
        />
      ) : view === 'activity' ? (
        <ActivityPage
          onSchedules={() => setView('schedules')}
          t={t}
          items={workState.activities ?? []}
          tasks={activityTasks}
          loading={workState.activityLoading}
          error={workState.error === 'load' && workState.activities === null}
          {...workState.activityBeforeSeq === undefined ? {} : { nextBeforeSeq: workState.activityBeforeSeq }}
          onOpenTask={openTask}
          onLoadOlder={() => { void work.loadActivity(true) }}
        />
      ) : view === 'goals' ? (
        <GoalsPage
          t={t}
          goals={goalState.goals}
          selectedGoalId={goalState.selectedGoalId}
          linkedTasks={goalState.linkedTasks}
          acceptedFiles={goalState.overview?.acceptedFiles ?? []}
          overview={goalState.overview}
          {...goalState.linkedTaskCursor === undefined ? {} : { linkedTaskCursor: goalState.linkedTaskCursor }}
          taskChoices={goalState.taskChoices}
          {...goalState.taskChoicesCursor === undefined ? {} : { taskChoicesCursor: goalState.taskChoicesCursor }}
          suggestions={goalState.suggestions}
          generations={goalState.generations}
          analysis={goalState.analysis}
          materials={goalState.materials}
          onOpenMaterial={(fileId, versionId) => { void library.openFile(fileId, versionId) }}
          {...goalState.overview ? { onChooseMaterials: chooseGoalMaterials, onRemoveMaterial: (linkId: string) => {
            if (!goalState.selectedGoalId || !goalState.overview) return
            const files = goalState.materials.filter(item => item.linkId !== linkId).map(({ fileId, versionId }) => ({ fileId, versionId }))
            void goals.saveMaterials({ goalId: goalState.selectedGoalId, expectedSelection: goalState.overview.selection, files })
          } } : {}}
          loading={goalState.loading}
          busy={goalState.busy}
          error={goalState.error}
          onSelectGoal={(goalId) => { void goals.selectGoal(goalId) }}
          onCreateGoal={(request) => { void goals.createGoal(request) }}
          onUpdateGoal={(request) => { void goals.updateGoal(request) }}
          onLinkTask={(request) => { void goals.linkTask(request) }}
          onLoadMoreLinkedTasks={() => { void goals.loadMoreLinkedTasks() }}
          onLoadMoreTaskChoices={() => { void goals.loadTaskChoices(true) }}
          onSuggest={(goalId) => { void goals.suggest(goalId) }}
          onAccept={(request) => { void goals.accept(request).then((taskId) => { if (taskId !== null) openGoalTask(taskId) }) }}
          onConfirmAchieved={(request) => { void goals.confirmAchieved(request) }}
          onOpenTask={openGoalTask}
          onStartDraft={startTaskDraft}
          onRetry={() => { void goals.refresh() }}
        />
      ) : view === 'library' ? (
        <LibraryPage
          labels={{
            title: t('library.title'), subtitle: t('library.subtitle'), search: t('library.search'),
            folders: t('library.folders'), recent: t('library.recent'), work: t('library.work'), goals: t('library.goals'),
            managed: t('library.managed'), external: t('library.external'),
            attachFolder: t('library.attachFolder'), importFile: t('library.importFile'), refresh: t('library.refresh'),
            emptyRoots: t('library.emptyRoots'), emptyFiles: t('library.emptyFiles'), emptyRelations: t('library.emptyRelations'),
            parent: t('library.parent'), folder: t('library.folder'), textFile: t('library.textFile'),
            imageFile: t('library.imageFile'), officeFile: t('library.officeFile'),
            unsupported: t('library.unsupported'), version: t('library.version'), loadMore: t('library.loadMore'),
            loading: t('library.loading'), error: t(directoryPickerError ? 'library.error.pickFolder' : 'library.error'), online: t('library.online'), missing: t('library.missing'),
            origin: t('library.origin'), location: t('library.location'), detach: t('library.detach'),
            processArtifact: t('work.artifacts.process'), deliverable: t('work.artifacts.deliverable'),
            versionHistory: t('work.artifacts.versions'), relatedWork: t('work.artifacts.viewProcess'),
            artifactSource: t('work.artifacts.relatedItem'), artifactInputs: t('work.artifacts.inputs'),
            artifactFormat: t('work.artifacts.format'), otherFormatLabel: t('work.artifacts.otherFormat'), artifactCreated: t('work.artifacts.created'),
            artifactsTitle: t('work.artifacts.title'), original: t('library.original'),
            artifactOpen: t('work.drawer.view'),
            newWork: t('work.artifacts.newWork'),
          }}
          mode={libraryMode}
          roots={libraryState.roots.map(root => ({ rootId: root.rootId, kind: root.kind,
            name: root.displayName, displayPath: root.displayPath, status: root.status }))}
          {...libraryState.selectedRootId === null ? {} : { selectedRootId: libraryState.selectedRootId }}
          relativePath={libraryState.relativePath}
          entries={libraryMode === 'folders' ? libraryState.entries.map(entry => ({ name: entry.name, kind: entry.kind, relativePath: entry.relativePath })) : []}
          files={libraryMode === 'folders' || libraryMode === 'recent' ? libraryState.files.map(file => ({
            fileId: file.fileId, name: file.name, kind: file.kind, sourceKind: file.sourceKind,
            displayPath: file.displayPath, ...(file.sourcePath === undefined ? {} : { sourcePath: file.sourcePath }),
            currentVersionNumber: file.currentVersionNumber, sourceStatus: file.sourceStatus,
          })) : []}
          linkedFiles={libraryLinkedFiles.map(link => ({
            linkId: link.linkId, fileId: link.fileId, fileName: link.fileName,
            versionId: link.versionId, versionNumber: link.versionNumber, purpose: link.purpose,
            ...(link.excerpt === undefined ? {} : { excerpt: link.excerpt }),
            ...(link.sourceExtractionId === undefined ? {} : { sourceExtractionId: link.sourceExtractionId }),
          }))}
          relatedArtifacts={workState.relationArtifacts}
          artifactVersionsById={workState.artifactVersionsById}
          relatedArtifactsLoading={workState.relationArtifactsLoading}
          relations={libraryMode === 'work'
            ? (workState.taskList ?? []).map(task => ({ id: task.taskId, title: task.title }))
            : libraryMode === 'goal' ? (goalState.goals ?? []).map(goal => ({ id: goal.goalId, title: goal.title })) : []}
          {...libraryRelationId === undefined ? {} : { selectedRelationId: libraryRelationId }}
          query={libraryState.query}
          loading={libraryState.loading}
          hasMore={libraryMode === 'folders'
            ? libraryState.entryCursor !== undefined || libraryState.fileCursor !== undefined
            : libraryMode === 'recent' ? libraryState.fileCursor !== undefined
              : libraryMode === 'work' || libraryMode === 'goal'
                ? libraryLinksCursor !== undefined || (libraryMode === 'goal' && goalState.linkedTaskCursor !== undefined)
                : false}
          error={libraryState.error !== null || directoryPickerError}
          canAttachFolder={typeof window !== 'undefined' && window.__DSH_DIRECTORY_PICKER__ !== undefined}
          canImportFile={typeof window !== 'undefined' && window.__DSH_FILE_PICKER__ !== undefined}
          onModeChange={changeLibraryMode}
          onSelectRoot={(rootId) => { void library.selectRoot(rootId) }}
          onDetachRoot={(rootId) => { void library.detachRoot(rootId) }}
          onOpenDirectory={(relativePath) => {
            if (libraryState.selectedRootId !== null) void library.loadLocation(libraryState.selectedRootId, relativePath)
          }}
          onRegisterFile={(relativePath) => { void library.registerFile(relativePath) }}
          onSelectRelation={selectLibraryRelation}
          onOpenLinkedFile={(fileId, versionId, extractionId) => { void library.openFile(fileId, versionId, extractionId) }}
          onOpenFile={(fileId) => { void library.openFile(fileId) }}
          onLoadArtifactVersions={(artifactId) => { void work.loadArtifactVersions(artifactId) }}
          onOpenRelatedWork={taskId => openTask(taskId)}
          onOpenArtifactInputs={(taskId, _executionId, snapshotId) => {
            void work.openTask(taskId).then(() => work.selectContextSnapshot(snapshotId))
          }}
          onStartNewWorkFromArtifact={startNewWorkFromArtifact}
          onQueryChange={query => library.setQuery(query)}
          onPickRoot={() => {
            setDirectoryPickerError(false)
            void pickLibraryFolder().then(async (path) => {
              if (path !== null && await library.attachRoot(path)) activateLibraryMode('folders')
            }).catch(() => setDirectoryPickerError(true))
          }}
          onPickFile={() => {
            const picker = window.__DSH_FILE_PICKER__
            if (picker === undefined) return
            void picker.pick().then((path) => { if (path !== null) void library.importFile(path) })
          }}
          onRefresh={() => { void library.refresh() }}
          onLoadMore={() => {
            if (libraryRelationId !== undefined && (libraryMode === 'work' || libraryMode === 'goal')) {
              if (libraryLinksCursor !== undefined) void loadLibraryLinks(libraryMode === 'work' ? 'task' : 'goal', libraryRelationId, libraryLinksCursor)
              if (libraryMode === 'goal' && goalState.linkedTaskCursor !== undefined) void goals.loadMoreLinkedTasks()
            } else void library.loadMore()
          }}
        />
      ) : view === 'settings' ? (
        <SettingsPage onMemory={showMemory} key={settingsTarget.request} t={t} conversation={conversation} modelConnections={modelConnections}
          initialSection={settingsTarget.section} selectedProvider={settingsTarget.provider}
          assistantStore={assistants} assistantState={assistantState}
          libraryStore={library} libraryState={libraryState} pickDirectory={pickDirectory} />
      ) : view === 'memory' ? (
        <MemoryPage t={t} store={memory} onOpenTask={openTask} />
      ) : null}
    </div>
  )
}
