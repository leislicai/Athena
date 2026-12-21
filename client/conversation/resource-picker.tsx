/** Presentation for the unified library picker used by conversation. */

import { Fragment, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import {
  FileTypeIcon, IconChecklistOutlineRegular, IconChevronDownOutlineRegular, IconChevronLeftOutlineRegular,
  IconChevronRightOutlineRegular, IconClockOutlineRegular, IconCloseOutlineRegular, IconDeliverDocRegular,
  IconFolderOpenOutlineRegular, IconGoalOutlineRegular, IconSearchOutlineRegular, useModalLayer,
} from '@athena/platform/client-ui-primitives'
import type { AthenaDocumentLocation } from '@athena/contracts'
import { citationFields } from '../../contracts/resource-reference.ts'
import type { LibraryDraftResource, LibraryFolderSource } from '../state/library.ts'
import { formatSize } from '../library/records.tsx'
import ui from '../theme/page.module.css'
import modal from '../theme/modal.module.css'
import css from './resource-picker.module.css'

/** A file row projected for display; transport DTOs stay in the owning store. */
export interface ResourcePickerFileView {
  readonly fileId: string
  readonly currentVersionId?: string
  readonly fileName: string
  readonly lastUsedAt?: string
  readonly displayPath?: string
  readonly originPath?: string
  readonly versions: readonly ResourcePickerVersionView[]
}

/** Version information shown to the user. */
export interface ResourcePickerVersionView {
  readonly versionId: string
  readonly versionNumber: number
  readonly readable: boolean
  readonly bytes?: number
  readonly updatedAt?: string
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
  readonly dismissLabel?: string
  readonly confirmLabel: string
  readonly searchLabel: string
  readonly emptyLabel: string
  readonly parentLabel?: string
  readonly loadingLabel?: string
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

const scopeIcons = {
  all: IconDeliverDocRegular, folders: IconFolderOpenOutlineRegular, recent: IconClockOutlineRegular,
  work: IconChecklistOutlineRegular, goal: IconGoalOutlineRegular,
}

type Picker = Omit<ResourcePickerProps, 'open'>

function FolderPath({ picker, busy }: { picker: Picker; busy: boolean }) {
  const { roots, selectedRootId, relativePath, onRootChange, onOpenDirectory, onParentDirectory } = picker
  const root = roots.find(item => item.rootId === selectedRootId) ?? roots[0]
  if (!root) return null
  const parts = relativePath.split('/').filter(Boolean)
  const path = (index: number) => parts.slice(0, index + 1).join('/')
  return (
    <div className={css.path}>
      {parts.length > 0 && <button type="button" className={css.back} disabled={busy}
        aria-label={picker.parentLabel} title={picker.parentLabel} onClick={onParentDirectory}>
        <IconChevronLeftOutlineRegular size={16} />
      </button>}
      {parts.length === 0
        ? <strong title={root.displayPath}>{root.name}</strong>
        : <button type="button" title={root.displayPath} disabled={busy} onClick={() => onOpenDirectory('')}>{root.name}</button>}
      {roots.length > 1 && <label className={css.locationMenu}>
        <IconChevronDownOutlineRegular size={14} />
        <select aria-label={picker.libraryLabel} value={root.rootId} disabled={busy} onChange={event => onRootChange(event.target.value)}>
          {roots.map(item => <option key={item.rootId} value={item.rootId}>{item.name} · {item.displayPath}</option>)}
        </select>
      </label>}
      {parts.length > 2 && <>
        <IconChevronRightOutlineRegular size={13} />
        <label className={css.locationMenu}>…
          <select aria-label={picker.locationLabel} value="" disabled={busy} onChange={event => onOpenDirectory(event.target.value)}>
            <option value="" disabled>{picker.locationLabel}</option>
            {parts.slice(0, -2).map((name, i) => <option key={i} value={path(i)}>{name}</option>)}
          </select>
        </label>
      </>}
      {parts.map((name, i) => i < parts.length - 2 ? null : (
        <Fragment key={i}>
          <IconChevronRightOutlineRegular size={13} />
          {i === parts.length - 1
            ? <strong title={relativePath}>{name}</strong>
            : <button type="button" title={path(i)} disabled={busy} onClick={() => onOpenDirectory(path(i))}>{name}</button>}
        </Fragment>
      ))}
    </div>
  )
}

const formatTime = new Intl.DateTimeFormat(undefined, {
  year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false,
})

function fileSummary(file: ResourcePickerFileView, version: ResourcePickerVersionView | undefined, scope: ResourcePickerScope) {
  const folder = scope !== 'folders' ? file.displayPath?.split(/[\\/]/).at(-2) : undefined
  const timestamp = scope === 'recent' ? file.lastUsedAt ?? version?.updatedAt : version?.updatedAt
  const date = timestamp ? Date.parse(timestamp) : NaN
  const time = Number.isFinite(date) ? formatTime.format(date) : undefined
  return [folder, version?.bytes === undefined ? undefined : formatSize(version.bytes), time].filter(Boolean).join(' · ')
}

function FileName({ name }: { name: string }) {
  const dot = name.lastIndexOf('.')
  return <strong>{dot > 0 && name.length - dot <= 10
    ? <><span>{name.slice(0, dot)}</span>{name.slice(dot)}</> : name}</strong>
}

function FileRow({ file, picked, picker, busy }: {
  file: ResourcePickerFileView; picked: ResourcePickerSelection | undefined; picker: Picker; busy: boolean
}) {
  const { fileId, fileName, displayPath, originPath, versions } = file
  const versionId = picked?.versionId ?? file.currentVersionId ?? versions.at(-1)?.versionId
  const version = versions.find(item => item.versionId === versionId)
  // A saved selection can point to a historical version before its history has loaded.
  const available = version?.readable ?? !!picked
  const info = [fileName, displayPath && picker.locationLabel + ' · ' + displayPath,
    originPath && originPath !== displayPath && picker.originLabel + ' · ' + originPath].filter(Boolean).join('\n')
  const summary = available ? fileSummary(file, version, picker.scope) : picker.previewOnlyLabel
  return (
    <article className={css.fileRow} data-selected={!!picked}>
      <label className={css.fileLabel} title={info}>
        <input type="checkbox" aria-label={fileName} checked={!!picked} disabled={busy || (!available && !picked)}
          onChange={event => { if (versionId) picker.onToggle(fileId, versionId, event.target.checked) }} />
        <FileTypeIcon path={fileName} size={26} />
        <span className={css.fileMeta}>
          <FileName name={fileName} />
          {summary && <small>{summary}</small>}
        </span>
      </label>
      <label className={css.version}>
        <select aria-label={fileName + ' · ' + picker.versionLabel} value={versionId ?? ''}
          disabled={busy || !versions.length}
          onFocus={() => picker.onRequestVersions(fileId)}
          onChange={event => picker.onVersionChange(fileId, event.target.value)}>
          {picked && !version && <option value={picked.versionId}>v{picked.versionNumber}</option>}
          {versions.map(item => (
            <option key={item.versionId} value={item.versionId} disabled={!item.readable}>v{item.versionNumber}</option>
          ))}
        </select>
        <IconChevronDownOutlineRegular size={12} />
      </label>
      <button type="button" className={css.preview} disabled={busy || versionId === undefined}
        aria-label={picker.previewLabel + ' · ' + fileName}
        onClick={() => { if (versionId) picker.onPreview(fileId, versionId, version?.sourceExtractionId ?? picked?.sourceExtractionId) }}>
        {picker.previewLabel}
      </button>
    </article>
  )
}

function OpenResourcePicker(picker: Picker) {
  const {
    title, libraryLabel, closeLabel, confirmLabel, searchLabel, scopes, scope, searchEnabled, query, loading,
    relativePath, directories, sourceFiles, relations, selectedRelationId, files, selection, onScopeChange, onClose,
  } = picker
  const dialog = useRef<HTMLElement>(null)
  const initialCount = useRef(selection.length)
  const [pickedSources, setPickedSources] = useState<readonly LibraryFolderSource[]>([])
  const [preparing, setPreparing] = useState(false)
  const [sourceError, setSourceError] = useState(false)
  useModalLayer(dialog, true, () => { if (!preparing) onClose() })

  const confirm = async (): Promise<void> => {
    setSourceError(false)
    setPreparing(true)
    try {
      const prepared = pickedSources.length === 0 ? [] : await picker.onRegisterSources(pickedSources)
      // The files can finish registering after a different chat has replaced this picker.
      if (!dialog.current?.isConnected) return
      if (prepared === null) { setSourceError(true); return }
      const selected = new Map<string, ResourcePickerSelection>(prepared.map(({ ref, fileName, versionNumber }) => [ref.fileId,
        { fileId:ref.fileId, versionId:ref.versionId, ...citationFields(ref), fileName, versionNumber }]))
      for (const item of selection) selected.set(item.fileId, item)
      await picker.onConfirm([...selected.values()])
    } catch (_error: unknown) {
      setSourceError(true)
    } finally {
      setPreparing(false)
    }
  }

  const chosen = new Map(selection.map(item => [item.fileId, item]))
  const sources = new Set(pickedSources.map(sourceKey))
  const removeSource = (key: string) => setPickedSources(previous => previous.filter(item => sourceKey(item) !== key))
  const count = selection.length + pickedSources.length
  const folder = scope === 'folders'
  const related = scope === 'work' || scope === 'goal'
  const relation = relations.find(item => item.id === selectedRelationId)
  const scopeLabel = scopes.find(item => item.id === scope)?.label
  const ScopeIcon = scopeIcons[scope]
  const empty = !files.length && !(folder && (sourceFiles.length || directories.length))
    && !(related && !selectedRelationId && relations.length)

  return createPortal(
    <div className={ui.backdrop} role="presentation" onClick={event => {
      if (!preparing && event.target === event.currentTarget) onClose()
    }}>
      <section ref={dialog} className={[ui.dialog, modal.frame, css.dialog].join(' ')} role="dialog" aria-modal="true" aria-label={title} aria-busy={preparing}>
        <header className={css.header}>
          <h2>{title}</h2>
          {searchEnabled && <label className={ui.search + ' ' + css.search}>
            <IconSearchOutlineRegular size={16} />
            <input data-modal-autofocus aria-label={searchLabel} type="search" value={query} disabled={preparing}
              placeholder={searchLabel} onChange={event => picker.onQueryChange(event.target.value)} />
          </label>}
          <button type="button" className={css.close} aria-label={picker.dismissLabel ?? closeLabel} onClick={onClose} disabled={preparing}>
            <IconCloseOutlineRegular size={18} />
          </button>
        </header>
        <div className={css.body}>
          <nav className={css.sidebar} aria-label={libraryLabel}>
            <small>{libraryLabel}</small>
            {scopes.map(item => {
              const Icon = scopeIcons[item.id]
              return <button key={item.id} type="button" aria-current={scope === item.id ? 'page' : undefined}
                disabled={preparing} onClick={() => onScopeChange(item.id)}>
                <Icon size={17} />{item.label}
              </button>
            })}
          </nav>
          <div className={css.browser}>
            {folder && <FolderPath picker={picker} busy={preparing} />}
            {related && selectedRelationId && <div className={css.path}>
              <button type="button" className={css.back} disabled={preparing} onClick={() => onScopeChange(scope)} aria-label={picker.parentLabel}>
                <IconChevronLeftOutlineRegular size={16} />
              </button>
              <button type="button" disabled={preparing} onClick={() => onScopeChange(scope)}>{scopeLabel}</button>
              <IconChevronRightOutlineRegular size={13} /><strong title={relation?.title}>{relation?.title}</strong>
            </div>}
            <div className={css.fileList} aria-busy={loading}
              key={JSON.stringify([scope, picker.selectedRootId, relativePath, selectedRelationId, query])}>
              {related && !selectedRelationId && relations.map(item => (
                <button type="button" key={item.id} className={css.directory} disabled={preparing}
                  onClick={() => picker.onRelationChange(item.id)}>
                  <ScopeIcon size={19} /><strong title={item.title}>{item.title}</strong><IconChevronRightOutlineRegular size={15} />
                </button>
              ))}
              {folder && directories.map(directory => (
                <button key={directory.relativePath} type="button" className={css.directory} disabled={preparing}
                  onClick={() => picker.onOpenDirectory(directory.relativePath)}>
                  <FileTypeIcon kind="folder" size={26} /><strong title={directory.name}>{directory.name}</strong>
                  <IconChevronRightOutlineRegular size={15} />
                </button>
              ))}
              {folder && sourceFiles.map(file => {
                const key = sourceKey(file)
                return <article key={key} className={css.fileRow} data-selected={sources.has(key)}>
                  <label className={css.fileLabel} title={file.relativePath}>
                    <input type="checkbox" aria-label={file.name} checked={sources.has(key)} disabled={preparing}
                      onChange={event => event.target.checked ? setPickedSources(previous => [...previous, file]) : removeSource(key)} />
                    <FileTypeIcon path={file.name} size={26} />
                    <span className={css.fileMeta}><FileName name={file.name} /></span>
                  </label>
                </article>
              })}
              {files.map(file => <FileRow key={file.fileId} file={file} picked={chosen.get(file.fileId)} picker={picker} busy={preparing} />)}
              {!loading && empty && <div className={css.empty}>
                {searchEnabled && query.trim() ? <IconSearchOutlineRegular size={30} /> : <ScopeIcon size={30} />}
                <p>{picker.emptyLabel}</p>
              </div>}
              {picker.hasMore && <button type="button" className={ui.more} disabled={loading || preparing}
                onClick={picker.onLoadMore}>{picker.loadMoreLabel}</button>}
              {loading && <p className={ui.loading} role="status">{picker.loadingLabel ?? '…'}</p>}
            </div>
          </div>
        </div>
        {sourceError ? <small className={css.notice} role="alert">{picker.sourceErrorLabel}</small>
          : pickedSources.length > 0 && picker.saveNotice && <small className={css.notice} role="status">{picker.saveNotice}</small>}
        <footer className={modal.footer+' '+css.footer}>
          <span role="status">{count} {picker.selectedLabel}</span>
          {count > 0 && <div className={css.selected}>
            {pickedSources.map(file => (
              <div className={css.chip} key={sourceKey(file)} title={file.relativePath}>
                <span>{file.name}</span>
                <button type="button" disabled={preparing} aria-label={picker.removeLabel + ': ' + file.name}
                  onClick={() => removeSource(sourceKey(file))}><IconCloseOutlineRegular size={14} /></button>
              </div>
            ))}
            {selection.map(item => (
              <div className={css.chip} key={item.fileId} title={item.fileName}>
                <span>{item.fileName}</span><small>v{item.versionNumber}</small>
                <button type="button" disabled={preparing} aria-label={picker.removeLabel + ': ' + item.fileName}
                  onClick={() => picker.onToggle(item.fileId, item.versionId, false)}><IconCloseOutlineRegular size={14} /></button>
              </div>
            ))}
          </div>}
          <div className={modal.buttons+' '+css.actions}>
            <button type="button" onClick={onClose} disabled={preparing}>{closeLabel}</button>
            <button type="button" className={modal.primary} onClick={() => { void confirm() }}
              disabled={preparing || (count === 0 && initialCount.current === 0)}>{confirmLabel}{preparing ? '…' : ''}</button>
          </div>
        </footer>
      </section>
    </div>, document.body
  )
}
