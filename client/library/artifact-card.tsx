/** A persisted artifact projection whose controls always target the displayed version. */

import { useEffect, useRef, useState, type ReactNode } from 'react'
import type { AthenaArtifactValue, AthenaArtifactVersionValue } from '@athena/contracts'
import css from './artifact-card.module.css'

export interface ArtifactCardProps {
  readonly artifact: AthenaArtifactValue
  readonly versions: readonly AthenaArtifactVersionValue[]
  readonly chat?: boolean
  readonly workDetailsLabel?: string
  readonly compact?: boolean
  readonly moreLabel?: string
  readonly stateLabel?: string
  readonly children?: ReactNode
  readonly preview?: (fileId: string, versionId: string, office: boolean) => Promise<string>
  readonly processLabel: string
  readonly deliverableLabel: string
  readonly versionLabel: string
  readonly openLabel: string
  readonly versionsLabel: string
  readonly relatedWorkLabel: string
  readonly sourceLabel: string
  readonly formatLabel: string
  readonly otherFormatLabel: string
  readonly createdLabel: string
  readonly inputsLabel: string
  readonly continueWorkLabel?: string
  readonly newWorkLabel?: string
  readonly sourceValue?: string
  readonly onOpenVersion: (fileId: string, versionId: string) => void
  readonly onLoadVersions: () => void
  readonly onOpenWork: (taskId: string) => void
  readonly onOpenInputs: (taskId: string, executionId: string, snapshotId: string) => void
  readonly onContinueWork?: (taskId: string, executionId: string) => void
  readonly onStartNewWork?: (fileId: string, versionId: string) => void
}

/**
 * @param props - Short extract of the version shown on the cover.
 * @returns The text of this file, with an optional title and simple Markdown table.
 */
export function PagePreview({ body, name }: { readonly body: string; readonly name: string }) {
  const lines = body.split('\n').map(line => line.trim()).filter(Boolean)
  const title = lines[0] && lines[0].length < 36 && !lines[0].startsWith('|')
    ? lines.shift() : name.replace(/\.[^.]+$/u, '')
  return <span className={css.paper} aria-hidden="true">
    <strong>{title}</strong>
    {lines.map((line, i) => {
      if (!line.startsWith('|')) return <span key={i}>{line}</span>
      if (/^[|:\s-]+$/u.test(line)) return null
      return <span className={css.cells} key={i}>{line.replace(/^\||\|$/gu, '').split('|').map((cell, j) =>
        <span key={j}>{cell.trim()}</span>)}</span>
    })}
  </span>
}

function artifactFormat(artifact: AthenaArtifactValue, otherFormatLabel: string): string {
  const mime = artifact.mimeType.toLowerCase()
  const name = artifact.name.toLowerCase()
  return mime === 'application/pdf' || name.endsWith('.pdf') ? 'PDF'
    : mime.includes('wordprocessingml') || mime.includes('msword') || name.endsWith('.doc') || name.endsWith('.docx') ? 'Word'
      : mime.includes('spreadsheetml') || mime.includes('ms-excel') || name.endsWith('.xls') || name.endsWith('.xlsx') ? 'Excel'
        : mime.includes('presentationml') || mime.includes('ms-powerpoint') || name.endsWith('.ppt') || name.endsWith('.pptx') ? 'PowerPoint'
          : name.endsWith('.md') || mime.includes('markdown') ? 'Markdown'
            : mime.startsWith('text/') || name.endsWith('.txt') ? 'TXT' : otherFormatLabel
}

type FileLinkProps = Required<Pick<ArtifactCardProps, 'artifact' | 'stateLabel' | 'openLabel' | 'otherFormatLabel' | 'onOpenVersion'>>

/** A single target for the exact file reviewed in the work drawer. */
export function ArtifactLink({ artifact, stateLabel, openLabel, otherFormatLabel, onOpenVersion }: FileLinkProps) {
  const format = artifactFormat(artifact, otherFormatLabel)
  return <button type="button" className={`${css.card} ${css.cover} ${css.fileLink}`} data-compact="true"
    aria-label={openLabel + ' ' + artifact.name} onClick={() => onOpenVersion(artifact.fileId, artifact.versionId)}>
    <span className={css.sheet} aria-hidden="true">{format === 'Markdown' ? 'MD' : format === otherFormatLabel ? 'FILE' : format}</span>
    <span className={css.info}>
      <span className={css.heading}><strong>{artifact.name}</strong><span>{stateLabel}</span></span>
    </span>
    <span className={css.open}>{openLabel}</span>
  </button>
}

export function ArtifactCard({ artifact, chat = false, compact = false, workDetailsLabel, moreLabel, stateLabel, children, preview, versions, processLabel, deliverableLabel, versionLabel, openLabel,
  versionsLabel, relatedWorkLabel, sourceLabel, formatLabel, otherFormatLabel, createdLabel, sourceValue, inputsLabel, onOpenVersion, onLoadVersions, onOpenWork,
  continueWorkLabel, newWorkLabel, onOpenInputs, onContinueWork, onStartNewWork }: ArtifactCardProps) {
  const [expanded, setExpanded] = useState(false)
  const [historyOpen, setHistoryOpen] = useState(false)
  const format = artifactFormat(artifact, otherFormatLabel)
  const [excerpt, setExcerpt] = useState<{ version: string; text: string }>()
  const cover = useRef<HTMLButtonElement>(null)
  const { fileId, versionId } = artifact
  useEffect(() => {
    if (preview === undefined || cover.current === null || format === otherFormatLabel) return
    let active = true
    const show = () => { void preview(fileId, versionId, format !== 'Markdown' && format !== 'TXT')
      .then(text => { if (active) setExcerpt({ version: versionId, text }) }, () => undefined) }
    const observer = typeof IntersectionObserver === 'undefined' ? undefined
      : new IntersectionObserver(entries => {
        if (entries.some(entry => entry.isIntersecting)) { observer?.disconnect(); show() }
      })
    if (observer === undefined) show()
    else observer.observe(cover.current)
    return () => { active = false; observer?.disconnect() }
  }, [fileId, versionId, format, otherFormatLabel, preview])
  const body = excerpt?.version === versionId ? excerpt.text : ''
  return (
    <article className={css.card} data-chat-card={chat} data-compact={compact}>
      <button type="button" className={css.cover} ref={cover} onClick={() => onOpenVersion(fileId, versionId)}
        aria-label={openLabel + ' ' + artifact.name + ' v' + String(artifact.versionNumber)}>
        {chat && body && <PagePreview body={body} name={artifact.name}/>}
        <span className={css.sheet} aria-hidden="true">{format === 'Markdown' ? 'MD' : format === otherFormatLabel ? 'FILE' : format}</span>
        <span className={css.info}>
          <span className={css.heading}><strong>{artifact.name}</strong>
            <span>{stateLabel ?? (artifact.kind === 'process' ? processLabel : deliverableLabel)} · v{artifact.versionNumber}</span>
          </span>
          {chat ? null : body ? <span className={css.excerpt}>{body}</span> : <small>{formatLabel} · {format}</small>}
        </span>
      </button>
      {chat && <button type="button" className={css.options} onClick={() => setExpanded(value => !value)}
        aria-label={moreLabel} title={moreLabel} aria-expanded={expanded}>⋯</button>}
      <div className={css.actions} hidden={chat && !expanded}>
        <button type="button" onClick={() => onOpenVersion(artifact.fileId, artifact.versionId)}>{openLabel}</button>
        <button type="button" aria-expanded={historyOpen} onClick={() => {
          const next = !historyOpen
          setHistoryOpen(next)
          if (next && versions.length === 0) onLoadVersions()
        }}>{versionsLabel}</button>
        {workDetailsLabel && <button type="button" onClick={() => onOpenWork(artifact.taskId)}>{workDetailsLabel}</button>}
        <details className={css.more}>
          <summary>{relatedWorkLabel}</summary>
          {artifact.description === '' ? null : <p>{artifact.description}</p>}
          <small>{createdLabel} · {new Date(artifact.createdAt).toLocaleString()}</small>
          {sourceValue === undefined ? null : <small>{sourceLabel} · {sourceValue}</small>}
          {!workDetailsLabel && <button type="button" onClick={() => onOpenWork(artifact.taskId)}>{relatedWorkLabel}</button>}
        {onContinueWork === undefined || continueWorkLabel === undefined ? null : (
          <button type="button" onClick={() => onContinueWork(artifact.taskId, artifact.executionId)}>{continueWorkLabel}</button>
        )}
        {onStartNewWork === undefined || newWorkLabel === undefined ? null : (
          <button type="button" onClick={() => onStartNewWork(artifact.fileId, artifact.versionId)}>{newWorkLabel}</button>
        )}
        {artifact.requestSnapshotId === undefined && artifact.baselineId === undefined ? null : (
          <button type="button" onClick={() => onOpenInputs(artifact.taskId, artifact.executionId,
            artifact.requestSnapshotId ?? artifact.baselineId!)}>{inputsLabel}</button>
        )}
        </details>
      </div>
      {children}
      {historyOpen && (!chat || expanded) ? (
        <ul className={css.versions}>
          {versions.map(version => (
            <li key={`${version.fileId}:${version.versionId}`}>
              <span>{versionLabel} {version.versionNumber}</span>
              <button type="button" onClick={() => onOpenVersion(version.fileId, version.versionId)}>{openLabel}</button>
            </li>
          ))}
        </ul>
      ) : null}
    </article>
  )
}
