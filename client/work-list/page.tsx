/** The same work can be viewed in the open queue, the full index and its history. */
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { IconDeliverDocRegular, IconPinOutlineRegular, IconSearchOutlineRegular } from '@athena/platform/client-ui-primitives'
import type { AthenaGoalValue, AthenaTaskStatus } from '@athena/contracts'
import type { AthenaKey } from '../locales.ts'
import type { WorkGroups, WorkStore } from '../state/work.ts'
import { TodayPage } from '../today/page.tsx'
import { statusLabelKey } from '../state/work-status.ts'
import { allStatuses, historyStatuses, todayKinds, todayRows, type Relation, type TodayKind } from './filters.ts'
import { WorkRecords } from './records.tsx'
import ui from '../theme/page.module.css'
import css from './work.module.css'

const views = { today: 'nav.today', all: 'work.list.all', history: 'work.list.history' } as const
type View = keyof typeof views
type Status = AthenaTaskStatus | 'any'
export interface WorkPageProps {
  readonly t: (key: AthenaKey) => string
  readonly goals: readonly Pick<AthenaGoalValue, 'goalId' | 'title'>[] | null
  readonly onGoal: (id: string) => void
  readonly hidden?: boolean
  readonly initial: 'today' | 'all' | 'pinned'
  readonly initialSearch?: string | undefined
  readonly groups: WorkGroups | null
  readonly error: boolean
  readonly onOpenFile?: (fileId: string, versionId: string) => Promise<boolean | void> | void
  readonly onOpen: (taskId: string) => void
  readonly onSetPinned: (taskId: string, pinned: boolean) => void
  readonly read: WorkStore['queryWork']
  readonly onRetry: () => void
}

export function WorkPage({ t, initial, initialSearch = '', goals, onGoal, hidden, groups, error, onOpen, onOpenFile, onSetPinned, read, onRetry }: WorkPageProps) {
  const [view, setView] = useState<View>(initial === 'today' ? 'today' : 'all')
  const [pinned, setPinned] = useState(initial === 'pinned')
  const [relation, setRelation] = useState<Relation>('any')
  const [kind, setKind] = useState<TodayKind>('any')
  const [hasFiles, setHasFiles] = useState(false)
  const [allStatus, setAllStatus] = useState<Status>('any')
  const [historyStatus, setHistoryStatus] = useState<Status>('any')
  const status = view === 'history' ? historyStatus : allStatus
  const [input, setInput] = useState(initialSearch)
  const [search, setSearch] = useState(initialSearch.trim())
  useEffect(() => {
    const timer = setTimeout(() => setSearch(input.trim()), 180)
    return () => clearTimeout(timer)
  }, [input])
  const filtered = pinned || hasFiles || relation !== 'any' || !!input.trim() || (view === 'today' ? kind !== 'any' : status !== 'any')
  const clear = () => {
    setInput('')
    setSearch('')
    setPinned(false)
    setHasFiles(false)
    setAllStatus('any')
    setHistoryStatus('any')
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
  const today = useMemo(() => view === 'today' && groups
    ? todayRows(groups, titles, { kind, pinned, relation, hasFiles, search: input })
    : null, [view, groups, titles, kind, pinned, relation, hasFiles, input])
  const actions = { t, onOpen, onSetPinned, links, ...(onOpenFile ? { onOpenFile } : {}) }
  function changeView(next: View) {
    setSearch(input.trim())
    setView(next)
  }
  return <section ref={page} hidden={hidden} className={ui.page + ' ' + css.page} aria-label={t('nav.work')}>
    <header className={ui.heading}>
      <h1>{t('nav.work')}</h1>
      <label className={ui.search + ' ' + css.search}>
        <IconSearchOutlineRegular size={16} />
        <input type="search" maxLength={256} value={input} onChange={event => setInput(event.target.value)}
          aria-label={t('work.list.search')} placeholder={t('work.list.search')} />
      </label>
    </header>
    <div className={css.views} role="group" aria-label={t('nav.work')}>
      {(['today', 'all', 'history'] as const).map(id => <button type="button" key={id}
        aria-pressed={id === view} onClick={() => changeView(id)}>{t(views[id])}</button>)}
    </div>
    <div className={css.filters} role="group" aria-label={t('work.list.filters')}>
      {view === 'today'
        ? <select aria-label={t('work.today.filter')} value={kind} data-active={kind !== 'any'}
          onChange={event => setKind(event.target.value as TodayKind)}>
          {(Object.keys(todayKinds) as TodayKind[]).map(id =>
            <option key={id} value={id}>{t(todayKinds[id])}{today ? ' · ' + today.counts[id] : ''}</option>)}
        </select>
        : <select aria-label={t('work.list.status')} value={status} data-active={status !== 'any'}
          onChange={event => (view === 'history' ? setHistoryStatus : setAllStatus)(event.target.value as Status)}>
          <option value="any">{t('work.list.anyState')}</option>
          {(view === 'history' ? historyStatuses : allStatuses).map(id =>
            <option key={id} value={id}>{t(statusLabelKey(id))}</option>)}
        </select>}
      <select aria-label={t('work.list.relation')} value={relation} data-active={relation !== 'any'}
        onChange={event => setRelation(event.target.value as Relation)}>
        <option value="any">{t('work.list.any')}</option>
        <option value="linked">{t('work.list.linked')}</option>
        <option value="independent">{t('work.list.independent')}</option>
      </select>
      <button type="button" aria-pressed={pinned} onClick={() => setPinned(!pinned)}>
        <IconPinOutlineRegular size={15} />{t('work.list.pinned')}
      </button>
      <button type="button" aria-pressed={hasFiles} onClick={() => setHasFiles(!hasFiles)}>
        <IconDeliverDocRegular size={15} />{t('work.list.hasFiles')}
      </button>
      {filtered && <button type="button" className={ui.subtle} onClick={clear}>{t('work.list.clear')}</button>}
    </div>
    {view === 'today' ? <TodayPage {...actions} rows={today} error={error} onRetry={onRetry}
      showAll={() => { setAllStatus('any'); changeView('all') }} search={input.trim()} filtered={filtered} />
      : <WorkRecords key={JSON.stringify([view, pinned, relation, search, status, hasFiles])} {...actions}
        read={read} revision={groups} history={view === 'history'} pinned={pinned} relation={relation}
        status={status} hasFiles={hasFiles} search={search} />}
  </section>
}
