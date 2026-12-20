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

export function metricFormat(t:(key: AthenaKey) => string) {
  const unknown = t('metrics.unknown')
  return {
    count: (n?: number) => n === undefined ? unknown : tokens.format(n),
    duration: (ms?: number) => ms === undefined ? unknown : ms < 1000 ? ms + ' ms' : Number((ms / 1000).toFixed(2)) + ' ' + t('metrics.seconds'),
    cache: (read?: number,input?: number) => input && read !== undefined ? rate(read, input) : unknown,
  }
}

/** Separate from reply text so copy, quotation and the next prompt stay unchanged. */
export function ComparisonStats({ t, metrics }: {
  t: (key: AthenaKey) => string
  metrics: ComparisonMetrics | undefined
}) {
  if (!metrics) return null
  const { timing, usage, activity, usageWarning } = metrics
  const { duration, count, cache } = metricFormat(t)
  const input = usage && usage.totalTokens - usage.outputTokens
  const read = usage?.cacheReadTokens
  return <details className={css.stats}>
    <summary>
      {activity?.completed === false && <span>{t('metrics.unfinished')}</span>}
      <span>{t('metrics.time')} {duration(timing?.responseMs)}</span>
      <span>{t('metrics.tokens')} {count(usage?.totalTokens)}</span>
      <span>{t('metrics.cache')} {cache(read, input)}</span>
    </summary>
    {activity && <div>
      <span>{t('metrics.steps')} {count(activity.steps)}</span>
      <span>{t('metrics.retries')} {count(activity.retries)}</span>
      <span>{t('metrics.questions')} {count(activity.questions)}</span>
      <span>{t('metrics.answers')} {count(activity.answers)}</span>
      {!!activity.deferred && <span>{t('metrics.deferred')} {count(activity.deferred)}</span>}
    </div>}
    {timing && timing.questionMs > 0 && <div>
      <span>{t('metrics.elapsed')} {duration(timing.responseMs + timing.questionMs)}</span>
      <span>{t('metrics.excluded')} {duration(timing.questionMs)}</span>
    </div>}
    {usageWarning ? <p>{t(usageWarning === 'zero' ? 'metrics.zero' : 'metrics.incomplete')}</p> : <div>
      <span>{t('metrics.input')} {count(input)}</span>
      <span>{t('metrics.output')} {count(usage?.outputTokens)}</span>
      <span>{t('metrics.read')} {count(read)}</span>
    </div>}
    {!!activity?.questions && <p>{t('metrics.answerHint')}</p>}
    <p>{t('metrics.explanation')}</p>
  </details>
}
