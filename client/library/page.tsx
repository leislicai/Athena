/** Local library workspace: folders and relation views over the same files. */

import { Fragment } from 'react'
import {
  IconDeliverDocRegular, IconFolderOpenOutlineRegular, IconPlusOutlineRegular,
  IconRefreshOutlineRegular, IconSearchOutlineRegular, Tooltip,
} from '@athena/platform/client-ui-primitives'
import ui from '../theme/page.module.css'
import css from './library.module.css'
import type { AthenaArtifactValue, AthenaArtifactVersionValue } from '@athena/contracts'
import { ArtifactCard } from './artifact-card.tsx'

/** The information hierarchy shown in the library. */
export type LibraryViewMode = 'folders' | 'recent' | 'work' | 'goal'

/** Root as presented to the user. Hidden blob storage is never a root row. */
export interface LibraryRootView {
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
export interface LibraryFileView {
  readonly fileId: string
  readonly name: string
  readonly kind: 'text' | 'office' | 'image' | 'unsupported'
  readonly sourceKind: 'imported' | 'external'
  readonly displayPath: string
  readonly sourcePath?: string
  readonly currentVersionNumber: number
  readonly sourceStatus: 'online' | 'missing'
}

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
  readonly onDetachRoot: (rootId: string) => void
  readonly onOpenDirectory: (relativePath: string) => void
  readonly onRegisterFile: (relativePath: string) => void
  readonly onSelectRelation: (relationId: string) => void
  readonly onOpenLinkedFile: (fileId: string, versionId: string, sourceExtractionId?: string) => void
  readonly onOpenFile: (fileId: string) => void
  readonly onLoadArtifactVersions: (artifactId: string) => void
  readonly onOpenRelatedWork: (taskId: string) => void
  readonly onOpenArtifactInputs: (taskId: string, executionId: string, snapshotId: string) => void
  readonly onStartNewWorkFromArtifact: (fileId: string, versionId: string) => void
  readonly onQueryChange: (query: string) => void
  readonly onPickRoot: () => void
  readonly onPickFile: () => void
  readonly onRefresh: () => void
  readonly onLoadMore: () => void
}

/** Library view that exposes no file mutations beyond import/register actions. */
export function LibraryPage({
  labels,
  mode,
  roots,
  selectedRootId,
  relativePath,
  entries,
  files,
  linkedFiles,
  relatedArtifacts,
  artifactVersionsById,
  relatedArtifactsLoading,
  relations,
  selectedRelationId,
  query,
  loading,
  hasMore,
  error,
  canAttachFolder,
  canImportFile,
  onModeChange,
  onSelectRoot,
  onDetachRoot,
  onOpenDirectory,
  onRegisterFile,
  onSelectRelation,
  onOpenLinkedFile,
  onOpenFile,
  onLoadArtifactVersions,
  onOpenRelatedWork,
  onOpenArtifactInputs,
  onStartNewWorkFromArtifact,
  onQueryChange,
  onPickRoot,
  onPickFile,
  onRefresh,
  onLoadMore,
}: LibraryPageProps) {
  const selectedRoot = roots.find(root => root.rootId === selectedRootId)
  const selectedRelation = relations.find(item => item.id === selectedRelationId)
  const selectedRelations = mode === 'work' || mode === 'goal'
  return (
    <section className={`${ui.page} ${ui.wide}`}>
      <header className={ui.heading}>
        <h1>{labels.title}</h1>
        <div className={ui.actions}>
          <button type="button" disabled={!canAttachFolder} onClick={onPickRoot}><IconFolderOpenOutlineRegular size={16} /> {labels.attachFolder}</button>
          <button type="button" className={ui.primary} disabled={!canImportFile} onClick={onPickFile}><IconPlusOutlineRegular size={16} />{labels.importFile}</button>
        </div>
      </header>
      <div className={css.toolbar}>
        <nav className={ui.tabs} aria-label={labels.title}>
          {([
            ['folders', labels.folders], ['recent', labels.recent], ['work', labels.work], ['goal', labels.goals],
          ] as const).map(([id, text]) => (
            <button key={id} type="button" aria-current={mode === id ? 'page' : undefined}
              onClick={() => onModeChange(id)}>{text}</button>
          ))}
        </nav>
        <div className={css.find}>
          <label className={ui.search}>
            <IconSearchOutlineRegular size={16} />
            <input type="search" value={query} placeholder={labels.search} onChange={event => onQueryChange(event.target.value)} aria-label={labels.search} />
          </label>
          <Tooltip portal label={labels.refresh} side="bottom">
            <button type="button" className={css.refresh} aria-label={labels.refresh} onClick={onRefresh}><IconRefreshOutlineRegular size={17} /></button>
          </Tooltip>
        </div>
      </div>
      {error ? <p className={ui.error} role="status">{labels.error}</p> : null}
      <div className={mode === 'recent' ? undefined : ui.split}>
        {selectedRelations ? (
          <nav className={ui.index} aria-label={mode === 'work' ? labels.work : labels.goals}>
          {relations.length === 0 && !loading ? <p className={ui.empty}>{labels.emptyRelations}</p> : relations.map(item => (
            <button key={item.id} type="button" className={css.relation} aria-current={item.id === selectedRelationId ? 'true' : undefined}
              onClick={() => onSelectRelation(item.id)}>
              <strong>{item.title}</strong>
            </button>
          ))}
          </nav>
        ) : null}
        {mode === 'folders' ? (
          <aside className={ui.index} aria-label={labels.folders}>
            {roots.map(root => (
              <div className={css.rootRow} key={root.rootId}>
                <button type="button" aria-current={root.rootId === selectedRootId ? 'page' : undefined}
                  className={css.root}
                  onClick={() => onSelectRoot(root.rootId)}>
                  <IconFolderOpenOutlineRegular size={21} />
                  <span className={css.rootText} title={root.displayPath}>
                    <strong>{root.name}</strong>
                    <small>{root.kind === 'managed' ? labels.managed : labels.external}</small>
                  </span>
                  <i className={root.status === 'online' ? css.online : css.offline} title={root.status === 'online' ? labels.online : labels.missing} />
                </button>
                {root.kind === 'external' ? <button type="button" className={css.detach} onClick={() => onDetachRoot(root.rootId)}>{labels.detach}</button> : null}
              </div>
            ))}
            {roots.length === 0 && !loading ? <p className={ui.empty}>{labels.emptyRoots}</p> : null}
          </aside>
        ) : null}
        <div className={mode === 'recent' ? undefined : ui.detail}>
          {mode === 'folders' && selectedRoot !== undefined ? (
            <div className={css.pathBar}>
              {relativePath !== undefined && relativePath !== '' ? <button type="button" onClick={() => {
                const segments = relativePath.split('/').filter(Boolean)
                segments.pop()
                onOpenDirectory(segments.join('/'))
              }}>{labels.parent}</button> : null}
              <strong>{selectedRoot.name}</strong>
              <span>{relativePath || '/'}</span>
            </div>
          ) : null}
          <div className={css.list}>
            {mode === 'folders' ? entries.map(entry => (
              <div className={css.entry} key={`${entry.kind}:${entry.relativePath}`}>
                <button type="button" className={css.entryMain}
                  disabled={entry.kind === 'unsupported'}
                  onClick={() => entry.kind === 'directory'
                    ? onOpenDirectory(entry.relativePath) : onRegisterFile(entry.relativePath)}>
                  <span className={css.fileIcon}>{entry.kind === 'directory' ? <IconFolderOpenOutlineRegular size={20} /> : <IconDeliverDocRegular size={20} />}</span>
                  <span>{entry.name}</span>
                  {entry.kind === 'file' && <IconPlusOutlineRegular size={16} />}
                </button>
                {entry.kind === 'unsupported' ? <small className={css.unsupported}>{labels.unsupported}</small> : null}
              </div>
            )) : null}
            {files.map(file => (
              <button type="button" className={css.file} key={file.fileId} onClick={() => onOpenFile(file.fileId)}
                title={`${labels.location}：${file.displayPath}${file.sourcePath === undefined || file.sourcePath === file.displayPath ? '' : `\n${labels.origin}：${file.sourcePath}`}`}>
                <span className={css.fileIcon}><IconDeliverDocRegular size={20} /></span>
                <span className={css.fileInfo}>
                  <strong>{file.name}</strong>
                  <small>{file.kind === 'image' ? labels.imageFile : file.kind === 'office' ? labels.officeFile : file.kind === 'unsupported' ? labels.unsupported : labels.textFile}</small>
                </span>
                <span className={css.version}>{labels.version} {file.currentVersionNumber}</span>
                <span className={file.sourceStatus === 'online' ? css.onlineText : css.offlineText}>
                  {file.sourceStatus === 'online' ? labels.online : labels.missing}
                </span>
              </button>
            ))}
            {selectedRelations && linkedFiles.length > 0 ? <h3>{labels.original}</h3> : null}
            {linkedFiles.map(file => (
              <button type="button" className={css.file} key={file.linkId} onClick={() => onOpenLinkedFile(file.fileId, file.versionId, file.sourceExtractionId)}>
                <span className={css.fileIcon}><IconDeliverDocRegular size={20} /></span>
                <span className={css.fileInfo}>
                  <strong>{file.fileName}</strong>
                  <small>{file.purpose}</small>
                  {file.excerpt === undefined ? null : <small>{file.excerpt}</small>}
                </span>
                <span className={css.version}>{labels.version} {file.versionNumber}</span>
              </button>
            ))}
            {selectedRelations ? (['deliverable', 'process'] as const).map(kind => {
              const rows = relatedArtifacts.filter(file => file.kind === kind)
              if (!rows.length) return null
              return <Fragment key={kind}>
                <h3>{kind === 'deliverable' ? labels.deliverable : labels.processArtifact}</h3>
                {rows.map(artifact => (
              <ArtifactCard
                compact
                key={`${artifact.artifactId}:${artifact.versionId}`}
                artifact={artifact}
                versions={artifactVersionsById[artifact.artifactId] ?? []}
                processLabel={labels.processArtifact}
                deliverableLabel={labels.deliverable}
                versionLabel={labels.version}
                openLabel={labels.artifactOpen}
                versionsLabel={labels.versionHistory}
                relatedWorkLabel={labels.relatedWork}
                sourceLabel={labels.artifactSource}
                formatLabel={labels.artifactFormat}
                otherFormatLabel={labels.otherFormatLabel}
                createdLabel={labels.artifactCreated}
                {...selectedRelation === undefined ? {} : { sourceValue: selectedRelation.title }}
                inputsLabel={labels.artifactInputs}
                newWorkLabel={labels.newWork}
                onOpenVersion={onOpenLinkedFile}
                onLoadVersions={() => onLoadArtifactVersions(artifact.artifactId)}
                onOpenWork={onOpenRelatedWork}
                onStartNewWork={onStartNewWorkFromArtifact}
                onOpenInputs={onOpenArtifactInputs}
              />
                ))}
              </Fragment>
            }) : null}
            {selectedRelations && relatedArtifactsLoading ? <p className={ui.loading}>{labels.loading}</p> : null}
            {(!selectedRelations || relations.length > 0) && (mode !== 'folders' || roots.length > 0) && !error &&
              (mode !== 'folders' || entries.length === 0) && files.length === 0 && linkedFiles.length === 0 && relatedArtifacts.length === 0 && !loading && !relatedArtifactsLoading ? <p className={ui.empty}><IconFolderOpenOutlineRegular size={26} />{labels.emptyFiles}</p> : null}
            {loading ? <p className={ui.loading}>{labels.loading}</p> : null}
          </div>
          {hasMore ? <button type="button" className={ui.more} disabled={loading} onClick={onLoadMore}>{labels.loadMore}</button> : null}
        </div>
      </div>
    </section>
  )
}
