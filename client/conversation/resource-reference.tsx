/** User-facing citation card for a file version referenced in a message. */

import css from './resource-reference.module.css'

/** Display projection consumed by the conversation transcript. */
export interface ResourceReferenceProps {
  readonly fileName: string
  readonly versionNumber: number
  readonly excerpt?: string
  readonly versionLabel: string
  readonly openLabel: string
  readonly onOpen: () => void
}

/** A persistent message citation; never exposes internal file/version IDs. */
export function ResourceReference({
  fileName,
  versionNumber,
  excerpt,
  versionLabel,
  openLabel,
  onOpen,
}: ResourceReferenceProps) {
  return (
    <button type="button" className={css.reference} onClick={onOpen} aria-label={`${openLabel}: ${fileName}`}>
      <span className={css.fileMark} aria-hidden="true">文</span>
      <span className={css.content}>
        <span className={css.heading}>
          <strong>{fileName}</strong>
          <span className={css.version}>{versionLabel} {versionNumber}</span>
        </span>
        {excerpt === undefined || excerpt === '' ? null : <span className={css.excerpt}>{excerpt}</span>}
      </span>
      <span className={css.open} aria-hidden="true">↗</span>
    </button>
  )
}
