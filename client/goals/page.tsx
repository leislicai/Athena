import { useRef, useState } from 'react'
import { IconGoalOutlineRegular, IconPlusOutlineRegular, IconSearchOutlineRegular } from '@athena/platform/client-ui-primitives'
import type { AthenaGoalValue } from '@athena/contracts'
import { GoalEditor, GoalPanel } from './panels.tsx'
import { GoalWorkspace } from './workspace.tsx'
import type { GoalOverlay, GoalsPageProps } from './types.ts'
import ui from '../theme/page.module.css'
import css from './goals.module.css'

export type { GoalsPageProps } from './types.ts'

function GoalIndex({ props, create }: { props: GoalsPageProps; create: () => void }) {
  const { t, goals, selectedGoalId, onSelectGoal } = props
  const [search, setSearch] = useState('')
  const [expanded, setExpanded] = useState(false)
  const toggle = useRef<HTMLButtonElement>(null)
  const collapse = () => {
    if (expanded) toggle.current?.focus()
    setExpanded(false)
  }
  const query = search.trim().toLocaleLowerCase()
  const matches = (goals ?? []).filter(goal => goal.title.toLocaleLowerCase().includes(query))
  const group = (status: AthenaGoalValue['status']) => {
    const items = matches.filter(goal => goal.status === status)
    if (!items.length) return null
    return <details key={status} open={status === 'active' || !!query || items.some(goal => goal.goalId === selectedGoalId)}>
      <summary>{t(status === 'active' ? 'goal.active' : 'goal.achieved')} <small>{items.length}</small></summary>
      {items.map(goal => (
        <button type="button" className={css.item} key={goal.goalId} title={goal.title}
          aria-current={goal.goalId === selectedGoalId ? 'true' : undefined}
          onClick={() => { collapse(); if (goal.goalId !== selectedGoalId) onSelectGoal(goal.goalId) }}>
          <strong>{goal.title}</strong>
          <small>{goal.progress.linkedTaskCount} {t('goal.linkedCount')}
            {goal.progress.pendingCount ? ` · ${goal.progress.pendingCount} ${t('goal.pending')}` : ''}</small>
        </button>
      ))}
    </details>
  }
  return <nav className={css.index} aria-label={t('goal.title')} data-expanded={expanded}
    onKeyDown={e => {
      if (expanded && e.key === 'Escape' && !e.nativeEvent.isComposing) { e.preventDefault(); collapse() }
    }}>
    <div className={ui.row}>
      <h1>{t('goal.title')}</h1>
      {!!goals?.length && <button className={css.switcher} ref={toggle} aria-expanded={expanded}
        onClick={() => setExpanded(!expanded)}>{t('goal.switch')} <span aria-hidden="true">{expanded ? '⌃' : '⌄'}</span></button>}
      <button className={ui.primary} onClick={() => { setExpanded(false); create() }} disabled={props.busy}><IconPlusOutlineRegular size={16} />{t('goal.create')}</button>
    </div>
    {goals?.length ? <>
      <label className={ui.search}><IconSearchOutlineRegular size={16} />
        <input type="search" aria-label={t('goal.search')} placeholder={t('goal.search')} value={search} onChange={e => setSearch(e.target.value)} />
      </label>
      <div className={css.groups}>
        {group('active')}{group('achieved')}
        {!matches.length && <p className={css.muted}>{t('goal.noMatch')}</p>}
      </div>
    </> : null}
  </nav>
}

/** Keep page-local selections out of the persistent goal store. */
export function GoalsPage(props: GoalsPageProps) {
  const { goals, selectedGoalId, error, loading, t } = props
  const goal = goals?.find(g => g.goalId === selectedGoalId)
  const [creating, setCreating] = useState(false)
  const close = () => setCreating(false)
  return <section className={`${ui.page} ${css.page}`}>
    <GoalIndex props={props} create={() => setCreating(true)} />
    <div className={css.body} key={selectedGoalId}>
      {error && <div className={ui.error} role="alert">{t('goal.error')} <button onClick={props.onRetry}>{t('action.retry')}</button></div>}
      {goal ? <SelectedGoal {...props} goal={goal} /> : <div className={ui.empty}>
        <IconGoalOutlineRegular size={28} />
        <p>{t(loading ? 'goal.loading' : goals?.length ? 'goal.choose' : 'goal.empty')}</p><small>{t('goal.subtitle')}</small>
      </div>}
    </div>
    {creating && <GoalEditor props={props} close={close} />}
  </section>
}

function SelectedGoal(props: GoalsPageProps & { goal: AthenaGoalValue }) {
  const [panel, setPanel] = useState<GoalOverlay | null>(null)
  const close = () => setPanel(null)
  return <>
    <GoalWorkspace props={props} open={setPanel} />
    {panel === 'edit' ? <GoalEditor props={props} goal={props.goal} close={close} />
      : panel && <GoalPanel props={props} panel={panel} close={close} />}
  </>
}
