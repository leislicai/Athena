/** Formatted assistant prose and charts for Athena conversation surfaces. */

import { memo, useMemo, useState } from 'react'
import { readingParagraphs } from '../state/conversation/paragraphs.ts'
import { MarkdownText } from '@athena/platform/client-ui-primitives'
import type { AthenaKey } from '../locales.ts'
import css from './reply-content.module.css'

type ReplyChart = {
  readonly type: 'bar' | 'line'
  readonly title: string
  readonly unit?: string
  readonly labels: readonly string[]
  readonly values: readonly number[]
}
type ReplyBlock = { kind: 'text' | 'chart'; text: string; complete: boolean }

function replyBlocks(text: string): ReplyBlock[] {
  const blocks: ReplyBlock[] = []
  let marker = ''
  let chart = false
  let buffer = ''
  for (const chunk of text.match(/[^\n]*\n|[^\n]+$/g) ?? []) {
    const fence = /^ {0,3}(`{3,}|~{3,})([^\r\n]*)/.exec(chunk)
    const run = fence?.[1] ?? ''
    const info = fence?.[2]?.trim() ?? ''
    if (marker === '' && run !== '') {
      marker = run
      chart = info === 'athena-chart'
      if (chart) {
        if (buffer.trim() !== '') blocks.push({ kind: 'text', text: buffer, complete: true })
        buffer = ''
        continue
      }
    } else if (marker !== '' && run[0] === marker[0] && run.length >= marker.length && info === '') {
      marker = ''
      if (chart) {
        blocks.push({ kind: 'chart', text: buffer, complete: true })
        buffer = ''
        chart = false
        continue
      }
    }
    buffer += chunk
  }
  if (buffer !== '' || chart) blocks.push({ kind: chart ? 'chart' : 'text', text: buffer, complete: false })
  return blocks
}

function parseChart(text: string): ReplyChart | null {
  if (text.length > 12000) return null
  try {
    const value: unknown = JSON.parse(text)
    if (value === null || typeof value !== 'object') return null
    const { type, title, unit, labels, values } = value as Record<string, unknown>
    if ((type !== 'bar' && type !== 'line') || typeof title !== 'string' || title.trim() === '' || title.length > 150
      || (unit !== undefined && (typeof unit !== 'string' || unit.length > 30))
      || !Array.isArray(labels) || !Array.isArray(values) || labels.length !== values.length || labels.length === 0 || labels.length > 24
      || !labels.every(label => typeof label === 'string' && label.trim() !== '' && label.length <= 100)
      || !values.every(value => typeof value === 'number' && Number.isFinite(value))) return null
    return { type, title, labels, values, ...(typeof unit === 'string' ? { unit } : {}) }
  } catch {
    return null
  }
}

function Chart({ chart, t }: { readonly chart: ReplyChart; readonly t: ReplyContentProps['t'] }) {
  const number = useMemo(() => new Intl.NumberFormat(undefined, { maximumSignificantDigits: 15 }), [])
  const scale = Math.max(...chart.values.map(Math.abs)) || 1
  const normalized = chart.values.map(value => value / scale)
  const lower = Math.min(0, ...normalized)
  const upper = Math.max(0, ...normalized)
  const range = upper - lower || 1
  const portion = (value: number): number => (value - lower) / range
  const display = (value: number): string => [number.format(value), chart.unit].filter(Boolean).join(' ')
  const line = normalized.map((value, index) => ({
    x: normalized.length === 1 ? 180 : 16 + index / (normalized.length - 1) * 328,
    y: 114 - portion(value) * 98,
  }))
  return (
    <figure className={css.chart}>
      <figcaption>{chart.title}</figcaption>
      {chart.type === 'bar' ? <ul className={css.bars}>{chart.labels.map((label, index) => {
        const value = normalized[index]!
        const left = Math.min(portion(0), portion(value)) * 100
        const width = Math.abs(value) / range * 100
        return <li key={index}>
          <div className={css.barLabel}><span>{label}</span><strong>{display(chart.values[index]!)}</strong></div>
          <div className={css.track} aria-hidden="true"><span className={css.bar} style={{ left: `${left}%`, width: `${width}%` }} /></div>
        </li>
      })}</ul> : <>
        <svg className={css.line} viewBox="0 0 360 130" aria-hidden="true">
          <line className={css.axis} x1="16" y1={114 - portion(0) * 98} x2="344" y2={114 - portion(0) * 98} />
          <polyline points={line.map(point => `${point.x},${point.y}`).join(' ')} />
          {line.map((point, index) => <circle key={index} cx={point.x} cy={point.y} r="3"><title>{chart.labels[index]} · {display(chart.values[index]!)}</title></circle>)}
        </svg>
        <div className={css.endpoints} aria-hidden="true"><span>{chart.labels[0]}</span>{chart.labels.length > 1 ? <span>{chart.labels.at(-1)}</span> : null}</div>
        <details className={css.chartData}>
          <summary>{t('reply.chartData')}</summary>
          <table>
            <thead><tr><th scope="col">{t('reply.chartLabel')}</th><th scope="col">{t('reply.chartValue')}</th></tr></thead>
            <tbody>{chart.labels.map((label, index) => <tr key={index}><th scope="row">{label}</th><td>{display(chart.values[index]!)}</td></tr>)}</tbody>
          </table>
        </details>
      </>}
    </figure>
  )
}

/** Renderable assistant text and its current delivery state. */
export interface ReplyContentProps {
  readonly t: (key: AthenaKey) => string
  readonly text: string
  readonly streaming?: boolean
  readonly paragraphCount?: number | undefined
}

/** Use the shared Markdown renderer for prose and draw numeric chart blocks inline. */
export const ReplyContent = memo(function ReplyContent({ t, text, streaming = false, paragraphCount }: ReplyContentProps) {
  const labels = useMemo(() => ({ code: { copyLabel: t('reply.copy'), copiedLabel: t('reply.copied') }, footnotes: t('reply.footnotes') }), [t])
  const [original, setOriginal] = useState(false)
  const paragraphs = useMemo(() => !streaming && paragraphCount ? readingParagraphs(text, paragraphCount) : undefined,
    [streaming, paragraphCount, text])
  const blocks = useMemo(() => replyBlocks(paragraphs && !original ? paragraphs.join('\n\n') : text), [paragraphs, original, text])
  return (
    <><div className={css.reply}>
      {blocks.map((block, index) => {
        if (block.kind === 'text') return <MarkdownText key={index} text={block.text} streaming={streaming && !block.complete} labels={labels} omitHtml />
        if (streaming && !block.complete) return <p key={index} className={css.chartNotice}>{t('reply.chartLoading')}</p>
        const chart = block.complete ? parseChart(block.text) : null
        return chart === null ? <p key={index} className={css.chartNotice}>{t('reply.chartUnavailable')}</p> : <Chart key={index} t={t} chart={chart} />
      })}
    </div>
    {paragraphs && <button type="button" className={css.reading} onClick={() => setOriginal(!original)}>
      {t(original ? 'reply.showParagraphs' : 'reply.showOriginal')}
    </button>}</>
  )
})
