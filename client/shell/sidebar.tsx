/** Workspace navigation, conversation selection and recent work. */

import { useEffect, useRef, useState, type ComponentPropsWithoutRef } from 'react'
import { Tooltip } from '@athena/platform/client-ui-primitives'
import type { ConversationMessage } from '../state/shared-conversation.ts'
import type { AthenaKey } from '../locales.ts'
import type { AthenaSideChatChange, AthenaSideChatChangeValue, AthenaSideDeleteImpact, AthenaTaskSummary as TaskSummary } from '@athena/contracts'
import { statusLabelKey } from '../state/work-status.ts'
import { AppearanceToggle } from '../theme/toggle.tsx'
import {
  IconActivity,
  IconConversation,
  IconGoals,
  IconLab,
  IconLibrary,
  IconPlus,
  IconSettings,
  IconWorkList,
  IconToday,
} from './nav-icons.tsx'
import css from './shell.module.css'

/** View the frame is showing. */
export type RootView = 'work' | 'conversation' | 'settings' | 'activity' | 'goals' | 'library' | 'memory' | 'schedules' | 'lab'

/** Sidebar inputs. */
export interface SidebarProps {
  readonly t: (key: AthenaKey) => string
  readonly inert?: boolean
  readonly view: RootView
  readonly onConversation: () => void
  readonly topics: ReadonlyArray<{ id: string; title: string; editTitle?: string; sessionId?: string; archived?: boolean }>
  readonly onChangeTopic?: (request: AthenaSideChatChange) => Promise<AthenaSideChatChangeValue>
  readonly mainSessionId?: string | undefined
  readonly pendingTopics?: readonly (string | null)[]
  readonly searchSessions: (query: string, signal: AbortSignal) => Promise<string[]>
  readonly messages: readonly ConversationMessage[]
  readonly selectedTopic: string | null
  readonly selectedTaskId: string | null
  readonly onTopic: (id: string) => void
  readonly onLab: () => void
  readonly onSettings: () => void
  readonly recent: readonly TaskSummary[]
  readonly pinned: readonly TaskSummary[]
  readonly onOpenTask: (taskId: string) => void
  readonly onSetPinned: (taskId: string, pinned: boolean) => void
  readonly onWorkList: (scope: 'today' | 'all' | 'pinned') => void
  readonly onSchedules: () => void
  readonly onActivity: () => void
  readonly onGoals: () => void
  readonly onLibrary: () => void
  readonly onNewWork: () => void
}

type SidebarButtonProps = ComponentPropsWithoutRef<'button'> & {
  readonly label: string
  readonly keys?: readonly string[]
  readonly destination?: boolean
}

/** Render hints outside the scrollable rail. Navigation hints also stay briefly after activation. */
function SidebarButton({ label, keys, destination = false, onClick, ...props }: SidebarButtonProps) {
  const [hint, setHint] = useState<'idle' | 'selected' | 'dismiss'>('idle')
  useEffect(() => {
    if (hint === 'idle') return
    if (hint === 'dismiss') { setHint('idle'); return }
    const timer = setTimeout(() => setHint('dismiss'), 1000)
    return () => clearTimeout(timer)
  }, [hint])
  return <Tooltip portal side="right" label={label} shortcutKeys={keys} maxWidth={320}
    openOnClick={destination} disabled={hint === 'dismiss'}>
    <button type="button" aria-label={label} {...props}
      onPointerLeave={() => { if (hint === 'selected') setHint('dismiss') }}
      onClick={event => {
        if (destination) setHint('selected')
        onClick?.(event)
      }} />
  </Tooltip>
}

/** Left navigation column. */
export function Sidebar({
  pendingTopics = [],
  t, view, inert, onConversation, onLab, onSettings, recent, pinned, onOpenTask, onSetPinned, onWorkList,
  onActivity, onSchedules, onGoals, onLibrary, onNewWork, topics, onChangeTopic, selectedTopic, selectedTaskId, onTopic, messages, searchSessions, mainSessionId,
}: SidebarProps) {
  const sidebar = useRef<HTMLElement>(null)
  const [collapsed, setCollapsed] = useState(false)
  const [mobileOpen, setMobileOpen] = useState(false)
  const [showArchived, setShowArchived] = useState(false)
  const [editing, setEditing] = useState<SidebarProps['topics'][number]>()
  const [folded, setFolded] = useState(false)
  const [showWork, setShowWork] = useState(false)
  const search = useRef<HTMLDialogElement>(null)
  const [query, setQuery] = useState('')
  const needle = query.trim().toLocaleLowerCase()
  const [matchingSessions, setMatchingSessions] = useState<readonly string[]>([])
  const [partial, setPartial] = useState(false)
  const [searching, setSearching] = useState(false)
  useEffect(() => {
    setPartial(false)
    setMatchingSessions([])
    if (!needle) { setSearching(false); return }
    const abort = new AbortController()
    setSearching(true)
    const timer = setTimeout(() => {
      void searchSessions(needle, abort.signal).then(ids => {
        if (!abort.signal.aborted) setMatchingSessions(ids)
      }, () => { if (!abort.signal.aborted) setPartial(true) }).finally(() => { if (!abort.signal.aborted) setSearching(false) })
    }, 180)
    return () => { clearTimeout(timer); abort.abort() }
  }, [needle, searchSessions])
  const matches = (label: string) => label.toLocaleLowerCase().includes(needle)
  const find = () => {
    setMobileOpen(false)
    setQuery('')
    search.current?.showModal()
    search.current?.querySelector('input')?.focus()
  }
  useEffect(() => {
    const onShortcut = (event: KeyboardEvent) => {
      if (inert || event.defaultPrevented || event.isComposing || document.querySelector('dialog[open], [aria-modal="true"]')) return
      if (event.key === 'Escape' && mobileOpen) {
        event.preventDefault()
        setMobileOpen(false)
      }
      if (!(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== 'k') return
      event.preventDefault()
      find()
    }
    window.addEventListener('keydown', onShortcut, true)
    return () => window.removeEventListener('keydown', onShortcut, true)
  }, [inert, mobileOpen])
  const pinnedIds = new Set(pinned.map(task => task.taskId))
  const recentWithoutPinned = recent.filter(task => !pinnedIds.has(task.taskId))
  const results = [
    ...(!needle || !mainSessionId || !matchingSessions.includes(mainSessionId) ? [] : [{ label: t('topics.all'), type: t('nav.conversation'), open: onConversation }]),
    ...topics.filter(chat => matches(chat.title) || (chat.sessionId && matchingSessions.includes(chat.sessionId))).map(chat => ({ label: chat.title, type: t('topics.recent'), open: () => onTopic(chat.id) })),
    ...[...pinned, ...recentWithoutPinned].filter(row => matches(row.title)).map(row => ({
      label: row.title, type: t('work.sidebar.recent'), open: () => onOpenTask(row.taskId),
    })),
    ...(needle === '' ? [] : messages.filter(message => (message.role === 'user' || message.role === 'assistant')
      && !message.intermediate && matches(message.text)).reverse().map(message => ({
      label: message.text, type: t('nav.conversation'), open: () => {
        if (selectedTopic === null) onConversation()
        else onTopic(selectedTopic)
        requestAnimationFrame(() => {
          const node = document.getElementById('message-' + message.id)
          node?.scrollIntoView({ block: 'center' })
          node?.animate([{ background: 'var(--athena-accent-soft)' }, { background: 'transparent' }], 1600)
        })
      },
    }))),
  ].slice(0, 60)
  const items = [
    { key: 'work', label: t('nav.work'), Icon: IconWorkList, onClick: () => onWorkList('today') },
    { key: 'schedules', label: t('nav.schedules'), Icon: IconToday, onClick: onSchedules },
    { key: 'goals', label: t('nav.goals'), Icon: IconGoals, onClick: onGoals },
    { key: 'library', label: t('nav.library'), Icon: IconLibrary, onClick: onLibrary },
    { key: 'activity', label: t('nav.activity'), Icon: IconActivity, onClick: onActivity },
  ]
  const chat = view === 'conversation'
  const newSide = chat && selectedTopic?.startsWith('side:') && !topics.some(item => item.id === selectedTopic)
  const mac = /Mac|iPhone|iPad/u.test(navigator.platform)
  const searchKeys = mac ? ['⌘', 'K'] : ['Ctrl', '+', 'K']
  const newKeys = mac ? ['⇧', '⌘', 'O'] : ['Ctrl', '+', 'Shift', '+', 'O']
  const waiting = new Set(pendingTopics)
  const mainWaiting = waiting.has(null)
  const recentWaiting = folded && topics.some(topic => !topic.archived && waiting.has(topic.id))
  const archivedWaiting = !showArchived && topics.some(topic => topic.archived && waiting.has(topic.id))
  const hasWaiting = mainWaiting || topics.some(topic => waiting.has(topic.id))
  const label = (name: string, pending: boolean) => pending ? name + ' · ' + t('question.pending') : name
  const badge = <small className={css.waiting} aria-hidden="true">{t('question.pending')}</small>
  function topicRow(topic: SidebarProps['topics'][number]) {
    const pending = waiting.has(topic.id)
    return <div key={topic.id} className={css.chatRow}>
      <SidebarButton destination={!mobileOpen} label={label(topic.title, pending)} className={css.navItem}
        aria-current={chat && selectedTopic === topic.id ? 'page' : undefined}
        onClick={() => launch(() => onTopic(topic.id))}><span className={css.topicTitle}>{topic.title}</span>{pending && badge}</SidebarButton>
      {onChangeTopic && topic.id.startsWith('side:') && <SidebarButton className={css.chatAction}
        label={t('topics.manage') + ' · ' + topic.title} aria-haspopup="dialog" onClick={() => setEditing(topic)}>⋯</SidebarButton>}
    </div>
  }
  const workRows = (tasks: readonly TaskSummary[], isPinned: boolean) => tasks.map(task => (
    <div className={css.recentItem} key={task.taskId}>
      <SidebarButton className={css.recentMain} label={task.title}
        aria-current={selectedTaskId === task.taskId ? 'true' : undefined}
        onClick={() => launch(() => onOpenTask(task.taskId))}>
        <strong>{task.title}</strong>
        <small>{t(statusLabelKey(task.status))}</small>
      </SidebarButton>
      <SidebarButton className={css.pinButton} label={t(isPinned ? 'work.list.unpin' : 'work.list.pin')}
        onClick={() => onSetPinned(task.taskId, !isPinned)}>{isPinned ? '×' : '⋯'}</SidebarButton>
    </div>
  ))
  function launch(action: () => void): void {
    setMobileOpen(false)
    action()
  }
  function toggleChats(): void {
    if (!chat) {
      onConversation()
      setCollapsed(false)
      return
    }
    const floating = sidebar.current && getComputedStyle(sidebar.current).getPropertyValue('--floating-chats').trim() === '1'
    if (mobileOpen || floating) setMobileOpen(value => !value)
    else setCollapsed(value => !value)
  }
  const glass = (size: number) => <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.65">
    <circle cx="10.5" cy="10.5" r="8" /><path d="m16.5 16.5 6 6" /></svg>
  return (
    <aside ref={sidebar} {...(inert ? { inert: '' } : {})} className={css.sidebar} data-collapse={collapsed || !chat} data-mobile={mobileOpen && chat}>
      <nav className={css.rail} aria-label={t('brand.name')}>
        <div className={css.nav}>
          <SidebarButton destination label={label(t('chat.list'), hasWaiting)} onClick={toggleChats}
            aria-current={chat && !newSide ? 'page' : undefined}>
            <IconConversation size={24} />
            {hasWaiting && <span className={css.waitingDot} aria-hidden="true" />}
          </SidebarButton>
          <SidebarButton label={t('topics.search')} keys={searchKeys} onClick={find}
            aria-haspopup="dialog" aria-keyshortcuts="Meta+K Control+K">{glass(24)}</SidebarButton>
          {items.map(item => <SidebarButton destination key={item.key} label={item.label}
            aria-current={view === item.key ? 'page' : undefined}
            onClick={() => launch(item.onClick)}><item.Icon size={24} /></SidebarButton>)}
          <hr />
          <SidebarButton destination label={t('chat.new')} keys={newKeys} aria-current={newSide ? 'page' : undefined}
            onClick={() => launch(onNewWork)} aria-keyshortcuts="Meta+Shift+O Control+Shift+O">
            <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.65" aria-hidden="true">
              <rect x="2.5" y="2.5" width="19" height="19" rx="5"/><path d="M7 12h10M12 7v10"/>
            </svg>
          </SidebarButton>
        </div>
        <div className={css.base}>
          <SidebarButton destination label={t('lab.title')} aria-current={view === 'lab' ? 'page' : undefined}
            onClick={() => launch(onLab)}><IconLab size={23} /></SidebarButton>
          <AppearanceToggle t={t} sidebar />
          <SidebarButton destination aria-current={view === 'settings' || view === 'memory' ? 'page' : undefined}
            label={t('nav.settings')} onClick={() => launch(onSettings)}><IconSettings size={23} /></SidebarButton>
        </div>
      </nav>
      <dialog className={css.search} ref={search} onClose={() => setQuery('')} aria-label={t('topics.search')} onClick={event => {
        if (event.target === event.currentTarget) event.currentTarget.close()
      }}>
        <div><header>{glass(18)}<input value={query} maxLength={256} aria-label={t('topics.query')} placeholder={t('topics.query')}
          onChange={event => setQuery(event.currentTarget.value)} onKeyDown={event => {
            if (event.key === 'Enter' && !event.nativeEvent.isComposing && results[0]) { search.current?.close(); results[0].open() }
          }} />
          <button type="button" onClick={() => search.current?.close()} aria-label={t('topics.close')}>Esc</button></header>
          {partial ? <p role="status">{t('topics.partialSearch')}</p> : results.length === 0 ? <p>{t(searching ? 'context.loading' : 'topics.empty')}</p> : null}
          {results.map((row, i) => <button key={i} type="button" onClick={() => { search.current?.close(); row.open() }}>
            <small>{row.type}</small><span>{row.label}</span>
          </button>)}
        </div>
      </dialog>
      {mobileOpen && chat ? <button className={css.veil} type="button" aria-label={t('work.drawer.close')} onClick={() => setMobileOpen(false)} /> : null}
      <div className={css.shelf}>
        <div className={css.searchLine}>
          <SidebarButton className={css.searchBox} label={t('topics.search')} keys={searchKeys}
            aria-haspopup="dialog" onClick={find}>{glass(17)}{t('topics.search')}</SidebarButton>
          <SidebarButton label={t('work.sidebar.recent')} aria-expanded={showWork}
            className={css.smallIcon} onClick={() => setShowWork(value => !value)}>⋯</SidebarButton>
        </div>
        <div className={css.sidebarWork}>
          <SidebarButton destination={!mobileOpen} className={css.navItem} label={label(t('topics.all'), mainWaiting)}
            aria-current={chat && selectedTopic === null ? 'page' : undefined}
            onClick={() => launch(onConversation)}>{t('topics.all')}{mainWaiting && badge}</SidebarButton>
          <div className={css.recentHeading}>
            <SidebarButton label={label(t('topics.recent'), recentWaiting)} className={css.fold} aria-expanded={!folded}
              data-selected={folded && selectedTopic !== null} onClick={() => setFolded(value => !value)}>
              {t('topics.recent')}{recentWaiting && badge}
              <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" aria-hidden="true"><path d="m3 6 5 5 5-5"/></svg>
            </SidebarButton>
            <SidebarButton className={css.smallIcon} label={t('chat.new')} keys={newKeys} data-selected={!!newSide}
              onClick={() => launch(onNewWork)}><IconPlus size={14}/></SidebarButton>
          </div>
          {!folded && topics.filter(item => !item.archived).map(topicRow)}
          {topics.some(item => item.archived) && <>
            <div className={css.recentHeading}>
              <SidebarButton label={label(t('topics.archived'), archivedWaiting)} className={css.fold} aria-expanded={showArchived}
                onClick={() => setShowArchived(value => !value)}>{t('topics.archived')}{archivedWaiting && badge}
                <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" aria-hidden="true"><path d="m3 6 5 5 5-5"/></svg>
              </SidebarButton>
            </div>
            {showArchived && topics.filter(item => item.archived).map(topicRow)}
          </>}
          {editing && onChangeTopic && <ChatActions topic={editing} t={t} change={onChangeTopic} close={() => setEditing(undefined)} />}
          {showWork && <div className={css.workMenu}>
            {pinned.length > 0 && <section className={css.recentSection}>
              <div className={css.recentHeading}>
                <h2>{t('work.sidebar.pinned')}</h2>
                <SidebarButton label={t('work.list.viewAll') + ' · ' + t('work.sidebar.pinned')} onClick={() => launch(() => onWorkList('pinned'))}>
                  {t('work.list.viewAll')}
                </SidebarButton>
              </div>
              {workRows(pinned, true)}
            </section>}
            <section className={css.recentSection}>
              <div className={css.recentHeading}>
                <h2>{t('work.sidebar.recent')}</h2>
                <SidebarButton label={t('work.list.all')} onClick={() => launch(() => onWorkList('all'))}>
                  {t('work.list.all')}
                </SidebarButton>
              </div>
              {recentWithoutPinned.length === 0 && <p className={css.recentEmpty}>{t('work.sidebar.emptyRecent')}</p>}
              {workRows(recentWithoutPinned, false)}
            </section>
          </div>}
        </div>
      </div>
    </aside>
  )
}

/** Keep editing and destructive confirmation within the same keyboard focus boundary. */
function ChatActions({ topic, t, change, close }: {
  topic: SidebarProps['topics'][number]
  t: SidebarProps['t']
  change: NonNullable<SidebarProps['onChangeTopic']>
  close: () => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const originalTitle=topic.editTitle ?? topic.title
  const [title, setTitle] = useState(originalTitle)
  const [confirm, setConfirm] = useState(false)
  const [busy, setBusy] = useState(false)
  const [impact, setImpact] = useState<AthenaSideDeleteImpact>()
  const [error, setError] = useState<AthenaKey>()
  const stopping = impact && (impact.processing || impact.active > 0 || impact.pending > 0 || impact.pauseSchedules > 0)
  useEffect(() => {
    const node = dialog.current!
    node.showModal()
    return () => node.close()
  }, [])
  const apply = async (action: AthenaSideChatChange['action']) => {
    if (busy || (action === 'delete' && !impact)) return
    setBusy(true)
    setError(undefined)
    if (action === 'previewDelete') setConfirm(true)
    try {
      const result = await change({ id: topic.id.slice(5), action,
        ...(action === 'rename' ? { title: title.trim() } : {}),
        ...(action === 'delete' && impact ? { revision: impact.revision } : {}) })
      if (result.changed) { close(); return }
      setImpact(result.impact)
      if (result.reason === 'changed') setError('topics.changed')
      else if (result.reason === 'stop_failed') setError('topics.stopFailed')
      else if (!result.impact) setError('topics.failed')
    } catch {
      setImpact(undefined)
      setError('topics.failed')
    } finally {
      setBusy(false)
    }
  }
  return <dialog ref={dialog} className={css.chatEditor} data-review={confirm} aria-label={t(confirm ? 'topics.confirmDelete' : 'topics.manage')}
    onCancel={event => { event.preventDefault(); if (!busy) close() }}
    onClick={event => { if (!busy && event.target === event.currentTarget) close() }}>
    <form onSubmit={event => { event.preventDefault(); if (!confirm && title.trim()) void apply('rename') }}>
      <strong>{t(confirm ? 'topics.confirmDelete' : 'topics.manage')}</strong>
      {confirm ? <>
        <span>{topic.title}</span>
        {impact ? <>
          <p>{t('topics.keepWork')}</p>
          <DeletionSummary t={t} impact={impact} />
          {stopping && !topic.archived && <p>{t('topics.archiveHint')}</p>}
        </> : busy && <p role="status">{t('topics.preview')}</p>}
      </> : <>
        <input value={title} maxLength={80} aria-label={t('topics.rename')} disabled={busy} onChange={event => setTitle(event.target.value)} />
        <div>
          <button type="button" disabled={busy} onClick={() => void apply(topic.archived ? 'restore' : 'archive')}>
            {t(topic.archived ? 'topics.restore' : 'topics.archive')}
          </button>
          <button type="button" disabled={busy} data-danger onClick={() => void apply('previewDelete')}>{t('topics.delete')}</button>
        </div>
      </>}
      {error && <p role="alert">{t(error)}</p>}
      <footer>
        <button type="button" disabled={busy} onClick={close}>{t('topics.cancel')}</button>
        {confirm && stopping && !topic.archived && <button type="button" disabled={busy} onClick={() => void apply('archive')}>{t('topics.archive')}</button>}
        {confirm ? impact ? <button type="button" data-danger disabled={busy} onClick={() => void apply('delete')}>
          {t(busy ? 'topics.deleting' : stopping ? 'topics.stopDelete' : 'topics.delete')}
        </button> : !busy && <button type="button" onClick={() => void apply('previewDelete')}>{t('action.retry')}</button>
          : <button type="submit" disabled={busy || !title.trim() || title.trim() === originalTitle}>{t('topics.rename')}</button>}
      </footer>
    </form>
  </dialog>
}

function DeletionSummary({ t, impact }: { t: SidebarProps['t']; impact: AthenaSideDeleteImpact }) {
  const rows: [AthenaKey, number][] = [
    ['topics.stopActive', impact.active], ['topics.withdrawPending', impact.pending],
    ['topics.pauseSchedules', impact.pauseSchedules], ['topics.shared', impact.shared],
    ['topics.keepSchedules', impact.keepSchedules], ['topics.files', impact.files], ['topics.reports', impact.reports]
  ]
  const items = rows.filter(([, n]) => n > 0)
  const turn = impact.processing && !impact.active
  if (!turn && !items.length) return null
  return <ul>
    {turn && <li>{t('topics.stopTurn')}</li>}
    {items.map(([key, n]) => <li key={key}>{t(key).replace('{n}', String(n))}</li>)}
  </ul>
}
