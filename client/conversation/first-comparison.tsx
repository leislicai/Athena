import { useMemo } from 'react'
import type { AthenaKey } from '../locales.ts'
import { comparisonOf, type ComparisonPanes, type FirstComparison } from '../state/conversation/comparison.ts'
import { labModeName } from '../state/lab.ts'
import { metricFormat } from './comparison-metrics.tsx'
import css from './first-comparison.module.css'

type Labels = { t:(key:AthenaKey)=>string }

function Results({ t, pair }: Labels & { pair:FirstComparison }) {
  if (!pair.left || !pair.right) return null
  const { count, duration, cache } = metricFormat(t)
  const missing = t('metrics.unknown')
  const cell = (text:string) => text === missing
    ? <td><span aria-label={missing} title={missing} role="img">—</span></td> : <td>{text}</td>
  return <table aria-label={t('pair.title')}>
    <thead><tr>
      <th scope="col">{t('pair.mode')}</th><th scope="col">{t('pair.status')}</th>
      <th scope="col">{t('metrics.questions')}</th><th scope="col">{t('metrics.answers')}</th>
      <th scope="col">{t('metrics.retries')}</th><th scope="col">{t('metrics.time')}</th>
      <th scope="col">{t('metrics.tokens')}</th><th scope="col">{t('metrics.cache')}</th>
    </tr></thead>
    <tbody>{[pair.left,pair.right].map((row,index)=><tr key={index}>
      <th scope="row">{t(index ? 'pair.right' : 'pair.left')} · {labModeName(t,row.group)}
        <span>{!row.guide ? t('pair.unaided') : row.style ? t(`lab.${row.style}`) : t('metrics.unknown')}</span>
      </th>
      <td>{t(`pair.status.${row.status}`)}</td>
      {cell(count(row.calls))}{cell(count(row.replies))}{cell(count(row.retries))}
      {cell(duration(row.responseMs))}{cell(count(row.total))}{cell(cache(row.read,row.input))}
    </tr>)}</tbody>
  </table>
}

/** The two transcripts stay independent. This disclosure has no send, preference or model access. */
export function FirstTurnComparison({ t, chats, leftId, rightId, left, right }: Labels & ComparisonPanes) {
  const pair = useMemo(()=>comparisonOf({chats,leftId,rightId,left,right}),[chats,leftId,rightId,left,right])
  if (!pair) return null
  return <details key={JSON.stringify([left.sessionId,right.sessionId])} className={css.pair}>
    <summary>
      <strong>{t('pair.title')}</strong>
      <span data-warn={pair.input!=='matched'}>{t(`pair.input.${pair.input}`)}</span>
      {pair.samePolicy!==undefined && <span>{t(pair.samePolicy?'pair.samePolicy':'pair.changedPolicy')}</span>}
      {pair.questions && <span>{t(`pair.questions.${pair.questions}`)}</span>}
    </summary>
    <div>
      {pair.differences ? <p className={css.difference}>
        <span>{t('pair.observed')}</span>
        {pair.differences.map(field=><span key={field}>{t(`pair.field.${field}`)}</span>)}
      </p> : pair.input!=='matched' && <p>{t(`pair.hint.${pair.input}`)}</p>}
      {pair.headerChanged && <p>{t('pair.changedHeader')}</p>}
      {pair.samePolicy && <p>{t('pair.sameHint')}</p>}
      {pair.firstDifference ? <p className={css.difference}>
        <span>{t('pair.firstDifference').replace('{n}',String(pair.firstDifference.number))}</span>
        <span>{t(`pair.exchange.${pair.firstDifference.field}`)}</span>
      </p> : pair.questions==='different' && <p>{t('pair.checkAnswers')}</p>}
      {pair.later && <p>{t('pair.later')}</p>}
      <Results t={t} pair={pair}/>
      {pair.left && <p>{t('pair.scope')}</p>}
    </div>
  </details>
}
