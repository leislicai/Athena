import type { AthenaKey } from '../locales.ts'
import type { ComparisonMetrics } from '../state/conversation/metrics.ts'
import css from './comparison-metrics.module.css'

const tokens = new Intl.NumberFormat('en-US')
function rate(read: number, input: number) {
  if (read === 0 || read === input) return read === 0 ? '0%' : '100%'
  const percent = 100 * read / input
  if (percent < 0.1) return '<0.1%'
  if (percent > 99.9) return '>99.9%'
  return Number(percent.toFixed(1)) + '%'
}

/** Separate from reply text so copy, quotation and the next prompt stay unchanged. */
export function ComparisonStats({ t, metrics }: {
  t: (key: AthenaKey) => string
  metrics: ComparisonMetrics | undefined
}) {
  if (!metrics) return null
  const { timing, usage } = metrics
  const unknown = t('metrics.unknown')
  const count = (n?: number) => n === undefined ? unknown : tokens.format(n)
  const duration = (ms: number) => ms < 1000 ? ms + ' ms' : Number((ms / 1000).toFixed(2)) + ' ' + t('metrics.seconds')
  const input = usage && usage.totalTokens - usage.outputTokens
  const read = usage?.cacheReadTokens
  return <details className={css.stats}>
    <summary>
      <span>{t('metrics.time')} {timing ? duration(timing.responseMs) : unknown}</span>
      <span>{t('metrics.tokens')} {count(usage?.totalTokens)}</span>
      <span>{t('metrics.cache')} {input && read !== undefined ? rate(read, input) : unknown}</span>
    </summary>
    <div>
      <span>{t('metrics.input')} {count(input)}</span>
      <span>{t('metrics.output')} {count(usage?.outputTokens)}</span>
      <span>{t('metrics.read')} {count(read)}</span>
      {timing && timing.questionMs > 0 && <span>{t('metrics.excluded')} {duration(timing.questionMs)}</span>}
    </div>
    <p>{t('metrics.explanation')}</p>
  </details>
}
