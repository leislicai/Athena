import { TaskDrawer } from '../task-drawer/drawer.tsx'
import { ResourceReader } from '../conversation/resource-reader.tsx'
import { type LibraryDraftResource } from '../state/library.ts'
import { type AthenaRootProps } from './root-types.tsx'
import type { useWorkspaceNavigation } from './use-workspace-navigation.tsx'
import type { useWorkspaceActions } from './use-workspace-actions.tsx'
import type { useLibraryNavigation } from './use-library-navigation.tsx'
import type { useSplitView } from './use-split-view.tsx'

type Inputs = Pick<AthenaRootProps, 't' | 'work' | 'library' | 'assistants'>
  & Pick<ReturnType<typeof useWorkspaceNavigation>, 'mode' | 'workState' | 'assistantState' | 'artifactContinuation' | 'modalDetails' | 'closeDetails' | 'libraryState' | 'readingDocument' | 'selectedReadVersion' | 'readerFile' | 'readerVersionId' | 'readingAlongside' | 'other' | 'view' | 'setView' | 'setSideBySide'>
  & Pick<ReturnType<typeof useWorkspaceActions>, 'loadExecutionAssistant' | 'locateMessage' | 'reloadContext' | 'openTask'>
  & Pick<ReturnType<typeof useLibraryNavigation>, 'startTaskDraft'>
  & Pick<ReturnType<typeof useSplitView>, 'parallel' | 'split'>

/** workspace overlays. */
export function renderWorkspaceOverlays({
  mode, workState, t, work, library, assistantState, assistants, loadExecutionAssistant,
  artifactContinuation, modalDetails, closeDetails, locateMessage,
  startTaskDraft, reloadContext, openTask, libraryState, readingDocument, selectedReadVersion,
  readerFile, readerVersionId, readingAlongside, parallel, split, other, view, setView, setSideBySide
}: Inputs) {
  // The sidebar may be open while a document is being read from the workspace.
  const workspaceReader = mode === 'workspace' && libraryState.readerOrigin !== 'quick'
  return (
    <>
    {mode === 'workspace' && workState.drawerTaskId !== null ? (
      <TaskDrawer
        key={workState.drawerTaskId}
        t={t}
        state={workState}
        work={work}
        library={library}
        assistants={assistantState.assistants}
        assistantSelection={assistantState.taskSelections[workState.drawerTaskId] ?? null}
        executionAssistants={assistantState.executions}
        assistantProfiles={assistantState.options?.toolProfiles ?? []}
        assistantBusy={assistantState.busy}
        assistantError={assistantState.error}
        onSetAssistantSelection={(taskId, choice) => { void assistants.setTaskSelection(taskId, choice) }}
        onLoadExecutionAssistant={loadExecutionAssistant}
        onRetryAssistantSelection={(taskId) => { void assistants.loadTaskSelection(taskId) }}
        continueArtifact={artifactContinuation?.taskId === workState.drawerTaskId ? artifactContinuation : null}
        modal={modalDetails}
        onClose={closeDetails}
        onApprove={(plan) => { void work.approvePlan(plan) }}
        onRevise={(plan, steps, summary) => { void work.revisePlan(plan, steps, summary) }}
        onReadPlan={(taskId, version) => work.readPlan(taskId, version)}
        onConfirmResult={(taskId, executionId, accepted, note) => {
          void work.confirmResult(taskId, executionId, accepted, note)
        }}
        onCancel={(taskId) => { void work.cancelTask(taskId) }}
        onPause={(taskId) => { void work.pauseTask(taskId) }}
        onResume={(taskId) => { void work.resumeTask(taskId) }}
        onAddRequirement={(taskId, text) => work.addRequirement(taskId, text)}
        onLocate={locateMessage}
        onStartDraft={startTaskDraft}
        onReloadContext={reloadContext}
        onSetMemorySelection={(mode, memoryIds, excludedMemoryIds) => {
          void work.setMemorySelection(mode, memoryIds, excludedMemoryIds)
        }}
        onSelectContextSnapshot={snapshotId => work.selectContextSnapshot(snapshotId)}
        onOpenTask={view === 'work' || view === 'goals' ? id => { void work.openTask(id, false) } : openTask}
      />
    ) : null}
    {libraryState.selectedFile !== null ? (
      <ResourceReader
        t={t}
        key={`${libraryState.selectedFile.fileId}:${libraryState.readVersionId ?? ''}`}
        identity={`${libraryState.selectedFile.fileId}:${libraryState.readVersionId ?? ''}`}
        fileName={libraryState.selectedFile.name}
        relatedWork={readerFile?.workTitle}
        previewOnly={readerFile?.supported===false}
        sourceNotice={readerFile?.sourceStatus==='missing' ? t('library.missing')
          : readerFile?.sourceChange==='changed' ? t('library.changed') : undefined}
        versionNumber={
          libraryState.versions.find(version => version.versionId === libraryState.readVersionId)?.versionNumber
            ?? libraryState.selectedFile.currentVersionNumber
        }
        displayPath={libraryState.selectedFile.displayPath}
        {...libraryState.selectedFile.sourcePath === undefined ? {} : { originPath: libraryState.selectedFile.sourcePath }}
        {...readerFile && readerVersionId && selectedReadVersion ? {
          loadPreview: (signal: AbortSignal) => library.readPreview(readerFile.fileId, readerVersionId, signal),
        } : {}}
        text={libraryState.readText}
        blocks={libraryState.readBlocks}
        extractionState={libraryState.readExtractionState}
        lineCount={libraryState.readLines}
        loading={libraryState.reading}
        readable={readingDocument
          ? libraryState.readBlocks.length > 0 && (libraryState.readExtractionState === 'ready' || libraryState.readExtractionState === 'partial')
          : selectedReadVersion?.readable === true}
        hasMore={readingDocument ? libraryState.readBlockCursor !== undefined : !libraryState.readEof}
        versionLabel={t('library.version')}
        locationLabel={t('library.location')}
        originLabel={t('library.origin')}
        loadingLabel={t('library.readerLoading')}
        extractingLabel={t('library.readerExtracting')}
        extractionErrorLabel={t('library.readerExtractionError')}
        unavailableLabel={t('library.readerUnavailable')}
        retryLabel={t('action.retry')}
        {...readerFile === null || readerVersionId === null ? {} : { onRetry: () => { void library.openFile(readerFile.fileId, readerVersionId, undefined, libraryState.readerOrigin) } }}
        linesLabel={t('library.readerLines')}
        continueLabel={t('library.readerContinue')}
        closeLabel={t('library.readerClose')}
        openSourceLabel={t('library.readerOpenSource')}
        downloadLabel={t('library.readerDownload')}
        revealLabel={t('library.readerRevealVersion')}
        quoteLabel={t('library.quoteSelection')}
        {...workspaceReader && view === 'library' && selectedReadVersion && readerFile?.supported && !readerFile.removedAt ? {
          onJoin:()=>{
            library.stageFiles([readerFile],selectedReadVersion)
            library.closeReader()
            setSideBySide(true)
          }
        } : {}}
        onClose={() => { readingAlongside.current = false; library.closeReader() }}
        onReadMore={() => { void (readingDocument ? library.readDocumentMore() : library.readMore()) }}
        {...workspaceReader ? { onQuote: (excerpt, citation) => {
          const fileId = libraryState.selectedFile?.fileId
          const versionId = libraryState.readVersionId
          if (fileId === undefined || versionId === null) return
          const inOther = readingAlongside.current && parallel && split
          const stage = inOther ? (item: LibraryDraftResource) => {
            other.setFiles([...other.files.filter(file => file.ref.fileId !== fileId), item])
          } : undefined
          const quote = libraryState.readExtractionId !== null && citation !== undefined && citation.blockIds.length > 0
            ? library.quoteDocumentIntoDraft(
              fileId, versionId, libraryState.readExtractionId, excerpt, citation.blockIds, citation.location, stage,
            )
            : library.quoteIntoDraft(fileId, versionId, excerpt, stage)
          void quote.then((quoted) => {
            if (!quoted) return
            readingAlongside.current = false
            library.closeReader()
            if (inOther) return
            work.closeDrawer()
            if (view === 'library') setSideBySide(true)
            else if (view !== 'conversation' && !split) setView('conversation')
          })
        } } : {}}
        {...readerFile === null || readerVersionId === null ? {} : { onOpenSource: () => {
          void library.versionAction(readerFile.fileId, readerVersionId, 'open')
        }, onDownload: () => {
          void library.downloadVersion(readerFile.fileId, readerVersionId, readerFile.name)
        }, onRevealVersion: () => {
          void library.versionAction(readerFile.fileId, readerVersionId, 'reveal')
        } }}
      />
    ) : null}
    </>
  )
}
