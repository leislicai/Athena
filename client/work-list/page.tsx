/** The same work can be viewed in the open queue, the full index and its history. */
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { IconPinOutlineRegular, IconSearchOutlineRegular } from '@athena/platform/client-ui-primitives'
import type { AthenaGoalValue, AthenaTaskFilters } from '@athena/contracts'
import type { AthenaKey } from '../locales.ts'
import type { WorkGroups, WorkStore } from '../state/work.ts'
import { TodayPage, type TodayKind } from '../today/page.tsx'
import { WorkRecords } from './records.tsx'
import ui from '../theme/page.module.css'
import css from './work.module.css'

const views = { today: 'nav.today', all: 'work.list.all', history: 'work.list.history' } as const
type View = keyof typeof views
type Relation = NonNullable<AthenaTaskFilters['relation']> | 'any'
export interface WorkPageProps {
  readonly t: (key: AthenaKey) => string
  readonly goals: readonly Pick<AthenaGoalValue, 'goalId' | 'title'>[] | null
  readonly onGoal: (id: string) => void
  readonly hidden?: boolean
  readonly initial: 'today' | 'all' | 'pinned'
  readonly groups: WorkGroups | null
  readonly error: boolean
  readonly onOpen: (taskId: string) => void
  readonly onSetPinned: (taskId: string, pinned: boolean) => void
  readonly read: WorkStore['queryWork']
  readonly onRetry: () => void
}

export function WorkPage({ t, initial, goals, onGoal, hidden, groups, error, onOpen, onSetPinned, read, onRetry }: WorkPageProps) {
  const [view, setView] = useState<View>(initial === 'today' ? 'today' : 'all')
  const [pinned, setPinned] = useState(initial === 'pinned')
  const [relation, setRelation] = useState<Relation>('any')
  const [kind, setKind] = useState<TodayKind>('any')
  const [input, setInput] = useState('')
  const [search, setSearch] = useState('')
  useEffect(() => {
    const timer = setTimeout(() => setSearch(input.trim()), 180)
    return () => clearTimeout(timer)
  }, [input])
  const filtered = pinned || relation !== 'any' || !!input.trim() || (view === 'today' && kind !== 'any')
  const clear = () => {
    setInput('')
    setSearch('')
    setPinned(false)
    setRelation('any')
    setKind('any')
  }
  const page = useRef<HTMLElement>(null)
  const origin = useRef<{ node: HTMLButtonElement; scroll: number } | null>(null)
  const titles = useMemo(() => new Map(goals?.map(goal => [goal.goalId, goal.title])), [goals])
  const links = {
    titles,
    open: (id: string, node: HTMLButtonElement) => {
      origin.current = { node, scroll: page.current?.scrollTop ?? 0 }
      onGoal(id)
    },
  }
  useLayoutEffect(() => {
    if (hidden || !origin.current || !page.current) return
    const { node, scroll } = origin.current
    origin.current = null
    page.current.scrollTop = scroll
    const target = node.isConnected ? node : page.current.querySelector<HTMLButtonElement>('button[aria-pressed=true]')
    target?.focus({ preventScroll: true })
  }, [hidden])
  const actions = { t, onOpen, onSetPinned, links }
  return <section ref={page} hidden={hidden} className={ui.page + ' ' + css.page} aria-label={t('nav.work')}>
    <header className={ui.heading}>
      <h1>{t('nav.work')}</h1>
      <label className={ui.search + ' ' + css.search}>
        <IconSearchOutlineRegular size={16} />
        <input type="search" maxLength={160} value={input} onChange={event => setInput(event.target.value)}
          aria-label={t('work.list.search')} placeholder={t('work.list.search')} />
      </label>
    </header>
    <div className={css.views} role="group" aria-label={t('nav.work')}>
      {(['today', 'all', 'history'] as const).map(id => <button type="button" key={id}
        aria-pressed={id === view} onClick={() => setView(id)}>{t(views[id])}</button>)}
    </div>
    <div className={css.filters} role="group" aria-label={t('work.list.filters')}>
      <button type="button" aria-pressed={pinned} onClick={() => setPinned(!pinned)}>
        <IconPinOutlineRegular size={15} />{t('work.list.pinned')}
      </button>
      <select aria-label={t('work.list.relation')} value={relation} data-active={relation !== 'any'}
        onChange={event => setRelation(event.target.value as Relation)}>
        <option value="any">{t('work.list.any')}</option>
        <option value="linked">{t('work.list.linked')}</option>
        <option value="independent">{t('work.list.independent')}</option>
      </select>
      {view === 'today' && <select aria-label={t('work.today.filter')} value={kind} data-active={kind !== 'any'}
        onChange={event => setKind(event.target.value as TodayKind)}>
        <option value="any">{t('work.list.anyState')}</option>
        <option value="materials">{t('work.group.needsMaterials')}</option>
        <option value="resume">{t('work.group.needsResume')}</option>
      </select>}
      {filtered && <button type="button" className={ui.subtle} onClick={clear}>{t('work.list.clear')}</button>}
    </div>
    {view === 'today' ? <TodayPage {...actions} groups={groups} error={error} onRetry={onRetry}
      pinned={pinned} relation={relation} kind={kind} search={input.trim()} filtered={filtered} />
      : <WorkRecords key={JSON.stringify([view, pinned, relation, search])} {...actions}
        read={read} revision={groups} history={view === 'history'} pinned={pinned} relation={relation} search={search} />}
  </section>
}
