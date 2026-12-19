import { pickerFilesFor } from './picker-files.ts'
import { citationFields, resourceRef } from '../../contracts/resource-reference.ts'
import { useMemo, useRef } from 'react'
import { type LibraryDraftResource } from '../state/library.ts'
import { type ResourcePickerFileView, type ResourcePickerVersionView, type ResourcePickerScope, type ResourcePickerSelection } from './resource-picker.tsx'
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
  const linkRequest = useRef(0)
  const pickerRelations = pickerScope === 'work'
    ? (workState.taskList ?? []).map(task => ({ id: task.taskId, title: task.title }))
    : pickerScope === 'goal' ? (goalState.goals ?? []).map(goal => ({ id: goal.goalId, title: goal.title })) : []

  const pickerFiles = useMemo<readonly ResourcePickerFileView[]>(() => {
    if (pickerScope === 'all' || pickerScope === 'folders' || pickerScope === 'recent') {
      return pickerFilesFor(libraryState)
    }
    const grouped = new Map<string, { fileId: string; fileName: string; versions: Map<string, ResourcePickerVersionView> }>()
    for (const link of pickerLinks) {
      let file = grouped.get(link.fileId)
      if (file === undefined) {
        file = { fileId: link.fileId, fileName: link.fileName, versions: new Map() }
        grouped.set(link.fileId, file)
      }
      file.versions.set(link.versionId, { versionId: link.versionId, versionNumber: link.versionNumber, readable: true,
        ...citationFields(link) })
    }
    return [...grouped.values()].map(file => ({ fileId: file.fileId, fileName: file.fileName,
      versions: [...file.versions.values()] }))
  }, [libraryState.files, libraryState.versionsByFileId, pickerLinks, pickerScope])

  const openPicker = (): void => {
    setPickerScope('folders')
    linkRequest.current++
    setPickerRelationId(undefined)
    setPickerLinks([])
    setPickerLinksCursor(undefined)
    setPickerSelection(draftFiles.map(item => ({ fileId: item.ref.fileId,
      versionId: item.ref.versionId, fileName: item.fileName, versionNumber: item.versionNumber,
      ...citationFields(item.ref) })))
    void library.openFolders()
    setPickerOpen(true)
  }

  const setPickerMode = (next: ResourcePickerScope): void => {
    setPickerScope(next)
    linkRequest.current++
    setPickerRelationId(undefined)
    setPickerLinks([])
    setPickerLinksCursor(undefined)
    if (next === 'work') void work.loadTaskList('all')
    if (next === 'goal') void goals.refresh()
    if (next === 'all') void library.loadAll()
    if (next === 'recent') void library.loadRecent()
    if (next === 'folders') void library.openFolders()
  }

  const selectPickerRelation = (targetId: string): void => {
    const request = ++linkRequest.current
    setPickerLinks([])
    setPickerLinksCursor(undefined)
    setPickerRelationId(targetId)
    const targetKind = pickerScope === 'work' ? 'task' : 'goal'
    void library.links({ targetKind, targetId }).then((page) => {
      if (request !== linkRequest.current) return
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
      ...citationFields(version),
    }])
  }

  const changePickerVersion = (fileId: string, versionId: string): void => {
    const file = pickerFiles.find(item => item.fileId === fileId)
    const version = file?.versions.find(item => item.versionId === versionId)
    if (file === undefined || version === undefined || !version.readable) return
    setPickerSelection(previous => [...previous.filter(item => item.fileId !== fileId), {
      fileId, versionId, fileName: file.fileName, versionNumber: version.versionNumber,
      ...citationFields(version),
    }])
  }

  const confirmPicker = (selection: readonly ResourcePickerSelection[]): void => {
    const next: LibraryDraftResource[] = selection.map(item => ({
      ref: resourceRef({...item,purpose:'conversation-message'}),
      fileName: item.fileName,
      versionNumber: item.versionNumber,
    }))
    setDraftFiles(next)
    setPickerOpen(false)
  }

  const loadPickerMore = (): void => {
    if (pickerScope === 'all' || pickerScope === 'folders' || pickerScope === 'recent') {
      void library.loadMore()
      return
    }
    if (pickerRelationId === undefined || pickerLinksCursor === undefined) return
    const targetKind = pickerScope === 'work' ? 'task' : 'goal'
    const request = ++linkRequest.current
    void library.links({ targetKind, targetId: pickerRelationId, cursor: pickerLinksCursor }).then((page) => {
      if (request !== linkRequest.current || page === null) return
      setPickerLinks(previous => [...previous, ...page.items.filter(link => !previous.some(old => old.linkId === link.linkId))])
      setPickerLinksCursor(page.nextCursor)
    })
  }
  return {
    openPicker, pickerRelations, pickerFiles, setPickerMode, selectPickerRelation, togglePickerFile,
    changePickerVersion, confirmPicker, loadPickerMore
  }
}
