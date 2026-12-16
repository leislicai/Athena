/** Exact-version text reader for the library and message citations. */

import { useEffect, useRef, useState } from 'react'
import { IconCloseOutlineRegular, useModalLayer } from '@athena/platform/client-ui-primitives'
import type { AthenaDocumentBlockValue, AthenaExtractionState } from '@athena/contracts'
import ui from '../theme/page.module.css'
import css from './resource-reader.module.css'

/** Presentation state for a single selected immutable version. */
export interface ResourceReaderProps {
  readonly identity: string
  readonly fileName: string
  readonly versionNumber: number
  readonly displayPath: string
  readonly originPath?: string
  readonly versionLabel: string
  readonly locationLabel: string
  readonly originLabel: string
  readonly loadingLabel: string
  readonly unavailableLabel: string
  readonly retryLabel?: string
  readonly onRetry?: () => void
  readonly linesLabel: string
  readonly continueLabel: string
  readonly closeLabel: string
  readonly openSourceLabel: string
  readonly downloadLabel: string
  readonly revealLabel: string
  readonly extractingLabel: string
  readonly extractionErrorLabel: string
  readonly quoteLabel?: string
  readonly text?: string
  readonly blocks?: readonly AthenaDocumentBlockValue[]
  readonly extractionState?: AthenaExtractionState | null
  readonly lineCount?: number
  readonly loading: boolean
  readonly readable: boolean
  readonly hasMore: boolean
  readonly onClose: () => void
  readonly onOpenSource?: () => void
  readonly onDownload?: () => void
  readonly onRevealVersion?: () => void
  readonly onQuote?: (excerpt: string, citation?: { readonly blockIds: readonly string[]; readonly location?: AthenaDocumentBlockValue['location'] }) => void
  readonly onReadMore: () => void
}

/** Displays only the exact version content supplied by the library Remote. */
export function ResourceReader({
  identity,
  fileName,
  versionNumber,
  displayPath,
  originPath,
  versionLabel,
  locationLabel,
  originLabel,
  loadingLabel,
  unavailableLabel, retryLabel, onRetry,
  linesLabel,
  continueLabel,
  closeLabel,
  openSourceLabel,
  downloadLabel,
  revealLabel,
  extractingLabel,
  extractionErrorLabel,
  quoteLabel,
  text,
  blocks = [],
  extractionState,
  lineCount,
  loading,
  readable,
  hasMore,
  onClose,
  onOpenSource,
  onDownload,
  onRevealVersion,
  onQuote,
  onReadMore,
}: ResourceReaderProps) {
  const dialog = useRef<HTMLElement>(null)
  useModalLayer(dialog, true, onClose)
  const [selection, setSelection] = useState<{ readonly identity: string; readonly sourceText: string; readonly excerpt: string
    readonly blockIds: readonly string[]; readonly location?: AthenaDocumentBlockValue['location'] } | null>(null)
  const selectedText = selection?.identity === identity && selection.sourceText === (blocks.length > 0 ? blocks.map(block => block.text).join('\n') : text)
    ? selection.excerpt : ''
  const rememberSelection = (): void => {
    const fullText = blocks.length > 0 ? blocks.map(block => block.text).join('\n') : text ?? ''
    const excerpt = window.getSelection()?.toString().trim() ?? ''
    if (excerpt === '') { setSelection(null); return }
    const range = window.getSelection()?.getRangeAt(0)
    const selectedBlocks = range === undefined ? [] : blocks.filter((block) => {
      const element = document.getElementById(`resource-block-${block.blockId}`)
      return element !== null && range.intersectsNode(element)
    })
    setSelection({ identity, sourceText: fullText, excerpt, blockIds: selectedBlocks.map(block => block.blockId),
      ...(selectedBlocks[0] === undefined ? {} : { location: selectedBlocks[0].location }) })
  }
  const retryExtraction = extractionState === 'not_extracted' || extractionState === 'extracting'
  const failedExtraction = extractionState === 'failed' || extractionState === 'unsupported' || extractionState === 'no_text'
  useEffect(() => { setSelection(null) }, [identity, text])
  return (
    <div className={`${ui.backdrop} ${css.backdrop}`} role="presentation" onMouseDown={(event) => {
      if (event.target === event.currentTarget) onClose()
    }}>
      <section ref={dialog} className={`${ui.dialog} ${css.reader}`} role="dialog" aria-modal="true" aria-label={fileName}>
        <header className={css.header}>
          <div className={css.title}>
            <h2>{fileName}</h2>
            <span>{versionLabel} {versionNumber}</span>
          </div>
          <button type="button" className={css.close} aria-label={closeLabel} onClick={onClose}><IconCloseOutlineRegular size={18} /></button>
        </header>
        <div className={css.path}>
          <p><span>{locationLabel}</span>{displayPath}</p>
          {originPath === undefined || originPath === displayPath ? null : (
            <p><span>{originLabel}</span>{originPath}</p>
          )}
        </div>
        {loading ? <div className={css.message}>{loadingLabel}</div>
          : retryExtraction ? <div className={css.message}>{extractingLabel}</div>
            : !readable || text === undefined ? <div className={css.message}>{unavailableLabel} {onRetry && retryLabel ? <button type="button" onClick={onRetry}>{retryLabel}</button> : null}</div>
              : (
                <>
                  {lineCount === undefined ? null : <div className={css.lineCount}>{lineCount} {linesLabel}</div>}
                  {blocks.length > 0 ? <div className={css.text} onMouseUp={rememberSelection}>
                    {blocks.map(block => <article id={`resource-block-${block.blockId}`} data-resource-block={block.blockId} key={block.blockId}>
                      <small className={css.blockLocation}>{formatLocation(block.location)}</small>
                      <p>{block.text}</p>
                    </article>)}
                  </div> : <pre className={css.text} onMouseUp={rememberSelection}>{text}</pre>}
                  {hasMore ? <button type="button" className={css.continue} disabled={loading} onClick={onReadMore}>{continueLabel}</button> : null}
                </>
              )}
        {failedExtraction ? <div className={css.message}>{extractionErrorLabel}</div> : null}
        {retryExtraction && !loading ? <button type="button" className={css.continue} onClick={onReadMore}>{continueLabel}</button> : null}
        {onOpenSource === undefined && onQuote === undefined && onDownload === undefined && onRevealVersion === undefined ? null : (
          <footer className={css.footer}>
            {onQuote === undefined || quoteLabel === undefined ? null : <button type="button" className={ui.primary} disabled={selectedText === ''}
              onClick={() => { if (selectedText !== '') onQuote(selectedText, selection === null ? undefined : {
                blockIds: selection.blockIds, ...(selection.location === undefined ? {} : { location: selection.location }),
              }) }}>{quoteLabel}</button>}
            {onOpenSource === undefined ? null : <button type="button" onClick={onOpenSource}>{openSourceLabel}</button>}
            {onDownload === undefined ? null : <button type="button" onClick={onDownload}>{downloadLabel}</button>}
            {onRevealVersion === undefined ? null : <button type="button" onClick={onRevealVersion}>{revealLabel}</button>}
          </footer>
        )}
      </section>
    </div>
  )
}

function formatLocation(location: AthenaDocumentBlockValue['location']): string {
  switch (location.kind) {
    case 'pdf-page': return `PDF · ${location.page}`
    case 'docx-paragraph': return `Paragraph ${location.paragraph}`
    case 'docx-table-cell': return `Table ${location.table} · ${location.row}:${location.cell}`
    case 'xlsx-range': return `${location.sheet} · ${location.range}`
    case 'pptx-shape': return `Slide ${location.slide} · ${location.shapeName ?? location.shapeId}`
  }
}
