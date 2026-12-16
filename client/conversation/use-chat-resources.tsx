import { useMemo } from 'react'
import type { AthenaResourceLinkValue } from '@athena/contracts'
import { isLibraryVersionSelectable, type LibraryDraftResource } from '../state/library.ts'
import { type ResourcePickerFileView, type ResourcePickerScope, type ResourcePickerSelection } from './resource-picker.tsx'
import { type ConversationPageProps } from './page-types.tsx'
import type { useChatState } from './use-chat-state.tsx'

type Inputs = Pick<ConversationPageProps, 'library' | 'work' | 'goals'>
  & Pick<ReturnType<typeof useChatState>, 'pickerScope' | 'workState' | 'goalState' | 'libraryState' | 'pickerLinks' | 'setPickerScope' | 'setPickerRelationId' | 'setPickerLinks' | 'setPickerLinksCursor' | 'setPickerSelection' | 'draftFiles' | 'setPickerOpen' | 'setDraftFiles' | 'pickerRelationId' | 'pickerLinksCursor'>

/** use chat resources. */
export function useChatResources({
  pickerScope, workState, goalState, libraryState, pickerLinks, setPickerScope, setPickerRelationId,
  setPickerLinks, setPickerLinksCursor, setPickerSelection, draftFiles, library, setPickerOpen,
  work, goals, setDraftFiles, pickerRelationId, pickerLinksCursor
}: Inputs) {
  const pickerRelations = pickerScope === 'work'
    ? (workState.taskList ?? []).map(task => ({ id: task.taskId, title: task.title }))
    : pickerScope === 'goal' ? (goalState.goals ?? []).map(goal => ({ id: goal.goalId, title: goal.title })) : []

  const pickerFiles = useMemo<readonly ResourcePickerFileView[]>(() => {
    if (pickerScope === 'folders' || pickerScope === 'recent') {
      return libraryState.files.map((file) => {
        const versions = libraryState.versionsByFileId[file.fileId]
        return {
          fileId: file.fileId,
          fileName: file.name,
          displayPath: file.displayPath,
          ...(file.sourcePath === undefined ? {} : { originPath: file.sourcePath }),
          versions: versions === undefined
            ? [{ versionId: file.currentVersionId, versionNumber: file.currentVersionNumber, readable: file.kind === 'text' || file.supported === true }]
            : versions.map(version => ({ versionId: version.versionId, versionNumber: version.versionNumber,
              readable: isLibraryVersionSelectable(file, version), ...(version.extractionId === undefined ? {} : { sourceExtractionId: version.extractionId }) })),
        }
      })
    }
    const grouped = new Map<string, { fileId: string; fileName: string; versions: Map<string, { versionId: string; versionNumber: number; readable: boolean; sourceExtractionId?: string; blockIds?: readonly string[]; excerpt?: string; excerptSha256?: string; location?: NonNullable<AthenaResourceLinkValue['location']> }> }>()
    for (const link of pickerLinks) {
      let file = grouped.get(link.fileId)
      if (file === undefined) {
        file = { fileId: link.fileId, fileName: link.fileName, versions: new Map() }
        grouped.set(link.fileId, file)
      }
      file.versions.set(link.versionId, { versionId: link.versionId, versionNumber: link.versionNumber, readable: true,
        ...(link.sourceExtractionId === undefined ? {} : { sourceExtractionId: link.sourceExtractionId }),
        ...(link.blockIds === undefined ? {} : { blockIds: link.blockIds }), ...(link.excerpt === undefined ? {} : { excerpt: link.excerpt }),
        ...(link.excerptSha256 === undefined ? {} : { excerptSha256: link.excerptSha256 }), ...(link.location === undefined ? {} : { location: link.location }) })
    }
    return [...grouped.values()].map(file => ({ fileId: file.fileId, fileName: file.fileName,
      versions: [...file.versions.values()] }))
  }, [libraryState.files, libraryState.versionsByFileId, pickerLinks, pickerScope])

  const openPicker = (): void => {
    setPickerScope('folders')
    setPickerRelationId(undefined)
    setPickerLinks([])
    setPickerLinksCursor(undefined)
    setPickerSelection(draftFiles.map(item => ({ fileId: item.ref.fileId,
      versionId: item.ref.versionId, fileName: item.fileName, versionNumber: item.versionNumber,
      ...(item.ref.sourceExtractionId === undefined ? {} : { sourceExtractionId: item.ref.sourceExtractionId }),
      ...(item.ref.blockIds === undefined ? {} : { blockIds: item.ref.blockIds }), ...(item.ref.excerpt === undefined ? {} : { excerpt: item.ref.excerpt }),
      ...(item.ref.excerptSha256 === undefined ? {} : { excerptSha256: item.ref.excerptSha256 }), ...(item.ref.location === undefined ? {} : { location: item.ref.location }) })))
    if (libraryState.selectedRootId !== null) void library.loadLocation(libraryState.selectedRootId, '')
    setPickerOpen(true)
  }

  const setPickerMode = (next: ResourcePickerScope): void => {
    setPickerScope(next)
    setPickerRelationId(undefined)
    setPickerLinks([])
    setPickerLinksCursor(undefined)
    if (next === 'work') void work.loadTaskList('all')
    if (next === 'goal') void goals.refresh()
    if (next === 'recent') void library.loadRecent()
    if (next === 'folders' && libraryState.selectedRootId !== null) void library.loadLocation(libraryState.selectedRootId, '')
  }

  const selectPickerRelation = (targetId: string): void => {
    setPickerRelationId(targetId)
    const targetKind = pickerScope === 'work' ? 'task' : 'goal'
    void library.links({ targetKind, targetId }).then((page) => {
      setPickerLinks(page?.items ?? [])
      setPickerLinksCursor(page?.nextCursor)
    })
  }

  const togglePickerFile = (fileId: string, versionId: string, selected: boolean): void => {
    if (!selected) {
      setPickerSelection(previous => previous.filter(item => item.fileId !== fileId))
      return
    }
    const file = pickerFiles.find(item => item.fileId === fileId)
    const version = file?.versions.find(item => item.versionId === versionId)
    if (file === undefined || version === undefined || !version.readable) return
    setPickerSelection(previous => [...previous.filter(item => item.fileId !== fileId), {
      fileId, versionId, fileName: file.fileName, versionNumber: version.versionNumber,
      ...(version.sourceExtractionId === undefined ? {} : { sourceExtractionId: version.sourceExtractionId }),
      ...(version.blockIds === undefined ? {} : { blockIds: version.blockIds }), ...(version.excerpt === undefined ? {} : { excerpt: version.excerpt }),
      ...(version.excerptSha256 === undefined ? {} : { excerptSha256: version.excerptSha256 }), ...(version.location === undefined ? {} : { location: version.location }),
    }])
  }

  const changePickerVersion = (fileId: string, versionId: string): void => {
    const file = pickerFiles.find(item => item.fileId === fileId)
    const version = file?.versions.find(item => item.versionId === versionId)
    if (file === undefined || version === undefined || !version.readable) return
    setPickerSelection(previous => [...previous.filter(item => item.fileId !== fileId), {
      fileId, versionId, fileName: file.fileName, versionNumber: version.versionNumber,
      ...(version.sourceExtractionId === undefined ? {} : { sourceExtractionId: version.sourceExtractionId }),
      ...(version.blockIds === undefined ? {} : { blockIds: version.blockIds }), ...(version.excerpt === undefined ? {} : { excerpt: version.excerpt }),
      ...(version.excerptSha256 === undefined ? {} : { excerptSha256: version.excerptSha256 }), ...(version.location === undefined ? {} : { location: version.location }),
    }])
  }

  const confirmPicker = (selection: readonly ResourcePickerSelection[]): void => {
    const next: LibraryDraftResource[] = selection.map(item => ({
      ref: { fileId: item.fileId, versionId: item.versionId, purpose: 'conversation-message',
        ...(item.excerpt === undefined ? {} : { excerpt: item.excerpt }),
        ...(item.sourceExtractionId === undefined ? {} : { sourceExtractionId: item.sourceExtractionId }),
        ...(item.blockIds === undefined ? {} : { blockIds: item.blockIds }),
        ...(item.excerptSha256 === undefined ? {} : { excerptSha256: item.excerptSha256 }), ...(item.location === undefined ? {} : { location: item.location }) },
      fileName: item.fileName,
      versionNumber: item.versionNumber,
    }))
    setDraftFiles(next)
    setPickerOpen(false)
  }

  const loadPickerMore = (): void => {
    if (pickerScope === 'folders' || pickerScope === 'recent') {
      void library.loadMore()
      return
    }
    if (pickerRelationId === undefined || pickerLinksCursor === undefined) return
    const targetKind = pickerScope === 'work' ? 'task' : 'goal'
    void library.links({ targetKind, targetId: pickerRelationId, cursor: pickerLinksCursor }).then((page) => {
      if (page === null) return
      setPickerLinks(previous => [...previous, ...page.items.filter(link => !previous.some(old => old.linkId === link.linkId))])
      setPickerLinksCursor(page.nextCursor)
    })
  }
  return {
    openPicker, pickerRelations, pickerFiles, setPickerMode, selectPickerRelation, togglePickerFile,
    changePickerVersion, confirmPicker, loadPickerMore
  }
}
