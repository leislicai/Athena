/** Exact-version text reader for the library and message citations. */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { IconCloseOutlineRegular, MarkdownText, useModalLayer } from '@athena/platform/client-ui-primitives'
import type { AthenaDocumentBlockValue, AthenaExtractionState } from '@athena/contracts'
import type { AthenaKey } from '../locales.ts'
import { BinaryPreview, type PreviewLoader } from './binary-preview.tsx'
import { markdownQuote } from './markdown-quote.ts'
import ui from '../theme/page.module.css'
import css from './resource-reader.module.css'

type FileAction = () => void | Promise<boolean>

/** Presentation state for a single selected immutable version. */
export interface ResourceReaderProps {
  readonly t: (key: AthenaKey) => string
  readonly loadPreview?: PreviewLoader
  readonly identity: string
  readonly fileName: string
  readonly versionNumber: number
  readonly currentVersionNumber?: number
  readonly displayPath: string
  readonly originPath?: string
  readonly relatedWork?: string | undefined
  readonly sourceNotice?: string | undefined
  readonly previewOnly?: boolean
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
  readonly pageError?: boolean
  readonly readable: boolean
  readonly hasMore: boolean
  readonly onClose: () => void
  readonly onOpenSource?: FileAction
  readonly onDownload?: FileAction
  readonly onRevealVersion?: FileAction
  readonly onJoin?: () => void
  readonly onQuote?: (excerpt: string, citation?: { readonly blockIds: readonly string[]; readonly location?: AthenaDocumentBlockValue['location'] }) => void
  readonly onReadMore: () => void
}

/** Displays only the exact version content supplied by the library Remote. */
export function ResourceReader({
  t,
  identity, loadPreview,
  fileName,
  versionNumber, currentVersionNumber,
  displayPath,
  originPath, relatedWork, sourceNotice, previewOnly,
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
  loading, pageError,
  readable,
  hasMore,
  onClose,
  onOpenSource,
  onDownload,
  onRevealVersion,
  onJoin, onQuote,
  onReadMore,
}: ResourceReaderProps) {
  const [expanded,expand]=useState(false)
  const dialog = useRef<HTMLElement>(null)
  useModalLayer(dialog, true, onClose)
  const markdown = /\.(md|markdown)$/iu.test(fileName) && blocks.length === 0 && readable
  const [sourceMode, setSourceMode] = useState(false)
  const visual = !!loadPreview && /\.(docx?|pptx?|xlsx?|csv|tsv|pdf|png|jpe?g|webp|gif|bmp|ico|svg)$/iu.test(fileName)
  const textView = markdown || (visual && /\.(docx|pptx|xlsx|csv|tsv|pdf)$/iu.test(fileName))
  const rich = visual || markdown
  const showVisual = visual && !sourceMode
  const preview = markdown && !sourceMode
  const labels = useMemo(() => ({ code: { copyLabel: t('reply.copy'), copiedLabel: t('reply.copied') },
    footnotes: t('reply.footnotes') }), [t])
  const [selection, setSelection] = useState<{ readonly excerpt: string
    readonly blockIds: readonly string[]; readonly location?: AthenaDocumentBlockValue['location'] } | null>(null)
  const [hint, setHint] = useState<AthenaKey | null>(null)
  const [fileAction, setFileAction] = useState<'busy' | 'failed' | null>(null)
  function actionProps(action: FileAction) {
    return { disabled: fileAction === 'busy', onClick: async () => {
      if (fileAction === 'busy') return
      setFileAction('busy')
      try {
        setFileAction(await action() === false ? 'failed' : null)
      } catch {
        setFileAction('failed')
      }
    } }
  }
  const selectedText = selection?.excerpt ?? ''
  const canQuote = !!onQuote && !showVisual
  const rememberSelection = useCallback(() => {
    if (!canQuote) return
    setSelection(null)
    setHint(null)
    const current = dialog.current?.ownerDocument.getSelection()
    if (current?.rangeCount !== 1 || current.isCollapsed) return
    const range = current.getRangeAt(0)
    const root = dialog.current?.querySelector('[data-reader-content]')
    if (!root?.contains(range.commonAncestorContainer)) return
    // Office addresses are labels, not document text. Clip each paragraph to
    // the selected range and use the same separator as the host validator.
    const parts = blocks.length ? documentSelection(root, range, blocks) : []
    const selected = (blocks.length ? parts.map(p => p.text).join('\n') : current.toString()).trim()
    if (!selected) return
    if (selected.length > 2000) { setHint('library.readerQuoteLimit'); return }
    const excerpt = preview ? markdownQuote(text ?? '', range) : selected
    if (!excerpt) { setHint('library.readerQuoteSource'); return }
    setSelection({ excerpt, blockIds: parts.map(p => p.block.blockId),
      ...(parts[0] === undefined ? {} : { location: parts[0].block.location }) })
  }, [canQuote, preview, text, blocks])
  useEffect(() => {
    if (!canQuote) return
    const owner = dialog.current?.ownerDocument
    // Keyboard, touch and assistive selection need not produce a mouseup in the reader.
    let pending: ReturnType<typeof setTimeout> | undefined
    const changed = () => {
      clearTimeout(pending)
      pending = setTimeout(rememberSelection, 80)
    }
    owner?.addEventListener('selectionchange', changed)
    return () => {
      clearTimeout(pending)
      owner?.removeEventListener('selectionchange', changed)
    }
  }, [canQuote, rememberSelection])
  const selectionEvents = { 'data-reader-content': true, onMouseUp: rememberSelection, onKeyUp: rememberSelection }
  const retryExtraction = extractionState === 'not_extracted' || extractionState === 'extracting'
  const failedExtraction = extractionState === 'failed' || extractionState === 'unsupported' || extractionState === 'no_text'
  const historical = currentVersionNumber !== undefined && currentVersionNumber !== versionNumber
  const hasContent = !!text || !!lineCount || blocks.length > 0
  const readFailure = pageError && !loading ? (
    <div role="alert" className={hasContent ? css.pageError : css.message}>
      {hasContent ? t('library.readerPageError') : unavailableLabel}
      {retryLabel && <button type="button" onClick={onReadMore}>{retryLabel}</button>}
    </div>
  ) : null
  useEffect(() => { setSourceMode(false) }, [identity])
  useEffect(() => { setSelection(null); setHint(null) }, [identity, text, sourceMode])
  const fileInfo = <>
    {relatedWork && <p><span>{t('library.workSource')}</span>{relatedWork}</p>}
    <p><span>{locationLabel}</span>{displayPath}</p>
    {originPath && originPath !== displayPath && <p><span>{originLabel}</span>{originPath}</p>}
  </>
  return createPortal(
    <div className={`${ui.backdrop} ${css.backdrop}`} role="presentation" data-expanded={expanded} onClick={(event) => {
      if (event.target === event.currentTarget) onClose()
    }}>
      <section ref={dialog} className={`${ui.dialog} ${css.reader} ${visual ? css.wide : ''}`} role="dialog" aria-modal="true" aria-label={fileName}>
        <header className={css.header}>
          <div className={css.title}>
            <h2 title={fileName}>{fileName}</h2>
            <span data-historical={historical}>
              {historical && t('library.readerHistorical') + ' '}v{versionNumber}
            </span>
          </div>
          {rich && <>
            {textView && <div className={css.modes}>
              <button type="button" aria-pressed={!sourceMode} onClick={() => setSourceMode(false)}>{t('library.readerPreview')}</button>
              <button type="button" aria-pressed={sourceMode} onClick={() => setSourceMode(true)}>{t(markdown ? 'library.readerSource' : 'library.readerText')}</button>
            </div>}
            {onDownload && <button type="button" className={css.download} aria-label={downloadLabel}
              {...actionProps(onDownload)}>{t('library.readerSave')}</button>}
          </>}
          <button type="button" className={css.close} aria-label={expanded?t('library.shrink'):t('library.showFull')} onClick={()=>expand(!expanded)}>{expanded?'↙':'↗'}</button>
          <button type="button" data-modal-autofocus className={css.close} aria-label={closeLabel} onClick={onClose}><IconCloseOutlineRegular size={18} /></button>
        </header>
        {rich ? <details className={css.metadata}>
          <summary>{t('library.readerDetails')}</summary>
          <div className={css.path}>
            <p><span>{t('library.name')}</span>{fileName}</p>
            <p>{versionLabel} {versionNumber}{lineCount !== undefined && !hasMore && ` · ${lineCount} ${linesLabel}`}</p>
            {fileInfo}
            {onOpenSource && <button type="button" {...actionProps(onOpenSource)}>{openSourceLabel}</button>}
            {onRevealVersion && <button type="button" {...actionProps(onRevealVersion)}>{revealLabel}</button>}
          </div>
        </details> : <div className={css.path}>{fileInfo}</div>}
        {fileAction === 'failed' && <div role="alert" className={css.notice}>{t('library.readerActionError')}</div>}
        {sourceNotice && <div role="status" className={css.notice}>{sourceNotice}</div>}
        {previewOnly && <div className={css.notice}>{t('library.previewOnly')}</div>}
        {showVisual && loadPreview ? <BinaryPreview key={identity} identity={identity} fileName={fileName} load={loadPreview} t={t} />
          : loading && !hasContent ? <div role="status" className={css.message}>{loadingLabel}</div>
          : readFailure && !hasContent ? readFailure
          : retryExtraction ? <div className={css.message}>{extractingLabel}</div>
            : !readable || text === undefined ? <div className={css.message}>{unavailableLabel} {onRetry && retryLabel ? <button type="button" onClick={onRetry}>{retryLabel}</button> : null}</div>
              : (
                <>
                  {markdown || lineCount === undefined ? null : <div className={css.lineCount}>{lineCount} {linesLabel}</div>}
                  {blocks.length > 0 ? <div className={css.text} {...selectionEvents}>
                    {blocks.map(block => <article id={`resource-block-${block.blockId}`} data-resource-block={block.blockId} key={block.blockId}>
                      <small className={css.blockLocation}>{formatLocation(block.location)}</small>
                      <p>{block.text}</p>
                    </article>)}
                  </div> : preview ? <div className={css.document} {...selectionEvents}>
                    <MarkdownText text={text} labels={labels} streaming={hasMore} omitHtml />
                  </div> : <pre className={css.text} {...selectionEvents}>{text}</pre>}
                  {readFailure ?? (hasMore ? <button type="button" className={css.continue} disabled={loading} onClick={onReadMore}>{loading ? loadingLabel : continueLabel}</button> : null)}
                </>
              )}
        {!showVisual && !pageError && failedExtraction ? <div className={css.message}>{extractionErrorLabel}</div> : null}
        {!showVisual && !pageError && retryExtraction && !loading ? <button type="button" className={css.continue} onClick={onReadMore}>{continueLabel}</button> : null}
        {showVisual && textView && onQuote && readable && <div className={css.notice}>{t('library.previewQuote')}</div>}
        {!onJoin && !canQuote && (rich || (!onOpenSource && !onDownload && !onRevealVersion)) ? null : (
          <footer className={css.footer}>
            {hint && <span role="status" className={css.hint}>{t(hint)}</span>}
            {onQuote === undefined || quoteLabel === undefined ? null : <button type="button" className={ui.primary} onMouseDown={event => event.preventDefault()} disabled={selectedText === ''}
              onClick={() => { if (selectedText !== '') onQuote(selectedText, selection === null ? undefined : {
                blockIds: selection.blockIds, ...(selection.location === undefined ? {} : { location: selection.location }),
              }) }}>{quoteLabel}</button>}
            {onJoin && <button type="button" className={ui.primary} onClick={onJoin}>{t('library.join')}</button>}
            {rich || onOpenSource === undefined ? null : <button type="button" {...actionProps(onOpenSource)}>{openSourceLabel}</button>}
            {rich || onDownload === undefined ? null : <button type="button" {...actionProps(onDownload)}>{downloadLabel}</button>}
            {rich || onRevealVersion === undefined ? null : <button type="button" {...actionProps(onRevealVersion)}>{revealLabel}</button>}
          </footer>
        )}
      </section>
    </div>, document.body
  )
}

function documentSelection(root: Element, range: Range, blocks: readonly AthenaDocumentBlockValue[]) {
  const parts: { block: AthenaDocumentBlockValue; text: string }[] = []
  root.querySelectorAll('article[data-resource-block] > p').forEach((paragraph, index) => {
    const block = blocks[index]
    if (!block || block.blockId !== paragraph.parentElement?.getAttribute('data-resource-block') || !range.intersectsNode(paragraph)) return
    const clipped = paragraph.ownerDocument.createRange()
    clipped.selectNodeContents(paragraph)
    if (paragraph.contains(range.startContainer)) clipped.setStart(range.startContainer, range.startOffset)
    if (paragraph.contains(range.endContainer)) clipped.setEnd(range.endContainer, range.endOffset)
    const text = clipped.toString()
    if (text || !block.text) parts.push({block, text})
  })
  return parts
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
