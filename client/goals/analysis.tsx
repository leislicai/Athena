import type { AthenaGoalAnalysisView } from '@athena/contracts'
import type { GoalContent } from './types.ts'
import css from './goals.module.css'

type ViewProps = { view: AthenaGoalAnalysisView; t: GoalContent['t']; expanded?: boolean }

function Trend({ view, expanded, t }: ViewProps & { view: Extract<AthenaGoalAnalysisView, {kind:'trend'}> }) {
  const { points, metric, unit } = view
  const values = points.map(p => p.value)
  const low = Math.min(...values), high = Math.max(...values)
  const start = points[0]!, end = points[points.length - 1]!
  const time = Date.parse(start.date)
  const span = Date.parse(end.date) - time
  const coords = points.map(({ date, value }) => ({
    x: 6 + (Date.parse(date) - time) / span * 488,
    y: high === low ? 49 : 89 - (value - low) / (high - low) * 80,
  }))
  return <div>
    <strong>{metric} · {unit}</strong>
    <svg className={css.trend} viewBox="0 0 500 98" role="img" aria-label={`${metric} · ${low} – ${high} ${unit}`}>
      <path d="M6 9H494 M6 49H494 M6 89H494" stroke="var(--athena-chat-line)" />
      <polyline points={coords.map(p => `${p.x},${p.y}`).join(' ')} stroke="currentColor" fill="none" strokeWidth="2" />
      {coords.map(({x,y}, i) => <circle key={x} cx={x} cy={y} r={3} fill="currentColor">
        <title>{points[i]!.date} · {points[i]!.value} {unit}</title></circle>)}
    </svg>
    <div className={css.row}><small>{start.date} · {start.value}</small><small>{end.date} · {end.value}</small></div>
    {expanded && <table><thead><tr><th>{t('goal.date')}</th><th>{metric} · {unit}</th></tr></thead>
      <tbody>{points.map(p => <tr key={p.date}><td>{p.date}</td><td>{p.value}</td></tr>)}</tbody></table>}
  </div>
}

/** Only render supported, service-validated evidence. No markup from model output. */
export function Evidence({view, t, expanded}: ViewProps) {
  switch (view.kind) {
    case 'checklist':
      return <div>{view.items.slice(0, expanded ? undefined : 4).map(item => <div className={css.check} key={item.label}>
        <span data-state={item.state}>{t(`goal.${item.state}`)}</span>{item.label}
      </div>)}</div>
    case 'stages':
      return <ol className={css.stages}>{view.stages.map(stage =>
        <li key={stage} aria-current={stage === view.current ? 'step' : undefined}>{stage}
          {stage === view.current && <small>{t('goal.current')}</small>}</li>)}</ol>
    case 'comparison':
      return <div className={css.table}><table><thead><tr>
        <th>{t('goal.object')}</th>{view.columns.map(col => <th key={col}>{col}</th>)}
      </tr></thead><tbody>{view.rows.slice(0, expanded ? undefined : 4).map(row =>
        <tr key={row.name}><th scope="row">{row.name}</th>{row.cells.map((cell,i) => <td key={i}>{cell}</td>)}</tr>)}
      </tbody></table></div>
    case 'trend':
      return <Trend view={view} t={t} expanded={!!expanded} />
  }
}

export function Analysis({ props, expand }: { props: GoalContent; expand: () => void }) {
  const { t, analysis, busy, goal, generations } = props
  const latest = generations[0]
  const pending = latest?.status === 'generating'
  const failed = latest?.status === 'failed'
  const stale = !!analysis && generations.some(g => g.generationId === analysis.generationId && g.goalRevision !== goal.revision) && goal.status === 'active'
  return <section className={css.section}>
    <div className={css.row}>
      <h3>{t('goal.analysis')} {analysis && <small>{new Date(analysis.analyzedAt).toLocaleString()}</small>}</h3>
      {goal.status === 'active' && <button className={css.link} onClick={() => props.onSuggest(goal.goalId)}
        disabled={busy || generations.some(item => item.status === 'generating')}>
        {t(failed ? 'action.retry' : analysis ? 'goal.reanalyze' : 'goal.generate')}</button>}
    </div>
    {pending && <p role="status" className={css.muted}>{t('goal.generating')}</p>}
    {failed && <p role="alert" className={css.warn}>{latest.errorSummary || t('goal.generationFailed')}</p>}
    {stale && <p className={css.warn}>{t('goal.revisionChanged')}</p>}
    {analysis ? <>
      {(failed || pending || stale) && <small>{t('goal.lastAnalysis')}</small>}
      <p className={css.summary}>{analysis.summary}</p>
      {analysis.view ? <div className={css.evidence}><Evidence view={analysis.view} t={t} /></div> :
        <div className={css.brief}>
          <p><strong>{t('goal.gaps')}</strong>{analysis.gaps}</p>
          <p><strong>{t('goal.changes')}</strong>{analysis.changes}</p>
        </div>}
      <button className={css.link} onClick={expand}>{t('goal.fullAnalysis')} ›</button>
    </> : !pending && !failed && <p className={css.muted}>{t(goal.status === 'active' && !props.materials?.length && !props.linkedTasks.length ? 'goal.noInputs' : 'goal.unanalysed')}</p>}
  </section>
}
