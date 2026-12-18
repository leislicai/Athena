import type { AthenaArtifactValue, AthenaArtifactVersionValue, AthenaLibraryFileValue } from '@athena/contracts'
import type { LibraryStore } from '../state/library.ts'
import type { AthenaKey } from '../locales.ts'

/** The information hierarchy shown in the library. */
export type LibraryViewMode = 'all' | 'folders' | 'recent' | 'work' | 'goal' | 'pinned' | 'results' | 'manage' | 'removed'

/** Root as presented to the user. Hidden blob storage is never a root row. */
export interface LibraryRootView {
  readonly customLabel?: boolean
  readonly sidebarHidden?: boolean
  readonly lastCheckedAt?: string
  readonly unavailableReason?: 'permission' | 'missing' | 'redirected'
  readonly savedFiles?: number
  readonly totalVersionBytes?: number
  readonly savedBytes?: number
  readonly rootId: string
  readonly kind: 'managed' | 'external'
  readonly name: string
  readonly displayPath: string
  readonly status: 'online' | 'offline'
}

/** One direct child in the selected root-relative location. */
export interface LibraryEntryView {
  readonly name: string
  readonly kind: 'directory' | 'file' | 'unsupported'
  readonly relativePath: string
}

/** File list row projected from the library service. */
export type LibraryFileView = AthenaLibraryFileValue

/** An object grouping for the work/goal relation views. */
export interface LibraryRelationView {
  readonly id: string
  readonly title: string
}

/** A file-version link shown in a selected work/goal view. */
export interface LibraryLinkedFileView {
  readonly linkId: string
  readonly fileId: string
  readonly fileName: string
  readonly versionId: string
  readonly versionNumber: number
  readonly purpose: string
  readonly excerpt?: string
  readonly sourceExtractionId?: string
}

/** The library's presentational strings. */
export interface LibraryPageLabels {
  readonly title: string
  readonly subtitle: string
  readonly search: string
  readonly folders: string
  readonly recent: string
  readonly work: string
  readonly goals: string
  readonly managed: string
  readonly external: string
  readonly attachFolder: string
  readonly importFile: string
  readonly refresh: string
  readonly emptyRoots: string
  readonly emptyFiles: string
  readonly emptyRelations: string
  readonly parent: string
  readonly folder: string
  readonly textFile: string
  readonly imageFile: string
  readonly officeFile: string
  readonly unsupported: string
  readonly version: string
  readonly loadMore: string
  readonly loading: string
  readonly error: string
  readonly online: string
  readonly missing: string
  readonly origin: string
  readonly location: string
  readonly detach: string
  readonly processArtifact: string
  readonly deliverable: string
  readonly versionHistory: string
  readonly relatedWork: string
  readonly artifactSource: string
  readonly artifactFormat: string
  readonly otherFormatLabel: string
  readonly artifactCreated: string
  readonly original?: string
  readonly artifactsTitle: string
  readonly artifactInputs: string
  readonly artifactOpen: string
  readonly newWork: string
}

/** Controlled library surface. All searching and paging belong to the service. */
export interface LibraryPageProps {
  readonly t?: (key: AthenaKey) => string
  readonly store?: LibraryStore
  readonly opened?: string | undefined
  readonly revision?: number
  readonly pickRootPath?: () => Promise<string | null>
  readonly onReconnect?: (rootId:string) => Promise<boolean>
  readonly onJoin?: (files: readonly AthenaLibraryFileValue[], prompt?: string) => void
  readonly onMove?: () => void
  readonly onShowGoal?: (id: string) => void
  readonly labels: LibraryPageLabels
  readonly mode: LibraryViewMode
  readonly roots: readonly LibraryRootView[]
  readonly selectedRootId?: string
  readonly relativePath?: string
  readonly entries: readonly LibraryEntryView[]
  readonly files: readonly LibraryFileView[]
  readonly linkedFiles: readonly LibraryLinkedFileView[]
  readonly relatedArtifacts: readonly AthenaArtifactValue[]
  readonly artifactVersionsById: Readonly<Record<string, readonly AthenaArtifactVersionValue[]>>
  readonly relatedArtifactsLoading: boolean
  readonly relations: readonly LibraryRelationView[]
  readonly selectedRelationId?: string
  readonly query: string
  readonly loading: boolean
  readonly hasMore: boolean
  readonly error: boolean
  readonly canAttachFolder: boolean
  readonly canImportFile: boolean
  readonly onModeChange: (mode: LibraryViewMode) => void
  readonly onSelectRoot: (rootId: string) => void
  readonly onDetachRoot: (rootId: string) => void | Promise<void>
  readonly onOpenDirectory: (relativePath: string) => void
  readonly onRegisterFile: (relativePath: string) => void
  readonly onMoreRelations?: () => void
  readonly onSelectRelation: (relationId: string) => void
  readonly onOpenLinkedFile: (fileId: string, versionId: string, sourceExtractionId?: string) => void
  readonly onOpenFile: (fileId: string) => void
  readonly onLoadArtifactVersions: (artifactId: string) => void
  readonly onOpenRelatedWork: (taskId: string) => void
  readonly onOpenArtifactInputs: (taskId: string, executionId: string, snapshotId: string) => void
  readonly onStartNewWorkFromArtifact: (fileId: string, versionId: string) => void
  readonly onQueryChange: (query: string) => void
  readonly onPickRoot: (connected?: (rootId: string) => void) => void
  readonly onPickFile: (destination?:string, done?:()=>void) => void
  readonly onRefresh: () => void
  readonly onLoadMore: () => void
}
