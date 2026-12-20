import type { AthenaKey } from '../locales.ts'
import type { ConversationMessage } from '../state/conversation/contracts.ts'
import css from './delegation-card.module.css'

/** Child findings are inert text, separate from reply actions, attachments and rendered links. */
export function DelegationCard({t,report}:{
  t:(key:AthenaKey)=>string
  report:NonNullable<ConversationMessage['delegation']>
}) {
  const title = t('lab.agents')
  const status = typeof report === 'string' ? report : report.state
  if (typeof report === 'string' || report.state !== 'returned') {
    return <aside role="status" className={css.note}>{title} · {t(`agents.${status}`)}</aside>
  }
  const duration = (ms:number) => ms < 1000 ? ms + ' ms' : Number((ms / 1000).toFixed(2)) + ' ' + t('metrics.seconds')
  const completed = report.items.filter(item => item.outcome === 'ok').length
  const count = report.items.length
  return <details className={css.card}>
    <summary>
      <strong>{title}</strong>
      <span>{completed}/{count} {t('agents.returned')}</span>
      {completed < count && <strong>{t(completed ? 'agents.partial' : 'agents.none')}</strong>}
      <span>{duration(report.elapsedMs)}</span>
    </summary>
    <p>{t('agents.note')}</p>
    <ol>
      {report.items.map((item,index) => <li key={index}>
        <div>
          <strong>{index + 1}. {t(`agents.role.${item.role}`)}</strong>
          <span>{t(`agents.outcome.${item.outcome}`)}</span>
          <span>{duration(item.elapsedMs)}</span>
          {item.tokens !== undefined && <span>{t('metrics.tokens')} {item.tokens.toLocaleString()}</span>}
        </div>
        {item.text && <p dir="auto">{item.text}</p>}
      </li>)}
    </ol>
  </details>
}
