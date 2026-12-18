/** Presentation for the unified library picker used by conversation. */

import { useRef, useState } from 'react'
import {
  IconCloseOutlineRegular, IconDeliverDocRegular, IconFolderOpenOutlineRegular, IconSearchOutlineRegular,
  useModalLayer,
} from '@athena/platform/client-ui-primitives'
import type { AthenaDocumentLocation } from '@athena/contracts'
import type { LibraryDraftResource, LibraryFolderSource } from '../state/library.ts'
import ui from '../theme/page.module.css'
import css from './resource-picker.module.css'

/** A file row projected for display; transport DTOs stay in the owning store. */
export interface ResourcePickerFileView {
  readonly fileId: string
  readonly currentVersionId?: string
  readonly fileName: string
  readonly displayPath?: string
  readonly originPath?: string
  readonly versions: readonly ResourcePickerVersionView[]
}

/** Version information shown to the user. */
export interface ResourcePickerVersionView {
  readonly versionId: string
  readonly versionNumber: number
  readonly readable: boolean
  readonly sourceExtractionId?: string
  readonly blockIds?: readonly string[]
  readonly excerpt?: string
  readonly excerptSha256?: string
  readonly location?: AthenaDocumentLocation
}

/** Picker scope presented in the prototype information hierarchy. */
export type ResourcePickerScope = 'all' | 'folders' | 'recent' | 'work' | 'goal'

/** One selectable library location and its user-visible path. */
export interface ResourcePickerRootView {
  readonly rootId: string
  readonly name: string
  readonly displayPath: string
}

/** Direct directory row in the active source. */
export interface ResourcePickerDirectoryView {
  readonly name: string
  readonly relativePath: string
}

/** Controlled selection held by the parent while the picker is open. */
export interface ResourcePickerSelection {
  readonly fileId: string
  readonly versionId: string
  readonly fileName: string
  readonly versionNumber: number
  readonly sourceExtractionId?: string
  readonly blockIds?: readonly string[]
  readonly excerpt?: string
  readonly excerptSha256?: string
  readonly location?: AthenaDocumentLocation
}

/** Existing goal/work target shown in the picker relationship scope. */
export interface ResourcePickerRelationView {
  readonly id: string
  readonly title: string
}

/** Unified library picker props. Filtering and paging are owned by the caller. */
export interface ResourcePickerProps {
  readonly open: boolean
  readonly libraryLabel: string
  readonly title: string
  readonly closeLabel: string
  readonly confirmLabel: string
  readonly searchLabel: string
  readonly emptyLabel: string
  readonly previewOnlyLabel?: string
  readonly saveNotice?: string
  readonly sourceErrorLabel: string
  readonly versionLabel: string
  readonly locationLabel: string
  readonly originLabel: string
  readonly previewLabel: string
  readonly removeLabel: string
  readonly selectedLabel: string
  readonly loadMoreLabel: string
  readonly scopes: readonly { readonly id: ResourcePickerScope; readonly label: string }[]
  readonly scope: ResourcePickerScope
  readonly roots: readonly ResourcePickerRootView[]
  readonly selectedRootId?: string
  readonly relativePath: string
  readonly directories: readonly ResourcePickerDirectoryView[]
  readonly sourceFiles: readonly LibraryFolderSource[]
  readonly relations: readonly ResourcePickerRelationView[]
  readonly selectedRelationId?: string
  readonly searchEnabled: boolean
  readonly hasMore: boolean
  readonly loading: boolean
  readonly query: string
  readonly files: readonly ResourcePickerFileView[]
  readonly selection: readonly ResourcePickerSelection[]
  readonly onScopeChange: (scope: ResourcePickerScope) => void
  readonly onRootChange: (rootId: string) => void
  readonly onRelationChange: (relationId: string) => void
  readonly onOpenDirectory: (relativePath: string) => void
  readonly onParentDirectory: () => void
  readonly onQueryChange: (query: string) => void
  readonly onToggle: (fileId: string, versionId: string, selected: boolean) => void
  readonly onVersionChange: (fileId: string, versionId: string) => void
  readonly onRequestVersions: (fileId: string) => void
  readonly onPreview: (fileId: string, versionId: string, sourceExtractionId?: string) => void
  readonly onClose: () => void
  readonly onRegisterSources: (sources: readonly LibraryFolderSource[]) => Promise<LibraryDraftResource[] | null>
  readonly onConfirm: (selection: readonly ResourcePickerSelection[]) => void | Promise<void>
  readonly onLoadMore: () => void
}

/** Unified file picker dialog. The caller decides where to save confirmed references. */
export function ResourcePicker({ open, ...props }: ResourcePickerProps) {
  return open ? <OpenResourcePicker {...props} /> : null
}

const sourceKey = ({ rootId, relativePath }: LibraryFolderSource): string => JSON.stringify([rootId, relativePath])

function OpenResourcePicker({
  libraryLabel,
  title,
  closeLabel,
  confirmLabel,
  searchLabel,
  emptyLabel,
  previewOnlyLabel, saveNotice, sourceErrorLabel,
  versionLabel,
  locationLabel,
  originLabel,
  previewLabel,
  removeLabel,
  selectedLabel,
  loadMoreLabel,
  scopes,
  scope,
  roots,
  selectedRootId,
  relativePath,
  directories,
  sourceFiles,
  relations,
  selectedRelationId,
  searchEnabled,
  hasMore,
  loading,
  query,
  files,
  selection,
  onScopeChange,
  onRootChange,
  onRelationChange,
  onOpenDirectory,
  onParentDirectory,
  onQueryChange,
  onToggle,
  onVersionChange,
  onRequestVersions,
  onPreview,
  onClose,
  onRegisterSources,
  onConfirm,
  onLoadMore,
}: Omit<ResourcePickerProps, 'open'>) {
  const dialog = useRef<HTMLElement>(null)
  const [pickedSources, setPickedSources] = useState<readonly LibraryFolderSource[]>([])
  const [preparing, setPreparing] = useState(false)
  const [sourceError, setSourceError] = useState(false)
  useModalLayer(dialog, true, () => { if (!preparing) onClose() })

  const confirm = async (): Promise<void> => {
    setSourceError(false)
    setPreparing(true)
    try {
      const prepared = pickedSources.length === 0 ? [] : await onRegisterSources(pickedSources)
      if (prepared === null) { setSourceError(true); return }
      const selected = new Map<string, ResourcePickerSelection>(prepared.map(({ ref, fileName, versionNumber }) => [ref.fileId,
        { fileId: ref.fileId, versionId: ref.versionId, fileName, versionNumber,
          ...(ref.sourceExtractionId === undefined ? {} : { sourceExtractionId: ref.sourceExtractionId }) }]))
      for (const item of selection) selected.set(item.fileId, item)
      await onConfirm([...selected.values()])
    } catch (_error: unknown) {
      setSourceError(true)
    } finally {
      setPreparing(false)
    }
  }

  const selectedVersion = (fileId: string): string | undefined =>
    selection.find(item => item.fileId === fileId)?.versionId

  return (
    <div className={ui.backdrop} role="presentation" onMouseDown={(event) => {
      if (!preparing && event.target === event.currentTarget) onClose()
    }}>
      <section ref={dialog} className={`${ui.dialog} ${css.dialog}`} role="dialog" aria-modal="true" aria-label={title}>
        <header className={css.header}>
          <div><p className={css.eyebrow}>{libraryLabel}</p><h2>{title}</h2></div>
          <button type="button" className={css.close} aria-label={closeLabel} onClick={onClose} disabled={preparing}><IconCloseOutlineRegular size={18} /></button>
        </header>
        <nav className={ui.tabs} aria-label={title}>
          {scopes.map(item => (
            <button
              key={item.id}
              type="button"
              aria-current={scope === item.id ? 'page' : undefined}
              disabled={preparing} onClick={() => onScopeChange(item.id)}
            >{item.label}</button>
          ))}
        </nav>
        {searchEnabled ? <label className={ui.search}>
          <IconSearchOutlineRegular size={16} />
          <input data-modal-autofocus aria-label={searchLabel} type="search" value={query} placeholder={searchLabel} onChange={event => onQueryChange(event.target.value)} />
        </label> : null}
        {scope === 'folders' ? (
          <div className={css.locationBar}>
            <select aria-label={title} value={selectedRootId ?? ''} onChange={event => onRootChange(event.target.value)}>
              {roots.map(root => <option key={root.rootId} value={root.rootId}>{root.name} · {root.displayPath}</option>)}
            </select>
            {relativePath === '' ? null : <button type="button" onClick={onParentDirectory}>‹</button>}
            <span>{relativePath || '/'}</span>
          </div>
        ) : null}
        {scope === 'work' || scope === 'goal' ? (
          <div className={css.relations}>
            {relations.map(relation => (
              <button key={relation.id} type="button" aria-current={relation.id === selectedRelationId ? 'page' : undefined}
                className={css.relation}
                onClick={() => onRelationChange(relation.id)}>{relation.title}</button>
            ))}
          </div>
        ) : null}
        <div className={css.fileList}>
          {scope === 'folders' ? directories.map(directory => (
            <button key={directory.relativePath} type="button" className={css.directory} onClick={() => onOpenDirectory(directory.relativePath)}>
              <IconFolderOpenOutlineRegular size={18} /><strong>{directory.name}</strong>
            </button>
          )) : null}
          {scope === 'folders' ? sourceFiles.map(file => {
            const key = sourceKey(file)
            return (
              <article key={key} className={css.fileRow}>
                <label className={css.fileLabel}>
                  <input type="checkbox" checked={pickedSources.some(item => sourceKey(item) === key)} disabled={preparing}
                    onChange={(event) => {
                      const checked = event.target.checked
                      setPickedSources(previous => checked ? [...previous, file] : previous.filter(item => sourceKey(item) !== key))
                    }} />
                  <IconDeliverDocRegular size={18} />
                  <span className={css.fileMeta}><strong>{file.name}</strong></span>
                </label>
              </article>
            )
          }) : null}
          {!loading && files.length === 0 && (scope !== 'folders' || (sourceFiles.length === 0 && directories.length === 0))
            ? <p className={css.empty}>{emptyLabel}</p> : null}
          {files.map((file) => {
            const currentVersion = selectedVersion(file.fileId)
            const checkedVersion = currentVersion ?? file.currentVersionId ?? file.versions.at(-1)?.versionId
            const available = file.versions.find(version => version.versionId === checkedVersion)?.readable === true
            const selected = currentVersion !== undefined
            return (
              <article key={file.fileId} className={css.fileRow}>
                <label className={css.fileLabel}>
                  <input
                    type="checkbox"
                    checked={selected}
                    disabled={preparing || (!available && !selected)}
                    onChange={(event) => {
                      if (checkedVersion !== undefined) onToggle(file.fileId, checkedVersion, event.target.checked)
                    }}
                  />
                  <IconDeliverDocRegular size={18} />
                  <span className={css.fileMeta}>
                    <strong>{file.fileName}</strong>
                    {!available && <small>{previewOnlyLabel}</small>}
                    {file.displayPath === undefined ? null : <small>{locationLabel}：{file.displayPath}</small>}
                    {file.originPath === undefined || file.originPath === file.displayPath ? null : (
                      <small>{originLabel}：{file.originPath}</small>
                    )}
                  </span>
                </label>
                <select
                  aria-label={`${file.fileName} · ${versionLabel}`}
                  value={checkedVersion ?? ''}
                  disabled={preparing || file.versions.length === 0}
                  onFocus={() => onRequestVersions(file.fileId)}
                  onChange={event => onVersionChange(file.fileId, event.target.value)}
                >
                  {file.versions.map(version => (
                    <option key={version.versionId} value={version.versionId} disabled={!version.readable}>
                      {versionLabel} {version.versionNumber}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  className={css.preview}
                  disabled={checkedVersion === undefined}
                  onClick={() => { if (checkedVersion !== undefined) onPreview(file.fileId, checkedVersion, file.versions.find(version => version.versionId === checkedVersion)?.sourceExtractionId) }}
                >{previewLabel}</button>
              </article>
            )
          })}
          {hasMore ? <button type="button" className={ui.more} disabled={loading} onClick={onLoadMore}>{loadMoreLabel}</button> : null}
          {loading ? <p className={css.empty}>…</p> : null}
        </div>
        {selection.length + pickedSources.length === 0 ? null : (
          <div className={css.selected} aria-label={title}>
            {pickedSources.map((file) => (
              <div key={sourceKey(file)} className={css.selectedCard}>
                <span className={css.selectedMeta}><strong>{file.name}</strong></span>
                <button type="button" disabled={preparing} aria-label={`${removeLabel}: ${file.name}`}
                  onClick={() => setPickedSources(previous => previous.filter(item => sourceKey(item) !== sourceKey(file)))}><IconCloseOutlineRegular size={18} /></button>
              </div>
            ))}
            {selection.map((item) => {
              return (
                <div key={`${item.fileId}:${item.versionId}`} className={css.selectedCard}>
                  <span className={css.selectedMeta}>
                    <strong>{item.fileName}</strong>
                    <small>{versionLabel} {item.versionNumber}</small>
                  </span>
                  <button
                    type="button"
                    disabled={preparing}
                    aria-label={`${removeLabel}: ${item.fileName}`}
                    onClick={() => onToggle(item.fileId, item.versionId, false)}
                  ><IconCloseOutlineRegular size={18} /></button>
                </div>
              )
            })}
          </div>
        )}
        {pickedSources.length>0 && saveNotice && <small role="status">{saveNotice}</small>}
        <footer className={css.footer}>
          <span>{sourceError ? <span role="alert">{sourceErrorLabel}</span>
            : selection.length + pickedSources.length > 0 ? `${selection.length + pickedSources.length} ${selectedLabel}` : ''}</span>
          <div>
            <button type="button" className={ui.subtle} onClick={onClose} disabled={preparing}>{closeLabel}</button>
            <button type="button" className={ui.primary} onClick={() => { void confirm() }} disabled={preparing}>{confirmLabel}{preparing ? '…' : ''}</button>
          </div>
        </footer>
      </section>
    </div>
  )
}
