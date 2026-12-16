/** Standalone DSH document bodies. No workspace-path RPC, sidebar, or session tab is needed. */
import { lazy, Suspense, useEffect, useMemo, useState, type CSSProperties, type ComponentType, type ReactNode } from 'react'
import { LazyPdfBody } from '@athena/platform/preview/pdf/LazyPdfBody.tsx'
import type { PdfView } from '@athena/platform/preview/pdf/store.ts'
import { ZoomViewport, zoomSurfaceClass } from '@athena/platform/preview/zoom/ZoomViewport.tsx'
import type { ZoomPreference } from '@athena/platform/preview/zoom/types.ts'
import { excelFormat } from '@athena/platform/preview/excel/format.ts'
import { bindImagePan } from '@athena/platform/preview/image/pan.ts'
import { en as pdfEn, zh as pdfZh } from '@athena/platform/preview/pdf/locales.ts'
import { en as excelEn, zh as excelZh } from '@athena/platform/preview/excel/locales.ts'
import { en as imageEn, zh as imageZh } from '@athena/platform/preview/image/locales.ts'

const limits = { maxBytes: 16 * 1024 * 1024, maxCells: 250000, timeoutMs: 15000 }
const noop = () => {}
type Props = { fileName: string; data: Uint8Array; signal: AbortSignal; english: boolean }
type Body = { content: { kind: 'bytes'; data: Uint8Array<ArrayBuffer> }; t: ReturnType<typeof labels> }
function labels(dictionary: Record<string, string>) {
  return (key: string, values: Record<string, unknown> = {}) =>
    (dictionary[key] ?? key).replace(/\{(\w+)\}/gu, (_, name: string) => String(values[name] ?? ''))
}

// Narrow the sidebar slot contract to the seats consumed by the pinned PDF and spreadsheet bodies.
type Tab = { id: string; signal: AbortSignal }
type PdfSeats = Body & {
  useTabInfo: () => { tab: Tab }
  useStore: <T,>(select: (state: { byTab: Record<string, PdfView> }) => T) => T
  actions: { page: (id: string, page: number) => void; zoom: (id: string, value: ZoomPreference) => void }
  ZoomViewport: typeof ZoomViewport; zoomSurfaceClass: string; retainTab: typeof noop; scrollportRef: typeof noop
}
const Pdf = LazyPdfBody as unknown as ComponentType<PdfSeats>
const Sheet = lazy(async () => ({
  default: (await import('@athena/platform/preview/excel/excel.tsx')).ExcelBody as unknown as
    ComponentType<Body & { limits: typeof limits; format: ReturnType<typeof excelFormat>; loading: ReactNode }>,
}))

export default function DocumentView({ fileName, data, signal, english }: Props) {
  const [view, setView] = useState<PdfView>({ page: 1 })
  const actions = useMemo(() => ({
    page: (_: string, page: number) => setView(v => v.page === page ? v : { ...v, page }),
    zoom: (_: string, zoom: ZoomPreference) => setView(v => ({ ...v, zoom })),
  }), [])
  const content = useMemo(() => ({ kind: 'bytes' as const, data: data.buffer instanceof ArrayBuffer
    ? data as Uint8Array<ArrayBuffer> : new Uint8Array(data) }), [data])
  if (/\.(docx?|pptx?|pdf)$/iu.test(fileName)) {
    return <Pdf content={content} t={labels(english ? pdfEn : pdfZh)} actions={actions} retainTab={noop} scrollportRef={noop}
      useTabInfo={() => ({ tab: { id: 'reader', signal } })} useStore={select => select({ byTab: { reader: view } })}
      ZoomViewport={ZoomViewport} zoomSurfaceClass={zoomSurfaceClass} />
  }
  if (/\.(xlsx?|csv|tsv)$/iu.test(fileName)) {
    const t = labels(english ? excelEn : excelZh)
    const loading = <p role="status">{t('loading')}</p>
    return <Suspense fallback={loading}><Sheet content={content} format={excelFormat(fileName)} limits={limits} t={t} loading={loading} /></Suspense>
  }
  return <Picture name={fileName} content={content} t={labels(english ? imageEn : imageZh)} signal={signal} />
}

/** A static img keeps SVG outside the application DOM. Blob URLs live only as long as the reader. */
function Picture({ content, name, signal, t }: Body & { name: string; signal: AbortSignal }) {
  const [url, setUrl] = useState('')
  const [width, setWidth] = useState<number>()
  const [preference, setPreference] = useState<ZoomPreference>({ kind: 'fit-width' })
  const [element, setElement] = useState<HTMLImageElement | null>(null)
  useEffect(() => {
    const ext = name.split('.').pop()!.toLowerCase()
    const type = ext === 'svg' ? 'image/svg+xml' : ext === 'jpg' ? 'image/jpeg' : ext === 'ico' ? 'image/x-icon' : 'image/' + ext
    const source = URL.createObjectURL(new Blob([content.data], { type }))
    setUrl(source)
    return () => URL.revokeObjectURL(source)
  }, [name, content])
  useEffect(() => element ? bindImagePan(element) : undefined, [element])
  if (width === 0) return <p role="alert">{t('failed')}</p>
  return <ZoomViewport preference={preference} intrinsicWidth={width} signal={signal} scrollportRef={noop}
    labels={{ controls: t('zoomControls'), menu: t('zoomMenu'), out: t('zoomOut'), into: t('zoomIn'),
      fitWidth: t('zoomFitWidth'), value: percent => t('zoomValue', { percent }) }} onPreference={setPreference}>
    <div data-image-preview data-document-zoom-surface className={zoomSurfaceClass}
      style={{ '--document-zoom-width': `${width ?? 0}px` } as CSSProperties}>
      {url && <img ref={setElement} src={url} draggable={false} alt={t('preview', { name })} referrerPolicy="no-referrer"
        onLoad={e => setWidth(e.currentTarget.naturalWidth)} onError={() => setWidth(0)} />}
    </div>
  </ZoomViewport>
}
